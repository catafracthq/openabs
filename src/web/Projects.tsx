import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ProjectDTO } from "./api.ts";

const HUES = [168, 212, 262, 320, 24, 46, 96, 190];

export function hueOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return HUES[h % HUES.length]!;
}

export function Avatar({ p, size }: { p: ProjectDTO; size?: "big" }) {
  return (
    <span className="project-avatar" data-size={size} style={{ "--hue": hueOf(p.id) } as React.CSSProperties} aria-hidden="true">
      {(p.name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

export function Pencil() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M10.5 2.5l3 3L5.5 13.5H2.5v-3z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
    </svg>
  );
}

export function Trash() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 4h11M6.5 4V2.75h3V4M4 4l.7 9.1a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9L12 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Plus() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function Close() {
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export function HomeIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <rect x="9" y="2" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <rect x="2" y="9" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <rect x="9" y="9" width="5" height="5" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

export function Logo() {
  return (
    <svg width="22" height="14" viewBox="0 0 160 100" aria-hidden="true">
      <rect x="10" y="14" width="64" height="72" rx="10" fill="none" stroke="var(--accent)" strokeWidth="12" />
      <circle cx="120" cy="50" r="30" fill="var(--accent)" />
    </svg>
  );
}

export function NameInput({
  initial,
  label,
  placeholder,
  onDone,
  onCancel,
}: {
  initial: string;
  label: string;
  placeholder: string;
  onDone: (name: string) => Promise<unknown>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const pending = useRef(false);
  useEffect(() => ref.current?.select(), []);
  const commit = () => {
    if (pending.current || done.current) return;
    if (!value.trim() || value.trim() === initial) {
      done.current = true;
      return onCancel();
    }
    pending.current = true;
    setBusy(true);
    onDone(value).then(
      () => {
        pending.current = false;
        done.current = true;
        onCancel();
      },
      (e: unknown) => {
        pending.current = false;
        setBusy(false);
        setError(e instanceof Error ? e.message : String(e));
        requestAnimationFrame(() => ref.current?.focus());
      },
    );
  };
  return (
    <div className="project-edit">
      <input
        ref={ref}
        className="project-input"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        spellCheck={false}
        data-failed={error ? "true" : undefined}
        disabled={busy}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        onBlur={() => {
          if (!error) commit();
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") commit();
          if (e.key === "Escape") {
            done.current = true;
            onCancel();
          }
        }}
      />
      {error && <p className="project-error">{error}</p>}
    </div>
  );
}

export function Confirm({
  label,
  children,
  action,
  run,
  onCancel,
}: {
  label: string;
  children: ReactNode;
  action: string;
  run: () => Promise<unknown>;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = () => {
    setBusy(true);
    run().then(onCancel, (e: unknown) => {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    });
  };
  return (
    <div className="project-confirm" role="alertdialog" aria-label={label}>
      <p>{children}</p>
      {error && <p className="project-error">{error}</p>}
      <div className="project-confirm-actions">
        <button type="button" className="frame-button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="frame-button danger" onClick={go} disabled={busy} autoFocus>
          {busy ? "Deleting" : action}
        </button>
      </div>
    </div>
  );
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
