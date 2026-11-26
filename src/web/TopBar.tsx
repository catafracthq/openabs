import { Avatar, Close, HomeIcon, Logo, Plus } from "./Projects.tsx";
import { useAbs } from "./state.ts";

export function TopBar() {
  const tabs = useAbs((s) => s.tabs);
  const tab = useAbs((s) => s.tab);
  const projects = useAbs((s) => s.projects);
  const live = useAbs((s) => s.live);
  const goHome = useAbs((s) => s.goHome);
  const openProject = useAbs((s) => s.openProject);
  const closeTab = useAbs((s) => s.closeTab);
  const addProject = useAbs((s) => s.addProject);

  return (
    <header className="topbar">
      <div className="topbar-brand" title="openabs">
        <Logo />
      </div>
      <div className="tabs" role="tablist" aria-label="Open projects">
        <button type="button" role="tab" className="tab tab-home" aria-selected={tab === null} onClick={goHome}>
          <HomeIcon />
          <span className="tab-name">Home</span>
        </button>
        {tabs.map((id) => {
          const p = projects.find((x) => x.id === id);
          if (!p) return null;
          const active = tab === id;
          return (
            <div
              key={id}
              role="tab"
              tabIndex={0}
              className="tab"
              aria-selected={active}
              title={p.name}
              onClick={() => openProject(id)}
              onMouseDown={(e) => {
                if (e.button === 1) e.preventDefault();
              }}
              onAuxClick={(e) => {
                if (e.button === 1) closeTab(id);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  openProject(id);
                }
              }}
            >
              <Avatar p={p} />
              <span className="tab-name">{p.name}</span>
              <button
                type="button"
                className="tab-close"
                title="Close the tab"
                aria-label={`Close ${p.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(id);
                }}
              >
                <Close />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          className="tab-add"
          title="New project"
          aria-label="New project"
          onClick={() => void addProject().catch(() => goHome())}
        >
          <Plus />
        </button>
      </div>
      <div className="topbar-right">
        <span className="badge-live" data-live={live ? "true" : "false"} title={live ? "Live updates are on" : "No connection. openabs tries again."}>
          <span className="frame-dot" aria-hidden="true" />
          {live ? "live" : "offline"}
        </span>
      </div>
    </header>
  );
}
