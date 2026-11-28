import { BRIDGE_TAG, withBridge } from "./bridge.ts";
import { config } from "./config.ts";
import * as runner from "./runner.ts";
import * as store from "./store.ts";
import type { Abstraction } from "./store.ts";

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  cjs: "text/javascript; charset=utf-8",
  jsx: "text/plain; charset=utf-8",
  ts: "text/plain; charset=utf-8",
  tsx: "text/plain; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  human: "text/plain; charset=utf-8",
  py: "text/plain; charset=utf-8",
  sh: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
  xml: "application/xml; charset=utf-8",
  yaml: "text/yaml; charset=utf-8",
  yml: "text/yaml; charset=utf-8",
  toml: "text/plain; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  ogv: "video/ogg",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  flac: "audio/flac",
  opus: "audio/opus",
  pdf: "application/pdf",
  wasm: "application/wasm",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  zip: "application/zip",
};

const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "svg"]);
const VIDEO = new Set(["mp4", "m4v", "webm", "ogv", "mov"]);
const AUDIO = new Set(["mp3", "wav", "ogg", "oga", "m4a", "aac", "flac", "opus"]);
const TEXT = new Set([
  "txt", "md", "human", "json", "js", "mjs", "cjs", "jsx", "ts", "tsx", "py", "css", "csv", "tsv", "sh", "xml",
  "yaml", "yml", "toml", "map", "ini", "cfg", "conf", "env", "gitignore", "dockerignore", "lock", "sql", "rs",
  "go", "java", "c", "h", "cpp", "hpp", "rb", "php", "swift", "kt", "lua", "r", "log",
]);
const MAX_TEXT = 512 * 1024;

export function extOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : "";
}

export function contentType(path: string, data?: Uint8Array): string {
  const t = TYPES[extOf(path)];
  if (t) return t;
  if (data && looksText(data)) return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

function looksText(data: Uint8Array): boolean {
  const head = data.subarray(0, 8192);
  if (head.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, 65536), { stream: true });
    return true;
  } catch {
    return false;
  }
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

const RUN_SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-pointer-lock allow-presentation";
const FILE_SANDBOX = "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads";
const ACTIVE = new Set(["html", "htm", "xhtml", "svg", "xml"]);

const FRAME_HEADERS = {
  "Content-Security-Policy": "frame-ancestors *",
  "Cache-Control": "no-cache",
};

const STYLE = `
:root{color-scheme:light dark;--bg:#fafafa;--fg:#1b1b1f;--muted:#6b6b76;--line:#e3e3e8;--card:#ffffff;--code:#f3f3f6;--accent:#3b6cf6}
@media (prefers-color-scheme:dark){:root{--bg:#141417;--fg:#e8e8ec;--muted:#9a9aa6;--line:#2a2a31;--card:#1c1c21;--code:#1a1a1f;--accent:#7c9bff}}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:var(--accent)}
main{padding:16px;display:flex;flex-direction:column;gap:20px}
section h2{margin:0 0 6px;font:600 12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--muted);word-break:break-all}
pre{margin:0;padding:12px 14px;background:var(--code);border:1px solid var(--line);border-radius:8px;overflow:auto;font:12.5px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word;tab-size:4}
img,video{max-width:100%;border-radius:8px;display:block}
audio{width:100%}
iframe.embed{width:100%;height:70vh;border:1px solid var(--line);border-radius:8px;background:#fff}
.note{color:var(--muted);font-size:12px;margin-top:6px}
.file{display:inline-flex;gap:8px;align-items:center;padding:10px 14px;border:1px solid var(--line);border-radius:8px;background:var(--card);text-decoration:none}
.empty{height:100%;display:flex;align-items:center;justify-content:center;color:var(--muted);text-align:center;padding:24px}
body.single main{height:100%;padding:0}
body.single pre{border:0;border-radius:0;min-height:100%}
body.single iframe.embed{height:100%;border:0;border-radius:0}
body.single .media{height:100%;display:flex;align-items:center;justify-content:center;padding:16px}
body.single .media img,body.single .media video{max-height:100%;object-fit:contain}
body.single .center{height:100%;display:flex;align-items:center;justify-content:center;padding:16px}
body.run{overflow:hidden}
iframe.run{position:fixed;inset:0;width:100%;height:100%;border:0;display:block;background:#fff}
`;

const READY = `<script>(function(){function r(){if(window.parent!==window)window.parent.postMessage({"human":"ready"},"*")}if(document.readyState==="complete")r();else window.addEventListener("load",r)})();</script>`;

