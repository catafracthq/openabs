import { useMemo, useState } from "react";
import { FrameMenu } from "./Menu.tsx";
import type { PageDTO, ProjectDTO } from "./api.ts";
import { Avatar, Close, Confirm, NameInput, Pencil, Plus, Trash, plural } from "./Projects.tsx";
import { countIn, onPage, useAbs } from "./state.ts";

function Check() {
  return (
    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function PageRow({ project, page, current }: { project: ProjectDTO; page: PageDTO; current: boolean }) {
  const count = useAbs((s) => countIn(s.items, project.id, page.id));
  const selectPage = useAbs((s) => s.selectPage);
  const renamePage = useAbs((s) => s.renamePage);
  const destroyPage = useAbs((s) => s.destroyPage);
  const [mode, setMode] = useState<"idle" | "rename" | "delete">("idle");
  const only = project.pages.length === 1;

  if (mode === "rename") {
    return (
      <NameInput
        initial={page.name}
        label="Page name"
        placeholder="Page name"
        onDone={(n) => renamePage(project.id, page.id, n)}
        onCancel={() => setMode("idle")}
      />
    );
  }
  return (
    <>
      <div className="side-item" data-selected={current ? "true" : undefined}>
        <button
          type="button"
          className="side-row"
          aria-current={current ? "page" : undefined}
          onClick={() => selectPage(project.id, page.id)}
          onDoubleClick={() => setMode("rename")}
        >
          <span className="side-check">{current && <Check />}</span>
          <span className="side-name">{page.name}</span>
        </button>
        <span className="project-tools">
          <button type="button" className="project-tool" title="Rename" aria-label={`Rename ${page.name}`} onClick={() => setMode("rename")}>
            <Pencil />
          </button>
          <button
            type="button"
            className="project-tool danger-tool"
            title={only ? "A project must have one page" : "Delete"}
            aria-label={`Delete ${page.name}`}
            disabled={only}
            onClick={() => setMode("delete")}
          >
            <Trash />
          </button>
        </span>
      </div>
      {mode === "delete" && (
        <Confirm label={`Delete ${page.name}`} action="Delete" run={() => destroyPage(project.id, page.id)} onCancel={() => setMode("idle")}>
          Delete the page <strong>{page.name}</strong>
          {count > 0 ? ` and its ${plural(count, "abstraction")}` : ""}? You cannot undo this.
        </Confirm>
      )}
    </>
  );
}

function ProjectHead({ project, onClose }: { project: ProjectDTO; onClose?: () => void }) {
  const renameProject = useAbs((s) => s.renameProject);
  const [editing, setEditing] = useState(false);
  return (
    <header className="side-head">
      <Avatar p={project} size="big" />
      {editing ? (
        <div className="side-head-edit">
          <NameInput initial={project.name} label="Project name" placeholder="Project name" onDone={(n) => renameProject(project.id, n)} onCancel={() => setEditing(false)} />
        </div>
      ) : (
        <span className="side-title" title="Double-click to rename" onDoubleClick={() => setEditing(true)}>
          {project.name}
        </span>
      )}
      {onClose && (
        <button type="button" className="side-close" aria-label="Close the menu" onClick={onClose}>
          <Close />
        </button>
      )}
    </header>
  );
}

export function Sidebar({ project, page, onClose }: { project: ProjectDTO; page: PageDTO; onClose?: () => void }) {
  const items = useAbs((s) => s.items);
  const selected = useAbs((s) => s.selected);
  const reveal = useAbs((s) => s.reveal);
  const select = useAbs((s) => s.select);
  const clip = useAbs((s) => (s.clip?.mode === "cut" ? s.clip.ids : null));
  const [menu, setMenu] = useState<{ x: number; y: number; ids: string[] } | null>(null);
  const addPage = useAbs((s) => s.addPage);
  const [adding, setAdding] = useState(false);
  const list = useMemo(() => onPage(items, project.id, page.id), [items, project.id, page.id]);

  return (
    <aside className="sidebar" aria-label={`${project.name} pages and abstractions`}>
      <ProjectHead project={project} onClose={onClose} />
      <section className="side-section side-pages" aria-label="Pages">
        <div className="side-label">
          <span>Pages</span>
          <button type="button" className="project-tool" title="New page" aria-label="New page" onClick={() => setAdding(true)}>
            <Plus />
          </button>
        </div>
        <div className="side-list">
          {project.pages.map((pg) => (
            <PageRow key={pg.id} project={project} page={pg} current={pg.id === page.id} />
          ))}
          {adding && (
            <NameInput initial="" label="New page name" placeholder="Page name" onDone={(n) => addPage(project.id, n)} onCancel={() => setAdding(false)} />
          )}
        </div>
      </section>
      <section className="side-section side-layers" aria-label="Abstractions">
        <div className="side-label">
          <span>Abstractions</span>
          <span className="side-num">{list.length}</span>
        </div>
        <div className="side-list side-scroll">
          {list.map((a) => {
            const on = selected.includes(a.id);
            return (
              <button
                key={a.id}
                type="button"
                className="side-row side-abs"
                data-selected={on ? "true" : undefined}
                data-cut={clip?.includes(a.id) ? "true" : undefined}
                aria-current={on ? "true" : undefined}
                onClick={(e) => {
                  if (e.shiftKey) select(on ? selected.filter((x) => x !== a.id) : [...selected, a.id]);
                  else reveal(a.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  const ids = on ? selected : [a.id];
                  if (!on) select(ids);
                  setMenu({ x: e.clientX, y: e.clientY, ids });
                }}
              >
                <span className="side-name">{a.name}</span>
              </button>
            );
          })}
          {list.length === 0 && <p className="side-empty">No abstractions on this page.</p>}
        </div>
      </section>
      {menu && <FrameMenu x={menu.x} y={menu.y} ids={menu.ids} onClose={() => setMenu(null)} />}
    </aside>
  );
}
