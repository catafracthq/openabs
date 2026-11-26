import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";
import { docker } from "./docker.ts";
import { assignPort, listPorts, loadPorts, releasePort, savedPort } from "./ports.ts";
import { openProxy, type ProxyListener } from "./proxy.ts";
import * as store from "./store.ts";
import { removeRunDir, runDir, runsDir, syncRunDir } from "./workdir.ts";

export type RunStatus = "stopped" | "building" | "starting" | "running" | "failed";

export type RunState = { status: RunStatus; port: number | null; error?: string };

type Entry = {
  status: RunStatus;
  error?: string;
  backend: number | null;
  lastTouch: number;
  gen: number;
  pending: Promise<void> | null;
  last: Promise<void>;
  log: string;
  manual: boolean;
  active: number;
};

const entries = new Map<string, Entry>();
const listeners = new Map<string, ProxyListener>();
const statusFns = new Set<(id: string, s: RunState) => void>();
const rerunTimers = new Map<string, ReturnType<typeof setTimeout>>();
let idleTimer: ReturnType<typeof setInterval> | null = null;
let unsubscribe: (() => void) | null = null;
let runtimeBuild: Promise<void> | null = null;
let closing = false;

const uid = typeof process.getuid === "function" ? process.getuid() : 1000;
const gid = typeof process.getgid === "function" ? process.getgid() : 1000;

function containerName(id: string): string {
  return `openabs-${id}`;
}

function volumeName(id: string): string {
  return `openabs-${id}-node_modules`;
}

function homeVolume(id: string): string {
  return `openabs-${id}-home`;
}

function absImage(id: string): string {
  return `openabs-abs-${id}`;
}

function entry(id: string): Entry {
  let e = entries.get(id);
  if (!e) {
    e = {
      status: "stopped",
      backend: null,
      lastTouch: Date.now(),
      gen: 0,
      pending: null,
      last: Promise.resolve(),
      log: "",
      manual: false,
      active: 0,
    };
    entries.set(id, e);
  }
  return e;
}

function tailText(text: string, lines: number): string {
  const all = text.replace(/\s+$/, "").split("\n");
  return all.slice(Math.max(0, all.length - lines)).join("\n");
}

function setStatus(id: string, status: RunStatus, error?: string): void {
  const e = entry(id);
  if (e.status === status && e.error === error) return;
  e.status = status;
  e.error = error;
  if (status !== "running") e.backend = null;
  const s = status_(id);
  for (const fn of [...statusFns]) {
    try {
      fn(id, s);
    } catch (err) {
      console.error("openabs: status listener failed:", err);
    }
  }
}

function status_(id: string): RunState {
  const e = entries.get(id);
  const s: RunState = { status: e?.status ?? "stopped", port: portOf(id) };
  if (e?.error) s.error = e.error;
  return s;
}

export function status(id: string): RunState {
  return status_(id);
}

export function portOf(id: string): number | null {
  return savedPort(id);
}

export function touch(id: string): void {
  entry(id).lastTouch = Date.now();
}

export function onStatus(fn: (id: string, s: RunState) => void): () => void {
  statusFns.add(fn);
  return () => {
    statusFns.delete(fn);
  };
}

function openListener(id: string): void {
  if (listeners.has(id) || closing) return;
  const avoid: number[] = [];
  for (let attempt = 0; attempt < 20; attempt++) {
    let port: number;
    try {
      port = assignPort(id, avoid);
    } catch (err) {
      console.error(`openabs: no port for ${id}:`, err);
      return;
    }
    try {
      listeners.set(id, openProxy(id, port, hooks));
      return;
    } catch (err) {
      console.error(`openabs: port ${port} of ${id} is not free, choosing another:`, err instanceof Error ? err.message : err);
      avoid.push(port);
      releasePort(id);
    }
  }
}

function closeListener(id: string): void {
  const l = listeners.get(id);
  if (!l) return;
  listeners.delete(id);
  try {
    l.close();
  } catch {}
}

