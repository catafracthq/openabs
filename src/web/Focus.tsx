import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { viewPath, type AbstractionDTO } from "./api.ts";
import { useAbs } from "./state.ts";
import { guardFrame } from "./zoom.ts";

const GAP = 12;

function byPlace(a: AbstractionDTO, b: AbstractionDTO): number {
  return a.position.y - b.position.y || a.position.x - b.position.x || a.id.localeCompare(b.id);
}

function useBox(ref: RefObject<HTMLElement | null>): { w: number; h: number } {
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return box;
}

function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function HandIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6 8V2.75a1 1 0 0 1 2 0V7.5M8 7V2.25a1 1 0 0 1 2 0V7.5M10 7.25V3.5a1 1 0 0 1 2 0v5.75a4.75 4.75 0 0 1-4.75 4.75h-.4a4 4 0 0 1-3.2-1.6L2 9.5a1.1 1.1 0 0 1 1.7-1.4L6 10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SwipeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 2v12M5 4.5L8 1.75l3 2.75M5 11.5l3 2.75 3-2.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Slide({ a, box, near, current, interact }: { a: AbstractionDTO; box: { w: number; h: number }; near: boolean; current: boolean; interact: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const w = Math.max(1, a.position.w);
  const h = Math.max(1, a.position.h);
  const k = box.w && box.h ? Math.min((box.w - GAP * 2) / w, (box.h - GAP * 2) / h) : 0;
  useEffect(() => setLoaded(false), [a.hash, near]);
  useEffect(() => {
    if (loaded) frame.current?.contentWindow?.postMessage({ openabs: "canvas", kind: current ? "play" : "pause" }, "*");
  }, [loaded, current]);
  return (
    <section className="focus-slide" aria-label={a.name} aria-current={current ? "true" : undefined}>
      <div className="focus-box" style={{ width: w * k, height: h * k }}>
        {near && k > 0 && (
          <iframe
            key={a.hash}
            ref={frame}
            className="focus-iframe"
            src={viewPath(a.id)}
            title={a.name}
            tabIndex={interact && current ? 0 : -1}
            allow="clipboard-read; clipboard-write; fullscreen; autoplay"
            style={{ width: w, height: h, transform: `scale(${k})` }}
            onLoad={(e) => {
              setLoaded(true);
              guardFrame(e.currentTarget);
            }}
          />
        )}
        {!loaded && (
          <div className="frame-loading" role="status">
            <span className="frame-spinner" aria-hidden="true" />
            <span>Loading</span>
          </div>
        )}
      </div>
    </section>
  );
}

export function Focus({ project, page, onClose }: { project: string; page: string; onClose: () => void }) {
  const items = useAbs((s) => s.items);
  const list = useMemo(() => Object.values(items).filter((a) => a.project === project && a.page === page).sort(byPlace), [items, project, page]);
  const feed = useRef<HTMLDivElement>(null);
  const box = useBox(feed);
  const [index, setIndex] = useState(() => {
    const s = useAbs.getState();
    const want = s.inspected ?? s.selected[0] ?? null;
    return Math.max(0, list.findIndex((a) => a.id === want));
  });
  const [interact, setInteract] = useState(false);
  const shown = list[Math.min(index, list.length - 1)];
  const anchor = useRef(shown?.id ?? null);
  anchor.current = shown?.id ?? null;

  useLayoutEffect(() => {
    const el = feed.current;
    if (!el || !box.h) return;
    const at = list.findIndex((a) => a.id === anchor.current);
    el.scrollTo({ top: Math.max(0, at) * box.h, behavior: "instant" as ScrollBehavior });
  }, [box.h, list]);

  useEffect(() => {
    const el = feed.current;
    if (!el || !box.h) return;
    const onScroll = () => {
      if (Math.abs(el.clientHeight - box.h) > 1) return;
      const i = Math.round(el.scrollTop / box.h);
      setIndex((prev) => (prev === i ? prev : Math.min(Math.max(0, i), list.length - 1)));
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [box.h, list.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (interact) setInteract(false);
        else onClose();
        return;
      }
      if (interact) return;
      const step = e.key === "ArrowDown" || e.key === "PageDown" ? 1 : e.key === "ArrowUp" || e.key === "PageUp" ? -1 : 0;
      if (!step || !feed.current) return;
      e.preventDefault();
      feed.current.scrollTo({ top: Math.min(Math.max(0, index + step), list.length - 1) * box.h, behavior: "smooth" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [interact, index, box.h, list.length, onClose]);

  useEffect(() => {
    if (!list.length) onClose();
  }, [list.length, onClose]);

  useEffect(() => setInteract(false), [shown?.id]);

  return (
    <div className="focus" role="dialog" aria-modal="true" aria-label="Focus view" data-interact={interact ? "true" : undefined}>
      <div className="focus-feed" ref={feed}>
        {list.map((a, i) => (
          <Slide key={a.id} a={a} box={box} near={Math.abs(i - index) <= 1} current={i === index} interact={interact} />
        ))}
      </div>
      <div className="focus-top">
        <button type="button" className="focus-button focus-close" aria-label="Close the focus view" title="Close" onClick={onClose}>
          <CloseIcon />
        </button>
        <div className="focus-title">
          <span className="focus-name">{shown?.name}</span>
          <span className="focus-count">
            {Math.min(index, list.length - 1) + 1} / {list.length}
          </span>
        </div>
      </div>
      <div className="focus-bottom">
        {!interact && list.length > 1 && (
          <span className="focus-hint" aria-hidden="true">
            <SwipeIcon />
            Swipe for the next one
          </span>
        )}
        <button
          type="button"
          className="focus-button focus-interact"
          aria-pressed={interact}
          onClick={() => setInteract((v) => !v)}
        >
          {interact ? <SwipeIcon /> : <HandIcon />}
          <span>{interact ? "Done" : "Interact"}</span>
        </button>
      </div>
    </div>
  );
}
