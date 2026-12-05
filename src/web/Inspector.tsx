import { useEffect, useMemo, useRef, useState } from "react";
import { fileUrl, readFile, type AbstractionDTO, type FileEntry } from "./api.ts";
import { MOD, copyText } from "./copy.ts";
import { AgentPanel } from "./Agents.tsx";
import { FilesIcon } from "./FrameNode.tsx";
import { plural } from "./Projects.tsx";
import { useMobile, useSheetDrag, useSheetLift } from "./mobile.ts";
import { useAbs } from "./state.ts";

const IMAGE = new Set(["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "ico", "bmp"]);
const VIDEO = new Set(["mp4", "webm", "mov", "m4v"]);
const AUDIO = new Set(["mp3", "wav", "ogg", "m4a", "flac", "aac"]);
const TEXT_LIMIT = 256 * 1024;
const LINE_LIMIT = 4000;

type Dir = { kind: "dir"; name: string; path: string; children: Node[]; size: number; count: number };
type Leaf = { kind: "file"; name: string; path: string; size: number };
type Node = Dir | Leaf;

type Preview =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "text"; lines: string[]; cut: boolean }
  | { kind: "image" | "video" | "audio"; url: string }
  | { kind: "binary" };

function extOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : name.toLowerCase();
}

function kindOf(path: string): string {
  const ext = extOf(path);
  if (ext === "human") return "human";
  if (["ts", "tsx", "js", "jsx", "mjs", "cjs"].includes(ext)) return "code";
  if (ext === "json" || ext === "lock") return "data";
  if (["md", "txt"].includes(ext)) return "doc";
  if (["html", "htm"].includes(ext)) return "html";
  if (["css", "scss"].includes(ext)) return "style";
  if (ext === "sh" || ext === "dockerfile") return "run";
  if (IMAGE.has(ext) || VIDEO.has(ext) || AUDIO.has(ext)) return "media";
  return "other";
}

function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function formatAge(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (!Number.isFinite(s)) return "";
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

function buildTree(files: FileEntry[]): Dir {
  const root: Dir = { kind: "dir", name: "", path: "", children: [], size: 0, count: 0 };
  for (const f of files) {
    const parts = f.path.split("/");
    let dir = root;
    for (let i = 0; i < parts.length - 1; i++) {
      dir.size += f.size;
      dir.count += 1;
      const path = parts.slice(0, i + 1).join("/");
      let next = dir.children.find((c): c is Dir => c.kind === "dir" && c.path === path);
      if (!next) {
        next = { kind: "dir", name: parts[i]!, path, children: [], size: 0, count: 0 };
        dir.children.push(next);
      }
      dir = next;
    }
    dir.size += f.size;
    dir.count += 1;
    dir.children.push({ kind: "file", name: parts[parts.length - 1]!, path: f.path, size: f.size });
  }
  const sort = (d: Dir) => {
    d.children.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1));
    for (const c of d.children) if (c.kind === "dir") sort(c);
  };
  sort(root);
  return root;
}

function firstFile(a: AbstractionDTO): string | null {
  const has = (p: string | null) => p !== null && a.files.some((f) => f.path === p);
  if (has(a.open)) return a.open;
  if (has(a.shown)) return a.shown;
  if (a.files.some((f) => f.path === "run.sh")) return "run.sh";
  return a.files[0]?.path ?? null;
}