const hooks = {
  backend: (id: string) => {
    const e = entries.get(id);
    return e && e.status === "running" ? e.backend : null;
  },
  status: (id: string) => status_(id),
  manual: (id: string) => entries.get(id)?.manual === true,
  start: (id: string) => {
    start(id).catch(() => {});
  },
  touch,
  busy: (id: string, delta: number) => {
    const e = entries.get(id);
    if (!e) return;
    e.active = Math.max(0, e.active + delta);
    e.lastTouch = Date.now();
  },
  logs: (id: string, tail?: number) => logs(id, tail),
};

async function imageExists(image: string): Promise<boolean> {
  const r = await docker(["image", "inspect", "--format", "{{.Id}}", image]);
  return r.code === 0;
}

async function ensureRuntimeImage(): Promise<void> {
  if (await imageExists(config.runtimeImage)) return;
  if (!runtimeBuild) {
    runtimeBuild = (async () => {
      const r = await docker(["build", "-t", config.runtimeImage, config.runtimeDir]);
      if (r.code !== 0) throw new Error(`could not build ${config.runtimeImage}:\n${tailText(r.stderr || r.stdout, 40)}`);
    })().finally(() => {
      runtimeBuild = null;
    });
  }
  await runtimeBuild;
}

async function removeContainer(id: string): Promise<void> {
  await docker(["rm", "-f", containerName(id)]);
}

function watchExit(id: string, gen: number): void {
  docker(["wait", containerName(id)]).then(async (r) => {
    const e = entries.get(id);
    if (!e || e.gen !== gen || closing) return;
    if (e.status !== "running" && e.status !== "starting") return;
    const code = r.stdout.trim();
    const out = await docker(["logs", "--tail", "200", containerName(id)]);
    e.log = (out.stdout + out.stderr).trim();
    if (e.gen !== gen) return;
    setStatus(id, "failed", code ? `the run exited with code ${code}` : `the container stopped: ${r.stderr.trim()}`);
  });
}

async function exitCode(id: string): Promise<string | null> {
  const r = await docker(["inspect", "--format", "{{.State.Running}} {{.State.ExitCode}}", containerName(id)]);
  if (r.code !== 0) return "unknown";
  const [running, code] = r.stdout.trim().split(" ");
  return running === "true" ? null : code ?? "unknown";
}

async function hostPort(id: string): Promise<number | null> {
  for (let i = 0; i < 20; i++) {
    const r = await docker(["port", containerName(id), "7999/tcp"]);
    for (const line of r.stdout.split("\n")) {
      const m = line.trim().match(/:(\d+)$/);
      if (m) return Number(m[1]);
    }
    const code = await exitCode(id);
    if (code !== null) throw new Error(`the run exited with code ${code}`);
    await Bun.sleep(250);
  }
  return null;
}

