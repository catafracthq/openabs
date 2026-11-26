import { createHash } from "node:crypto";
import { closeSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import type { FileEntry } from "./store.ts";

const ZERO = new Uint8Array([0]);
const CHUNK = 1 << 20;

function feedFile(h: ReturnType<typeof createHash>, full: string): void {
  let fd: number;
  try {
    fd = openSync(full, "r");
  } catch {
    return;
  }
  try {
    const buf = Buffer.allocUnsafe(CHUNK);
    for (;;) {
      const n = readSync(fd, buf, 0, CHUNK, null);
      if (n <= 0) break;
      h.update(buf.subarray(0, n));
    }
  } catch {
  } finally {
    closeSync(fd);
  }
}

export function filesDigest(dir: string, files: FileEntry[]): string {
  const h = createHash("sha256");
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const f of sorted) {
    h.update(Buffer.from(f.path, "utf8"));
    h.update(ZERO);
    feedFile(h, join(dir, f.path));
    h.update(ZERO);
  }
  return h.digest("hex");
}

export function combineHash(digest: string, manifest: string): string {
  return createHash("sha256").update(digest).update(ZERO).update(Buffer.from(manifest, "utf8")).digest("hex").slice(0, 16);
}

export function hashFiles(dir: string, files: FileEntry[], manifest = ""): string {
  return combineHash(filesDigest(dir, files), manifest);
}
