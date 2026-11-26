import { useEffect, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import type { PageDTO, ProjectDTO } from "./api.ts";
import { Canvas } from "./Canvas.tsx";
import { copyText } from "./copy.ts";
import { Home } from "./Home.tsx";
import { Inspector } from "./Inspector.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { TopBar } from "./TopBar.tsx";
import { connectLive, countIn, pageOf, useAbs } from "./state.ts";

function exampleCommand(origin: string, project: string, page: string): string {
  const body = JSON.stringify({ name: "hello", project, page, files: { "hello.md": "# Hello from openabs" } });
  return `curl -X POST ${origin}/api/abstractions -H 'Content-Type: application/json' -d '${body}'`;
}

function EmptyState({ project, page }: { project: ProjectDTO; page: PageDTO }) {
  const command = exampleCommand(window.location.origin, project.id, page.id);
  const [copied, setCopied] = useState(false);
  return (
    <div className="empty">
      <div className="empty-card">
        <h1>
          No abstractions on {project.name} / {page.name} yet
        </h1>
        <p>
          An abstraction is a set of files that human code can use as a source. Each abstraction shows here in a frame,
          with a button that copies its <code>abs:</code> link for a <code>.human</code> file.
        </p>
        <h2>Make one through the API</h2>
        <div className="empty-code">
          <pre>{command}</pre>
          <button
            type="button"
            className="frame-button"
            onClick={() =>
              void copyText(command).then((ok) => {
                setCopied(ok);
                if (ok) setTimeout(() => setCopied(false), 1600);
              })
            }
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <p className="empty-note">
          Add a <code>run.sh</code> file at the root to run the abstraction in a container. openabs finds the port that
          the software opens.
        </p>
        <h2>Make one through MCP</h2>
        <p>
          Give your AI the openabs MCP server from <code>.mcp.json</code> (<code>bun src/mcp/main.ts</code>). Then tell
          it to make an abstraction. It uses the tool <code>make_abstraction</code>.
        </p>
      </div>
    </div>
  );
}

function useSpaceHeld(): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const typing = (t: EventTarget | null) => {
      const el = t as HTMLElement | null;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
    };
    const down = (e: KeyboardEvent) => {
      if (e.code !== "Space" || typing(e.target)) return;
      e.preventDefault();
      setHeld(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === "Space") setHeld(false);
    };
    const reset = () => setHeld(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", reset);
    };
  }, []);
  return held;
}

function Workspace({ project, page }: { project: ProjectDTO; page: PageDTO }) {
  const empty = useAbs((s) => s.loaded && !s.error && countIn(s.items, project.id, page.id) === 0);
  return (
    <div className="workspace">
      <Sidebar project={project} page={page} />
      <div className="stage">
        <ReactFlowProvider key={`${project.id}:${page.id}`}>
          <Canvas project={project.id} page={page.id} />
        </ReactFlowProvider>
        {empty && <EmptyState project={project} page={page} />}
      </div>
      <Inspector />
    </div>
  );
}

export function App() {
  const loaded = useAbs((s) => s.loaded);
  const error = useAbs((s) => s.error);
  const project = useAbs((s) => s.projects.find((p) => p.id === s.tab) ?? null);
  const page = useAbs((s) => pageOf(s.projects, s.pages, s.tab));
  const space = useSpaceHeld();

  useEffect(() => {
    void useAbs.getState().load();
    return connectLive();
  }, []);

  return (
    <div className="app" data-space={space ? "true" : undefined}>
      <TopBar />
      {!loaded ? <div className="stage canvas-waiting" /> : project && page ? <Workspace project={project} page={page} /> : <Home />}
      {error && (
        <div className="banner" role="alert">
          Cannot read the abstractions: {error}
        </div>
      )}
    </div>
  );
}