async function run(id: string, gen: number): Promise<void> {
  const e = entry(id);
  const stale = () => e.gen !== gen || closing;
  if (stale()) return;
  const abs = store.get(id);
  if (!abs) throw new Error("abstraction not found");
  if (!abs.hasRun) throw new Error(`the abstraction has no ${store.RUN_SCRIPT}`);
  openListener(id);
  const dir = store.filesDir(id);
  let image = config.runtimeImage;
  if (abs.hasDockerfile) {
    setStatus(id, "building");
    image = absImage(id);
    await ensureRuntimeImage();
    if (stale()) return;
    const r = await docker(["build", "-t", image, "-f", join(dir, store.DOCKERFILE), dir]);
    if (stale()) return;
    if (r.code !== 0) {
      e.log = (r.stdout + r.stderr).trim();
      throw new Error(`docker build failed:\n${tailText(r.stderr || r.stdout, 20)}`);
    }
  } else if (!(await imageExists(config.runtimeImage))) {
    setStatus(id, "building");
    await ensureRuntimeImage();
  }
  if (stale()) return;
  setStatus(id, "starting");
  await removeContainer(id);
  if (stale()) return;
  const current = store.get(id);
  if (!current) throw new Error("abstraction not found");
  const work = syncRunDir(id, current.files);
  const r = await docker([
    "run",
    "-d",
    "--name",
    containerName(id),
    "--label",
    `openabs=${id}`,
    "--label",
    `openabs.data=${config.dataDir}`,
    "--user",
    "0:0",
    "--mount",
    `type=bind,source=${work},target=/abs`,
    "--mount",
    `type=volume,source=${volumeName(id)},target=/abs/node_modules`,
    "--mount",
    `type=volume,source=${homeVolume(id)},target=/tmp/home`,
    "--mount",
    `type=bind,source=${config.runtimeDir},target=/openabs,readonly`,
    "--entrypoint",
    "/openabs/entry.sh",
    "-p",
    "127.0.0.1::7999",
    "-e",
    "PORT=3000",
    "-e",
    "HOME=/tmp/home",
    "-e",
    "PYTHONUSERBASE=/tmp/home/.local",
    "-e",
    "PIP_BREAK_SYSTEM_PACKAGES=1",
    "-e",
    `OPENABS_UID=${uid}`,
    "-e",
    `OPENABS_GID=${gid}`,
    image,
  ]);
  if (r.code !== 0) {
    e.log = (r.stdout + r.stderr).trim();
    throw new Error(`docker run failed: ${tailText(r.stderr || r.stdout, 10)}`);
  }
  if (stale()) {
    await removeContainer(id);
    if (!store.get(id)) await removeVolumes(id);
    return;
  }
  let port: number | null;
  try {
    port = await hostPort(id);
  } catch (err) {
    const out = await docker(["logs", "--tail", "200", containerName(id)]);
    e.log = (out.stdout + out.stderr).trim();
    throw err;
  }
  if (stale()) return;
  if (port === null) {
    const out = await docker(["logs", "--tail", "200", containerName(id)]);
    e.log = (out.stdout + out.stderr).trim();
    throw new Error("the container did not publish port 7999");
  }
  e.backend = port;
  e.lastTouch = Date.now();
  setStatus(id, "running");
  watchExit(id, gen);
}

export function start(id: string): Promise<void> {
  const abs = store.get(id);
  if (!abs) return Promise.reject(new Error("abstraction not found"));
  if (!abs.hasRun) return Promise.reject(new Error(`the abstraction has no ${store.RUN_SCRIPT}`));
  const e = entry(id);
  e.manual = false;
  if (e.pending) return e.pending;
  if (e.status === "running") return Promise.resolve();
  const gen = ++e.gen;
  e.lastTouch = Date.now();
  e.log = "";
  if (e.status !== "building") setStatus(id, "starting");
  const p = e.last
    .then(() => run(id, gen))
    .catch((err) => {
      if (e.gen !== gen) return;
      const msg = err instanceof Error ? err.message : String(err);
      setStatus(id, "failed", msg);
    })
    .finally(() => {
      if (e.pending === p) e.pending = null;
    });
  e.pending = p;
  e.last = p;
  return p;
}

export async function stop(id: string): Promise<void> {
  entry(id).manual = true;
  await halt(id);
}

async function halt(id: string): Promise<void> {
  const e = entry(id);
  e.gen++;
  e.pending = null;
  const t = rerunTimers.get(id);
  if (t) {
    clearTimeout(t);
    rerunTimers.delete(id);
  }
  setStatus(id, "stopped");
  await removeContainer(id);
}

export async function logs(id: string, tail = 200): Promise<string> {
  const n = Math.max(1, Math.floor(tail) || 200);
  const r = await docker(["logs", "--tail", String(n), containerName(id)]);
  if (r.code === 0) {
    const text = (r.stdout + r.stderr).trim();
    if (text) return text;
  }
  const e = entries.get(id);
  return tailText([e?.log ?? "", e?.error ?? ""].filter(Boolean).join("\n"), n);
}

