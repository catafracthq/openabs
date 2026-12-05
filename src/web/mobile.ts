import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";

const QUERY = "(max-width: 760px)";

function subscribe(fn: () => void): () => void {
  const m = window.matchMedia(QUERY);
  m.addEventListener("change", fn);
  return () => m.removeEventListener("change", fn);
}

export function useMobile(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false);
}

export function useSheetLift(ref: RefObject<HTMLElement | null>, on: boolean): void {
  useEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const root = document.documentElement;
    const set = () => root.style.setProperty("--sheet-lift", `${el.getBoundingClientRect().height}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--sheet-lift");
    };
  }, [ref, on]);
}

const START = 8;
const SWIPE = 50;

export function useSheetDrag(ref: RefObject<HTMLElement | null>, on: boolean, onUp: (() => void) | null, onDown: () => void): void {
  const up = useRef(onUp);
  const down = useRef(onDown);
  up.current = onUp;
  down.current = onDown;
  useEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const root = document.documentElement;
    let start: { id: number; y: number } | null = null;
    let dragging = false;
    const move = (dy: number) => {
      const shift = dy > 0 ? dy : dy / 4;
      el.style.transform = `translateY(${shift}px)`;
      root.style.setProperty("--sheet-lift", `${Math.max(0, el.offsetHeight - shift)}px`);
    };
    const reset = () => {
      el.style.transition = "";
      el.style.transform = "";
      root.removeAttribute("data-sheet-drag");
      root.style.setProperty("--sheet-lift", `${el.offsetHeight}px`);
    };
    const swallow = (e: MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
    };
    const handle = (target: EventTarget | null) => target instanceof Element && target.closest("[data-sheet-handle]") !== null;
    const onDownEvent = (e: PointerEvent) => {
      if (!e.isPrimary || !handle(e.target)) return;
      start = { id: e.pointerId, y: e.clientY };
      dragging = false;
    };
    const onMove = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const dy = e.clientY - start.y;
      if (!dragging) {
        if (Math.abs(dy) < START) return;
        dragging = true;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {}
        el.style.transition = "none";
        root.setAttribute("data-sheet-drag", "");
      }
      e.preventDefault();
      move(dy);
    };
    const onEnd = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const dy = e.clientY - start.y;
      const was = dragging;
      start = null;
      dragging = false;
      if (!was) return;
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 400);
      reset();
      if (e.type === "pointercancel") return;
      if (dy > SWIPE) down.current();
      else if (dy < -SWIPE) up.current?.();
    };
    el.addEventListener("pointerdown", onDownEvent);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onEnd);
    el.addEventListener("pointercancel", onEnd);
    return () => {
      el.removeEventListener("pointerdown", onDownEvent);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onEnd);
      el.removeEventListener("pointercancel", onEnd);
      el.style.transform = "";
      el.style.transition = "";
      root.removeAttribute("data-sheet-drag");
    };
  }, [ref, on]);
}
