import { create } from "zustand";
import {
  ApiError,
  createPage,
  createProject,
  deleteAbstraction,
  deletePage,
  deleteProject,
  listProjects,
  renamePage,
  renameProject,
  getAbstraction,
  listAbstractions,
  copyAbstraction,
  placeAbstraction,
  patchPosition,
  renameAbstraction,
  startRun,
  stopRun,
  subscribeEvents,
  type AbstractionDTO,
  type PageDTO,
  type Position,
  type ProjectDTO,
  type RunInfo,
  type ServerEvent,
} from "./api.ts";
import { MOD } from "./copy.ts";
import { randomName } from "./names.ts";
import { plural } from "./Projects.tsx";

export type Gesture = "pan" | "drag" | "resize" | "select";

export type Notice = { text: string; failed: boolean; n: number };

export type Clip = { mode: "copy" | "cut"; ids: string[]; pasted: number };

export type XY = { x: number; y: number };

type State = {
  items: Record<string, AbstractionDTO>;
  projects: ProjectDTO[];
  tabs: string[];
  tab: string | null;
  pages: Record<string, string>;
  loaded: boolean;
  error: string | null;
  live: boolean;
  gestures: Record<Gesture, boolean>;
  inspected: string | null;
  selected: string[];
  notice: Notice | null;
  clip: Clip | null;
  agents: boolean;
  focus: { id: string; n: number } | null;
  load: () => Promise<void>;
  refresh: (id: string) => Promise<void>;
  upsert: (a: AbstractionDTO) => void;
  remove: (id: string) => void;
  setRun: (id: string, run: RunInfo) => void;
  setLive: (live: boolean) => void;
  setGesture: (gesture: Gesture, on: boolean) => void;
  savePosition: (id: string, position: Position) => Promise<void>;
  toggleRun: (id: string) => Promise<void>;
  inspect: (id: string | null) => void;
  select: (ids: string[]) => void;
  setClip: (mode: Clip["mode"], ids: string[]) => void;
  clearClip: () => void;
  paste: (project: string, page: string, at?: XY) => Promise<void>;
  duplicate: (ids: string[]) => Promise<void>;
  notify: (text: string, failed?: boolean) => void;
  clearNotice: () => void;
  showAgents: (on: boolean) => void;
  reveal: (id: string) => void;
  rename: (id: string, name: string) => Promise<void>;
  destroy: (id: string) => Promise<void>;
  loadProjects: () => Promise<void>;
  openProject: (id: string) => void;
  closeTab: (id: string) => void;
  goHome: () => void;
  addProject: (name?: string) => Promise<ProjectDTO>;
  renameProject: (id: string, name: string) => Promise<void>;
  destroyProject: (id: string) => Promise<void>;
  selectPage: (project: string, page: string) => void;
  addPage: (project: string, name: string) => Promise<void>;
  renamePage: (project: string, page: string, name: string) => Promise<void>;
  destroyPage: (project: string, page: string) => Promise<void>;
};

const KEYS = { tabs: "openabs.tabs", tab: "openabs.tab", pages: "openabs.pages" };

function readJson<T>(key: string, check: (v: unknown) => v is T): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const v: unknown = JSON.parse(raw);
    return check(v) ? v : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isTab = (v: unknown): v is string | null => v === null || typeof v === "string";
const isMap = (v: unknown): v is Record<string, string> =>
  !!v && typeof v === "object" && !Array.isArray(v) && Object.values(v).every((x) => typeof x === "string");

function persist(s: Pick<State, "tabs" | "tab" | "pages">): void {
  writeJson(KEYS.tabs, s.tabs);
  writeJson(KEYS.tab, s.tab);
  writeJson(KEYS.pages, s.pages);
}

function tidy(projects: ProjectDTO[], tabs: string[], tab: string | null): { tabs: string[]; tab: string | null } {
  const ids = new Set(projects.map((p) => p.id));
  const kept = tabs.filter((t, i) => ids.has(t) && tabs.indexOf(t) === i);
  return { tabs: kept, tab: tab !== null && kept.includes(tab) ? tab : null };
}

export function pageOf(projects: ProjectDTO[], pages: Record<string, string>, project: string | null): PageDTO | null {
  const p = projects.find((x) => x.id === project);
  if (!p) return null;
  return p.pages.find((x) => x.id === pages[p.id]) ?? p.pages[0] ?? null;
}

export const busy = new Set<string>();

export const view: { center: (() => XY) | null } = { center: null };

function nameOf(list: AbstractionDTO[]): string {
  return list.length === 1 ? list[0]!.name : plural(list.length, "abstraction");
}

