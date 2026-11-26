import { hostname as osHostname } from "node:os";
import type { Server } from "bun";
import { config } from "./config.ts";
import { handleEvents } from "./events.ts";
import * as projects from "./projects.ts";
import { absUrl, iframeUrl } from "./provider.ts";
import * as runner from "./runner.ts";
import * as store from "./store.ts";
import type { Abstraction } from "./store.ts";
import { contentType } from "./view.ts";

const NO_STORE = { "Cache-Control": "no-store" };

function localNames(): Set<string> {
  const names = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);
  for (const n of [config.host, ...config.aliases, osHostname()]) {
    if (!n) continue;
    const lower = n.toLowerCase();
    names.add(lower);
    names.add(lower.split(".")[0]!);
  }
  return names;
}

const LOCAL_NAMES = localNames();

function hostOf(value: string): string | null {
  try {
    return new URL(`http://${value}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isIpLiteral(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[");
}

function allowedHost(host: string | null): boolean {
  if (!host) return true;
  const name = hostOf(host);
  if (!name) return false;
  return isIpLiteral(name) || LOCAL_NAMES.has(name) || name.endsWith(".localhost");
}

function crossSite(req: Request): string | null {
  if (!allowedHost(req.headers.get("host"))) return "the Host header is not a name of this machine";
  const method = req.method;
  if (method === "GET" || method === "HEAD") return null;
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return "cross-site requests are not accepted";
  const origin = req.headers.get("origin");
  if (origin !== null) {
    let originHost: string | null = null;
    try {
      originHost = origin === "null" ? null : new URL(origin).host.toLowerCase();
    } catch {
      originHost = null;
    }
    if (!originHost || originHost !== (req.headers.get("host") ?? "").toLowerCase()) return "cross-origin requests are not accepted";
  }
  return null;
}

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...NO_STORE },
  });
}

function runStatus(id: string) {
  return runner.status(id);
}

export function linkOf(id: string) {
  const url = absUrl(id);
  return { link: `abs:${url}`, url, iframe: iframeUrl(id) };
}

export function toDTO(a: Abstraction) {
  const l = linkOf(a.id);
  return {
    id: a.id,
    name: a.name,
    hash: a.hash,
    shown: a.shown,
    open: a.open,
    project: a.project,
    page: a.page,
    position: a.position,
    files: a.files,
    hasRun: a.hasRun,
    hasDockerfile: a.hasDockerfile,
    link: l.link,
    url: l.url,
    iframe: l.iframe,
    run: runStatus(a.id),
    created: a.created,
    updated: a.updated,
  };
}

async function body(req: Request): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (!text.trim()) return {};
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(400, "body is not valid JSON");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new HttpError(400, "body must be a JSON object");
  return data as Record<string, unknown>;
}

function need(id: string): Abstraction {
  const a = store.get(id);
  if (!a) throw new HttpError(404, `abstraction ${id} does not exist`);
  return a;
}

function decodeBase64(value: string, path: string): Uint8Array {
  const clean = value.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(clean)) throw new HttpError(400, `filesBase64 value for ${path} is not base64`);
  return new Uint8Array(Buffer.from(clean.replace(/-/g, "+").replace(/_/g, "/"), "base64"));
}

function collectFiles(b: Record<string, unknown>): Record<string, string | Uint8Array> {
  const out: Record<string, string | Uint8Array> = {};
  if (b.files !== undefined && b.files !== null) {
    if (typeof b.files !== "object" || Array.isArray(b.files)) throw new HttpError(400, "files must be an object of path to text");
    for (const [p, v] of Object.entries(b.files as Record<string, unknown>)) {
      if (typeof v !== "string") throw new HttpError(400, `files value for ${p} must be text`);
      out[p] = v;
    }
  }
  if (b.filesBase64 !== undefined && b.filesBase64 !== null) {
    if (typeof b.filesBase64 !== "object" || Array.isArray(b.filesBase64)) {
      throw new HttpError(400, "filesBase64 must be an object of path to base64");
    }
    for (const [p, v] of Object.entries(b.filesBase64 as Record<string, unknown>)) {
      if (typeof v !== "string") throw new HttpError(400, `filesBase64 value for ${p} must be base64 text`);
      out[p] = decodeBase64(v, p);
    }
  }
  return out;
}

function optRef(v: unknown, field: string): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || typeof v === "string") return v;
  throw new HttpError(400, `${field} must be a file path or null`);
}

function filePath(rest: string): string {
  let decoded: string;
  try {
    decoded = rest.split("/").map(decodeURIComponent).join("/");
  } catch {
    throw new HttpError(400, "path is not valid");
  }
  return store.safePath(decoded);
}

async function startRun(a: Abstraction) {
  if (!a.hasRun) throw new HttpError(400, `abstraction ${a.id} has no ${store.RUN_SCRIPT}`);
  const p = runner.start(a.id).catch((e) => console.error(`openabs: run ${a.id} failed to start:`, e));
  runner.touch(a.id);
  await Promise.race([p, Bun.sleep(300)]);
  return runStatus(a.id);
}

function optId(v: unknown, field: string): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string" || !v) throw new HttpError(400, `${field} must be a ${field} id`);
  return v;
}

function decodeSegment(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    throw new HttpError(400, "path is not valid");
  }
}

function removeAll(ids: string[]): void {
  for (const id of ids) {
    try {
      store.remove(id);
    } catch (e) {
      if (!(e instanceof store.NotFoundError)) throw e;
    }
  }
}

async function routeProjects(req: Request, path: string): Promise<Response> {
  const method = req.method;
  if (path === "/api/projects" || path === "/api/projects/") {
    if (method === "GET") return json(projects.list());
    if (method === "POST") {
      const b = await body(req);
      return json(projects.create(b.name), 201);
    }
    throw new HttpError(400, "use GET or POST");
  }
  const m = path.match(/^\/api\/projects\/([^/]+)(?:\/(pages)(?:\/([^/]+))?)?\/?$/);
  if (!m) throw new HttpError(404, "not found");
  const id = decodeSegment(m[1]!);
  if (!m[2]) {
    if (method === "GET") {
      const p = projects.get(id);
      if (!p) throw new HttpError(404, `project does not exist: ${id}`);
      return json(p);
    }
    if (method === "PATCH") {
      const b = await body(req);
      return json(projects.rename(id, b.name));
    }
    if (method === "DELETE") {
      projects.checkRemove(id);
      removeAll(store.idsOn(id));
      projects.remove(id);
      return json({ ok: true });
    }
    throw new HttpError(400, "use GET, PATCH or DELETE");
  }
  if (!m[3]) {
    if (method !== "POST") throw new HttpError(400, "use POST");
    const b = await body(req);
    return json(projects.createPage(id, b.name), 201);
  }
  const page = decodeSegment(m[3]);
  if (method === "PATCH") {
    const b = await body(req);
    return json(projects.renamePage(id, page, b.name));
  }
  if (method === "DELETE") {
    projects.checkRemovePage(id, page);
    removeAll(store.idsOn(id, page));
    return json(projects.removePage(id, page));
  }
  throw new HttpError(400, "use PATCH or DELETE");
}

async function route(req: Request, url: URL, server?: Server<unknown>): Promise<Response> {
  const path = url.pathname;
  const method = req.method;
  if (path === "/api/events" || path === "/api/events/") {
    if (method !== "GET") throw new HttpError(400, "use GET");
    return handleEvents(req, server);
  }
  if (path === "/api/projects" || path.startsWith("/api/projects/")) return routeProjects(req, path);
  if (path === "/api/abstractions" || path === "/api/abstractions/") {
    if (method === "GET") return json(store.list().map(toDTO));
    if (method === "POST") {
      const b = await body(req);
      if (typeof b.name !== "string") throw new HttpError(400, "name must be text");
      const a = store.create({
        name: b.name,
        files: collectFiles(b),
        shown: optRef(b.shown, "shown"),
        open: optRef(b.open, "open"),
        project: optId(b.project, "project"),
        page: optId(b.page, "page"),
      });
      return json(toDTO(a), 201);
    }
    throw new HttpError(400, "use GET or POST");
  }
  const m = path.match(/^\/api\/abstractions\/([^/]+)(?:\/(files|link|run|stop|logs)(?:\/(.*))?)?\/?$/);
  if (!m) throw new HttpError(404, "not found");
  const id = m[1]!;
  const sub = m[2];
  const rest = m[3] ?? "";
  if (!sub) {
    const a = need(id);
    if (method === "GET") return json(toDTO(a));
    if (method === "PATCH") {
      const b = await body(req);
      const patch: Parameters<typeof store.update>[1] = {};
      if (b.name !== undefined) {
        if (typeof b.name !== "string") throw new HttpError(400, "name must be text");
        patch.name = b.name;
      }
      const shown = optRef(b.shown, "shown");
      if (shown !== undefined) patch.shown = shown;
      const open = optRef(b.open, "open");
      if (open !== undefined) patch.open = open;
      if (b.position !== undefined) patch.position = b.position as store.Position;
      const project = optId(b.project, "project");
      if (project) patch.project = project;
      const page = optId(b.page, "page");
      if (page) patch.page = page;
      return json(toDTO(store.update(id, patch)));
    }
    if (method === "DELETE") {
      store.remove(id);
      return json({ ok: true });
    }
    throw new HttpError(400, "use GET, PATCH or DELETE");
  }
  if (sub === "files") {
    need(id);
    if (!rest) {
      if (method === "GET") return json(need(id).files);
      throw new HttpError(400, "a file path is necessary");
    }
    const p = filePath(rest);
    if (method === "GET" || method === "HEAD") {
      const data = store.readFile(id, p);
      if (!data) throw new HttpError(404, `file does not exist: ${p}`);
      const headers = {
        "Content-Type": contentType(p, data),
        "Content-Length": String(data.byteLength),
        ...NO_STORE,
      };
      return new Response(method === "HEAD" ? null : data, { headers });
    }
    if (method === "PUT") {
      const data = new Uint8Array(await req.arrayBuffer());
      store.writeFile(id, p, data);
      return json({ ok: true, hash: need(id).hash });
    }
    if (method === "DELETE") {
      store.deleteFile(id, p);
      return json({ ok: true, hash: need(id).hash });
    }
    throw new HttpError(400, "use GET, PUT or DELETE");
  }
  if (rest) throw new HttpError(404, "not found");
  const a = need(id);
  if (sub === "link") {
    if (method !== "GET") throw new HttpError(400, "use GET");
    return json(linkOf(id));
  }
  if (sub === "run") {
    if (method === "GET") return json(runStatus(id));
    if (method === "POST") return json(await startRun(a));
    throw new HttpError(400, "use GET or POST");
  }
  if (sub === "stop") {
    if (method !== "POST") throw new HttpError(400, "use POST");
    await runner.stop(id);
    return json(runStatus(id));
  }
  if (sub === "logs") {
    if (method !== "GET") throw new HttpError(400, "use GET");
    const tail = Number(url.searchParams.get("tail")) || 200;
    const text = await runner.logs(id, Math.max(1, Math.floor(tail)));
    return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", ...NO_STORE } });
  }
  throw new HttpError(404, "not found");
}

export async function handleApi(req: Request, url: URL, server?: Server<unknown>): Promise<Response> {
  const refused = crossSite(req);
  if (refused) return json({ error: refused }, 403);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { Allow: "GET, POST, PUT, PATCH, DELETE, HEAD" } });
  try {
    return await route(req, url, server);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    if (e instanceof store.NotFoundError) return json({ error: e.message }, 404);
    if (e instanceof projects.ConflictError) return json({ error: e.message }, 409);
    if (e instanceof Error) return json({ error: e.message }, 400);
    return json({ error: String(e) }, 400);
  }
}
