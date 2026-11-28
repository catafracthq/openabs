import { memo, useEffect, useRef, useState } from "react";
import { NodeResizer, type Node, type NodeProps } from "@xyflow/react";
import { viewPath, type AbstractionDTO } from "./api.ts";
import { copyText } from "./copy.ts";
import { useFrameHovered } from "./hover.ts";
import { busy, useAbs } from "./state.ts";
import { guardFrame } from "./zoom.ts";

export type FrameData = { abs: AbstractionDTO };
export type FrameNodeType = Node<FrameData, "frame">;

export const MIN_FRAME = { w: 240, h: 160 };

function statusTitle(a: AbstractionDTO): string {
  if (a.run.error) return `${a.run.status}: ${a.run.error}`;
  if (a.run.port !== null && a.run.status === "running") return `running on port ${a.run.port}`;
  return a.run.status;
}

function CopyIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
      <path d="M10.5 3.5v-.5A1.5 1.5 0 0 0 9 1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 8.5l3.2 3L13 4.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ExternalIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M9 2.5h4.5V7M13.5 2.5L7 9M11.5 9.5v3a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function FilesIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M1.75 4.25a1.5 1.5 0 0 1 1.5-1.5h2.6l1.5 1.6h5.4a1.5 1.5 0 0 1 1.5 1.5v6.4a1.5 1.5 0 0 1-1.5 1.5h-9.5a1.5 1.5 0 0 1-1.5-1.5z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

export function NameField({ id, name, className }: { id: string; name: string; className: string }) {
  const rename = useAbs((s) => s.rename);
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (draft !== null) input.current?.select();
  }, [draft !== null]);
  const commit = () => {
    if (draft === null) return;
    const next = draft;
    setDraft(null);
    rename(id, next).then(
      () => setFailed(false),
      () => setFailed(true),
    );
  };
  if (draft === null) {
    return (
      <span
        className={className}
        data-failed={failed ? "true" : undefined}
        title={failed ? "The rename did not work. Double-click to try again." : `${name} (double-click to rename)`}
        onDoubleClick={(e) => {
          e.stopPropagation();
          setDraft(name);
        }}
      >
        {name}
      </span>
    );
  }
  return (
    <input
      ref={input}
      className={`${className} name-input nodrag nopan`}
      value={draft}
      size={Math.max(4, draft.length + 1)}
      aria-label="Abstraction name"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit();
        if (e.key === "Escape") setDraft(null);
      }}
    />
  );
}

function PlayIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 2.5v11l9.5-5.5z" fill="currentColor" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="3" y="3" width="10" height="10" rx="1.5" fill="currentColor" />
    </svg>
  );
}

function CopyLinkButton({ link }: { link: string }) {
  const [state, setState] = useState<"idle" | "ok" | "fail">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);
  const onClick = async () => {
    const ok = await copyText(link);
    setState(ok ? "ok" : "fail");
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 1600);
  };
  return (
    <button
      type="button"
      className="frame-button nodrag"
      data-state={state}
      title={state === "fail" ? `Copy did not work. The link is ${link}` : `Copy ${link}`}
      onClick={() => void onClick()}
    >
      {state === "ok" ? <CheckIcon /> : <CopyIcon />}
      <span>{state === "ok" ? "Copied" : state === "fail" ? "Copy failed" : "Copy link"}</span>
    </button>
  );
}

const WARM_UP = 3000;

function tellFrame(frame: HTMLIFrameElement | null, on: boolean): void {
  frame?.contentWindow?.postMessage({ openabs: "canvas", kind: on ? "play" : "pause" }, "*");
}

function FrameBody({ a, live }: { a: AbstractionDTO; live: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [focused, setFocused] = useState(false);
  const [warm, setWarm] = useState(true);
  const on = live || focused || warm;
  useEffect(() => {
    setLoaded(false);
    setWarm(true);
  }, [a.hash]);
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => setWarm(false), WARM_UP);
    return () => clearTimeout(t);
  }, [loaded]);
  useEffect(() => {
    if (loaded) tellFrame(frame.current, on);
  }, [loaded, on]);
  return (
    <div className="frame-body">
      <iframe
        key={a.hash}
        ref={frame}
        className="frame-iframe nodrag nopan"
        src={viewPath(a.id)}
        title={a.name}
        allow="clipboard-read; clipboard-write; fullscreen; autoplay"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onLoad={(e) => {
          setLoaded(true);
          guardFrame(e.currentTarget);
          tellFrame(e.currentTarget, on);
        }}
      />
      {!loaded && (
        <div className="frame-loading" role="status">
          <span className="frame-spinner" aria-hidden="true" />
          <span>Loading</span>
        </div>
      )}
    </div>
  );
}

export const FrameNode = memo(function FrameNode({ id, data, selected }: NodeProps<FrameNodeType>) {
  const a = data.abs;
  const setGesture = useAbs((s) => s.setGesture);
  const savePosition = useAbs((s) => s.savePosition);
  const toggleRun = useAbs((s) => s.toggleRun);
  const inspected = useAbs((s) => s.inspected === id);
  const single = useAbs((s) => s.selected.length === 1);
  const cut = useAbs((s) => s.clip?.mode === "cut" && s.clip.ids.includes(id));
  const active = a.hasRun && a.run.status !== "stopped" && a.run.status !== "failed";
  const hovered = useFrameHovered(id);
  const live = inspected || hovered;

  return (
    <div className="frame" data-live={live ? "true" : undefined} data-selected={selected ? "true" : undefined} data-inspected={inspected ? "true" : undefined} data-cut={cut ? "true" : undefined}>
      <div className="frame-chrome">
        <div className="frame-bar frame-drag">
          <NameField id={id} name={a.name} className="frame-name" />
          {a.hasRun && (
            <span className="frame-status" data-status={a.run.status} title={statusTitle(a)}>
              <span className="frame-dot" aria-hidden="true" />
              <span className="frame-status-text">{a.run.status}</span>
            </span>
          )}
          <span className="frame-actions">
            {a.hasRun && (
              <button
                type="button"
                className="frame-button frame-icon-button nodrag"
                title={active ? "Stop the run" : "Start the run"}
                aria-label={active ? "Stop the run" : "Start the run"}
                onClick={() => void toggleRun(id)}
              >
                {active ? <StopIcon /> : <PlayIcon />}
              </button>
            )}
            <a
              className="frame-button frame-icon-button nodrag"
              href={viewPath(id)}
              target="_blank"
              rel="noreferrer"
              title="Open the iframe page in a new tab"
              aria-label="Open the iframe page in a new tab"
            >
              <ExternalIcon />
            </a>
            <CopyLinkButton link={a.link} />
          </span>
        </div>
      </div>
      <FrameBody a={a} live={live} />
      <div className="frame-ring" aria-hidden="true" />
      <NodeResizer
        isVisible={selected && single}
        minWidth={MIN_FRAME.w}
        minHeight={MIN_FRAME.h}
        color="var(--accent)"
        handleClassName="frame-handle"
        lineClassName="frame-line"
        onResizeStart={() => {
          busy.add(id);
          setGesture("resize", true);
        }}
        onResizeEnd={(_, p) => {
          void savePosition(id, { x: p.x, y: p.y, w: p.width, h: p.height });
          busy.delete(id);
          setGesture("resize", false);
        }}
      />
    </div>
  );
});