function boxOf(list: AbstractionDTO[]): { x: number; y: number; w: number; h: number } {
  const x = Math.min(...list.map((a) => a.position.x));
  const y = Math.min(...list.map((a) => a.position.y));
  const r = Math.max(...list.map((a) => a.position.x + a.position.w));
  const b = Math.max(...list.map((a) => a.position.y + a.position.h));
  return { x, y, w: r - x, h: b - y };
}

function layout(list: AbstractionDTO[], at: XY): Position[] {
  const box = boxOf(list);
  return list.map((a) => roundPosition({ ...a.position, x: at.x + a.position.x - box.x, y: at.y + a.position.y - box.y }));
}

function pick(ids: string[]): { selected: string[]; inspected: string | null } {
  return { selected: ids, inspected: ids.length === 1 ? ids[0]! : null };
}

function keep(selected: string[], items: Record<string, AbstractionDTO>): { selected: string[]; inspected: string | null } {
  return pick(selected.filter((id) => id in items));
}

function roundPosition(p: Position): Position {
  return {
    x: Math.round(p.x),
    y: Math.round(p.y),
    w: Math.max(1, Math.round(p.w)),
    h: Math.max(1, Math.round(p.h)),
  };
}

export const useAbs = create<State>((set, get) => {
  const go = (next: Partial<Pick<State, "tabs" | "tab" | "pages">>) => {
    const s = get();
    const merged = { tabs: next.tabs ?? s.tabs, tab: next.tab === undefined ? s.tab : next.tab, pages: next.pages ?? s.pages };
    persist(merged);
    const same = merged.tab === s.tab && (merged.pages === s.pages || merged.tab === null);
    set({ ...merged, ...(same ? {} : pick([])) });
  };

  const replaceProject = (p: ProjectDTO) =>
    set((s) => ({ projects: s.projects.some((x) => x.id === p.id) ? s.projects.map((x) => (x.id === p.id ? p : x)) : [...s.projects, p] }));

  const copyAll = async (list: AbstractionDTO[], project: string, page: string, positions: Position[]) => {
    get().notify(`Copying ${nameOf(list)}`);
    const results = await Promise.allSettled(list.map((a, i) => copyAbstraction(a.id, { project, page, position: positions[i]! })));
    const made: string[] = [];
    for (const r of results) {
      if (r.status === "fulfilled") {
        get().upsert(r.value);
        made.push(r.value.id);
      }
    }
    const s = get();
    if (made.length && s.tab === project && pageOf(s.projects, s.pages, project)?.id === page) s.select(made);
    const failed = list.length - made.length;
    if (failed) s.notify(`${failed} of ${plural(list.length, "abstraction")} did not copy`, true);
    else s.clearNotice();
  };

  return {
    items: {},
    projects: [],
    tabs: readJson(KEYS.tabs, isStrings) ?? [],
    tab: readJson(KEYS.tab, isTab) ?? null,
    pages: readJson(KEYS.pages, isMap) ?? {},
    loaded: false,
    error: null,
    live: false,
    gestures: { pan: false, drag: false, resize: false, select: false },
    inspected: null,
    selected: [],
    notice: null,
    clip: null,
    agents: false,
    focus: null,

    load: async () => {
      try {
        const [list, projects] = await Promise.all([listAbstractions(), listProjects()]);
        const items: Record<string, AbstractionDTO> = {};
        for (const a of list) items[a.id] = a;
        const s = get();
        const t = tidy(projects, s.tabs, s.tab);
        persist({ ...t, pages: s.pages });
        set({ items, projects, ...t, loaded: true, error: null, ...keep(s.selected, items) });
      } catch (e) {
        set({ loaded: true, error: e instanceof Error ? e.message : String(e) });
      }
    },

    refresh: async (id) => {
      try {
        const a = await getAbstraction(id);
        get().upsert(a);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) get().remove(id);
      }
    },

    upsert: (a) => set((s) => ({ items: { ...s.items, [a.id]: a } })),

    remove: (id) =>
      set((s) => {
        if (!(id in s.items)) return s;
        const items = { ...s.items };
        delete items[id];
        return { items, ...(s.selected.includes(id) ? keep(s.selected, items) : {}) };
      }),

    setRun: (id, run) =>
      set((s) => {
        const a = s.items[id];
        if (!a) return s;
        return { items: { ...s.items, [id]: { ...a, run } } };
      }),

    setLive: (live) => set({ live }),

    setGesture: (gesture, on) =>
      set((s) => (s.gestures[gesture] === on ? s : { gestures: { ...s.gestures, [gesture]: on } })),

    savePosition: async (id, position) => {
      const p = roundPosition(position);
      const a = get().items[id];
      if (!a) return;
      if (a.position.x === p.x && a.position.y === p.y && a.position.w === p.w && a.position.h === p.h) return;
      set((s) => ({ items: { ...s.items, [id]: { ...a, position: p } } }));
      try {
        const updated = await patchPosition(id, p);
        get().upsert(updated);
      } catch {
        await get().refresh(id);
      }
    },

    toggleRun: async (id) => {
      const a = get().items[id];
      if (!a) return;
      const active = a.run.status !== "stopped" && a.run.status !== "failed";
      try {
        const run = active ? await stopRun(id) : await startRun(id);
        get().setRun(id, run);
      } catch {
        await get().refresh(id);
      }
    },

    inspect: (id) => {
      const s = get();
      if (id === null ? s.selected.length > 0 : s.selected.length !== 1 || s.selected[0] !== id) set(pick(id === null ? [] : [id]));
    },

    select: (ids) => {
      const s = get();
      if (ids.length === s.selected.length && ids.every((id, i) => s.selected[i] === id)) return;
      set(pick(ids));
    },

    setClip: (mode, ids) => {
      const list = ids.map((id) => get().items[id]).filter((a): a is AbstractionDTO => !!a);
      if (list.length === 0) return;
      set({ clip: { mode, ids: list.map((a) => a.id), pasted: 0 } });
      get().notify(
        mode === "copy"
          ? `Copied ${nameOf(list)}. ${MOD}V pastes a copy on any page.`
          : `Cut ${nameOf(list)}. ${MOD}V on a page moves ${list.length === 1 ? "it" : "them"} there.`,
      );
    },

    clearClip: () => set({ clip: null }),

    paste: async (project, page, at) => {
      const clip = get().clip;
      if (!clip) return;
      const list = clip.ids.map((id) => get().items[id]).filter((a): a is AbstractionDTO => !!a);
      if (list.length === 0) {
        set({ clip: null });
        return;
      }
      const here = list.every((a) => a.project === project && a.page === page);
      if (clip.mode === "cut" && here && !at) {
        set({ clip: null, ...pick(list.map((a) => a.id)) });
        return;
      }
      const box = boxOf(list);
      let target = at;
      if (!target && clip.mode === "copy" && here) target = { x: box.x + 40 * (clip.pasted + 1), y: box.y + 40 * (clip.pasted + 1) };
      if (!target) {
        const c = view.center?.();
        target = c ? { x: c.x - box.w / 2, y: c.y - box.h / 2 } : { x: box.x, y: box.y };
      }
      const positions = layout(list, target);
      if (clip.mode === "copy") {
        set({ clip: { ...clip, pasted: clip.pasted + 1 } });
        await copyAll(list, project, page, positions);
        return;
      }
      const ids = list.map((a) => a.id);
      for (const id of ids) busy.delete(id);
      set((s) => {
        const items = { ...s.items };
        list.forEach((a, i) => (items[a.id] = { ...a, project, page, position: positions[i]! }));
        return { items, clip: null, ...pick(ids) };
      });
      const results = await Promise.allSettled(list.map((a, i) => placeAbstraction(a.id, { project, page, position: positions[i]! })));
      let failed = 0;
      results.forEach((r, i) => {
        if (r.status === "fulfilled") get().upsert(r.value);
        else {
          failed++;
          void get().refresh(ids[i]!);
        }
      });
      if (failed) get().notify(`${failed} of ${plural(list.length, "abstraction")} did not move`, true);
    },

    duplicate: async (ids) => {
      const list = ids.map((id) => get().items[id]).filter((a): a is AbstractionDTO => !!a);
      if (list.length === 0) return;
      const box = boxOf(list);
      const first = list[0]!;
      await copyAll(list, first.project, first.page, layout(list, { x: box.x + 40, y: box.y + 40 }));
    },

    notify: (text, failed = false) => set((s) => ({ notice: { text, failed, n: (s.notice?.n ?? 0) + 1 } })),

    clearNotice: () => set({ notice: null }),

    showAgents: (on) => set({ agents: on }),

    reveal: (id) => set((s) => ({ ...pick([id]), focus: { id, n: (s.focus?.n ?? 0) + 1 } })),

    rename: async (id, name) => {
      const a = get().items[id];
      const next = name.trim();
      if (!a || !next || next === a.name) return;
      set((s) => ({ items: { ...s.items, [id]: { ...a, name: next } } }));
      try {
        get().upsert(await renameAbstraction(id, next));
      } catch (e) {
        await get().refresh(id);
        throw e;
      }
    },

    destroy: async (id) => {
      await deleteAbstraction(id);
      get().remove(id);
    },

    loadProjects: async () => {
      try {
        const projects = await listProjects();
        const s = get();
        const t = tidy(projects, s.tabs, s.tab);
        persist({ ...t, pages: s.pages });
        set({ projects, ...t });
      } catch {}
    },

    openProject: (id) => {
      const s = get();
      go({ tabs: s.tabs.includes(id) ? s.tabs : [...s.tabs, id], tab: id });
    },

    closeTab: (id) => {
      const s = get();
      const i = s.tabs.indexOf(id);
      if (i < 0) return;
      const tabs = s.tabs.filter((t) => t !== id);
      go({ tabs, tab: s.tab === id ? (tabs[i - 1] ?? tabs[i] ?? null) : s.tab });
    },

    goHome: () => go({ tab: null }),

    addProject: async (name) => {
      const p = await createProject(name?.trim() || randomName(get().projects.map((x) => x.name)));
      replaceProject(p);
      get().openProject(p.id);
      return p;
    },

    renameProject: async (id, name) => {
      const next = name.trim();
      const p = get().projects.find((x) => x.id === id);
      if (!p || !next || next === p.name) return;
      replaceProject({ ...p, name: next });
      try {
        replaceProject(await renameProject(id, next));
      } catch (e) {
        await get().loadProjects();
        throw e;
      }
    },

    destroyProject: async (id) => {
      await deleteProject(id);
      get().closeTab(id);
      set((s) => {
        const items = Object.fromEntries(Object.entries(s.items).filter(([, a]) => a.project !== id));
        return { projects: s.projects.filter((x) => x.id !== id), items, ...keep(s.selected, items) };
      });
    },

    selectPage: (project, page) => {
      const s = get();
      if (s.pages[project] === page) return;
      go({ pages: { ...s.pages, [project]: page } });
    },

    addPage: async (project, name) => {
      const before = new Set(get().projects.find((x) => x.id === project)?.pages.map((x) => x.id));
      const p = await createPage(project, name.trim());
      replaceProject(p);
      const made = p.pages.find((x) => !before.has(x.id));
      if (made) get().selectPage(project, made.id);
    },

    renamePage: async (project, page, name) => {
      const next = name.trim();
      const p = get().projects.find((x) => x.id === project);
      if (!p || !next) return;
      replaceProject({ ...p, pages: p.pages.map((x) => (x.id === page ? { ...x, name: next } : x)) });
      try {
        replaceProject(await renamePage(project, page, next));
      } catch (e) {
        await get().loadProjects();
        throw e;
      }
    },

    destroyPage: async (project, page) => {
      const p = await deletePage(project, page);
      replaceProject(p);
      set((s) => {
        const items = Object.fromEntries(Object.entries(s.items).filter(([, a]) => !(a.project === project && a.page === page)));
        return { items, ...keep(s.selected, items) };
      });
      if (get().pages[project] === page) {
        const pages = { ...get().pages };
        delete pages[project];
        go({ pages });
      }
    },
  };
});

