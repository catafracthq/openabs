import type { Server } from "bun";
import * as projects from "./projects.ts";
import * as runner from "./runner.ts";
import type { RunStatus } from "./runner.ts";
import * as store from "./store.ts";

type Event =
  | { type: "changed"; id: string }
  | { type: "deleted"; id: string }
  | { type: "project"; id: string }
  | { type: "status"; id: string; status: RunStatus; port?: number | null; error?: string };

type StatusValue = RunStatus | { status: RunStatus; port?: number | null; error?: string };

const encoder = new TextEncoder();
const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
let started = false;

function send(controller: ReadableStreamDefaultController<Uint8Array>, text: string): boolean {
  try {
    controller.enqueue(encoder.encode(text));
    return true;
  } catch {
    clients.delete(controller);
    return false;
  }
}

export function broadcast(event: Event): void {
  const text = `data: ${JSON.stringify(event)}\n\n`;
  for (const c of [...clients]) send(c, text);
}

export function initEvents(): void {
  if (started) return;
  started = true;
  store.onChange((id, kind) => {
    broadcast(kind === "deleted" ? { type: "deleted", id } : { type: "changed", id });
  });
  projects.onProjectChange((id) => broadcast({ type: "project", id }));
  runner.onStatus((id: string, s: StatusValue) => {
    if (typeof s === "string") {
      broadcast({ type: "status", id, status: s });
    } else {
      const e: Event = { type: "status", id, status: s.status, port: s.port ?? null };
      if (s.error) e.error = s.error;
      broadcast(e);
    }
  });
  setInterval(() => {
    for (const c of [...clients]) send(c, `: ping\n\n`);
  }, 15000);
}

export function handleEvents(req: Request, server?: Server<unknown>): Response {
  initEvents();
  server?.timeout(req, 0);
  let self: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      self = controller;
      clients.add(controller);
      send(controller, `retry: 2000\n: connected\n\n`);
    },
    cancel() {
      if (self) clients.delete(self);
    },
  });
  req.signal.addEventListener("abort", () => {
    if (!self) return;
    clients.delete(self);
    try {
      self.close();
    } catch {}
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
