import { config } from "./config.ts";

export type ManifestInput = { id: string; name: string; open: string | null; shown: string | null; files: { path: string }[] };

export function absUrl(id: string): string {
  return `http://${config.host}:${config.port}/abs/${id}`;
}

export function iframeUrl(id: string): string {
  return `http://${config.host}:${config.port}/view/${id}/`;
}

export function isManifestPath(path: string): boolean {
  const first = path.split("/")[0]!.toLowerCase();
  return first === "manifest.json";
}

export function zipPaths(files: { path: string }[]): string[] {
  return files.map((f) => f.path).filter((p) => !isManifestPath(p));
}

export function manifestOf(a: ManifestInput) {
  const paths = zipPaths(a.files);
  const open = a.open || a.shown || paths.find((p) => p.endsWith(".human")) || paths[0] || "manifest.json";
  return { version: "0.0.1", name: a.name, open, iframe: iframeUrl(a.id) };
}

export function manifestText(a: ManifestInput): string {
  return JSON.stringify(manifestOf(a), null, 2) + "\n";
}
