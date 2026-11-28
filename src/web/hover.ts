import { useEffect } from "react";
import { create } from "zustand";
import { isInteracting, useAbs } from "./state.ts";

const HOVER_IN = 250;
const HOVER_OUT = 600;

const useHovered = create<{ id: string | null }>(() => ({ id: null }));

let want: string | null = null;
let last = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

function apply(): void {
  timer = null;
  if (want !== null && isInteracting(useAbs.getState().gestures)) {
    timer = setTimeout(apply, HOVER_IN);
    return;
  }
  useHovered.setState({ id: want });
}

export function pointAt(id: string | null, at: number): void {
  const t = Math.min(at, now());
  if (t < last) return;
  last = t;
  if (id === want) return;
  want = id;
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(apply, id === null ? HOVER_OUT : HOVER_IN);
}

export function now(): number {
  return performance.timeOrigin + performance.now();
}

export function eventTime(e: Event): number {
  const view = (e as UIEvent).view;
  return (view?.performance.timeOrigin ?? performance.timeOrigin) + e.timeStamp;
}

export function nodeOf(el: Element | null): string | null {
  return el?.closest<HTMLElement>(".react-flow__node")?.dataset.id ?? null;
}

export function useFrameHovered(id: string): boolean {
  return useHovered((s) => s.id === id);
}

export function useHoverWatch(): void {
  useEffect(() => {
    const over = (e: PointerEvent) => pointAt(e.target instanceof Element ? nodeOf(e.target) : null, eventTime(e));
    const leave = (e: PointerEvent) => pointAt(null, eventTime(e));
    document.addEventListener("pointerover", over, true);
    document.documentElement.addEventListener("pointerleave", leave);
    return () => {
      document.removeEventListener("pointerover", over, true);
      document.documentElement.removeEventListener("pointerleave", leave);
      pointAt(null, now());
    };
  }, []);
}
