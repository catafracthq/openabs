import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

const PORT = Number(process.env.OPENABS_MCP_PORT) || 4101;
const API_PORT = Number(process.env.OPENABS_PORT) || 4100;

function baseOf(req: Request): string {
  if (process.env.OPENABS_URL) return process.env.OPENABS_URL.replace(/\/+$/, "");
  return `http://${new URL(req.url).hostname}:${API_PORT}`;
}

function instructions(base: string): string {
  return [
    "openabs keeps abstractions that human code uses in .human files.",
    "You MUST call get_guide() once per session before you use openabs: it lists the openabs http apis with short descriptions.",
    `Then call the apis directly at ${base}, for example with curl.`,
  ].join(" ");
}

function guide(base: string): string {
  return `# openabs guide

openabs keeps abstractions that human code uses in .human files. An abstraction is a set of files: the files are the information; optional .human files describe the information; an optional run script "run.sh" at the root makes the abstraction run in a docker container on openabs.

The api is at ${base}. Request and response bodies are JSON unless a line says else; Content-Type is not necessary. A POST that makes something answers 201, other successes answer 200. An error answers {"error": "..."} with 400 (bad input or wrong method), 403, 404 or 409. The Host header must be localhost, an ip or a name of this machine, else 403; plain curl passes.

## projects

Each abstraction is on one page of one project. Project ids look like p-xxxxxxxx, page ids like pg-xxxxxxxx; urls take ids, not names. A project is {id, name, created, pages: [{id, name}]}.

- GET /api/projects: list the projects.
- POST /api/projects {"name"}: make a project. It starts with one page "main".
- GET /api/projects/<project>: read one project.
- PATCH /api/projects/<project> {"name"}: rename a project.
- DELETE /api/projects/<project>: delete a project with its pages and all their abstractions. Answers {"ok": true}. The last project cannot be deleted (409).
- POST /api/projects/<project>/pages {"name"}: make a page. Answers the whole project: find the new page id in pages.
- PATCH /api/projects/<project>/pages/<page> {"name"}: rename a page. Answers the whole project.
- DELETE /api/projects/<project>/pages/<page>: delete a page with all its abstractions. Answers the whole project. The last page of a project cannot be deleted (409).

## abstractions

An abstraction id is 8 lowercase hex characters. An abstraction is {id, name, hash, shown, open, project, page, position: {x, y, w, h}, files: [{path, size}], hasRun, hasDockerfile, link, url, iframe, run: {status, port, error?}, created, updated}.

- GET /api/abstractions: list all abstractions.
- POST /api/abstractions {"name", "files": {path: text}, "filesBase64": {path: base64}, "shown", "open", "project", "page"}: make an abstraction and show it on the canvas. Only name is necessary. With no project and no page it goes on the first page of the first project; with only a project, on the first page of that project; with only a page, on that page.
- GET /api/abstractions/<id>: read one abstraction.
- PATCH /api/abstractions/<id> {"name", "shown", "open", "project", "page", "position"}: change any of these fields. shown and open take a file path that exists, or null to clear. The name and the open file go into manifest.json, so changing them changes the hash; the id and the link do not change.
- DELETE /api/abstractions/<id>: delete the abstraction with all its files. Its run stops and its link stops working.
- GET /api/abstractions/<id>/link: {link, url, iframe}. link already starts with "abs:": paste it into a .human file as [words](<link>), for example [the onboarding steps](abs:http://host:4100/abs/1a2b3c4d). url downloads the abstraction as a zip; iframe is the page that shows it.

## files

File paths are relative to the root of the abstraction, with / between their parts, for example docs/notes.md or run.sh. Encode each part for the url (a space is %20). A path with "..", a leading /, a backslash, or a part named node_modules, .git, .next, .cache, __pycache__, .venv or .turbo answers 400.

- GET /api/abstractions/<id>/files: list the files [{path, size}].
- GET /api/abstractions/<id>/files/<path>: read one file. The body is the raw file.
- PUT /api/abstractions/<id>/files/<path>: make or replace one file. The body is the raw file (for example curl --data-binary @file). Answers {"ok": true, "hash"}. A running abstraction runs again.
- DELETE /api/abstractions/<id>/files/<path>: delete one file. Answers {"ok": true, "hash"}. Delete run.sh to stop the abstraction from running.

The shown file is what the iframe page shows when the abstraction has no run.sh (images, video, audio, pdf, html and text are shown; when there is no shown file, all files show one under the other). The open file is the file the human editor opens first.

## runs

- GET /api/abstractions/<id>/run: {status, port, error?}. status is stopped, building, starting, running or failed.
- POST /api/abstractions/<id>/run: start the run of an abstraction that has run.sh (else 400). It answers at once, usually with building or starting: poll GET run until running or failed.
- POST /api/abstractions/<id>/stop: stop the run. It stays stopped until a start, or until the abstraction opens again on the canvas or through its iframe link.
- GET /api/abstractions/<id>/logs?tail=200: the last lines of the run output (package install and the software, and the image build when it failed), as text.

If the files have "run.sh" at the root, openabs runs it with sh in a docker container: a copy of the files is mounted at /abs (the working directory), so files that the run writes (lock files, build output, databases) stay in the run and do not change the abstraction; change the abstraction only with this api. Installed packages stay in docker volumes between runs: /abs/node_modules, and HOME=/tmp/home for package caches and python packages (pip install puts them in /tmp/home/.local; a venv in /abs/.venv also stays). The default image has node, bun and python. An optional "Dockerfile" at the root makes openabs build the image from it: start it FROM openabs-runtime, or the image must have node. run.sh must start the software in the foreground; $PORT is 3000. openabs finds the port the software opens (it prefers $PORT, then a port that answers HTTP) and forwards the abstraction port to it. Then the iframe page shows the live software. The run starts when the abstraction opens on the canvas or through its iframe link, stops after some idle minutes, and runs again when a file changes.

## events

- GET /api/events: a stream of server-sent events. Each data line is JSON: {"type": "changed" or "deleted", "id"} for an abstraction, {"type": "project", "id"} for a project, or {"type": "status", "id", "status", "port", "error?"} for a run.
`;
}

function mcpServer(base: string): McpServer {
  const server = new McpServer({ name: "openabs", version: "0.0.3" }, { instructions: instructions(base) });
  server.registerTool(
    "get_guide",
    {
      title: "Get the openabs guide",
      description: "Read the openabs guide: all openabs http apis with short descriptions. Call it once per session before you use openabs.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => ({ content: [{ type: "text" as const, text: guide(base) }] }),
  );
  return server;
}

async function handle(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname.replace(/\/+$/, "");
  if (path !== "/mcp") return new Response("not found: the mcp endpoint is /mcp\n", { status: 404 });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await mcpServer(baseOf(req)).connect(transport);
  return transport.handleRequest(req);
}

function listen(): void {
  Bun.serve({ hostname: "0.0.0.0", port: PORT, fetch: handle });
  console.log(`openabs mcp on http://0.0.0.0:${PORT}/mcp`);
}

listen();
