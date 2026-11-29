import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import { Cpu, Database, Download, FolderPlus, HelpCircle, Pause, Play, Radio, Settings, X } from "lucide-react";
import { studioApi } from "./api/client";
import { CopySettingsModal } from "./components/CopySettingsModal";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { TetherHudBar } from "./components/TetherHudBar";
import { TetherModal } from "./components/TetherModal";
import { LibraryView } from "./pages/LibraryView";
import { useLayoutStore } from "./stores/layoutStore";
import { useStudioStore } from "./stores/studioStore";
import type { TetherStatus } from "./types/studio";

function playTetherChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1318.5, now + 0.09);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.11, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
    window.setTimeout(() => void ctx.close(), 350);
  } catch {
    // Ignore autoplay-blocked audio errors gracefully
  }
}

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
  const [tetherModalOpen, setTetherModalOpen] = useState(false);
  const [tetherChime, setTetherChime] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("amezi.tether.chime") !== "0";
    } catch {
      return true;
    }
  });
  const chimeRef = useRef(tetherChime);
  chimeRef.current = tetherChime;
  const [tetherStatus, setTetherStatus] = useState<TetherStatus>({
    active: false,
    paused: false,
    sourceMode: "folder",
    cameraName: null,
    folder: null,
    sessionName: null,
    collectionId: null,
    copyMode: "none",
    presetId: null,
    fileFilter: "all",
    includeSubfolders: false,
    autoJump: true,
    importedCount: 0,
    lastFile: null,
    lastShot: null,
    recentShots: [],
  });
  const [previewQueue, setPreviewQueue] = useState<{
    status: "idle" | "running" | "paused";
    reason: string;
    completed: number;
    total: number;
    currentFile: string;
  }>({ status: "idle", reason: "", completed: 0, total: 0, currentFile: "" });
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
    activeId,
    setActiveId,
    selectedIds,
    studioSettings,
    setStudioSettings,
  } = useStudioStore();

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Poll background 16-bit preview queue only while active/paused (zero idle overhead)
  useEffect(() => {
    if (backendStatus !== "ready" || previewQueue.status === "idle") return;
    const timer = window.setInterval(() => {
      studioApi.getPreviewQueueStatus().then(setPreviewQueue).catch(() => {});
    }, 1200);
    return () => window.clearInterval(timer);
  }, [backendStatus, previewQueue.status]);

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
      if (state.status === "completed" || state.status === "completed_with_errors") {
        studioApi.getPreviewQueueStatus().then(setPreviewQueue).catch(() => {});
      }
    });

    studioApi.getPreviewQueueStatus().then(setPreviewQueue).catch(() => {});

    studioApi.getTetherStatus().then(setTetherStatus).catch(() => {});
    const tetherWs = studioApi.connectTetherSocket((msg) => {
      if (msg.status && typeof msg.status === "object") {
        setTetherStatus(msg.status as TetherStatus);
      }
      if (msg.type === "new_shot" && msg.item && typeof msg.item === "object") {
        const shot = msg.item as { id?: string };
        if (chimeRef.current) playTetherChime();
        void refreshCatalog().then(() => {
          if (msg.autoJump && shot.id) {
            setActiveId(shot.id);
          }
        });
      }
    });

    return () => {
      ws.close();
      tetherWs.close();
    };
  }, [backendStatus, setImportJob, refreshCatalog, setStudioSettings, setActiveId]);

  // Sync currently selected photo to backend when Next Capture = "Copy from Active Photo"
  useEffect(() => {
    if (!tetherStatus.active || tetherStatus.copyMode !== "active_photo" || !activeId) return;
    void studioApi.updateTetherConfig({ activeSourceId: activeId }).catch(() => {});
  }, [tetherStatus.active, tetherStatus.copyMode, activeId]);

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
          {previewQueue.status !== "idle" && previewQueue.total > 0 && (
            <div
              className="status-pill"
              title={
                previewQueue.reason === "export"
                  ? "Paused automatically during Batch Export"
                  : `Generating 16-bit Develop Previews: ${previewQueue.currentFile || ""}`
              }
              style={{
                position: "relative",
                overflow: "hidden",
                gap: 6,
                padding: "3px 8px",
                fontSize: 11,
                borderColor: previewQueue.status === "paused" ? "rgba(245,158,11,0.45)" : "rgba(59,130,246,0.45)",
              }}
            >
              <span
                className="status-dot"
                style={{
                  background: previewQueue.status === "paused" ? "#f59e0b" : "#3b82f6",
                  boxShadow: "none",
                }}
              />
              <span>
                {previewQueue.reason === "export"
                  ? `Previews Paused (${previewQueue.completed}/${previewQueue.total})`
                  : `Previews ${previewQueue.completed}/${previewQueue.total}`}
              </span>
              {previewQueue.reason !== "export" && (
                <button
                  type="button"
                  onClick={() => studioApi.togglePreviewQueuePause().then(setPreviewQueue).catch(() => {})}
                  title={previewQueue.status === "paused" ? "Resume Preview Generation" : "Pause Preview Generation"}
                  style={{
                    background: "none",
                    border: "none",
                    color: "inherit",
                    padding: 1,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                  }}
                >
                  {previewQueue.status === "paused" ? <Play size={11} /> : <Pause size={11} />}
                </button>
              )}
              <button
                type="button"
                onClick={() => studioApi.cancelPreviewQueue().then(setPreviewQueue).catch(() => {})}
                title="Cancel Background Previews"
                style={{
                  background: "none",
                  border: "none",
                  color: "inherit",
                  padding: 1,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  opacity: 0.75,
                }}
              >
                <X size={11} />
              </button>
              <div
                style={{
                  position: "absolute",
                  left: 0,
                  bottom: 0,
                  height: 2,
                  width: `${Math.min(100, Math.round((previewQueue.completed / Math.max(1, previewQueue.total)) * 100))}%`,
                  background: previewQueue.status === "paused" ? "#f59e0b" : "#3b82f6",
                  transition: "width 0.25s ease",
                }}
              />
            </div>
          )}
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
          <button
            className={`btn ${tetherStatus.active ? "btn-primary" : ""}`}
            onClick={() => setTetherModalOpen(true)}
            title="Pro Live Tethering — Direct USB Camera, digiCamControl Remote, or Watched Folder"
            style={
              tetherStatus.active
                ? { background: tetherStatus.paused ? "#b45309" : "#059669", borderColor: "transparent" }
                : undefined
            }
          >
            <Radio size={13} />
            {tetherStatus.active ? `Tether (${tetherStatus.importedCount})` : "Tether"}
          </button>
          <button className="btn" onClick={() => setImportModalOpen(true)}>
            <FolderPlus size={14} /> Import
          </button>
          <button className="btn btn-primary" onClick={() => setExportModalOpen(true)}>
            <Download size={14} /> Batch Export {selectedIds.length > 0 ? `(${selectedIds.length})` : ""}
          </button>
        </div>
      </header>

      <TetherHudBar
        status={tetherStatus}
        chimeEnabled={tetherChime}
        onToggleChime={() => {
          setTetherChime((v) => {
            const next = !v;
            try {
              window.localStorage.setItem("amezi.tether.chime", next ? "1" : "0");
            } catch {
              // ignore
            }
            return next;
          });
        }}
        onStatusChange={setTetherStatus}
        onOpenSettings={() => setTetherModalOpen(true)}
      />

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
      <TetherModal
        open={tetherModalOpen}
        status={tetherStatus}
        chimeEnabled={tetherChime}
        onToggleChime={(v) => {
          setTetherChime(v);
          try {
            window.localStorage.setItem("amezi.tether.chime", v ? "1" : "0");
          } catch {
            // ignore
          }
        }}
        onStatusChange={(st) => {
          setTetherStatus(st);
          if (st.collectionId) {
            void bootstrap();
          }
        }}
        onClose={() => setTetherModalOpen(false)}
      />
    </div>
  );
};
