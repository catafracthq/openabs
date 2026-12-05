import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  Panel,
  ReactFlow,
  SelectionMode,
  applyNodeChanges,
  useReactFlow,
  useStoreApi,
  type NodeChange,
  type Viewport,
} from "@xyflow/react";
import type { AbstractionDTO } from "./api.ts";
import { copyText } from "./copy.ts";
import { FrameNode, type FrameNodeType } from "./FrameNode.tsx";
import { FrameMenu } from "./Menu.tsx";
import { useMobile } from "./mobile.ts";
import { busy, isInteracting, onPage, useAbs, view, type XY } from "./state.ts";
import { useSpaceHeld } from "./space.ts";
import { useHoverWatch } from "./hover.ts";
import { useCanvasZoom } from "./zoom.ts";

const nodeTypes = { frame: FrameNode };

const VIEWPORT_KEY = "openabs.viewport";

const ZOOM = { min: 0.05, max: 4 };

const CHROME_MIN_ZOOM = 0.5;

function readViewport(project: string): Viewport | null {
  try {
    const raw = localStorage.getItem(`${VIEWPORT_KEY}.${project}`);
    if (!raw) return null;
    const v = JSON.parse(raw) as Viewport;
    if ([v.x, v.y, v.zoom].every((n) => typeof n === "number" && Number.isFinite(n)) && v.zoom > 0) return v;
  } catch {}
  return null;
}

function writeViewport(project: string, v: Viewport): void {
  try {
    localStorage.setItem(`${VIEWPORT_KEY}.${project}`, JSON.stringify(v));
  } catch {}
}

function toNode(a: AbstractionDTO, prev: FrameNodeType | undefined, selected: boolean): FrameNodeType {
  if (prev && prev.data.abs === a) return prev.selected === selected ? prev : { ...prev, selected };
  const keep = prev !== undefined && busy.has(a.id);
  const position = keep ? prev.position : { x: a.position.x, y: a.position.y };
  const width = keep ? prev.width : a.position.w;
  const height = keep ? prev.height : a.position.h;
  const node: FrameNodeType = {
    id: a.id,
    type: "frame",
    data: { abs: a },
    position,
    width,
    height,
    dragHandle: ".frame-drag",
    selected,
  };
  if (prev?.measured && prev.width === width && prev.height === height) node.measured = prev.measured;
  return node;
}

function buildNodes(items: Record<string, AbstractionDTO>, project: string, page: string, selected: string[], prev: FrameNodeType[]): FrameNodeType[] {
  const byId = new Map(prev.map((n) => [n.id, n]));
  const picked = new Set(selected);
  return onPage(items, project, page).map((a) => toNode(a, byId.get(a.id), picked.has(a.id)));
}

function useIframeSelect(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    let last: Element | null = null;
    let over: HTMLIFrameElement | null = null;
    const onOver = (e: PointerEvent) => {
      over = e.target instanceof HTMLIFrameElement ? e.target : null;
    };
    const onOut = (e: PointerEvent) => {
      if (e.target === over) over = null;
    };
    const check = () => {
      const el = document.activeElement;
      if (!(el instanceof HTMLIFrameElement) || el === last || el !== over) return;
      last = el;
      const id = el.closest<HTMLElement>(".react-flow__node")?.dataset.id;
      if (id) useAbs.getState().inspect(id);
    };
    const onBlur = () => {
      setTimeout(check, 0);
      if (timer === null) timer = setInterval(check, 250);
    };
    const onFocus = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
      last = null;
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("pointerover", onOver, true);
    document.addEventListener("pointerout", onOut, true);
    return () => {
      onFocus();
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("pointerover", onOver, true);
      document.removeEventListener("pointerout", onOut, true);
    };
  }, []);
}

function useFocusFrame(nodes: FrameNodeType[]): void {
  const focus = useAbs((s) => s.focus);
  const store = useStoreApi();
  const rf = useReactFlow();
  const seen = useRef(focus?.n ?? 0);
  const latest = useRef(nodes);
  latest.current = nodes;
  useEffect(() => {
    if (!focus || focus.n === seen.current) return;
    if (!latest.current.some((n) => n.id === focus.id)) return;
    seen.current = focus.n;
    const t = setTimeout(() => {
      const node = latest.current.find((n) => n.id === focus.id);
      if (!node) return;
      const { width, height, transform } = store.getState();
      const [tx, ty, z] = transform;
      const w = node.width ?? node.measured?.width ?? 0;
      const h = node.height ?? node.measured?.height ?? 0;
      const bar = 34;
      const left = node.position.x * z + tx;
      const top = node.position.y * z - bar + ty;
      const right = (node.position.x + w) * z + tx;
      const bottom = (node.position.y + h) * z + ty;
      if (left >= 0 && top >= 0 && right <= width && bottom <= height) return;
      if (w * z <= width * 0.9 && h * z + bar <= height * 0.9) {
        void rf.setCenter(node.position.x + w / 2, node.position.y + h / 2 - bar / (2 * z), { zoom: z, duration: 300 });
        return;
      }
      void rf.fitView({ nodes: [{ id: node.id }], padding: 0.15, maxZoom: 1, duration: 300 });
    }, 80);
    return () => clearTimeout(t);
  }, [focus, rf, store]);
}

