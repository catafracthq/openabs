import type { Server, ServerWebSocket } from "bun";
import { withBridge } from "./bridge.ts";

export type ProxyHooks = {
  backend(id: string): number | null;
  status(id: string): { status: string; error?: string };
  manual(id: string): boolean;
  start(id: string): void;
  touch(id: string): void;
  busy(id: string, delta: number): void;
  logs(id: string, tail?: number): Promise<string>;
};

export type ProxyListener = { id: string; port: number; close(): void };

type WsData = {
  id: string;
  backend: WebSocket;
  client: ServerWebSocket<WsData> | null;
  queue: (string | ArrayBuffer)[];
  closed: { code: number; reason: string } | null;
  counted: boolean;
};

const HOP = [
  "connection",
  "keep-alive",
  "proxy-connection",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

export const RETRY_PATH = "/__openabs/retry";

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

function pageHeaders(): Headers {
  return new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "frame-ancestors *",
  });
}

const STYLE =
  "html,body{margin:0;min-height:100%;background:#111;color:#bbb;font:14px system-ui,sans-serif}" +
  ".c{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;gap:12px;padding:16px;box-sizing:border-box}" +
  "pre{background:#000;color:#ddd;padding:12px;border-radius:6px;max-width:100%;max-height:60vh;overflow:auto;white-space:pre-wrap;word-break:break-word;font:12px ui-monospace,monospace;box-sizing:border-box;width:100%}" +
  "a{color:#7aa2ff}.e{color:#ff8080}";

export function startingPage(): Response {
  const html =
    '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="1"><title>starting</title>' +
    `<style>${STYLE}</style></head><body><div class="c"><div>starting</div></div></body></html>`;
  return new Response(html, { status: 503, headers: pageHeaders() });
}

export function failedPage(error: string, logs: string): Response {
  const html =
    '<!doctype html><html><head><meta charset="utf-8"><title>failed</title>' +
    `<style>${STYLE}</style></head><body><div class="c">` +
    `<div class="e">run failed: ${escapeHtml(error || "unknown error")}</div>` +
    (logs.trim() ? `<pre>${escapeHtml(logs)}</pre>` : "") +
    `<a href="${RETRY_PATH}">run again</a>` +
    "</div></body></html>";
  return new Response(html, { status: 503, headers: pageHeaders() });
}

export function stoppedPage(): Response {
  const html =
    '<!doctype html><html><head><meta charset="utf-8"><title>stopped</title>' +
    `<style>${STYLE}</style></head><body><div class="c"><div>The run is stopped.</div>` +
    `<a href="${RETRY_PATH}">start</a></div></body></html>`;
  return new Response(html, { status: 503, headers: pageHeaders() });
}

function isNavigation(req: Request): boolean {
  if ((req.headers.get("upgrade") ?? "").toLowerCase() === "websocket") return false;
  if (req.method !== "GET") return false;
  const dest = req.headers.get("sec-fetch-dest");
  if (dest) return dest === "document" || dest === "iframe" || dest === "frame";
  const mode = req.headers.get("sec-fetch-mode");
  if (mode) return mode === "navigate";
  return true;
}

function tracked(body: ReadableStream<Uint8Array>, signal: AbortSignal, done: () => void): ReadableStream<Uint8Array> {
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    done();
  };
  signal.addEventListener("abort", finish);
  const reader = body.getReader();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const r = await reader.read();
        if (r.done) {
          finish();
          controller.close();
        } else {
          controller.enqueue(r.value);
        }
      } catch (err) {
        finish();
        controller.error(err);
      }
    },
    cancel(reason) {
      finish();
      return reader.cancel(reason);
    },
  });
}

export function frameableHeaders(src: Headers): Headers {
  const out = new Headers();
  src.forEach((value, key) => {
    const k = key.toLowerCase();
    if (HOP.includes(k)) return;
    if (k === "x-frame-options") return;
    if (k === "content-security-policy") return;
    out.append(key, value);
  });
  const csp = src.get("content-security-policy");
  const kept = (csp ?? "")
    .split(/[;,]/)
    .map((d) => d.trim())
    .filter((d) => d && !/^frame-ancestors(\s|$)/i.test(d));
  kept.push("frame-ancestors *");
  out.set("Content-Security-Policy", kept.join("; "));
  return out;
}

function rewriteLocation(headers: Headers): void {
  const loc = headers.get("location");
  if (!loc) return;
  const m = loc.match(/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:\d+)?(\/.*)?$/i);
  if (!m) return;
  headers.set("location", m[3] || "/");
}

function upstreamHeaders(req: Request, server: Server<WsData>): Headers {
  const headers = new Headers();
  req.headers.forEach((value, key) => {
    const k = key.toLowerCase();
    if (HOP.includes(k) || k === "host") return;
    if (k.startsWith("sec-websocket-")) return;
    headers.append(key, value);
  });
  const host = req.headers.get("host");
  headers.set("host", "localhost");
  if (req.headers.has("origin")) headers.set("origin", "http://localhost");
  if (host) headers.set("x-forwarded-host", host);
  headers.set("x-forwarded-proto", "http");
  const ip = server.requestIP(req);
  if (ip) headers.set("x-forwarded-for", ip.address);
  return headers;
}

