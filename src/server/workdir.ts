import { randomBytes } from "node:crypto";
import { copyFileSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { config } from "./config.ts";
import * as store from "./store.ts";

export function runsDir(): string {
  return join(config.dataDir, "runs");
}

export function runDir(id: string): string {
  return join(runsDir(), id);
}

function snapshotPath(id: string): string {
  return join(runsDir(), `${id}.files.json`);
}

function lstatOrNull(p: string) {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

function realDir(root: string, rel: string, create: boolean): string | null {
  let dir = root;
  if (!rel) return dir;
  for (const part of rel.split("/")) {
    dir = join(dir, part);
    const st = lstatOrNull(dir);
    if (st && st.isDirectory() && !st.isSymbolicLink()) continue;
    if (!create) return null;
    if (st) rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir);
  }
  return dir;
}

function readSnapshot(id: string): string[] {
  try {
    const data = JSON.parse(readFileSync(snapshotPath(id), "utf8"));
    return Array.isArray(data) ? data.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

function parentOf(rel: string): string {
  const i = rel.lastIndexOf("/");
  return i < 0 ? "" : rel.slice(0, i);
}

function baseOf(rel: string): string {
  return rel.slice(rel.lastIndexOf("/") + 1);
}

export function syncRunDir(id: string, files: store.FileEntry[]): string {
  const root = runDir(id);
  mkdirSync(root, { recursive: true });
  const rootStat = lstatSync(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error(`the run folder is not a folder: ${root}`);
  const now = new Set(files.map((f) => f.path));
  for (const old of readSnapshot(id)) {
    if (now.has(old)) continue;
    let safe: string;
    try {
      safe = store.safePath(old);
    } catch {
      continue;
    }
    const dir = realDir(root, parentOf(safe), false);
    if (!dir) continue;
    const full = join(dir, baseOf(safe));
    const st = lstatOrNull(full);
    if (st && !st.isDirectory()) rmSync(full, { force: true });
  }
  for (const f of files) {
    const src = store.resolveFile(id, f.path);
    if (!src) continue;
    const dir = realDir(root, parentOf(f.path), true)!;
    const dst = join(dir, baseOf(f.path));
    const sst = statSync(src);
    const dst0 = lstatOrNull(dst);
    if (dst0 && dst0.isFile() && dst0.size === sst.size && Math.floor(dst0.mtimeMs) === Math.floor(sst.mtimeMs)) continue;
    if (dst0 && dst0.isDirectory() && !dst0.isSymbolicLink()) rmSync(dst, { recursive: true, force: true });
    const tmp = join(dirname(dst), `.openabs-${randomBytes(6).toString("hex")}`);
    copyFileSync(src, tmp);
    utimesSync(tmp, sst.atime, sst.mtime);
    renameSync(tmp, dst);
  }
  writeFileSync(snapshotPath(id), JSON.stringify([...now]) + "\n");
  return root;
}

export function removeRunDir(id: string): boolean {
  try {
    rmSync(snapshotPath(id), { force: true });
  } catch {}
  try {
    rmSync(runDir(id), { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}
