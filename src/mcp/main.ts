import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE = (process.env.OPENABS_URL || "http://localhost:4100").replace(/\/+$/, "");

type Result = { content: { type: "text"; text: string }[]; isError?: boolean };

class ApiError extends Error {}

function encodePath(path: string): string {
  return path
    .replace(/^\/+/, "")
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
}

function absPath(id: string, rest = ""): string {
  return `/api/abstractions/${encodeURIComponent(id)}${rest}`;
}

async function request(method: string, path: string, body?: BodyInit, contentType?: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method,
      body,
      headers: contentType ? { "Content-Type": contentType } : undefined,
    });
  } catch (e) {
    throw new ApiError(
      `openabs does not answer at ${BASE} (${e instanceof Error ? e.message : String(e)}). Start it with "bun run start" or set OPENABS_URL.`,
    );
  }
  if (!res.ok) {
    const text = await res.text();
    let message = text;
    try {
      const data = JSON.parse(text);
      if (data && typeof data.error === "string") message = data.error;
    } catch {}
    throw new ApiError(`${method} ${path} failed with ${res.status}: ${message || res.statusText}`);
  }
  return res;
}

async function api(method: string, path: string, data?: unknown): Promise<unknown> {
  const res = await request(method, path, data === undefined ? undefined : JSON.stringify(data), data === undefined ? undefined : "application/json");
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function asText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function ok(data: unknown): Result {
  return { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] };
}

function fail(e: unknown): Result {
  return { content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }], isError: true };
}

function tool<A>(fn: (args: A) => Promise<unknown>) {
  return async (args: A): Promise<Result> => {
    try {
      return ok(await fn(args));
    } catch (e) {
      return fail(e);
    }
  };
}

const ABOUT = [
  "openabs keeps abstractions that human code uses in .human files.",
  "An abstraction is a set of files: the files are the information; optional .human files describe the information;",
  "an optional run script \"run.sh\" at the root makes the abstraction run in a docker container on openabs.",
].join(" ");

const RUN_ABOUT = [
  "If the files have \"run.sh\" at the root, openabs runs it with sh in a docker container:",
  "a copy of the files is mounted at /abs (the working directory), so files that the run writes (lock files, build output, databases) stay in the run and do not change the abstraction; change the abstraction only with these tools.",
  "Installed packages stay in docker volumes between runs: /abs/node_modules, and HOME=/tmp/home for package caches and python packages (pip install puts them in /tmp/home/.local; a venv in /abs/.venv also stays).",
  "The default image has node, bun and python.",
  "An optional \"Dockerfile\" at the root makes openabs build the image from it: start it FROM openabs-runtime, or the image must have node.",
  "run.sh must start the software in the foreground on any port (for example install packages, then start a dev server); openabs finds the port the software opens (it prefers $PORT, 3000, then a port that answers HTTP) and forwards the abstraction port to it.",
  "Then the iframe page shows the live software. The run starts when the abstraction opens on the canvas or through its iframe link, stops after some idle minutes, and runs again when a file changes.",
].join(" ");

const SHOWN_ABOUT =
  "The shown file is what the iframe page shows when the abstraction has no run.sh (images, video, audio, pdf, html and text are shown; when there is no shown file, all files show one under the other).";

const id = z.string().describe("The abstraction id (8 lowercase hex characters).");
const filePathArg = z.string().describe("The file path relative to the root of the abstraction, with / between its parts, for example \"docs/notes.md\" or \"run.sh\".");

const server = new McpServer({ name: "openabs", version: "0.0.1" }, { instructions: `${ABOUT} ${RUN_ABOUT} ${SHOWN_ABOUT} Use get_link to get the abs: link to paste into a .human file.` });

