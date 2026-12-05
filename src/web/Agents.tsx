import { useRef, useState } from "react";
import { copyText } from "./copy.ts";
import { useSheetDrag, useSheetLift } from "./mobile.ts";
import { Close } from "./Projects.tsx";

const MCP_PORT = 4101;

const FOLD_KEY = "openabs.agents.folded";

function mcpUrl(): string {
  return `${window.location.protocol}//${window.location.hostname}:${MCP_PORT}/mcp`;
}

export function mcpPrompt(url: string): string {
  return `Connect to the openabs MCP server at ${url} (HTTP transport, name it "openabs"). Then call its get_guide tool and use the openabs API that the guide describes.`;
}

export function exampleCommand(origin: string, project: string, page: string): string {
  const body = JSON.stringify({ name: "hello", project, page, files: { "hello.md": "# Hello from openabs" } });
  return `curl -X POST ${origin}/api/abstractions -d '${body}'`;
}

function readFolded(): boolean {
  try {
    return localStorage.getItem(FOLD_KEY) === "1";
  } catch {
    return false;
  }
}

function writeFolded(folded: boolean): void {
  try {
    localStorage.setItem(FOLD_KEY, folded ? "1" : "0");
  } catch {}
}

function PlugIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6 1.75v3M10 1.75v3M4.25 4.75h7.5V7.5a3.75 3.75 0 0 1-7.5 0zM8 11.25v3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function FoldIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 3.5L8.5 8 4 12.5M8.5 3.5L13 8l-4.5 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "ok" | "fail">("idle");
  return (
    <button
      type="button"
      className="frame-button agents-copy"
      data-state={state}
      onClick={() =>
        void copyText(text).then((ok) => {
          setState(ok ? "ok" : "fail");
          setTimeout(() => setState("idle"), 1400);
        })
      }
    >
      {state === "ok" ? "Copied" : state === "fail" ? "Copy failed" : "Copy"}
    </button>
  );
}

export function AgentPanel({ sheet, onClose }: { sheet?: boolean; onClose?: () => void } = {}) {
  const [stored, setFolded] = useState(readFolded);
  const folded = stored && !sheet;
  const panel = useRef<HTMLElement>(null);
  useSheetLift(panel, !!sheet);
  useSheetDrag(panel, !!sheet && !!onClose, null, () => onClose?.());
  const toggle = () => {
    writeFolded(!folded);
    setFolded(!folded);
  };
  if (folded) {
    return (
      <aside className="inspector agents" data-folded="true" aria-label="Connect agents">
        <button type="button" className="agents-rail" title="Connect agents" aria-label="Open Connect agents" aria-expanded={false} onClick={toggle}>
          <PlugIcon />
        </button>
      </aside>
    );
  }
  const prompt = mcpPrompt(mcpUrl());
  return (
    <aside ref={panel} className="inspector agents" data-sheet={sheet ? "full" : undefined} aria-label="Connect agents">
      {sheet && (
        <div className="sheet-grip" data-sheet-handle aria-hidden="true">
          <span />
        </div>
      )}
      <header className="agents-head" data-sheet-handle={sheet || undefined}>
        <h2>
          <PlugIcon />
          Connect agents
        </h2>
        {onClose ? (
          <button type="button" className="frame-button frame-icon-button" aria-label="Close" onClick={onClose}>
            <Close />
          </button>
        ) : (
          <button type="button" className="frame-button frame-icon-button" title="Fold" aria-label="Fold Connect agents" aria-expanded={true} onClick={toggle}>
            <FoldIcon />
          </button>
        )}
      </header>
      <div className="agents-body">
        <p className="agents-lead">Give this prompt to your agent.</p>
        <div className="agents-code">
          <pre>{prompt}</pre>
          <CopyButton text={prompt} />
        </div>
      </div>
    </aside>
  );
}
