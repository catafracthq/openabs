import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { viewPath } from "./api.ts";
import { MOD, copyText } from "./copy.ts";
import { plural } from "./Projects.tsx";
import { currentPage, onPage, useAbs, type XY } from "./state.ts";

function buttonsOf(panel: Element | null): HTMLButtonElement[] {
  return [...(panel?.querySelectorAll<HTMLButtonElement>(":scope > button:not(:disabled)") ?? [])];
}

function step(root: HTMLElement | null, by: number): void {
  const active = document.activeElement as HTMLElement | null;
  const panel = active?.closest(".menu-panel") ?? root;
  const buttons = buttonsOf(panel);
  const i = buttons.indexOf(active as HTMLButtonElement);
  buttons[(i + by + buttons.length) % buttons.length]?.focus();
}

function Floating({ x, y, up, label, onClose, children }: { x: number; y: number; up?: boolean; label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const top = up ? y - r.height : y;
    setPos({ x: Math.max(8, Math.min(x, innerWidth - r.width - 8)), y: Math.max(8, Math.min(top, innerHeight - r.height - 8)) });
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [x, y, up]);

  useEffect(() => {
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as globalThis.Node)) onClose();
    };
    const close = () => onClose();
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("contextmenu", away, true);
    window.addEventListener("wheel", away, { passive: true, capture: true });
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("contextmenu", away, true);
      window.removeEventListener("wheel", away, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      className="menu menu-panel"
      role="menu"
      aria-label={label}
      style={{ left: pos.x, top: pos.y }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          onClose();
        }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          step(ref.current, e.key === "ArrowDown" ? 1 : -1);
        }
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

function Item({ label, keys, disabled, onClick }: { label: string; keys?: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" role="menuitem" className="menu-item" disabled={disabled} onClick={onClick}>
      <span className="menu-label">{label}</span>
      {keys && <kbd className="menu-keys">{keys}</kbd>}
    </button>
  );
}

function Sep() {
  return <div className="menu-sep" role="separator" />;
}

export function FrameMenu({ x, y, ids, at, onClose }: { x: number; y: number; ids: string[]; at?: XY; onClose: () => void }) {
  const a = useAbs((s) => (ids.length === 1 ? s.items[ids[0]!] : undefined));
  const clip = useAbs((s) => s.clip);
  const run = (f: () => void) => () => {
    onClose();
    f();
  };
  const paste = run(() => {
    const c = currentPage();
    if (c) void useAbs.getState().paste(c.project, c.page, at);
  });
  const label = ids.length === 0 ? "Canvas" : a ? a.name : plural(ids.length, "abstraction");
  return (
    <Floating x={x} y={y} label={label} onClose={onClose}>
      {ids.length > 0 && (
        <div className="menu-title" role="presentation">
          {a ? a.name : `${plural(ids.length, "abstraction")} selected`}
        </div>
      )}
      {ids.length > 0 && <Item label="Copy" keys={`${MOD}C`} onClick={run(() => useAbs.getState().setClip("copy", ids))} />}
      {ids.length > 0 && <Item label="Cut" keys={`${MOD}X`} onClick={run(() => useAbs.getState().setClip("cut", ids))} />}
      <Item label={`${at ? "Paste here" : "Paste"}${clip?.mode === "cut" ? " (move)" : ""}`} keys={`${MOD}V`} disabled={!clip} onClick={paste} />
      {ids.length > 0 && <Item label="Duplicate" keys={`${MOD}D`} onClick={run(() => void useAbs.getState().duplicate(ids))} />}
      {a && (
        <>
          <Sep />
          <Item label="Copy link" keys={`${MOD}L`} onClick={run(() => void copyText(a.link))} />
          <Item label="Copy human link" onClick={run(() => void copyText(`[${a.name}](${a.link})`))} />
          <Item label="Open in a new tab" onClick={run(() => window.open(viewPath(a.id), "_blank", "noreferrer"))} />
        </>
      )}
      {ids.length === 0 && (
        <Item
          label="Select all"
          keys={`${MOD}A`}
          onClick={run(() => {
            const c = currentPage();
            const s = useAbs.getState();
            if (c) s.select(onPage(s.items, c.project, c.page).map((x) => x.id));
          })}
        />
      )}
    </Floating>
  );
}
