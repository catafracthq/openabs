import { useCallback, useEffect, useRef, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import type { PageDTO, ProjectDTO } from "./api.ts";
import { exampleCommand } from "./Agents.tsx";
import { Canvas } from "./Canvas.tsx";
import { copyText } from "./copy.ts";
import { Focus } from "./Focus.tsx";
import { Home } from "./Home.tsx";
import { Inspector } from "./Inspector.tsx";
import { useMobile } from "./mobile.ts";
import { Sidebar } from "./Sidebar.tsx";
import { useSpaceHeld } from "./space.ts";
import { TopBar } from "./TopBar.tsx";
import { connectLive, countIn, pageOf, useAbs } from "./state.ts";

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
          Connect your agent to the openabs MCP with the command in <strong>Connect agents</strong>. Then tell it to make an
          abstraction. It reads the guide with <code>get_guide</code> and makes the abstraction through the API.
        </p>
      </div>
    </div>
  );
}

function Toast() {
  const notice = useAbs((s) => s.notice);
  const clear = useAbs((s) => s.clearNotice);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(clear, 6000);
    return () => clearTimeout(t);
  }, [notice, clear]);
  if (!notice) return null;
  return (
    <div className="toast" role="status" data-failed={notice.failed ? "true" : undefined}>
      <span className="toast-text">{notice.text}</span>
    </div>
  );
}

function useDrawer(page: string): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  const focus = useAbs((s) => s.focus?.n ?? 0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setOpen(false);
  }, [page, focus]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return [open, setOpen];
}

function Workspace({ project, page }: { project: ProjectDTO; page: PageDTO }) {
  const empty = useAbs((s) => s.loaded && !s.error && countIn(s.items, project.id, page.id) === 0);
  const mobile = useMobile();
  const [drawer, setDrawer] = useDrawer(page.id);
  const [focus, setFocus] = useState(false);
  const closeFocus = useCallback(() => setFocus(false), []);
  useEffect(() => setFocus(false), [page.id]);
  return (
    <div className="workspace" data-drawer={mobile && drawer ? "true" : undefined}>
      <Sidebar project={project} page={page} onClose={mobile ? () => setDrawer(false) : undefined} />
      {mobile && <div className="scrim" aria-hidden="true" onClick={() => setDrawer(false)} />}
      <div className="stage">
        <ReactFlowProvider key={`${project.id}:${page.id}`}>
          <Canvas project={project.id} page={page.id} pageName={page.name} onMenu={() => setDrawer(true)} onFocus={() => setFocus(true)} />
        </ReactFlowProvider>
        {empty && <EmptyState project={project} page={page} />}
        <Toast />
      </div>
      <Inspector />
      {focus && <Focus project={project.id} page={page.id} onClose={closeFocus} />}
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
