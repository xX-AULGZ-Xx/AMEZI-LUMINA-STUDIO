import React, { Suspense, lazy, useEffect, useState } from "react";
import { Cpu, Database, Download, FolderPlus, HelpCircle, Settings } from "lucide-react";
import { studioApi } from "./api/client";
import { CopySettingsModal } from "./components/CopySettingsModal";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { LibraryView } from "./pages/LibraryView";
import { useLayoutStore } from "./stores/layoutStore";
import { useStudioStore } from "./stores/studioStore";

const DevelopView = lazy(() =>
  import("./pages/DevelopView").then((m) => ({ default: m.DevelopView }))
);
const PrintSocialView = lazy(() =>
  import("./pages/PrintSocialView").then((m) => ({ default: m.PrintSocialView }))
);
const BatchExportModal = lazy(() =>
  import("./components/BatchExportModal").then((m) => ({ default: m.BatchExportModal }))
);
const ImportModal = lazy(() =>
  import("./components/ImportModal").then((m) => ({ default: m.ImportModal }))
);
const ModelsModal = lazy(() =>
  import("./components/ModelsModal").then((m) => ({ default: m.ModelsModal }))
);
const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal }))
);

export const App: React.FC = () => {
  const [modelsOpen, setModelsOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { toggleSidePanels, toggleFilmstrip } = useLayoutStore();
  const {
    mode,
    setMode,
    backendStatus,
    accelerator,
    catalogs,
    activeCatalog,
    switchCatalog,
    createCatalog,
    bootstrap,
    setExportModalOpen,
    setImportModalOpen,
    setImportJob,
    refreshCatalog,
    selectedIds,
    studioSettings,
    setStudioSettings,
  } = useStudioStore();

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Global Lightroom layout shortcuts: Tab toggles sidebars, F6 toggles Filmstrip
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement ||
        document.activeElement instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        toggleSidePanels();
      } else if (e.key === "F6") {
        e.preventDefault();
        toggleFilmstrip();
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        const st = useStudioStore.getState();
        if (st.activeId) st.setCopyModalOpen(true);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        void useStudioStore.getState().pasteSettingsToSelection();
      } else if ((e.ctrlKey || e.metaKey) && e.key === ",") {
        e.preventDefault();
        setSettingsOpen((o) => !o);
      } else if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((o) => !o);
      } else if (e.key === "Escape" && shortcutsOpen) {
        setShortcutsOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleSidePanels, toggleFilmstrip, shortcutsOpen]);

  // Global WebSocket listener for async background imports + hydrate live Studio Settings
  useEffect(() => {
    if (backendStatus !== "ready") return;
    studioApi
      .getSystemSettings()
      .then((res) => {
        if (res.settings) {
          setStudioSettings(res.settings);
        }
      })
      .catch(() => {});
    const ws = studioApi.connectImportSocket((state) => {
      setImportJob(state);
      if (
        state.status === "completed" ||
        state.status === "completed_with_errors" ||
        state.current % 4 === 0
      ) {
        void refreshCatalog();
      }
    });
    return () => ws.close();
  }, [backendStatus, setImportJob, refreshCatalog, setStudioSettings]);

  return (
    <div className="studio-shell">
      <header className="topbar">
        <div className="brand">
          <img
            src="/logo.png"
            alt={studioSettings.studioName || "AMEZI Lumina Studio"}
            style={{ width: 22, height: 22, borderRadius: 5, display: "block", objectFit: "contain" }}
          />
          <span>{(studioSettings.studioName || "AMEZI Lumina Studio").toUpperCase()}</span>
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              marginLeft: 6,
              padding: "2px 6px",
              borderRadius: 5,
              background: "rgba(255,255,255,0.05)",
              border: "1px solid var(--border)",
            }}
            title="Switch or create a separate Studio Catalog (.lumina_catalog.db)"
          >
            <Database size={11} color="var(--accent)" />
            <select
              className="zoom-select"
              style={{ border: "none", background: "transparent", padding: "1px 2px", fontSize: 11 }}
              value={activeCatalog}
              onChange={(e) => {
                const v = e.target.value;
                if (v === "__new__") {
                  const name = window.prompt("New Catalog Name (e.g. Wedding_A, Studio_Jan):");
                  if (name && name.trim()) {
                    void createCatalog(name.trim());
                  }
                  return;
                }
                void switchCatalog(v);
              }}
            >
              {catalogs.map((c) => (
                <option key={c} value={c} style={{ background: "#1e1e1e", color: "#fff" }}>
                  {c}
                </option>
              ))}
              <option value="__new__" style={{ background: "#1e1e1e", color: "#60a5fa" }}>
                + New Catalog...
              </option>
            </select>
          </div>
        </div>

        <nav className="mode-tabs">
          <button
            className={`mode-tab ${mode === "library" ? "active" : ""}`}
            onClick={() => setMode("library")}
          >
            Library
          </button>
          <button
            className={`mode-tab ${mode === "develop" ? "active" : ""}`}
            onClick={() => setMode("develop")}
          >
            Develop
          </button>
          <button
            className={`mode-tab ${mode === "print" ? "active" : ""}`}
            onClick={() => setMode("print")}
          >
            Print &amp; Social
          </button>
        </nav>

        <div className="topbar-actions">
          <button
            className="btn"
            style={{ padding: "5px 7px" }}
            onClick={() => setSettingsOpen(true)}
            title="Studio System Settings (Ctrl+,)"
          >
            <Settings size={14} />
          </button>
          <button
            className="btn"
            style={{ padding: "5px 7px" }}
            onClick={() => setShortcutsOpen(true)}
            title="Keyboard Shortcuts (?)"
          >
            <HelpCircle size={14} />
          </button>
          <button
            className="status-pill"
            style={{ cursor: "pointer" }}
            onClick={() => setModelsOpen(true)}
            title="Manage Local ONNX AI Models (DirectML GPU)"
          >
            <span className={`status-dot ${backendStatus === "ready" ? "" : "offline"}`} />
            {backendStatus === "ready" ? accelerator : "Worker Offline"}
            <Cpu size={12} style={{ marginLeft: 2 }} />
          </button>
          <button className="btn" onClick={() => setImportModalOpen(true)}>
            <FolderPlus size={14} /> Import
          </button>
          <button className="btn btn-primary" onClick={() => setExportModalOpen(true)}>
            <Download size={14} /> Batch Export {selectedIds.length > 0 ? `(${selectedIds.length})` : ""}
          </button>
        </div>
      </header>

      <Suspense
        fallback={
          <div
            style={{
              flex: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--text-2)",
              fontSize: 13,
            }}
          >
            Loading studio workspace...
          </div>
        }
      >
        {mode === "library" ? (
          <LibraryView />
        ) : mode === "develop" ? (
          <DevelopView />
        ) : (
          <PrintSocialView />
        )}
        <ImportModal />
        <ModelsModal open={modelsOpen} onClose={() => setModelsOpen(false)} />
        <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        <BatchExportModal />
      </Suspense>
      <CopySettingsModal />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
    </div>
  );
};
