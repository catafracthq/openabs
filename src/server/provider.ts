import { randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, renameSync, statSync, unlinkSync, writeSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { Zip, ZipDeflate, ZipPassThrough } from "fflate";
import { config } from "./config.ts";
import { manifestText, zipPaths } from "./manifest.ts";
import * as store from "./store.ts";
import type { Abstraction } from "./store.ts";

export { absUrl, iframeUrl, manifestOf } from "./manifest.ts";

const STORED = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "avif", "ico", "mp4", "webm", "mov", "mkv", "mp3", "m4a", "ogg", "oga", "ogv",
  "flac", "aac", "opus", "zip", "gz", "tgz", "bz2", "xz", "7z", "rar", "zst", "woff", "woff2", "pdf", "jar", "whl",
]);

const MTIME = new Date("2020-01-01T00:00:00Z");
const CHUNK = 256 * 1024;
const BIG = 8 * 1024 * 1024;
const HEAD_WAIT_LIMIT = 16 * 1024 * 1024;
const cacheDir = join(config.dataDir, "cache");
mkdirSync(cacheDir, { recursive: true });
const building = new Map<string, Promise<void>>();

function extOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";
}

function cachePath(id: string, hash: string): string {
  return join(cacheDir, `${id}-${hash}.zip`);
}

function removeCached(id: string, keep?: string): void {
  let names: string[];
  try {
    names = readdirSync(cacheDir);
  } catch {
    return;
  }
  for (const n of names) {
    if (!n.startsWith(`${id}-`)) continue;
    const full = join(cacheDir, n);
    if (full === keep) continue;
    if (keep ? !n.endsWith(".zip") : !n.endsWith(".zip") && !n.endsWith(".tmp")) continue;
    try {
      unlinkSync(full);
    } catch {}
  }
}

function yieldLoop(): Promise<void> {
  return new Promise((r) => setImmediate(r));
}

async function writeZip(a: Abstraction, out: string): Promise<void> {
  const fd = openSync(out, "w");
  let failure: Error | null = null;
  try {
    const zip = new Zip((err, chunk) => {
      if (err) {
        failure = err;
        return;
      }
      if (chunk && chunk.byteLength) writeSync(fd, chunk);
    });
    const manifest = new ZipDeflate("manifest.json", { level: 6 });
    manifest.mtime = MTIME;
    zip.add(manifest);
    manifest.push(new TextEncoder().encode(manifestText(a)), true);
    const sizes = new Map(a.files.map((f) => [f.path, f.size]));
    for (const path of zipPaths(a.files)) {
      const full = store.resolveFile(a.id, path);
      if (!full) throw new Error(`file disappeared: ${path}`);
      const size = sizes.get(path) ?? 0;
      const entry = STORED.has(extOf(path)) ? new ZipPassThrough(path) : new ZipDeflate(path, { level: size > BIG ? 1 : 6 });
      entry.mtime = MTIME;
      zip.add(entry);
      const fh = await open(full, "r");
      try {
        const buf = new Uint8Array(CHUNK);
        let pending: Uint8Array | null = null;
        for (;;) {
          const { bytesRead } = await fh.read(buf, 0, CHUNK, null);
          if (pending) entry.push(pending, bytesRead === 0);
          if (bytesRead === 0) {
            if (!pending) entry.push(new Uint8Array(0), true);
            break;
          }
          pending = buf.slice(0, bytesRead);
          if (failure) throw failure;
          await yieldLoop();
        }
      } finally {
        await fh.close();
      }
      if (failure) throw failure;
    }
    zip.end();
    if (failure) throw failure;
  } finally {
    closeSync(fd);
  }
}

function buildZip(a: Abstraction): Promise<void> {
  const key = `${a.id}-${a.hash}`;
  const running = building.get(key);
  if (running) return running;
  const target = cachePath(a.id, a.hash);
  const job = (async () => {
    const tmp = `${target}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await writeZip(a, tmp);
      renameSync(tmp, target);
    } catch (e) {
      try {
        unlinkSync(tmp);
      } catch {}
      throw e;
    }
  })().finally(() => {
    building.delete(key);
  });
  building.set(key, job);
  return job;
}

export async function ensureZip(id: string): Promise<{ path: string; a: Abstraction } | null> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const a = store.get(id);
    if (!a) return null;
    const path = cachePath(id, a.hash);
    if (existsSync(path)) return { path, a };
    try {
      await buildZip(a);
    } catch (e) {
      lastError = e;
      continue;
    }
    const now = store.get(id);
    if (!now) return null;
    if (now.hash === a.hash) {
      removeCached(id, path);
      return { path, a };
    }
    try {
      unlinkSync(path);
    } catch {}
  }
  throw lastError instanceof Error ? lastError : new Error("the files changed while the zip was made");
}

store.onChange((id, kind) => {
  if (kind === "deleted") removeCached(id);
});

function plain(status: number, text: string): Response {
  return new Response(text, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Access-Control-Allow-Origin": "*" },
  });
}

function zipHeaders(a: Abstraction, length: number | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Human-Hash": a.hash,
    "Content-Type": "application/zip",
    "Content-Disposition": `attachment; filename="${a.id}.zip"`,
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers": "Human-Hash, Content-Length",
  };
  if (length !== null) headers["Content-Length"] = String(length);
  return headers;
}

function sizeOf(path: string): number | null {
  try {
    return statSync(path).size;
  } catch {
    return null;
  }
}

async function head(a: Abstraction): Promise<Response> {
  let length = sizeOf(cachePath(a.id, a.hash));
  if (length === null) {
    const total = a.files.reduce((n, f) => n + f.size, 0);
    if (total <= HEAD_WAIT_LIMIT) {
      try {
        const z = await ensureZip(a.id);
        if (z && z.a.hash === a.hash) length = sizeOf(z.path);
      } catch {}
    } else {
      ensureZip(a.id).catch((e) => console.error(`openabs: zip of ${a.id} failed:`, e instanceof Error ? e.message : e));
    }
  }
  const body = length === null ? new ReadableStream({ start: (c) => c.close() }) : null;
  return new Response(body, { status: 200, headers: zipHeaders(a, length) });
}

export async function handleProvider(req: Request, url: URL): Promise<Response> {
  const m = url.pathname.match(/^\/abs\/([^/]+)\/?$/);
  if (!m) return plain(404, "not found\n");
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("method not allowed\n", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const id = m[1]!;
  const a = store.get(id);
  if (!a) return plain(404, "abstraction not found\n");
  if (req.method === "HEAD") return head(a);
  let z: { path: string; a: Abstraction } | null;
  try {
    z = await ensureZip(id);
  } catch (e) {
    console.error(`openabs: zip of ${id} failed:`, e);
    return plain(500, "the zip could not be made\n");
  }
  if (!z) return plain(404, "abstraction not found\n");
  const file = Bun.file(z.path);
  return new Response(file, { status: 200, headers: zipHeaders(z.a, file.size) });
}
