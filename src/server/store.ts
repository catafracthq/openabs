import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { config } from "./config.ts";
import { combineHash, filesDigest } from "./hash.ts";
import { manifestText, zipPaths } from "./manifest.ts";
import * as projects from "./projects.ts";
import { NotFoundError } from "./projects.ts";

export { NotFoundError };

export type Position = { x: number; y: number; w: number; h: number };

export type Meta = {
  id: string;
  name: string;
  shown: string | null;
  open: string | null;
  position: Position;
  project: string;
  page: string;
  created: string;
  updated: string;
};

export type FileEntry = { path: string; size: number };

export type Abstraction = Meta & { hash: string; files: FileEntry[]; hasRun: boolean; hasDockerfile: boolean };

export type ChangeKind = "created" | "files" | "meta" | "deleted";

export type ChangeListener = (id: string, kind: ChangeKind, paths?: string[]) => void;

class NameSet extends Set<string> {
  includes(name: string): boolean {
    return this.has(name);
  }
}

export const RUN_SCRIPT = "run.sh";
export const DOCKERFILE = "Dockerfile";
export const IGNORED = new NameSet(["node_modules", ".git", ".next", ".cache", "__pycache__", ".venv", ".turbo"]);

const ID_RE = /^[0-9a-f]{8}$/;
const absDir = join(config.dataDir, "abstractions");
const tmpDir = join(config.dataDir, "tmp");
mkdirSync(absDir, { recursive: true });
mkdirSync(tmpDir, { recursive: true });

const listeners = new Set<ChangeListener>();
const hashCache = new Map<string, { sig: string; digest: string }>();

export function onChange(fn: ChangeListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function emit(id: string, kind: ChangeKind, paths?: string[]): void {
  for (const fn of [...listeners]) {
    try {
      fn(id, kind, paths);
    } catch (e) {
      console.error("openabs: change listener failed:", e);
    }
  }
}

export function safePath(p: string): string {
  if (typeof p !== "string" || p.length === 0) throw new Error("path is empty");
  if (p.includes("\\")) throw new Error(`path has a backslash: ${p}`);
  if (p.includes("\0")) throw new Error("path has a NUL character");
  if (p.startsWith("/")) throw new Error(`path is absolute: ${p}`);
  if (/^[a-zA-Z]:/.test(p)) throw new Error(`path has a drive letter: ${p}`);
  const parts = p.split("/").filter((s) => s !== "" && s !== ".");
  if (parts.length === 0) throw new Error("path is empty");
  for (const s of parts) {
    if (s === "..") throw new Error(`path has "..": ${p}`);
    if (IGNORED.has(s)) throw new Error(`path has an ignored name "${s}": ${p}`);
  }
  if (parts.length > 1 && parts[0]!.toLowerCase() === "manifest.json") {
    throw new Error(`"manifest.json" cannot be a folder: ${p}`);
  }
  return parts.join("/");
}

function validId(id: string): boolean {
  return typeof id === "string" && ID_RE.test(id);
}

function absPath(id: string): string {
  return join(absDir, id);
}

function metaPath(id: string): string {
  return join(absDir, id, "meta.json");
}

export function filesDir(id: string): string {
  return join(absDir, id, "files");
}

function readRawMeta(id: string): Record<string, unknown> | null {
  if (!validId(id)) return null;
  try {
    const m = JSON.parse(readFileSync(metaPath(id), "utf8"));
    if (!m || typeof m !== "object" || Array.isArray(m)) return null;
    return m as Record<string, unknown>;
  } catch {
    return null;
  }
}

function placementOf(m: Record<string, unknown>): projects.Placement {
  if (projects.isValid(m.project, m.page)) return { project: m.project as string, page: m.page as string };
  return projects.defaultPlacement();
}

function readMeta(id: string): Meta | null {
  const m = readRawMeta(id);
  if (!m) return null;
  const place = placementOf(m);
  return {
    id,
    name: typeof m.name === "string" ? m.name : id,
    shown: typeof m.shown === "string" ? m.shown : null,
    open: typeof m.open === "string" ? m.open : null,
    position: normPosition(m.position) ?? { x: 0, y: 0, w: 720, h: 480 },
    project: place.project,
    page: place.page,
    created: typeof m.created === "string" ? m.created : new Date(0).toISOString(),
    updated: typeof m.updated === "string" ? m.updated : new Date(0).toISOString(),
  };
}

function writeMeta(meta: Meta): void {
  const tmp = join(tmpDir, `meta-${meta.id}-${randomBytes(6).toString("hex")}`);
  writeFileSync(tmp, JSON.stringify(meta, null, 2) + "\n");
  renameSync(tmp, metaPath(meta.id));
}

function normPosition(p: unknown): Position | null {
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  const n = [o.x, o.y, o.w, o.h];
  if (!n.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  return { x: o.x as number, y: o.y as number, w: o.w as number, h: o.h as number };
}

type Scanned = { path: string; size: number; mtime: number };

function scan(root: string): Scanned[] {
  const out: Scanned[] = [];
  const walk = (rel: string) => {
    let entries;
    try {
      entries = readdirSync(rel ? join(root, rel) : root, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (IGNORED.has(e.name)) continue;
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        walk(p);
      } else if (e.isFile()) {
        let safe: string;
        try {
          safe = safePath(p);
        } catch {
          continue;
        }
        if (safe !== p) continue;
        try {
          const st = statSync(join(root, p));
          out.push({ path: p, size: st.size, mtime: st.mtimeMs });
        } catch {}
      }
    }
  };
  walk("");
  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return out;
}

function build(meta: Meta): Abstraction {
  const dir = filesDir(meta.id);
  const scanned = scan(dir);
  const files = scanned.map((s) => ({ path: s.path, size: s.size }));
  const inZip = new Set(zipPaths(files));
  const hashed = scanned.filter((s) => inZip.has(s.path));
  const sig = hashed.map((s) => `${s.path}\0${s.size}\0${s.mtime}`).join("\n");
  const cached = hashCache.get(meta.id);
  let digest: string;
  if (cached && cached.sig === sig) {
    digest = cached.digest;
  } else {
    digest = filesDigest(dir, hashed);
    hashCache.set(meta.id, { sig, digest });
  }
  const hash = combineHash(digest, manifestText({ ...meta, files }));
  return {
    ...meta,
    hash,
    files,
    hasRun: files.some((f) => f.path === RUN_SCRIPT),
    hasDockerfile: files.some((f) => f.path === DOCKERFILE),
  };
}

function ids(): string[] {
  let names: string[];
  try {
    names = readdirSync(absDir);
  } catch {
    return [];
  }
  return names.filter((n) => validId(n) && existsSync(metaPath(n)));
}

function migrate(): void {
  for (const id of ids()) {
    const raw = readRawMeta(id);
    if (!raw || projects.isValid(raw.project, raw.page)) continue;
    const place = projects.defaultPlacement();
    const tmp = join(tmpDir, `meta-${id}-${randomBytes(6).toString("hex")}`);
    try {
      writeFileSync(tmp, JSON.stringify({ ...raw, project: place.project, page: place.page }, null, 2) + "\n");
      renameSync(tmp, metaPath(id));
    } catch (e) {
      console.error(`openabs: could not place ${id} on a project:`, e);
    }
  }
}

migrate();

export function list(): Abstraction[] {
  const metas = ids()
    .map(readMeta)
    .filter((m): m is Meta => m !== null);
  metas.sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : a.id < b.id ? -1 : 1));
  return metas.map(build);
}

