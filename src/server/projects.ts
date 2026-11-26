import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";

export type Page = { id: string; name: string };

export type Project = { id: string; name: string; created: string; pages: Page[] };

export type Placement = { project: string; page: string };

export class NotFoundError extends Error {}

export class ConflictError extends Error {}

export const DEFAULT_PROJECT = "default";
export const DEFAULT_PAGE = "main";

const file = join(config.dataDir, "projects.json");
const tmpDir = join(config.dataDir, "tmp");
mkdirSync(tmpDir, { recursive: true });

const listeners = new Set<(id: string) => void>();

export function onProjectChange(fn: (id: string) => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function emit(id: string): void {
  for (const fn of [...listeners]) {
    try {
      fn(id);
    } catch (e) {
      console.error("openabs: project listener failed:", e);
    }
  }
}

function newId(prefix: string, taken: Set<string>): string {
  for (;;) {
    const id = `${prefix}-${randomBytes(4).toString("hex")}`;
    if (!taken.has(id)) return id;
  }
}

function allIds(): Set<string> {
  const out = new Set<string>();
  for (const p of projects) {
    out.add(p.id);
    for (const pg of p.pages) out.add(pg.id);
  }
  return out;
}

function normProjects(data: unknown): Project[] | null {
  if (!Array.isArray(data)) return null;
  const out: Project[] = [];
  const seen = new Set<string>();
  for (const raw of data) {
    if (!raw || typeof raw !== "object") continue;
    const p = raw as Record<string, unknown>;
    if (typeof p.id !== "string" || !p.id || seen.has(p.id)) continue;
    const pages: Page[] = [];
    if (Array.isArray(p.pages)) {
      for (const rawPage of p.pages) {
        if (!rawPage || typeof rawPage !== "object") continue;
        const pg = rawPage as Record<string, unknown>;
        if (typeof pg.id !== "string" || !pg.id || seen.has(pg.id)) continue;
        seen.add(pg.id);
        pages.push({ id: pg.id, name: typeof pg.name === "string" && pg.name ? pg.name : pg.id });
      }
    }
    seen.add(p.id);
    if (pages.length === 0) pages.push({ id: newId("pg", seen), name: DEFAULT_PAGE });
    out.push({
      id: p.id,
      name: typeof p.name === "string" && p.name ? p.name : p.id,
      created: typeof p.created === "string" ? p.created : new Date(0).toISOString(),
      pages,
    });
  }
  return out;
}

function load(): Project[] {
  if (!existsSync(file)) return [];
  try {
    const parsed = normProjects(JSON.parse(readFileSync(file, "utf8")));
    if (parsed) return parsed;
  } catch {}
  const bad = `${file}.bad-${Date.now()}`;
  try {
    renameSync(file, bad);
    console.error(`openabs: projects.json is not valid; it is now ${bad}`);
  } catch {}
  return [];
}

function save(): void {
  const tmp = join(tmpDir, `projects-${randomBytes(6).toString("hex")}`);
  writeFileSync(tmp, JSON.stringify(projects, null, 2) + "\n");
  renameSync(tmp, file);
}

const projects: Project[] = load();

function ensureOne(): void {
  if (projects.length > 0) return;
  const taken = allIds();
  const id = newId("p", taken);
  taken.add(id);
  projects.push({ id, name: DEFAULT_PROJECT, created: new Date().toISOString(), pages: [{ id: newId("pg", taken), name: DEFAULT_PAGE }] });
  save();
}

ensureOne();

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function cleanName(name: unknown, what: string): string {
  if (typeof name !== "string" || !name.trim()) throw new Error(`the ${what} needs a name`);
  return name.trim();
}

function need(id: string): Project {
  const p = projects.find((x) => x.id === id);
  if (!p) throw new NotFoundError(`project does not exist: ${id}`);
  return p;
}

function needPage(p: Project, page: string): Page {
  const pg = p.pages.find((x) => x.id === page);
  if (!pg) throw new NotFoundError(`page does not exist: ${page}`);
  return pg;
}

export function list(): Project[] {
  return clone(projects);
}

export function get(id: string): Project | null {
  const p = projects.find((x) => x.id === id);
  return p ? clone(p) : null;
}

export function isValid(project: unknown, page: unknown): boolean {
  if (typeof project !== "string" || typeof page !== "string") return false;
  const p = projects.find((x) => x.id === project);
  return !!p && p.pages.some((x) => x.id === page);
}

export function defaultPlacement(): Placement {
  ensureOne();
  const p = projects[0]!;
  return { project: p.id, page: p.pages[0]!.id };
}

export function resolvePlacement(project: unknown, page: unknown, current?: Placement): Placement {
  if (project !== undefined && project !== null && typeof project !== "string") throw new Error("project must be a project id");
  if (page !== undefined && page !== null && typeof page !== "string") throw new Error("page must be a page id");
  const wantProject = typeof project === "string" ? project : null;
  const wantPage = typeof page === "string" ? page : null;
  if (wantProject !== null) {
    const p = need(wantProject);
    if (wantPage !== null) return { project: p.id, page: needPage(p, wantPage).id };
    if (current && current.project === p.id && p.pages.some((x) => x.id === current.page)) return { ...current };
    return { project: p.id, page: p.pages[0]!.id };
  }
  if (wantPage !== null) {
    const owner = projects.find((x) => x.pages.some((pg) => pg.id === wantPage));
    if (!owner) throw new NotFoundError(`page does not exist: ${wantPage}`);
    return { project: owner.id, page: wantPage };
  }
  if (current && isValid(current.project, current.page)) return { ...current };
  return defaultPlacement();
}

export function create(name: unknown): Project {
  const n = cleanName(name, "project");
  const taken = allIds();
  const id = newId("p", taken);
  taken.add(id);
  const p: Project = { id, name: n, created: new Date().toISOString(), pages: [{ id: newId("pg", taken), name: DEFAULT_PAGE }] };
  projects.push(p);
  save();
  emit(p.id);
  return clone(p);
}

export function rename(id: string, name: unknown): Project {
  const p = need(id);
  p.name = cleanName(name, "project");
  save();
  emit(id);
  return clone(p);
}

export function checkRemove(id: string): void {
  need(id);
  if (projects.length === 1) throw new ConflictError("openabs must have one project");
}

export function remove(id: string): void {
  checkRemove(id);
  projects.splice(
    projects.findIndex((p) => p.id === id),
    1,
  );
  save();
  emit(id);
}

export function createPage(project: string, name: unknown): Project {
  const p = need(project);
  const n = cleanName(name, "page");
  p.pages.push({ id: newId("pg", allIds()), name: n });
  save();
  emit(project);
  return clone(p);
}

export function renamePage(project: string, page: string, name: unknown): Project {
  const p = need(project);
  const n = cleanName(name, "page");
  needPage(p, page).name = n;
  save();
  emit(project);
  return clone(p);
}

export function checkRemovePage(project: string, page: string): void {
  const p = need(project);
  needPage(p, page);
  if (p.pages.length === 1) throw new ConflictError("a project must have one page");
}

export function removePage(project: string, page: string): Project {
  checkRemovePage(project, page);
  const p = need(project);
  p.pages = p.pages.filter((x) => x.id !== page);
  save();
  emit(project);
  return clone(p);
}
