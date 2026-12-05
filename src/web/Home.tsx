import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fileUrl, type AbstractionDTO, type ProjectDTO } from "./api.ts";
import { formatAge } from "./Inspector.tsx";
import { Avatar, NameInput, Plus, plural } from "./Projects.tsx";
import { onPage, pageOf, useAbs } from "./state.ts";

const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;

function Thumb({ list }: { list: AbstractionDTO[] }) {
  const uid = useId();
  if (list.length === 0) {
    return (
      <span className="card-empty">
        <span className="card-empty-frame" aria-hidden="true" />
        Empty
      </span>
    );
  }
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const a of list) {
    x0 = Math.min(x0, a.position.x);
    y0 = Math.min(y0, a.position.y - 40);
    x1 = Math.max(x1, a.position.x + a.position.w);
    y1 = Math.max(y1, a.position.y + a.position.h);
  }
  const size = Math.max(x1 - x0, (y1 - y0) * 1.6);
  const pad = size * 0.07;
  const s = size / 260;
  return (
    <svg className="card-thumb" viewBox={`${x0 - pad} ${y0 - pad} ${x1 - x0 + pad * 2} ${y1 - y0 + pad * 2}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {list.map((a, i) => {
        const { x, y, w, h } = a.position;
        const live = a.hasRun && a.run.status === "running";
        const image = a.shown && IMAGE.test(a.shown) ? fileUrl(a.id, a.shown) : null;
        const clip = `${uid}-${i}`;
        return (
          <g key={a.id}>
            <rect x={x} y={y - 16 * s} width={Math.min(w * 0.5, 70 * s)} height={5 * s} rx={2.5 * s} fill="#5c5c5c" />
            {live && <circle cx={x + w - 4 * s} cy={y - 13.5 * s} r={3.5 * s} fill="var(--accent)" />}
            <clipPath id={clip}>
              <rect x={x} y={y} width={w} height={h} rx={4 * s} />
            </clipPath>
            <rect x={x} y={y} width={w} height={h} rx={4 * s} fill="#1c1c1c" />
            {image ? (
              <image href={image} x={x} y={y} width={w} height={h} preserveAspectRatio="xMidYMid meet" clipPath={`url(#${clip})`} />
            ) : (
              <g fill="#2e2e2e">
                <rect x={x + w * 0.08} y={y + h * 0.12} width={w * 0.46} height={Math.max(6 * s, h * 0.06)} rx={2 * s} />
                <rect x={x + w * 0.08} y={y + h * 0.26} width={w * 0.78} height={Math.max(4 * s, h * 0.035)} rx={2 * s} />
                <rect x={x + w * 0.08} y={y + h * 0.34} width={w * 0.66} height={Math.max(4 * s, h * 0.035)} rx={2 * s} />
                <rect x={x + w * 0.08} y={y + h * 0.48} width={w * 0.84} height={h * 0.38} rx={3 * s} fill="#262626" />
              </g>
            )}
            <rect x={x} y={y} width={w} height={h} rx={4 * s} fill="none" stroke="#454545" strokeWidth={1.4 * s} />
          </g>
        );
      })}
    </svg>
  );
}

type MenuItem = { label: string; run: () => void };

function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.max(8, Math.min(x, innerWidth - r.width - 8)), y: Math.max(8, Math.min(y, innerHeight - r.height - 8)) });
    el.querySelector<HTMLButtonElement>("button")?.focus();
  }, [x, y]);

  useEffect(() => {
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as globalThis.Node)) onClose();
    };
    const close = () => onClose();
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("contextmenu", away, true);
    window.addEventListener("wheel", close, { passive: true });
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("contextmenu", away, true);
      window.removeEventListener("wheel", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [onClose]);

  const move = (step: number) => {
    const buttons = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(i + step + buttons.length) % buttons.length]?.focus();
  };

  return createPortal(
    <div
      ref={ref}
      className="menu"
      role="menu"
      style={{ left: pos.x, top: pos.y }}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          onClose();
        }
        if (e.key === "ArrowDown") {
          e.preventDefault();
          move(1);
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          move(-1);
        }
      }}
    >
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          role="menuitem"
          className="menu-item"
          onClick={() => {
            onClose();
            it.run();
          }}
        >
          {it.label}
        </button>
      ))}
    </div>,
    document.body,
  );
}

function latest(list: AbstractionDTO[], p: ProjectDTO): string {
  return list.reduce((t, a) => (a.updated > t ? a.updated : t), p.created);
}