function typing(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}

function textSelected(): boolean {
  const sel = window.getSelection();
  return !!sel && !sel.isCollapsed && sel.toString().length > 0;
}

function useClipboardKeys(project: string, page: string): void {
  const store = useStoreApi();
  const rf = useReactFlow();
  useEffect(() => {
    view.center = () => {
      const el = store.getState().domNode;
      const r = el?.getBoundingClientRect();
      if (!r) return { x: 0, y: 0 };
      return rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    };
    const onKey = (e: KeyboardEvent) => {
      const s = useAbs.getState();
      if (e.key === "Escape" && s.clip?.mode === "cut" && !typing(e.target)) {
        s.clearClip();
        s.clearNotice();
        return;
      }
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || typing(e.target)) return;
      const k = e.key.toLowerCase();
      const ids = s.selected;
      if ((k === "c" || k === "x") && ids.length && !textSelected()) {
        e.preventDefault();
        s.setClip(k === "c" ? "copy" : "cut", ids);
      } else if (k === "v" && s.clip) {
        e.preventDefault();
        void s.paste(project, page);
      } else if (k === "d" && ids.length) {
        e.preventDefault();
        void s.duplicate(ids);
      } else if (k === "l" && ids.length === 1) {
        const a = s.items[ids[0]!];
        if (!a) return;
        e.preventDefault();
        void copyText(a.link).then((ok) => s.notify(ok ? `Copied the link of ${a.name}` : "The copy did not work", !ok));
      } else if (k === "a") {
        const el = document.activeElement;
        if (el && el !== document.body && !el.closest(".react-flow, .sidebar")) return;
        e.preventDefault();
        s.select(onPage(s.items, project, page).map((a) => a.id));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      view.center = null;
    };
  }, [project, page, rf, store]);
}

function useFrameZoomStyle(): void {
  const store = useStoreApi();
  useEffect(() => {
    const update = () => {
      const { domNode, transform } = store.getState();
      domNode?.style.setProperty("--frame-zoom", String(transform[2]));
      domNode?.style.setProperty("--chrome-zoom", String(Math.max(transform[2], CHROME_MIN_ZOOM)));
    };
    update();
    return store.subscribe((state, previous) => {
      if (state.transform[2] !== previous.transform[2] || state.domNode !== previous.domNode) update();
    });
  }, [store]);
}

function MenuIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function FitIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function PlugIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6 1.75v3M10 1.75v3M4.25 4.75h7.5V7.5a3.75 3.75 0 0 1-7.5 0zM8 11.25v3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function FocusIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="4" y="1.75" width="8" height="12.5" rx="1.75" stroke="currentColor" strokeWidth="1.5" />
      <path d="M7 6.25v3.5L9.75 8z" fill="currentColor" />
    </svg>
  );
}

function MobileBar({ pageName, count, onMenu, onFocus }: { pageName: string; count: number; onMenu: () => void; onFocus: () => void }) {
  const rf = useReactFlow();
  const showAgents = useAbs((s) => s.showAgents);
  return (
    <Panel position="bottom-center" className="mbar">
      <button type="button" className="mbar-page" onClick={onMenu} aria-label={`Pages and abstractions, page ${pageName}`}>
        <MenuIcon />
        <span className="mbar-name">{pageName}</span>
        <span className="mbar-count">{count}</span>
      </button>
      <button type="button" className="mbar-icon" title="Show all" aria-label="Show all abstractions" onClick={() => void rf.fitView({ padding: 0.12, maxZoom: 1, duration: 300 })}>
        <FitIcon />
      </button>
      <button type="button" className="mbar-icon" title="Focus view" aria-label="Focus view: one abstraction at a time, swipe for the next" disabled={count === 0} onClick={onFocus}>
        <FocusIcon />
      </button>
      <button
        type="button"
        className="mbar-icon"
        title="Connect agents"
        aria-label="Connect agents"
        onClick={() => {
          useAbs.getState().select([]);
          showAgents(true);
        }}
      >
        <PlugIcon />
      </button>
    </Panel>
  );
}

