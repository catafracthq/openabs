import net from "node:net";
import fs from "node:fs";

const LISTEN_PORT = 7999;
let chosen = null;

function decodeV4(hex) {
  const n = parseInt(hex, 16);
  return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255].join(".");
}

function decodeV6(hex) {
  const bytes = [];
  for (let w = 0; w < 4; w++) {
    const word = hex.slice(w * 8, w * 8 + 8);
    for (let b = 3; b >= 0; b--) bytes.push(parseInt(word.slice(b * 2, b * 2 + 2), 16));
  }
  const groups = [];
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i] << 8) | bytes[i + 1]).toString(16));
  return groups.join(":");
}

function readTable(file, v6) {
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split("\n").slice(1)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4 || parts[3] !== "0A") continue;
    const [addrHex, portHex] = parts[1].split(":");
    const port = parseInt(portHex, 16);
    if (!port || port === LISTEN_PORT) continue;
    out.push({ port, v6, addr: v6 ? decodeV6(addrHex) : decodeV4(addrHex) });
  }
  return out;
}

function isWildcard(addr) {
  return addr === "0.0.0.0" || /^0(:0){7}$/.test(addr);
}

function isLoopback(addr) {
  return addr.startsWith("127.") || /^0(:0){6}:1$/.test(addr);
}

function target(entry) {
  if (entry.v6) {
    if (isWildcard(entry.addr) || isLoopback(entry.addr)) return "::1";
    if (/^0(:0){4}:ffff:/.test(entry.addr)) {
      const g = entry.addr.split(":");
      const hi = parseInt(g[6], 16);
      const lo = parseInt(g[7], 16);
      return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
    }
    return entry.addr;
  }
  if (isWildcard(entry.addr) || isLoopback(entry.addr)) return "127.0.0.1";
  return entry.addr;
}

function listening() {
  return [...readTable("/proc/net/tcp", false), ...readTable("/proc/net/tcp6", true)];
}

const PREFERRED = Number(process.env.PORT) || 0;

function probeHttp(entry) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: target(entry), port: entry.port });
    let text = "";
    const done = (ok) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), 400);
    socket.once("connect", () => socket.write("HEAD / HTTP/1.0\r\nHost: localhost\r\n\r\n"));
    socket.on("data", (chunk) => {
      text += chunk.toString("latin1");
      if (text.length >= 5) done(text.startsWith("HTTP/"));
    });
    socket.on("error", () => done(false));
    socket.on("close", () => done(text.startsWith("HTTP/")));
  });
}

async function choosePort(all) {
  const ports = [...new Set(all.map((e) => e.port))].sort((a, b) => a - b);
  if (ports.length === 1) return ports[0];
  if (PREFERRED && ports.includes(PREFERRED)) return PREFERRED;
  for (const port of ports) {
    const entry = all.find((e) => e.port === port);
    if (await probeHttp(entry)) return port;
  }
  return ports[0];
}

async function candidates() {
  const all = listening();
  if (all.length === 0) {
    chosen = null;
    return [];
  }
  if (chosen === null || !all.some((e) => e.port === chosen)) {
    chosen = await choosePort(all);
  }
  const port = chosen;
  const mine = all.filter((e) => e.port === port);
  mine.sort((a, b) => Number(a.v6) - Number(b.v6));
  const hosts = [];
  for (const e of mine) {
    const h = target(e);
    if (!hosts.includes(h)) hosts.push(h);
  }
  return hosts.map((host) => ({ host, port }));
}

const STARTING_BODY =
  '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="refresh" content="1"><title>starting</title>' +
  '<style>html,body{margin:0;height:100%;background:#111;color:#aaa;font:14px system-ui,sans-serif;display:flex;align-items:center;justify-content:center}</style>' +
  "</head><body><div>starting</div></body></html>";

function answerStarting(socket) {
  const body = Buffer.from(STARTING_BODY, "utf8");
  const head =
    "HTTP/1.1 503 Service Unavailable\r\n" +
    "Content-Type: text/html; charset=utf-8\r\n" +
    "Cache-Control: no-store\r\n" +
    "Retry-After: 1\r\n" +
    `Content-Length: ${body.length}\r\n` +
    "Connection: close\r\n\r\n";
  socket.end(Buffer.concat([Buffer.from(head, "latin1"), body]));
}

function connect(client, list, index) {
  if (index >= list.length) {
    answerStarting(client);
    return;
  }
  const { host, port } = list[index];
  const upstream = net.connect({ host, port });
  let connected = false;
  upstream.once("connect", () => {
    connected = true;
    client.pipe(upstream);
    upstream.pipe(client);
  });
  upstream.on("error", () => {
    if (!connected) {
      upstream.destroy();
      connect(client, list, index + 1);
      return;
    }
    client.destroy();
  });
  upstream.on("close", () => {
    if (connected) client.destroy();
  });
  client.on("close", () => upstream.destroy());
}

let choosing = null;

function pick() {
  if (!choosing) {
    choosing = candidates().finally(() => {
      choosing = null;
    });
  }
  return choosing;
}

const server = net.createServer((client) => {
  client.on("error", () => client.destroy());
  client.pause();
  pick().then(
    (list) => {
      if (client.destroyed) return;
      if (list.length === 0) {
        client.once("data", () => answerStarting(client));
        client.resume();
        return;
      }
      connect(client, list, 0);
    },
    () => client.destroy(),
  );
});

server.on("error", (err) => {
  console.error("openabs forward:", err.message);
  process.exit(1);
});

server.listen(LISTEN_PORT, "0.0.0.0");
