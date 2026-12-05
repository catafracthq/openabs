import { useEffect } from "react";
import { useReactFlow, useStoreApi } from "@xyflow/react";
import { eventTime, nodeOf, now, pointAt } from "./hover.ts";
import { isSpace, pressSpace, releaseSpace, typingIn } from "./space.ts";
import { useAbs } from "./state.ts";

type ZoomApi = {
  at: (x: number, y: number, factor: number) => void;
  step: (dir: 1 | -1 | 0) => void;
  pan: (dx: number, dy: number) => void;
};

const PAN_SPEED = 0.5;

function panDelta(deltaX: number, deltaY: number, deltaMode: number, shift: boolean): { dx: number; dy: number } {
  const unit = deltaMode === 1 ? 20 : deltaMode === 2 ? 400 : 1;
  if (!MAC && shift) return { dx: deltaY * unit, dy: 0 };
  return { dx: deltaX * unit, dy: deltaY * unit };
}

export function canScroll(target: EventTarget | null, dx: number, dy: number): boolean {
  let el = target instanceof Element ? target : null;
  while (el) {
    const win = el.ownerDocument.defaultView;
    const st = win ? win.getComputedStyle(el) : null;
    const root = el === el.ownerDocument.scrollingElement;
    const ox = root ? "auto" : st?.overflowX ?? "visible";
    const oy = root ? "auto" : st?.overflowY ?? "visible";
    const sx = (ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth;
    const sy = (oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight;
    if (sx && dx !== 0 && (dx < 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1)) return true;
    if (sy && dy !== 0 && (dy < 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1)) return true;
    el = el.parentElement;
  }
  return false;
}

const api: { current: ZoomApi | null } = { current: null };

const guarded = new WeakSet<Document>();

const MAC = /Mac|iPhone|iPad/.test(navigator.platform);

function factorOf(deltaY: number, deltaMode: number, ctrl: boolean): number {
  const unit = deltaMode === 1 ? 0.05 : deltaMode === 2 ? 1 : 0.002;
  return Math.pow(2, -deltaY * unit * (ctrl && MAC ? 10 : 1));
}

function wheelFactor(e: WheelEvent): number {
  return factorOf(e.deltaY, e.deltaMode, e.ctrlKey);
}

function keyStep(e: KeyboardEvent): 1 | -1 | 0 | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  if (e.key === "=" || e.key === "+" || e.code === "Equal" || e.code === "NumpadAdd") return 1;
  if (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract") return -1;
  if (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0") return 0;
  return null;
}

function handSpace(): void {
  const active = document.activeElement;
  if (active instanceof HTMLIFrameElement) active.blur();
  window.focus();
  pressSpace();
}

function toTop(win: Window, x: number, y: number): { x: number; y: number } | null {
  let w = win;
  while (w !== window) {
    const el = w.frameElement as HTMLElement | null;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const s = el.offsetWidth ? r.width / el.offsetWidth : 1;
    x = r.left + (el.clientLeft + x) * s;
    y = r.top + (el.clientTop + y) * s;
    w = w.parent;
  }
  return { x, y };
}

function frameToTop(frame: HTMLIFrameElement, x: number, y: number): { x: number; y: number } | null {
  const r = frame.getBoundingClientRect();
  const s = frame.offsetWidth ? r.width / frame.offsetWidth : 1;
  const win = frame.ownerDocument.defaultView;
  if (!win) return null;
  return toTop(win, r.left + (frame.clientLeft + x) * s, r.top + (frame.clientTop + y) * s);
}

type BridgeMessage =
  | { openabs: "canvas"; kind: "wheel"; x: number; y: number; deltaY: number; deltaMode: number; ctrl: boolean }
  | { openabs: "canvas"; kind: "pan"; deltaX: number; deltaY: number; deltaMode: number; shift: boolean }
  | { openabs: "canvas"; kind: "zoom"; dir: 1 | -1 | 0 }
  | { openabs: "canvas"; kind: "space" }
  | { openabs: "canvas"; kind: "spaceup" }
  | { openabs: "canvas"; kind: "pointerdown" }
  | { openabs: "canvas"; kind: "hover"; at?: number };

function topFrame(frame: Element): Element | null {
  let el: Element | null = frame;
  while (el && el.ownerDocument !== document) el = el.ownerDocument.defaultView?.frameElement ?? null;
  return el;
}

function inspectFrame(frame: Element): void {
  const id = nodeOf(topFrame(frame));
  const sel = useAbs.getState().selected;
  if (id && !(sel.length === 1 && sel[0] === id)) useAbs.getState().inspect(id);
}

function childFrame(doc: Document, win: MessageEventSource): HTMLIFrameElement | null {
  for (const f of Array.from(doc.querySelectorAll("iframe"))) if (f.contentWindow === win) return f;
  return null;
}

function onBridge(doc: Document, e: MessageEvent): void {
  const m = e.data as BridgeMessage | null;
  if (!m || typeof m !== "object" || m.openabs !== "canvas" || !e.source) return;
  const frame = childFrame(doc, e.source);
  if (!frame) return;
  if (m.kind === "wheel") {
    if (![m.x, m.y, m.deltaY, m.deltaMode].every((n) => typeof n === "number" && Number.isFinite(n))) return;
    const p = frameToTop(frame, m.x, m.y);
    if (p) api.current?.at(p.x, p.y, factorOf(m.deltaY, m.deltaMode, !!m.ctrl));
  } else if (m.kind === "pan") {
    if (![m.deltaX, m.deltaY, m.deltaMode].every((n) => typeof n === "number" && Number.isFinite(n))) return;
    const d = panDelta(m.deltaX, m.deltaY, m.deltaMode, !!m.shift);
    api.current?.pan(d.dx, d.dy);
  } else if (m.kind === "zoom") {
    if (m.dir === 1 || m.dir === -1 || m.dir === 0) api.current?.step(m.dir);
  } else if (m.kind === "space") {
    handSpace();
  } else if (m.kind === "spaceup") {
    releaseSpace();
  } else if (m.kind === "pointerdown") {
    inspectFrame(frame);
  } else if (m.kind === "hover") {
    pointAt(nodeOf(topFrame(frame)), typeof m.at === "number" && Number.isFinite(m.at) ? m.at : now());
  }
}

const onTopBridge = (e: MessageEvent) => onBridge(document, e);

function watchFrame(frame: HTMLIFrameElement): void {
  const go = () => {
    try {
      if (frame.contentWindow) guardWindow(frame.contentWindow);
    } catch {
      return;
    }
  };
  frame.addEventListener("load", go);
  go();
}

function guardWindow(win: Window): void {
  let doc: Document;
  try {
    doc = win.document;
  } catch {
    return;
  }
  if (!doc || guarded.has(doc)) return;
  guarded.add(doc);
  win.addEventListener(
    "wheel",
    (e) => {
      if (e.defaultPrevented) return;
      if (!(e.ctrlKey || e.metaKey)) {
        const d = panDelta(e.deltaX, e.deltaY, e.deltaMode, e.shiftKey);
        if (canScroll(e.target, d.dx, d.dy)) return;
        e.preventDefault();
        api.current?.pan(d.dx, d.dy);
        return;
      }
      e.preventDefault();
      const p = toTop(win, e.clientX, e.clientY);
      if (p) api.current?.at(p.x, p.y, wheelFactor(e));
    },
    { passive: false },
  );
  win.addEventListener("keydown", (e) => {
    if (e.defaultPrevented) return;
    if (isSpace(e) && !typingIn(e.target)) {
      e.preventDefault();
      handSpace();
      return;
    }
    const dir = keyStep(e);
    if (dir === null) return;
    e.preventDefault();
    api.current?.step(dir);
  });
  win.addEventListener("message", (e) => {
    if (!(win as Window & { __openabsBridge?: boolean }).__openabsBridge) onBridge(doc, e);
  });
  win.addEventListener("pointerdown", (e) => {
    if (e.isTrusted && win.frameElement) inspectFrame(win.frameElement);
  }, true);
  win.addEventListener("pointerover", (e) => {
    if (win.frameElement) pointAt(nodeOf(topFrame(win.frameElement)), eventTime(e));
  }, true);
  win.addEventListener("keyup", (e) => {
    if (e.code === "Space" || e.key === " ") releaseSpace();
  });
  for (const gesture of ["gesturestart", "gesturechange"]) {
    win.addEventListener(gesture, (e) => e.preventDefault(), { passive: false });
  }
  doc.querySelectorAll("iframe").forEach(watchFrame);
  new MutationObserver((records) => {
    for (const r of records) {
      r.addedNodes.forEach((n) => {
        if (n.nodeType !== 1) return;
        const el = n as Element;
        if (el.tagName === "IFRAME") watchFrame(el as HTMLIFrameElement);
        el.querySelectorAll("iframe").forEach(watchFrame);
      });
    }
  }).observe(doc, { childList: true, subtree: true });
}

export function guardFrame(frame: HTMLIFrameElement): void {
  watchFrame(frame);
}

export function useCanvasZoom(min: number, max: number): void {
  const rf = useReactFlow();
  const store = useStoreApi();
  useEffect(() => {
    api.current = {
      at: (x, y, factor) => {
        const dom = store.getState().domNode;
        if (!dom) return;
        const r = dom.getBoundingClientRect();
        const { x: vx, y: vy, zoom } = rf.getViewport();
        const k = Math.min(max, Math.max(min, zoom * factor));
        const px = x - r.left;
        const py = y - r.top;
        void rf.setViewport({ x: px - ((px - vx) * k) / zoom, y: py - ((py - vy) * k) / zoom, zoom: k });
      },
      step: (dir) => {
        if (dir === 1) void rf.zoomIn({ duration: 150 });
        else if (dir === -1) void rf.zoomOut({ duration: 150 });
        else void rf.zoomTo(1, { duration: 150 });
      },
      pan: (dx, dy) => {
        const { x, y, zoom } = rf.getViewport();
        void rf.setViewport({ x: x - dx * PAN_SPEED, y: y - dy * PAN_SPEED, zoom });
      },
    };
    const onWheel = (e: WheelEvent) => {
      if (e.defaultPrevented) return;
      if (!(e.ctrlKey || e.metaKey)) {
        const d = panDelta(e.deltaX, e.deltaY, e.deltaMode, e.shiftKey);
        if (Math.abs(d.dx) > Math.abs(d.dy) && !canScroll(e.target, d.dx, 0)) e.preventDefault();
        return;
      }
      e.preventDefault();
      const dom = store.getState().domNode;
      if (dom && e.target instanceof Node && dom.contains(e.target)) api.current?.at(e.clientX, e.clientY, wheelFactor(e));
    };
    const onKey = (e: KeyboardEvent) => {
      const dir = keyStep(e);
      if (dir === null || e.defaultPrevented) return;
      e.preventDefault();
      api.current?.step(dir);
    };
    const onGesture = (e: Event) => e.preventDefault();
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    window.addEventListener("gesturestart", onGesture, { passive: false });
    window.addEventListener("gesturechange", onGesture, { passive: false });
    window.addEventListener("message", onTopBridge);
    document.querySelectorAll<HTMLIFrameElement>(".react-flow iframe").forEach(watchFrame);
    return () => {
      api.current = null;
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("gesturestart", onGesture);
      window.removeEventListener("gesturechange", onGesture);
      window.removeEventListener("message", onTopBridge);
    };
  }, [rf, store, min, max]);
}