export function get(id: string): Abstraction | null {
  const meta = readMeta(id);
  return meta ? build(meta) : null;
}

function requireMeta(id: string): Meta {
  const meta = readMeta(id);
  if (!meta) throw new NotFoundError(`abstraction ${id} does not exist`);
  return meta;
}

function newId(): string {
  for (;;) {
    const id = randomBytes(4).toString("hex");
    if (!existsSync(absPath(id))) return id;
  }
}

function cleanName(name: unknown): string {
  if (typeof name !== "string" || !name.trim()) throw new Error("name must be a text that is not empty");
  return name.trim();
}

function toBytes(data: string | Uint8Array): Uint8Array {
  return typeof data === "string" ? new TextEncoder().encode(data) : data;
}

function walkParents(id: string, rel: string, create: boolean): string | null {
  const root = filesDir(id);
  const parts = rel.split("/");
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part);
    let st;
    try {
      st = lstatSync(dir);
    } catch {
      st = null;
    }
    if (!st) {
      if (!create) return null;
      mkdirSync(dir);
      continue;
    }
    if (st.isSymbolicLink()) throw new Error(`path leaves the abstraction: ${rel}`);
    if (!st.isDirectory()) throw new Error(`path has a file where a folder is necessary: ${rel}`);
  }
  return join(root, rel);
}

function putFile(id: string, rel: string, data: Uint8Array): void {
  const full = walkParents(id, rel, true)!;
  let st;
  try {
    st = lstatSync(full);
  } catch {
    st = null;
  }
  if (st?.isDirectory()) throw new Error(`path is a folder: ${rel}`);
  if (st?.isSymbolicLink()) unlinkSync(full);
  const tmp = join(tmpDir, `file-${id}-${randomBytes(6).toString("hex")}`);
  writeFileSync(tmp, data);
  renameSync(tmp, full);
}

function fileExists(id: string, rel: string): boolean {
  try {
    const full = walkParents(id, rel, false);
    if (!full) return false;
    return lstatSync(full).isFile();
  } catch {
    return false;
  }
}

function checkFileRef(id: string, value: unknown, field: string): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw new Error(`${field} must be a file path or null`);
  const p = safePath(value);
  if (!fileExists(id, p)) throw new Error(`${field} file does not exist: ${p}`);
  return p;
}