server.registerTool(
  "list_abstractions",
  {
    title: "List abstractions",
    description: `List all abstractions on openabs with their id, name, project, page, hash, files, shown file, run status and links. ${ABOUT}`,
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  tool(async () => api("GET", "/api/abstractions")),
);

server.registerTool(
  "read_abstraction",
  {
    title: "Read an abstraction",
    description:
      "Read one abstraction: its name, hash, file list (path and size), shown file, open file, whether it has run.sh or a Dockerfile, run status and links. Set include_text to also get the contents of its text files.",
    inputSchema: {
      id,
      include_text: z.boolean().optional().describe("Also return the contents of the text files (files up to 200 KB each)."),
    },
    annotations: { readOnlyHint: true },
  },
  tool(async ({ id, include_text }: { id: string; include_text?: boolean }) => {
    const a = (await api("GET", absPath(id))) as { files: { path: string; size: number }[] } & Record<string, unknown>;
    if (!include_text) return a;
    const contents: Record<string, string> = {};
    for (const f of a.files) {
      if (f.size > 200_000) continue;
      const res = await request("GET", absPath(id, `/files/${encodePath(f.path)}`));
      const text = asText(new Uint8Array(await res.arrayBuffer()));
      if (text !== null) contents[f.path] = text;
    }
    return { ...a, contents };
  }),
);

server.registerTool(
  "read_file",
  {
    title: "Read a file",
    description: "Read one file of an abstraction. Text files come back as text; binary files come back as base64.",
    inputSchema: { id, path: filePathArg },
    annotations: { readOnlyHint: true },
  },
  tool(async ({ id, path }: { id: string; path: string }) => {
    const res = await request("GET", absPath(id, `/files/${encodePath(path)}`));
    const bytes = new Uint8Array(await res.arrayBuffer());
    const text = asText(bytes);
    if (text !== null) return text;
    return { path, encoding: "base64", size: bytes.byteLength, base64: Buffer.from(bytes).toString("base64") };
  }),
);

server.registerTool(
  "make_abstraction",
  {
    title: "Make an abstraction",
    description: `Make a new abstraction on openabs and show it on the canvas. ${ABOUT} ${RUN_ABOUT} ${SHOWN_ABOUT} Returns the new abstraction with its id and its abs: link.`,
    inputSchema: {
      name: z.string().describe("The name of the abstraction."),
      files: z.record(z.string(), z.string()).optional().describe("Text files: an object of file path to file text, for example {\"notes.human\": \"...\", \"run.sh\": \"bun install && bun run dev\"}."),
      files_base64: z.record(z.string(), z.string()).optional().describe("Binary files: an object of file path to base64 content."),
      shown: z.string().nullable().optional().describe("The file path the iframe page shows when there is no run.sh. It must be one of the files."),
      open: z.string().nullable().optional().describe("The file the human editor opens first. It must be one of the files."),
      project: z.string().optional().describe("Optional: the id of the project to put the abstraction on. Use list_projects to see the ids. Default: the first project."),
      page: z.string().optional().describe("Optional: the id of the page of the project to put the abstraction on. Default: the first page of the project."),
    },
  },
  tool(
    async (a: {
      name: string;
      files?: Record<string, string>;
      files_base64?: Record<string, string>;
      shown?: string | null;
      open?: string | null;
      project?: string;
      page?: string;
    }) =>
      api("POST", "/api/abstractions", {
        name: a.name,
        files: a.files,
        filesBase64: a.files_base64,
        shown: a.shown,
        open: a.open,
        project: a.project,
        page: a.page,
      }),
  ),
);

server.registerTool(
  "list_projects",
  {
    title: "List projects",
    description: "List the projects on openabs with their id, name and pages (id and name). Each abstraction is on one page of one project.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  tool(async () => api("GET", "/api/projects")),
);

server.registerTool(
  "write_file",
  {
    title: "Write a file",
    description: `Make or replace one file of an abstraction. Give text, or base64 for binary content. The abstraction hash changes. If the abstraction runs, it runs again. Write "run.sh" at the root to make the abstraction run. ${RUN_ABOUT}`,
    inputSchema: {
      id,
      path: filePathArg,
      text: z.string().optional().describe("The file content as text."),
      base64: z.string().optional().describe("The file content as base64, for binary files."),
    },
  },
  tool(async ({ id, path, text, base64 }: { id: string; path: string; text?: string; base64?: string }) => {
    if ((text === undefined) === (base64 === undefined)) throw new ApiError("give text or base64, not both and not neither");
    const bytes = text !== undefined ? new TextEncoder().encode(text) : new Uint8Array(Buffer.from(base64!, "base64"));
    const res = await request("PUT", absPath(id, `/files/${encodePath(path)}`), bytes, "application/octet-stream");
    return res.json();
  }),
);

server.registerTool(
  "delete_file",
  {
    title: "Delete a file",
    description: "Delete one file of an abstraction. The abstraction hash changes. Delete \"run.sh\" to stop the abstraction from running.",
    inputSchema: { id, path: filePathArg },
    annotations: { destructiveHint: true },
  },
  tool(async ({ id, path }: { id: string; path: string }) => api("DELETE", absPath(id, `/files/${encodePath(path)}`))),
);

server.registerTool(
  "delete_abstraction",
  {
    title: "Delete an abstraction",
    description: "Delete an abstraction with all its files. Its run stops and its abs: link stops working.",
    inputSchema: { id },
    annotations: { destructiveHint: true },
  },
  tool(async ({ id }: { id: string }) => api("DELETE", absPath(id))),
);

server.registerTool(
  "set_shown_file",
  {
    title: "Set the shown file",
    description: `Set the file that the iframe page shows. ${SHOWN_ABOUT} Give null to show all files. Optionally set the open file: the file the human editor opens first.`,
    inputSchema: {
      id,
      path: z.string().nullable().describe("The file path to show, or null for no shown file."),
      open: z.string().nullable().optional().describe("Optional: the file the human editor opens first, or null."),
    },
  },
  tool(async ({ id, path, open }: { id: string; path: string | null; open?: string | null }) =>
    api("PATCH", absPath(id), open === undefined ? { shown: path } : { shown: path, open }),
  ),
);

server.registerTool(
  "rename_abstraction",
  {
    title: "Rename an abstraction",
    description: "Change the name of an abstraction. The name goes into manifest.json, so the abstraction hash changes; the id and the abs: link do not change.",
    inputSchema: { id, name: z.string().describe("The new name.") },
  },
  tool(async ({ id, name }: { id: string; name: string }) => api("PATCH", absPath(id), { name })),
);

server.registerTool(
  "get_link",
  {
    title: "Get the abstraction link",
    description:
      "Get the abs: link of an abstraction. Paste it into a .human file as a markdown link, for example [the onboarding steps](abs:http://host:4100/abs/1a2b3c4d). Also returns the plain download url and the iframe link.",
    inputSchema: { id },
    annotations: { readOnlyHint: true },
  },
  tool(async ({ id }: { id: string }) => api("GET", absPath(id, "/link"))),
);

server.registerTool(
  "start_run",
  {
    title: "Start the run",
    description: `Start the run of an abstraction that has run.sh. ${RUN_ABOUT} Returns the run status (stopped, building, starting, running or failed) and the abstraction port. Use run_logs to see the output.`,
    inputSchema: { id },
  },
  tool(async ({ id }: { id: string }) => api("POST", absPath(id, "/run"))),
);

server.registerTool(
  "stop_run",
  {
    title: "Stop the run",
    description: "Stop the run of an abstraction. It stays stopped until start_run, or until the abstraction opens again on the canvas or through its iframe link.",
    inputSchema: { id },
  },
  tool(async ({ id }: { id: string }) => api("POST", absPath(id, "/stop"))),
);

server.registerTool(
  "run_logs",
  {
    title: "Read the run logs",
    description: "Read the last lines of the output of the run of an abstraction (image build, package install and the software). Use it when the run status is failed or the page does not come up.",
    inputSchema: {
      id,
      tail: z.number().int().positive().optional().describe("How many last lines to return. Default 200."),
    },
    annotations: { readOnlyHint: true },
  },
  tool(async ({ id, tail }: { id: string; tail?: number }) => {
    const [status, res] = await Promise.all([
      api("GET", absPath(id, "/run")),
      request("GET", absPath(id, `/logs?tail=${tail ?? 200}`)),
    ]);
    return `status: ${JSON.stringify(status)}\n\n${await res.text()}`;
  }),
);

await server.connect(new StdioServerTransport());