function scheduleRerun(id: string): void {
  const old = rerunTimers.get(id);
  if (old) clearTimeout(old);
  rerunTimers.set(
    id,
    setTimeout(() => {
      rerunTimers.delete(id);
      const e = entries.get(id);
      if (!e || e.status === "stopped") return;
      const abs = store.get(id);
      if (!abs || !abs.hasRun) return;
      halt(id)
        .then(() => start(id))
        .catch((err) => console.error(`openabs: rerun of ${id} failed:`, err instanceof Error ? err.message : err));
    }, 500),
  );
}

async function removeVolumes(id: string): Promise<void> {
  await docker(["volume", "rm", "-f", volumeName(id), homeVolume(id)]);
}

async function removeRunFolder(id: string): Promise<void> {
  if (removeRunDir(id) && !existsSync(runDir(id))) return;
  await docker([
    "run",
    "--rm",
    "--user",
    "0:0",
    "--mount",
    `type=bind,source=${runsDir()},target=/runs`,
    "--entrypoint",
    "rm",
    config.runtimeImage,
    "-rf",
    `/runs/${id}`,
  ]);
}

async function forget(id: string): Promise<void> {
  const t = rerunTimers.get(id);
  if (t) {
    clearTimeout(t);
    rerunTimers.delete(id);
  }
  const e = entries.get(id);
  if (e) {
    e.gen++;
    e.pending = null;
    await e.last.catch(() => {});
  }
  await halt(id);
  closeListener(id);
  releasePort(id);
  entries.delete(id);
  await removeVolumes(id);
  await docker(["image", "rm", "-f", absImage(id)]);
  await removeRunFolder(id);
  const base = join(config.dataDir, "abstractions", id);
  if (existsSync(base) && !existsSync(join(base, "meta.json"))) {
    try {
      rmSync(base, { recursive: true, force: true });
    } catch {}
  }
}

function onStoreChange(id: string, kind: store.ChangeKind): void {
  if (closing) return;
  if (kind === "deleted") {
    forget(id).catch((err) => console.error(`openabs: cleanup of ${id} failed:`, err));
    return;
  }
  if (kind === "meta") return;
  const abs = store.get(id);
  if (!abs) return;
  if (abs.hasRun) {
    openListener(id);
    if (kind === "files") scheduleRerun(id);
    return;
  }
  closeListener(id);
  const e = entries.get(id);
  if (e && e.status !== "stopped") halt(id).catch(() => {});
}

function checkIdle(): void {
  const limit = config.idleMinutes * 60000;
  const now = Date.now();
  for (const [id, e] of entries) {
    if (e.status !== "running" && e.status !== "starting" && e.status !== "building") continue;
    if (e.active > 0) {
      e.lastTouch = now;
      continue;
    }
    if (now - e.lastTouch < limit) continue;
    halt(id).catch(() => {});
  }
}

async function removeLabeled(): Promise<void> {
  const r = await docker(["ps", "-aq", "--filter", "label=openabs", "--filter", `label=openabs.data=${config.dataDir}`]);
  const ids = r.stdout.split(/\s+/).filter(Boolean);
  if (ids.length) await docker(["rm", "-f", ...ids]);
}

export async function initRunner(): Promise<void> {
  closing = false;
  await removeLabeled();
  loadPorts();
  const all = store.list();
  const known = new Set(all.map((a) => a.id));
  for (const id of Object.keys(listPorts())) {
    if (!known.has(id)) releasePort(id);
  }
  for (const abs of all) {
    if (abs.hasRun) openListener(abs.id);
  }
  if (!unsubscribe) unsubscribe = store.onChange(onStoreChange);
  if (!idleTimer) idleTimer = setInterval(checkIdle, 30000);
}

export async function shutdown(): Promise<void> {
  closing = true;
  if (idleTimer) clearInterval(idleTimer);
  idleTimer = null;
  if (unsubscribe) unsubscribe();
  unsubscribe = null;
  for (const t of rerunTimers.values()) clearTimeout(t);
  rerunTimers.clear();
  for (const e of entries.values()) {
    e.gen++;
    e.pending = null;
    e.status = "stopped";
    e.backend = null;
  }
  for (const id of [...listeners.keys()]) closeListener(id);
  await removeLabeled();
}