export function create(input: {
  name: string;
  files?: Record<string, string | Uint8Array>;
  shown?: string | null;
  open?: string | null;
  project?: string | null;
  page?: string | null;
}): Abstraction {
  const name = cleanName(input.name);
  const files = new Map<string, Uint8Array>();
  for (const [p, data] of Object.entries(input.files ?? {})) {
    if (typeof data !== "string" && !(data instanceof Uint8Array)) throw new Error(`file ${p} must be text or bytes`);
    files.set(safePath(p), toBytes(data));
  }
  const ref = (v: unknown, field: string): string | null => {
    if (v === undefined || v === null) return null;
    if (typeof v !== "string") throw new Error(`${field} must be a file path or null`);
    const p = safePath(v);
    if (!files.has(p)) throw new Error(`${field} file does not exist: ${p}`);
    return p;
  };
  const shown = ref(input.shown, "shown");
  const open = ref(input.open, "open");
  const place = projects.resolvePlacement(input.project, input.page);
  const n = ids().length;
  const id = newId();
  const now = new Date().toISOString();
  const meta: Meta = {
    id,
    name,
    shown,
    open,
    position: { x: (n % 3) * 800, y: Math.floor(n / 3) * 600, w: 720, h: 480 },
    project: place.project,
    page: place.page,
    created: now,
    updated: now,
  };
  mkdirSync(filesDir(id), { recursive: true });
  try {
    for (const [p, data] of files) putFile(id, p, data);
    writeMeta(meta);
  } catch (e) {
    rmSync(absPath(id), { recursive: true, force: true });
    throw e;
  }
  const a = build(meta);
  emit(id, "created", a.files.map((f) => f.path));
  return a;
}

export function update(
  id: string,
  patch: { name?: string; shown?: string | null; open?: string | null; position?: Position; project?: string; page?: string },
): Abstraction {
  const meta = requireMeta(id);
  if (patch.project !== undefined || patch.page !== undefined) {
    const place = projects.resolvePlacement(patch.project, patch.page, { project: meta.project, page: meta.page });
    meta.project = place.project;
    meta.page = place.page;
  }
  if (patch.name !== undefined) meta.name = cleanName(patch.name);
  if (patch.shown !== undefined) meta.shown = checkFileRef(id, patch.shown, "shown");
  if (patch.open !== undefined) meta.open = checkFileRef(id, patch.open, "open");
  if (patch.position !== undefined) {
    const p = normPosition(patch.position);
    if (!p) throw new Error("position must be {x, y, w, h} with finite numbers");
    if (p.w <= 0 || p.h <= 0) throw new Error("position w and h must be more than 0");
    meta.position = p;
  }
  meta.updated = new Date().toISOString();
  writeMeta(meta);
  emit(id, "meta");
  return build(meta);
}

export function remove(id: string): void {
  requireMeta(id);
  unlinkSync(metaPath(id));
  hashCache.delete(id);
  emit(id, "deleted");
  try {
    rmSync(absPath(id), { recursive: true, force: true });
  } catch (e) {
    console.error(`openabs: could not remove all files of ${id}:`, e);
  }
}

export function idsOn(project: string, page?: string): string[] {
  return ids()
    .map(readMeta)
    .filter((m): m is Meta => m !== null && m.project === project && (page === undefined || m.page === page))
    .map((m) => m.id);
}

export function resolveFile(id: string, path: string): string | null {
  if (!readMeta(id)) return null;
  const p = safePath(path);
  return fileExists(id, p) ? join(filesDir(id), p) : null;
}

export function readFile(id: string, path: string): Uint8Array<ArrayBuffer> | null {
  if (!readMeta(id)) return null;
  const p = safePath(path);
  if (!fileExists(id, p)) return null;
  try {
    return new Uint8Array(readFileSync(join(filesDir(id), p)));
  } catch {
    return null;
  }
}

export function writeFile(id: string, path: string, data: string | Uint8Array): void {
  const meta = requireMeta(id);
  const p = safePath(path);
  putFile(id, p, toBytes(data));
  meta.updated = new Date().toISOString();
  writeMeta(meta);
  emit(id, "files", [p]);
}

export function deleteFile(id: string, path: string): void {
  const meta = requireMeta(id);
  const p = safePath(path);
  if (!fileExists(id, p)) throw new NotFoundError(`file does not exist: ${p}`);
  const root = filesDir(id);
  unlinkSync(join(root, p));
  let dir = dirname(join(root, p));
  while (dir.startsWith(root + sep)) {
    try {
      if (readdirSync(dir).length > 0) break;
      rmdirSync(dir);
    } catch {
      break;
    }
    dir = dirname(dir);
  }
  if (meta.shown === p) meta.shown = null;
  if (meta.open === p) meta.open = null;
  meta.updated = new Date().toISOString();
  writeMeta(meta);
  emit(id, "files", [p]);
}
