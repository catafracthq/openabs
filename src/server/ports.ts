import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { config } from "./config.ts";

let ports: Record<string, number> = {};
let loaded = false;

function file(): string {
  return join(config.dataDir, "ports.json");
}

function save(): void {
  const path = file();
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + ".tmp";
  writeFileSync(tmp, JSON.stringify(ports, null, 2) + "\n");
  renameSync(tmp, path);
}

export function loadPorts(): Record<string, number> {
  ports = {};
  const path = file();
  if (existsSync(path)) {
    try {
      const data = JSON.parse(readFileSync(path, "utf8"));
      if (data && typeof data === "object") {
        for (const [id, port] of Object.entries(data)) {
          if (typeof port === "number" && Number.isInteger(port) && port > 0 && port < 65536) ports[id] = port;
        }
      }
    } catch {
      ports = {};
    }
  }
  loaded = true;
  return { ...ports };
}

function ensure(): void {
  if (!loaded) loadPorts();
}

export function listPorts(): Record<string, number> {
  ensure();
  return { ...ports };
}

export function savedPort(id: string): number | null {
  ensure();
  return ports[id] ?? null;
}

export function canBind(port: number): boolean {
  try {
    const s = Bun.listen({ hostname: "0.0.0.0", port, socket: { data() {} } });
    s.stop(true);
    return true;
  } catch {
    return false;
  }
}

export function assignPort(id: string, avoid: number[] = []): number {
  ensure();
  const existing = ports[id];
  if (existing !== undefined && !avoid.includes(existing)) return existing;
  const used = new Set(Object.values(ports));
  for (const p of avoid) used.add(p);
  for (let port = config.firstAbsPort; port < 65536; port++) {
    if (used.has(port)) continue;
    if (!canBind(port)) continue;
    ports[id] = port;
    save();
    return port;
  }
  throw new Error("no free port for the abstraction");
}

export function releasePort(id: string): void {
  ensure();
  if (!(id in ports)) return;
  delete ports[id];
  save();
}