async function forwardHttp(
  id: string,
  req: Request,
  server: Server<WsData>,
  backendPort: number,
  hooks: ProxyHooks,
): Promise<Response | null> {
  const url = new URL(req.url);
  const target = `http://127.0.0.1:${backendPort}${url.pathname}${url.search}`;
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const page = isNavigation(req);
  const upstream = upstreamHeaders(req, server);
  if (page) upstream.set("accept-encoding", "identity");
  let res: Response;
  try {
    res = await fetch(target, {
      method: req.method,
      headers: upstream,
      body: hasBody ? req.body : undefined,
      redirect: "manual",
      decompress: false,
    } as RequestInit);
  } catch {
    return null;
  }
  const headers = frameableHeaders(res.headers);
  rewriteLocation(headers);
  const noBody = req.method === "HEAD" || res.status === 204 || res.status === 304 || !res.body;
  const html = (res.headers.get("content-type") ?? "").toLowerCase().startsWith("text/html");
  const encoded = (res.headers.get("content-encoding") ?? "identity").toLowerCase() !== "identity";
  if (page && html && !encoded && !noBody) {
    hooks.busy(id, 1);
    let text: string;
    try {
      text = await res.text();
    } catch {
      return null;
    } finally {
      hooks.busy(id, -1);
    }
    headers.delete("content-length");
    headers.delete("content-encoding");
    return new Response(withBridge(text), { status: res.status, statusText: res.statusText, headers });
  }
  let body: ReadableStream<Uint8Array> | null = null;
  if (!noBody && res.body) {
    hooks.busy(id, 1);
    body = tracked(res.body, req.signal, () => hooks.busy(id, -1));
  }
  return new Response(body, { status: res.status, statusText: res.statusText, headers });
}

function safeCode(code: number): number {
  return code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
}

async function forwardWs(
  id: string,
  req: Request,
  server: Server<WsData>,
  backendPort: number,
  hooks: ProxyHooks,
): Promise<Response | undefined> {
  const url = new URL(req.url);
  const target = `ws://127.0.0.1:${backendPort}${url.pathname}${url.search}`;
  const protocols = (req.headers.get("sec-websocket-protocol") ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const headers: Record<string, string> = {};
  upstreamHeaders(req, server).forEach((value, key) => {
    headers[key] = value;
  });
  const data: WsData = { id, backend: null as unknown as WebSocket, client: null, queue: [], closed: null, counted: false };
  const opened = await new Promise<WebSocket | null>((resolve) => {
    let backend: WebSocket;
    try {
      backend = new WebSocket(target, { protocols, headers } as unknown as string[]);
    } catch {
      resolve(null);
      return;
    }
    backend.binaryType = "arraybuffer";
    const timer = setTimeout(() => {
      try {
        backend.close();
      } catch {}
      resolve(null);
    }, 10000);
    backend.onopen = () => {
      clearTimeout(timer);
      resolve(backend);
    };
    backend.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    backend.onmessage = (e: MessageEvent) => {
      hooks.touch(id);
      const msg = e.data as string | ArrayBuffer;
      if (data.client) data.client.send(msg);
      else data.queue.push(msg);
    };
    backend.onclose = (e: CloseEvent) => {
      data.closed = { code: e.code, reason: e.reason };
      if (data.client) data.client.close(safeCode(e.code), e.reason);
    };
  });
  if (!opened) return new Response("websocket backend unavailable", { status: 502 });
  data.backend = opened;
  const upgradeHeaders = opened.protocol ? { "Sec-WebSocket-Protocol": opened.protocol } : undefined;
  if (server.upgrade(req, { data, headers: upgradeHeaders })) return undefined;
  opened.close();
  return new Response("websocket upgrade failed", { status: 400 });
}

export function openProxy(id: string, port: number, hooks: ProxyHooks): ProxyListener {
  const server = Bun.serve<WsData>({
    hostname: "0.0.0.0",
    port,
    idleTimeout: 0,
    async fetch(req, srv) {
      hooks.touch(id);
      const url = new URL(req.url);
      if (url.pathname === RETRY_PATH) {
        hooks.start(id);
        return new Response(null, { status: 302, headers: { Location: "/", "Cache-Control": "no-store" } });
      }
      const st = hooks.status(id);
      const backendPort = hooks.backend(id);
      if (st.status !== "running" || backendPort === null) {
        if (st.status === "failed") {
          let logs = "";
          try {
            logs = await hooks.logs(id, 60);
          } catch {}
          return failedPage(st.error ?? "", logs);
        }
        if (st.status === "stopped" && hooks.manual(id)) return stoppedPage();
        if (st.status === "stopped" && !isNavigation(req)) return startingPage();
        hooks.start(id);
        return startingPage();
      }
      if ((req.headers.get("upgrade") ?? "").toLowerCase() === "websocket") {
        return forwardWs(id, req, srv, backendPort, hooks);
      }
      const res = await forwardHttp(id, req, srv, backendPort, hooks);
      return res ?? startingPage();
    },
    websocket: {
      open(ws) {
        ws.data.client = ws;
        ws.data.counted = true;
        hooks.busy(ws.data.id, 1);
        for (const msg of ws.data.queue) ws.send(msg);
        ws.data.queue = [];
        if (ws.data.closed) ws.close(safeCode(ws.data.closed.code), ws.data.closed.reason);
      },
      message(ws, msg) {
        hooks.touch(ws.data.id);
        if (ws.data.backend.readyState === WebSocket.OPEN) ws.data.backend.send(msg);
      },
      close(ws, code, reason) {
        if (ws.data.counted) {
          ws.data.counted = false;
          hooks.busy(ws.data.id, -1);
        }
        try {
          ws.data.backend.close(safeCode(code), reason);
        } catch {
          try {
            ws.data.backend.close();
          } catch {}
        }
      },
    },
  });
  return {
    id,
    port,
    close() {
      server.stop(true);
    },
  };
}