export function countIn(items: Record<string, AbstractionDTO>, project: string | null, page?: string): number {
  let n = 0;
  for (const a of Object.values(items)) if (a.project === project && (page === undefined || a.page === page)) n++;
  return n;
}

export function onPage(items: Record<string, AbstractionDTO>, project: string, page: string): AbstractionDTO[] {
  return Object.values(items)
    .filter((a) => a.project === project && a.page === page)
    .sort((a, b) => a.created.localeCompare(b.created) || a.id.localeCompare(b.id));
}

export function isInteracting(gestures: Record<Gesture, boolean>): boolean {
  return gestures.pan || gestures.drag || gestures.resize || gestures.select;
}

export function connectLive(): () => void {
  const store = useAbs.getState;
  let refetchTimer: ReturnType<typeof setTimeout> | null = null;
  const pending = new Set<string>();

  const flush = () => {
    refetchTimer = null;
    const ids = [...pending];
    pending.clear();
    for (const id of ids) void store().refresh(id);
  };

  const onEvent = (event: ServerEvent) => {
    if (event.type === "project") {
      void store().loadProjects();
      return;
    }
    if (event.type === "deleted") {
      pending.delete(event.id);
      store().remove(event.id);
      return;
    }
    if (event.type === "changed") {
      pending.add(event.id);
      if (refetchTimer === null) refetchTimer = setTimeout(flush, 120);
      return;
    }
    const current = store().items[event.id];
    if (!current) {
      pending.add(event.id);
      if (refetchTimer === null) refetchTimer = setTimeout(flush, 120);
      return;
    }
    const run: RunInfo = {
      status: event.status,
      port: event.port === undefined ? current.run.port : event.port,
    };
    if (event.error) run.error = event.error;
    store().setRun(event.id, run);
  };

  const close = subscribeEvents({
    onEvent,
    onOpen: () => {
      store().setLive(true);
      void store().load();
    },
    onError: () => store().setLive(false),
  });

  return () => {
    if (refetchTimer !== null) clearTimeout(refetchTimer);
    close();
  };
}

export function currentPage(): { project: string; page: string } | null {
  const s = useAbs.getState();
  const pg = pageOf(s.projects, s.pages, s.tab);
  return s.tab && pg ? { project: s.tab, page: pg.id } : null;
}