function FileGlyph({ path }: { path: string }) {
  return (
    <svg className="tree-glyph" data-kind={kindOf(path)} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 1.75h5.25L12.5 5v8.25a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10.5a1 1 0 0 1 1-1z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M9 1.75V5.25h3.5" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg className="tree-chevron" data-open={open ? "true" : undefined} width="10" height="10" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 3.5L10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 4h11M6.5 4V2.75h3V4M4 4l.7 9.1a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9L12 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Tags({ a, path }: { a: AbstractionDTO; path: string }) {
  return (
    <>
      {a.shown === path && (
        <span className="tag" data-tag="shown" title="The iframe page shows this file">
          <span>shown</span>
        </span>
      )}
      {a.open === path && (
        <span className="tag" data-tag="open" title="The human reader opens this file">
          <span>open</span>
        </span>
      )}
      {path === "run.sh" && (
        <span className="tag" data-tag="run" title="openabs runs this script in a container">
          <span>run</span>
        </span>
      )}
    </>
  );
}

function Tree({
  a,
  dir,
  depth,
  collapsed,
  toggle,
  selected,
  select,
}: {
  a: AbstractionDTO;
  dir: Dir;
  depth: number;
  collapsed: Set<string>;
  toggle: (path: string) => void;
  selected: string | null;
  select: (path: string) => void;
}) {
  return (
    <>
      {dir.children.map((n) => {
        const pad = { paddingLeft: 10 + depth * 14 };
        if (n.kind === "dir") {
          const open = !collapsed.has(n.path);
          return (
            <div key={`d:${n.path}`} role="group">
              <button type="button" className="tree-row tree-dir" style={pad} aria-expanded={open} onClick={() => toggle(n.path)}>
                <Chevron open={open} />
                <span className="tree-name">{n.name}</span>
                <span className="tree-count">
                  <span>{n.count}</span>
                </span>
                <span className="tree-size">{formatSize(n.size)}</span>
              </button>
              {open && <Tree a={a} dir={n} depth={depth + 1} collapsed={collapsed} toggle={toggle} selected={selected} select={select} />}
            </div>
          );
        }
        return (
          <button
            key={`f:${n.path}`}
            type="button"
            className="tree-row tree-file"
            style={pad}
            data-selected={selected === n.path ? "true" : undefined}
            aria-current={selected === n.path ? "true" : undefined}
            onClick={() => select(n.path)}
          >
            <span className="tree-gap" />
            <FileGlyph path={n.path} />
            <span className="tree-name">{n.name}</span>
            <Tags a={a} path={n.path} />
            <span className="tree-size">{formatSize(n.size)}</span>
          </button>
        );
      })}
    </>
  );
}

function usePreview(id: string, path: string | null, hash: string): Preview | null {
  const [preview, setPreview] = useState<Preview | null>(null);
  useEffect(() => {
    if (!path) {
      setPreview(null);
      return;
    }
    let alive = true;
    let url: string | null = null;
    setPreview({ kind: "loading" });
    readFile(id, path).then(
      async (blob) => {
        if (!alive) return;
        const ext = extOf(path);
        const media = IMAGE.has(ext) ? "image" : VIDEO.has(ext) ? "video" : AUDIO.has(ext) ? "audio" : null;
        if (media) {
          const typed = ext === "svg" && blob.type !== "image/svg+xml" ? new Blob([blob], { type: "image/svg+xml" }) : blob;
          url = URL.createObjectURL(typed);
          setPreview({ kind: media, url });
          return;
        }
        const head = new Uint8Array(await blob.slice(0, 8192).arrayBuffer());
        if (!alive) return;
        if (head.includes(0)) {
          setPreview({ kind: "binary" });
          return;
        }
        const text = await blob.slice(0, TEXT_LIMIT).text();
        if (!alive) return;
        let lines = text.split("\n");
        if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
        const cut = blob.size > TEXT_LIMIT || lines.length > LINE_LIMIT;
        if (lines.length > LINE_LIMIT) lines = lines.slice(0, LINE_LIMIT);
        setPreview({ kind: "text", lines, cut });
      },
      (e: unknown) => {
        if (alive) setPreview({ kind: "error", message: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, path, hash]);
  return preview;
}

function PreviewPane({ a, path }: { a: AbstractionDTO; path: string }) {
  const preview = usePreview(a.id, path, a.hash);
  const [wrap, setWrap] = useState(false);
  const [copied, setCopied] = useState(false);
  const entry = a.files.find((f) => f.path === path);
  const slash = path.lastIndexOf("/");
  const text = preview?.kind === "text" ? preview.lines.join("\n") : null;

  return (
    <section className="preview" aria-label={`Contents of ${path}`}>
      <div className="preview-head">
        <FileGlyph path={path} />
        <span className="preview-path" title={path}>
          {slash >= 0 && <span className="preview-dir">{path.slice(0, slash + 1)}</span>}
          {path.slice(slash + 1)}
        </span>
        {entry && <span className="preview-size">{formatSize(entry.size)}</span>}
        <span className="preview-actions">
          {preview?.kind === "text" && (
            <>
              <button type="button" className="frame-button" data-active={wrap ? "true" : undefined} aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
                Wrap
              </button>
              <button
                type="button"
                className="frame-button"
                data-state={copied ? "ok" : undefined}
                onClick={() =>
                  void copyText(text ?? "").then((ok) => {
                    setCopied(ok);
                    if (ok) setTimeout(() => setCopied(false), 1400);
                  })
                }
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </>
          )}
          <a className="frame-button" href={fileUrl(a.id, path)} target="_blank" rel="noreferrer" title="Open the raw file in a new tab">
            Raw
          </a>
        </span>
      </div>
      <div className="preview-body" data-kind={preview?.kind ?? "none"}>
        {preview?.kind === "loading" && (
          <div className="preview-note" role="status">
            <span className="frame-spinner" aria-hidden="true" />
            Loading
          </div>
        )}
        {preview?.kind === "error" && <div className="preview-note preview-error">Cannot read the file: {preview.message}</div>}
        {preview?.kind === "binary" && <div className="preview-note">Binary file. Use Raw to open it.</div>}
        {preview?.kind === "image" && (
          <div className="preview-media">
            <img src={preview.url} alt={path} />
          </div>
        )}
        {preview?.kind === "video" && (
          <div className="preview-media">
            <video src={preview.url} controls />
          </div>
        )}
        {preview?.kind === "audio" && (
          <div className="preview-media">
            <audio src={preview.url} controls />
          </div>
        )}
        {preview?.kind === "text" && (
          <div className="code" data-wrap={wrap ? "true" : undefined} style={{ ["--gutter" as string]: `${String(preview.lines.length).length + 1}ch` }}>
            {preview.lines.length === 1 && preview.lines[0] === "" ? (
              <div className="preview-note">Empty file.</div>
            ) : (
              preview.lines.map((line, i) => (
                <div className="code-line" key={i}>
                  <span className="code-num">{i + 1}</span>
                  <span className="code-text">{line || " "}</span>
                </div>
              ))
            )}
            {preview.cut && <div className="code-cut">The preview stops here. Use Raw to see the full file.</div>}
          </div>
        )}
      </div>
    </section>
  );
}

function TitleField({ a }: { a: AbstractionDTO }) {
  const rename = useAbs((s) => s.rename);
  const [draft, setDraft] = useState(a.name);
  const [failed, setFailed] = useState<string | null>(null);
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setDraft(a.name);
  }, [a.name]);
  const commit = () => {
    editing.current = false;
    const next = draft.trim();
    if (!next) {
      setDraft(a.name);
      return;
    }
    if (next === a.name) return;
    rename(a.id, next).then(
      () => setFailed(null),
      (e: unknown) => {
        setFailed(e instanceof Error ? e.message : String(e));
        setDraft(a.name);
      },
    );
  };
  return (
    <div className="insp-title-wrap">
      <input
        className="insp-title"
        value={draft}
        aria-label="Abstraction name"
        title="Click to rename"
        spellCheck={false}
        data-failed={failed ? "true" : undefined}
        onFocus={() => (editing.current = true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            e.stopPropagation();
            setDraft(a.name);
            editing.current = false;
            requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
          }
        }}
      />
      {failed && <div className="insp-title-error">The rename did not work: {failed}</div>}
    </div>
  );
}

function DeleteZone({ a }: { a: AbstractionDTO }) {
  const destroy = useAbs((s) => s.destroy);
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setStep("idle");
    setError(null);
  }, [a.id]);
  const n = a.files.length;

  if (step === "idle") {
    return (
      <footer className="insp-foot">
        <button type="button" className="frame-button danger-ghost" onClick={() => setStep("confirm")}>
          <TrashIcon />
          Delete abstraction
        </button>
      </footer>
    );
  }
  return (
    <footer className="insp-foot insp-confirm" role="alertdialog" aria-label={`Delete ${a.name}`}>
      <p>
        Delete <strong>{a.name}</strong> and its {n === 1 ? "1 file" : `${n} files`}? You cannot undo this.{" "}
        <code>.human</code> files that use its <code>abs:</code> link stop working.
      </p>
      {error && <p className="insp-title-error">The delete did not work: {error}</p>}
      <div className="insp-confirm-actions">
        <button type="button" className="frame-button" disabled={step === "busy"} onClick={() => setStep("idle")} autoFocus>
          Cancel
        </button>
        <button
          type="button"
          className="frame-button danger"
          disabled={step === "busy"}
          onClick={() => {
            setStep("busy");
            destroy(a.id).catch((e: unknown) => {
              setError(e instanceof Error ? e.message : String(e));
              setStep("confirm");
            });
          }}
        >
          <TrashIcon />
          {step === "busy" ? "Deleting" : "Delete"}
        </button>
      </div>
    </footer>
  );
}