function ProjectCard({ p }: { p: ProjectDTO }) {
  const items = useAbs((s) => s.items);
  const pages = useAbs((s) => s.pages);
  const projects = useAbs((s) => s.projects);
  const openProject = useAbs((s) => s.openProject);
  const renameProject = useAbs((s) => s.renameProject);
  const [renaming, setRenaming] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const open = useRef<HTMLButtonElement>(null);
  const all = useMemo(() => Object.values(items).filter((a) => a.project === p.id), [items, p.id]);
  const current = pageOf(projects, pages, p.id);
  const shown = useMemo(() => {
    const ids = [current?.id, ...p.pages.map((x) => x.id)];
    for (const id of ids) {
      if (!id) continue;
      const list = onPage(items, p.id, id);
      if (list.length > 0) return list;
    }
    return [];
  }, [items, p.id, p.pages, current?.id]);

  const menuAt = (x: number, y: number) => setMenu({ x, y });
  const stopRename = () => {
    setRenaming(false);
    requestAnimationFrame(() => open.current?.focus());
  };

  return (
    <article
      className="card"
      data-menu={menu ? "true" : undefined}
      data-renaming={renaming ? "true" : undefined}
      onClick={() => {
        if (!renaming) openProject(p.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (!renaming) menuAt(e.clientX, e.clientY);
      }}
    >
      <button
        ref={open}
        type="button"
        className="card-open"
        aria-label={`Open ${p.name}`}
        aria-haspopup="menu"
        onKeyDown={(e) => {
          if (e.key === "F2") {
            e.preventDefault();
            setRenaming(true);
          }
          if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            menuAt(r.left + 12, r.top + 12);
          }
        }}
      >
        <Thumb list={shown} />
      </button>
      <div className="card-foot">
        <Avatar p={p} size="big" />
        <div className="card-text">
          {renaming ? (
            <div onClick={(e) => e.stopPropagation()}>
              <NameInput initial={p.name} label="Project name" placeholder="Project name" onDone={(n) => renameProject(p.id, n)} onCancel={stopRename} />
            </div>
          ) : (
            <span className="card-name">{p.name}</span>
          )}
          <span className="card-meta">
            Edited {formatAge(latest(all, p))} · {plural(all.length, "abstraction")}
          </span>
        </div>
        {!renaming && (
          <button
            type="button"
            className="card-more"
            aria-label={`More actions for ${p.name}`}
            aria-haspopup="menu"
            onClick={(e) => {
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              menuAt(r.right - 140, r.bottom + 4);
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="3.5" cy="8" r="1.4" fill="currentColor" />
              <circle cx="8" cy="8" r="1.4" fill="currentColor" />
              <circle cx="12.5" cy="8" r="1.4" fill="currentColor" />
            </svg>
          </button>
        )}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "Open", run: () => openProject(p.id) },
            { label: "Rename", run: () => setRenaming(true) },
          ]}
        />
      )}
    </article>
  );
}

function NewProject() {
  const addProject = useAbs((s) => s.addProject);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const make = () => {
    setBusy(true);
    setError(null);
    addProject().then(
      () => setBusy(false),
      (e: unknown) => {
        setBusy(false);
        setError(e instanceof Error ? e.message : String(e));
      },
    );
  };
  return (
    <button type="button" className="card card-new" onClick={make} disabled={busy} data-failed={error ? "true" : undefined}>
      <span className="card-new-art">
        <span className="card-new-plus">
          <Plus />
        </span>
      </span>
      <span className="card-foot">
        <span className="card-text">
          <span className="card-name">{busy ? "Creating" : "New project"}</span>
          <span className="card-meta">{error ?? "Starts with one empty page"}</span>
        </span>
      </span>
    </button>
  );
}

export function Home() {
  const projects = useAbs((s) => s.projects);
  const total = useAbs((s) => Object.keys(s.items).length);
  const sorted = useMemo(() => [...projects].sort((a, b) => a.created.localeCompare(b.created)), [projects]);

  return (
    <main className="home" aria-label="Projects">
      <div className="home-inner">
        <header className="home-head">
          <h1>Projects</h1>
          <p>
            {plural(projects.length, "project")} · {plural(total, "abstraction")}
          </p>
        </header>
        <div className="home-grid">
          <NewProject />
          {sorted.map((p) => (
            <ProjectCard key={p.id} p={p} />
          ))}
        </div>
      </div>
    </main>
  );
}
