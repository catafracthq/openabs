import { homedir } from "node:os";
import { join, resolve } from "node:path";

function tailnetName(): string | null {
  try {
    const r = Bun.spawnSync(["tailscale", "status", "--json"], { stdout: "pipe", stderr: "ignore", timeout: 5000 });
    if (r.exitCode !== 0) return null;
    const data = JSON.parse(r.stdout.toString());
    const name = data?.Self?.DNSName;
    if (typeof name !== "string") return null;
    const clean = name.replace(/\.+$/, "");
    return clean || null;
  } catch {
    return null;
  }
}

const env = process.env;
const tailnet = tailnetName();

export const config = {
  port: Number(env.OPENABS_PORT) || 4100,
  dataDir: resolve(env.OPENABS_DATA || join(homedir(), ".openabs")),
  host: env.OPENABS_HOST || tailnet?.split(".")[0] || "localhost",
  aliases: tailnet ? [tailnet] : [],
  idleMinutes: Number(env.OPENABS_IDLE_MINUTES) || 10,
  firstAbsPort: 41000,
  runtimeImage: "openabs-runtime",
  runtimeDir: resolve(import.meta.dir, "../runtime"),
  webDir: resolve(import.meta.dir, "../../dist/web"),
};
