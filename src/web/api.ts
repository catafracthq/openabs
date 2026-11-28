export type RunStatus = "stopped" | "building" | "starting" | "running" | "failed";

export type Position = { x: number; y: number; w: number; h: number };

export type RunInfo = { status: RunStatus; port: number | null; error?: string };

export type FileEntry = { path: string; size: number };

export type PageDTO = { id: string; name: string };

export type ProjectDTO = { id: string; name: string; created: string; pages: PageDTO[] };

export type AbstractionDTO = {
  id: string;
  name: string;
  project: string;
  page: string;
  hash: string;
  shown: string | null;
  open: string | null;
  position: Position;
  files: FileEntry[];
  hasRun: boolean;
  hasDockerfile: boolean;
  link: string;
  url: string;
  iframe: string;
  run: RunInfo;
  created: string;
  updated: string;
};

export type ServerEvent =
  | { type: "changed"; id: string }
  | { type: "deleted"; id: string }
  | { type: "project"; id: string }
  | { type: "status"; id: string; status: RunStatus; port?: number | null; error?: string };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) message = body.error;
    } catch {}
    throw new ApiError(res.status, message);
  }
  return res;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  return (await (await send(path, init)).json()) as T;
}

function absPath(id: string): string {
  return `/api/abstractions/${encodeURIComponent(id)}`;
}

export function listAbstractions(): Promise<AbstractionDTO[]> {
  return call<AbstractionDTO[]>("/api/abstractions");
}

export function getAbstraction(id: string): Promise<AbstractionDTO> {
  return call<AbstractionDTO>(absPath(id));
}

export function patchPosition(id: string, position: Position): Promise<AbstractionDTO> {
  return call<AbstractionDTO>(absPath(id), {
    method: "PATCH",
    body: JSON.stringify({ position }),
  });
}

export function renameAbstraction(id: string, name: string): Promise<AbstractionDTO> {
  return call<AbstractionDTO>(absPath(id), {
    method: "PATCH",
    body: JSON.stringify({ name }),
  });
}

export async function deleteAbstraction(id: string): Promise<void> {
  await send(absPath(id), { method: "DELETE" });
}

export function fileUrl(id: string, path: string): string {
  return `${absPath(id)}/files/${path.split("/").map(encodeURIComponent).join("/")}`;
}

export async function readFile(id: string, path: string): Promise<Blob> {
  const res = await fetch(fileUrl(id, path), { cache: "no-store" });
  if (!res.ok) throw new ApiError(res.status, `${res.status} ${res.statusText}`);
  return res.blob();
}

export function moveAbstraction(id: string, project: string, page: string): Promise<AbstractionDTO> {
  return call<AbstractionDTO>(absPath(id), {
    method: "PATCH",
    body: JSON.stringify({ project, page }),
  });
}

export type Place = { project: string; page: string; position: Position };

export function placeAbstraction(id: string, place: Place): Promise<AbstractionDTO> {
  return call<AbstractionDTO>(absPath(id), { method: "PATCH", body: JSON.stringify(place) });
}

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result);
      const i = s.indexOf(",");
      resolve(i < 0 ? "" : s.slice(i + 1));
    };
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function copyAbstraction(id: string, place: Place): Promise<AbstractionDTO> {
  const a = await getAbstraction(id);
  const data = await Promise.all(a.files.map(async (f) => [f.path, await base64(await readFile(id, f.path))] as const));
  const made = await call<AbstractionDTO>("/api/abstractions", {
    method: "POST",
    body: JSON.stringify({ name: a.name, project: place.project, page: place.page, shown: a.shown, open: a.open, filesBase64: Object.fromEntries(data) }),
  });
  return placeAbstraction(made.id, place);
}

function projectPath(id: string): string {
  return `/api/projects/${encodeURIComponent(id)}`;
}

export function listProjects(): Promise<ProjectDTO[]> {
  return call<ProjectDTO[]>("/api/projects");
}

export function createProject(name: string): Promise<ProjectDTO> {
  return call<ProjectDTO>("/api/projects", { method: "POST", body: JSON.stringify({ name }) });
}

export function renameProject(id: string, name: string): Promise<ProjectDTO> {
  return call<ProjectDTO>(projectPath(id), { method: "PATCH", body: JSON.stringify({ name }) });
}

export async function deleteProject(id: string): Promise<void> {
  await send(projectPath(id), { method: "DELETE" });
}

function pagePath(project: string, page: string): string {
  return `${projectPath(project)}/pages/${encodeURIComponent(page)}`;
}

export function createPage(project: string, name: string): Promise<ProjectDTO> {
  return call<ProjectDTO>(`${projectPath(project)}/pages`, { method: "POST", body: JSON.stringify({ name }) });
}

export function renamePage(project: string, page: string, name: string): Promise<ProjectDTO> {
  return call<ProjectDTO>(pagePath(project, page), { method: "PATCH", body: JSON.stringify({ name }) });
}

export function deletePage(project: string, page: string): Promise<ProjectDTO> {
  return call<ProjectDTO>(pagePath(project, page), { method: "DELETE" });
}

export function startRun(id: string): Promise<RunInfo> {
  return call<RunInfo>(`${absPath(id)}/run`, { method: "POST", body: "{}" });
}

export function stopRun(id: string): Promise<RunInfo> {
  return call<RunInfo>(`${absPath(id)}/stop`, { method: "POST", body: "{}" });
}

export function viewPath(id: string): string {
  return `/view/${encodeURIComponent(id)}/`;
}

export function subscribeEvents(handlers: {
  onEvent: (event: ServerEvent) => void;
  onOpen: () => void;
  onError: () => void;
}): () => void {
  const source = new EventSource("/api/events");
  source.onopen = () => handlers.onOpen();
  source.onerror = () => handlers.onError();
  source.onmessage = (message) => {
    try {
      const event = JSON.parse(message.data) as ServerEvent;
      if (event && typeof event.type === "string" && typeof event.id === "string") handlers.onEvent(event);
    } catch {}
  };
  return () => source.close();
}