function page(title: string, bodyClass: string, body: string, head = ""): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><base target="_self">${BRIDGE_TAG}${head}<style>${STYLE}</style></head>
<body class="${bodyClass}">${body}${READY}</body></html>`;
}

function htmlResponse(html: string, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", ...FRAME_HEADERS, ...extra },
  });
}

function renderFile(a: Abstraction, path: string, single: boolean): string {
  const src = `files/${encodePath(path)}`;
  const ext = extOf(path);
  const name = esc(path);
  if (IMAGE.has(ext)) return `<div class="media"><img src="${src}" alt="${name}"></div>`;
  if (VIDEO.has(ext)) return `<div class="media"><video src="${src}" controls playsinline></video></div>`;
  if (AUDIO.has(ext)) return `<div class="${single ? "center" : ""}"><audio src="${src}" controls></audio></div>`;
  if (ext === "pdf") return `<iframe class="embed" src="${src}" title="${name}"></iframe>`;
  if (ext === "html" || ext === "htm") {
    return `<iframe class="embed" src="${src}" title="${name}" sandbox="${FILE_SANDBOX}"></iframe>`;
  }
  const data = store.readFile(a.id, path);
  if (!data) return `<p class="note">This file is not available.</p>`;
  if (TEXT.has(ext) || looksText(data)) {
    const cut = data.byteLength > MAX_TEXT;
    const text = new TextDecoder("utf-8").decode(cut ? data.subarray(0, MAX_TEXT) : data);
    const more = cut
      ? `<p class="note">Only the first ${MAX_TEXT / 1024} KB show here. <a href="${src}" target="_blank" rel="noopener">Open the full file</a>.</p>`
      : "";
    return `<pre>${esc(text)}</pre>${more}`;
  }
  const link = `<a class="file" href="${src}" download="${esc(path.slice(path.lastIndexOf("/") + 1))}">Download ${name} (${formatSize(data.byteLength)})</a>`;
  return single ? `<div class="center">${link}</div>` : link;
}

function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function requestHostname(req: Request): string {
  const h = req.headers.get("host");
  if (!h) return config.host;
  try {
    return new URL(`http://${h}`).hostname || config.host;
  } catch {
    return config.host;
  }
}

function runPage(req: Request, a: Abstraction): Response {
  runner.start(a.id).catch((e) => console.error(`openabs: run ${a.id} failed to start:`, e));
  runner.touch(a.id);
  const port = runner.portOf(a.id);
  if (!port) {
    return htmlResponse(
      page(a.name, "single", `<div class="empty">Starting ${esc(a.name)}...</div>`, `<meta http-equiv="refresh" content="1">`),
    );
  }
  const src = `http://${requestHostname(req)}:${port}/`;
  return htmlResponse(
    page(
      a.name,
      "run",
      `<iframe class="run" src="${esc(src)}" title="${esc(a.name)}" sandbox="${RUN_SANDBOX}" allow="clipboard-read; clipboard-write; fullscreen; autoplay; camera; microphone; geolocation"></iframe>`,
    ),
  );
}

function viewPage(req: Request, a: Abstraction): Response {
  if (a.hasRun) return runPage(req, a);
  if (a.shown && a.files.some((f) => f.path === a.shown)) {
    return htmlResponse(page(a.name, "single", `<main>${renderFile(a, a.shown, true)}</main>`));
  }
  if (a.files.length === 0) {
    return htmlResponse(page(a.name, "single", `<div class="empty">${esc(a.name)} has no files yet.</div>`));
  }
  const parts = a.files.map((f) => `<section><h2>${esc(f.path)}</h2>${renderFile(a, f.path, false)}</section>`);
  return htmlResponse(page(a.name, "all", `<main>${parts.join("")}</main>`));
}

function rawFile(req: Request, id: string, rawPath: string): Response {
  let path: string;
  try {
    path = store.safePath(rawPath.split("/").map(decodeURIComponent).join("/"));
  } catch {
    return new Response("bad path\n", { status: 400, headers: FRAME_HEADERS });
  }
  const stored = store.readFile(id, path);
  if (!stored) return new Response("not found\n", { status: 404, headers: FRAME_HEADERS });
  const ext = extOf(path);
  const data = ext === "html" || ext === "htm" ? new TextEncoder().encode(withBridge(new TextDecoder("utf-8").decode(stored))) : stored;
  const headers: Record<string, string> = {
    "Content-Type": contentType(path, data),
    "Content-Length": String(data.byteLength),
    ...FRAME_HEADERS,
    "Access-Control-Allow-Origin": "*",
    "X-Content-Type-Options": "nosniff",
  };
  if (ACTIVE.has(ext)) headers["Content-Security-Policy"] = `sandbox ${FILE_SANDBOX}; frame-ancestors *`;
  if (req.method === "HEAD") return new Response(null, { headers });
  return new Response(data, { headers });
}

export function handleView(req: Request, url: URL): Response {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("method not allowed\n", { status: 405, headers: { Allow: "GET, HEAD", ...FRAME_HEADERS } });
  }
  const m = url.pathname.match(/^\/view\/([^/]+)(\/.*)?$/);
  if (!m) return new Response("not found\n", { status: 404, headers: FRAME_HEADERS });
  const id = m[1]!;
  const rest = m[2] ?? "";
  if (rest === "") {
    return new Response(null, { status: 301, headers: { Location: `/view/${id}/${url.search}`, ...FRAME_HEADERS } });
  }
  if (rest.startsWith("/files/")) return rawFile(req, id, rest.slice("/files/".length));
  if (rest !== "/") return new Response("not found\n", { status: 404, headers: FRAME_HEADERS });
  const a = store.get(id);
  if (!a) {
    return htmlResponse(page("not found", "single", `<div class="empty">This abstraction does not exist.</div>`), 404);
  }
  return viewPage(req, a);
}