export function Canvas({ project, page, pageName, onMenu, onFocus }: { project: string; page: string; pageName: string; onMenu: () => void; onFocus: () => void }) {
  const mobile = useMobile();
  const items = useAbs((s) => s.items);
  const selected = useAbs((s) => s.selected);
  const select = useAbs((s) => s.select);
  const setGesture = useAbs((s) => s.setGesture);
  const savePosition = useAbs((s) => s.savePosition);
  const interacting = useAbs((s) => isInteracting(s.gestures));
  const view = `${project}.${page}`;
  const [nodes, setNodes] = useState<FrameNodeType[]>(() => buildNodes(items, project, page, selected, []));
  const [menu, setMenu] = useState<{ x: number; y: number; ids: string[]; at: XY } | null>(null);
  const rf = useReactFlow();
  const saved = useMemo(() => readViewport(view), [view]);

  useFrameZoomStyle();
  useIframeSelect();
  useFocusFrame(nodes);
  useClipboardKeys(project, page);
  const space = useSpaceHeld();
  useCanvasZoom(ZOOM.min, ZOOM.max);
  useHoverWatch();

  useEffect(() => {
    setNodes((prev) => buildNodes(items, project, page, selected, prev));
  }, [items, project, page, selected]);

  const onNodesChange = useCallback(
    (changes: NodeChange<FrameNodeType>[]) => {
      const rest: NodeChange<FrameNodeType>[] = [];
      let next: Set<string> | null = null;
      for (const c of changes) {
        if (c.type !== "select") {
          rest.push(c);
          continue;
        }
        next ??= new Set(useAbs.getState().selected);
        if (c.selected) next.add(c.id);
        else next.delete(c.id);
      }
      if (next) select([...next]);
      if (rest.length) setNodes((ns) => applyNodeChanges(rest, ns));
    },
    [select],
  );

  const onDragStart = useCallback(
    (_: unknown, __: FrameNodeType, dragged: FrameNodeType[]) => {
      for (const n of dragged) busy.add(n.id);
      setGesture("drag", true);
    },
    [setGesture],
  );

  const onDragStop = useCallback(
    (_: unknown, __: FrameNodeType, dragged: FrameNodeType[]) => {
      for (const n of dragged) {
        const a = n.data.abs;
        void savePosition(n.id, {
          x: n.position.x,
          y: n.position.y,
          w: n.width ?? n.measured?.width ?? a.position.w,
          h: n.height ?? n.measured?.height ?? a.position.h,
        });
        busy.delete(n.id);
      }
      setGesture("drag", false);
    },
    [savePosition, setGesture],
  );

  const onMoveStart = useCallback(() => setGesture("pan", true), [setGesture]);

  const openMenu = useCallback(
    (e: { preventDefault: () => void; clientX: number; clientY: number }, id: string | null) => {
      e.preventDefault();
      const current = useAbs.getState().selected;
      let ids = current;
      if (id !== null && !current.includes(id)) {
        ids = [id];
        select(ids);
      }
      setMenu({ x: e.clientX, y: e.clientY, ids, at: rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }) });
    },
    [select, rf],
  );

  const onMoveEnd = useCallback(
    (_: unknown, viewport: Viewport) => {
      setGesture("pan", false);
      writeViewport(view, viewport);
    },
    [setGesture, view],
  );

  return (
    <div className="canvas" data-interacting={interacting ? "true" : undefined}>
      <ReactFlow<FrameNodeType>
        nodes={nodes}
        edges={[]}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStart={onDragStart}
        onNodeDragStop={onDragStop}
        onMoveStart={onMoveStart}
        onMoveEnd={onMoveEnd}
        onPaneClick={() => select([])}
        onNodeContextMenu={(e, node) => openMenu(e, node.id)}
        onSelectionContextMenu={(e) => openMenu(e, null)}
        onPaneContextMenu={(e) => {
          select([]);
          openMenu(e, null);
        }}
        onSelectionStart={() => setGesture("select", true)}
        onSelectionEnd={() => setGesture("select", false)}
        colorMode="dark"
        minZoom={ZOOM.min}
        maxZoom={ZOOM.max}
        {...(saved ? { defaultViewport: saved } : { fitView: true, fitViewOptions: { padding: 0.15, maxZoom: 1 } })}
        panOnScroll={!mobile}
        panOnDrag={mobile || space ? true : [1]}
        nodesDraggable={!mobile}
        panActivationKeyCode={null}
        zoomOnPinch
        zoomOnDoubleClick={false}
        selectionOnDrag={!mobile && !space}
        selectionMode={SelectionMode.Partial}
        multiSelectionKeyCode="Shift"
        deleteKeyCode={null}
        nodeDragThreshold={2}
        onlyRenderVisibleElements={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.3} color="var(--dot)" bgColor="var(--ground)" />
        {mobile ? (
          <MobileBar pageName={pageName} count={nodes.length} onMenu={onMenu} onFocus={onFocus} />
        ) : (
          <Controls position="bottom-right" showInteractive={false} fitViewOptions={{ padding: 0.15, maxZoom: 1, duration: 300 }} />
        )}
      </ReactFlow>
      {menu && <FrameMenu x={menu.x} y={menu.y} ids={menu.ids} at={menu.at} onClose={() => setMenu(null)} />}
    </div>
  );
}
