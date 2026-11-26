import { existsSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { Server } from "bun";
import { handleApi } from "./api.ts";
import { config } from "./config.ts";
import { initEvents } from "./events.ts";
import { handleProvider } from "./provider.ts";
import { initRunner, shutdown } from "./runner.ts";
import { handleView } from "./view.ts";

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function noWeb(): Response {
  return new Response(
    `openabs is running, but the canvas is not built.\nRun "bun run build:web", then reload this page.\n\nThe API is at /api/abstractions.\n`,
    { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
}

function serveStatic(req: Request, url: URL): Response {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed\n", { status: 405 });
  const root = config.webDir;
  const index = join(root, "index.html");
  if (!existsSync(index)) return noWeb();
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    pathname = "/";
  }
  const target = resolve(root, "." + pathname);
  const inside = target === root || target.startsWith(root + sep);
  const file = inside && isFile(target) ? target : index;
  const cache = file === index ? "no-cache" : pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
  return new Response(Bun.file(file), { headers: { "Cache-Control": cache } });
}

function handle(req: Request, server: Server<unknown>): Response | Promise<Response> {
  const url = new URL(req.url);
  const p = url.pathname;
  try {
    if (p === "/abs" || p.startsWith("/abs/")) return handleProvider(req, url);
    if (p === "/view" || p.startsWith("/view/")) return handleView(req, url);
    if (p === "/api" || p.startsWith("/api/")) return handleApi(req, url, server);
    return serveStatic(req, url);
  } catch (e) {
    console.error("openabs: request failed:", e);
    return new Response("internal error\n", { status: 500 });
  }
}

const server = Bun.serve({
  hostname: "0.0.0.0",
  port: config.port,
  idleTimeout: 120,
  maxRequestBodySize: 1024 * 1024 * 1024,
  fetch: handle,
});

initEvents();
console.log(`openabs on http://${config.host}:${config.port}/`);

try {
  await initRunner();
} catch (e) {
  console.error("openabs: the runner did not start:", e);
}

let stopping = false;
async function exit(): Promise<void> {
  if (stopping) return;
  stopping = true;
  try {
    await shutdown();
  } catch (e) {
    console.error("openabs: shutdown failed:", e);
  }
  server.stop(true);
  process.exit(0);
}

process.on("SIGINT", () => void exit());
process.on("SIGTERM", () => void exit());