function Panel({ a, mobile }: { a: AbstractionDTO; mobile: boolean }) {
  const inspect = useAbs((s) => s.inspect);
  const [full, setFull] = useState(false);
  useEffect(() => setFull(false), [a.id]);
  const peek = mobile && !full;
  const sheet = useRef<HTMLElement>(null);
  useSheetLift(sheet, mobile);
  useSheetDrag(sheet, mobile, full ? null : () => setFull(true), full ? () => setFull(false) : () => inspect(null));
  const tree = useMemo(() => buildTree(a.files), [a.files]);
  const total = useMemo(() => a.files.reduce((t, f) => t + f.size, 0), [a.files]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(() => firstFile(a));

  useEffect(() => {
    setCollapsed(new Set());
    setSelected(firstFile(a));
  }, [a.id]);

  useEffect(() => {
    if (selected === null || !a.files.some((f) => f.path === selected)) setSelected(firstFile(a));
  }, [a.files]);

  const toggle = (path: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <aside ref={sheet} className="inspector" data-sheet={mobile ? (full ? "full" : "peek") : undefined} aria-label={`Files of ${a.name}`}>
      {mobile && (
        <button type="button" className="sheet-grip" data-sheet-handle aria-label={full ? "Make the panel small" : "Show the files"} aria-expanded={full} onClick={() => setFull(!full)}>
          <span aria-hidden="true" />
        </button>
      )}
      <header className="insp-head" data-sheet-handle={mobile || undefined}>
        <TitleField a={a} />
        <button type="button" className="frame-button frame-icon-button" title="Close (Esc)" aria-label="Close the files" onClick={() => inspect(null)}>
          <CloseIcon />
        </button>
      </header>
      <div className="insp-meta" data-sheet-handle={mobile || undefined}>
        <span className="insp-id" title="Abstraction id">
          {a.id}
        </span>
        <span>{a.files.length === 1 ? "1 file" : `${a.files.length} files`}</span>
        <span>{formatSize(total)}</span>
        <span title={new Date(a.updated).toLocaleString()}>changed {formatAge(a.updated)}</span>
      </div>
      {peek ? (
        <button type="button" className="sheet-open" data-sheet-handle onClick={() => setFull(true)}>
          <FilesIcon />
          Show {a.files.length === 1 ? "the file" : `the ${a.files.length} files`}
        </button>
      ) : (
        <>
          <div className="insp-label">
            <FilesIcon />
            Files
          </div>
          <nav className="tree" aria-label="Files">
            {a.files.length === 0 ? (
              <div className="preview-note">No files yet.</div>
            ) : (
              <Tree a={a} dir={tree} depth={0} collapsed={collapsed} toggle={toggle} selected={selected} select={setSelected} />
            )}
          </nav>
          {selected && <PreviewPane key={`${a.id}:${selected}`} a={a} path={selected} />}
          <DeleteZone a={a} />
        </>
      )}
    </aside>
  );
}

function SelectionPanel({ ids }: { ids: string[] }) {
  const items = useAbs((s) => s.items);
  const select = useAbs((s) => s.select);
  const reveal = useAbs((s) => s.reveal);
  const list = ids.map((id) => items[id]).filter((a): a is AbstractionDTO => !!a);
  const files = list.reduce((t, a) => t + a.files.length, 0);
  return (
    <aside className="inspector selection" aria-label="Selected abstractions">
      <header className="insp-head">
        <h2 className="sel-title">{plural(list.length, "abstraction")}</h2>
        <button type="button" className="frame-button frame-icon-button" title="Clear the selection (Esc)" aria-label="Clear the selection" onClick={() => select([])}>
          <CloseIcon />
        </button>
      </header>
      <div className="insp-meta">
        <span>{plural(files, "file")}</span>
        <span>Shift-click a frame to add or remove it</span>
      </div>
      <div className="sel-list">
        {list.map((a) => (
          <button key={a.id} type="button" className="side-row sel-row" onClick={() => reveal(a.id)}>
            <span className="side-name">{a.name}</span>
            <span className="insp-id">{a.id}</span>
          </button>
        ))}
      </div>
      <p className="sel-hint">
        <kbd>{MOD}X</kbd> then <kbd>{MOD}V</kbd> on another page moves them. <kbd>{MOD}C</kbd> copies them.
      </p>
    </aside>
  );
}

export function Inspector() {
  const a = useAbs((s) => (s.inspected ? s.items[s.inspected] : undefined));
  const selected = useAbs((s) => s.selected);
  const select = useAbs((s) => s.select);
  const agents = useAbs((s) => s.agents);
  const showAgents = useAbs((s) => s.showAgents);
  const mobile = useMobile();
  useEffect(() => {
    if (selected.length === 0) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === "Escape" && !(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA"))) select([]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected.length > 0, select]);
  if (a) return <Panel a={a} mobile={mobile} />;
  if (mobile) return agents ? <AgentPanel sheet onClose={() => showAgents(false)} /> : null;
  if (selected.length > 1) return <SelectionPanel ids={selected} />;
  return <AgentPanel />;
}
