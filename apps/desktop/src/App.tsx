import React, { Suspense, lazy, useEffect, useRef, useState } from "react";
import {
  Database,
  Download,
  FolderPlus,
  HelpCircle,
  LayoutGrid,
  Pause,
  Play,
  Printer,
  Radio,
  Settings,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";
import { studioApi, type MobileSyncStatus, type UpdateCheckResult } from "./api/client";
import { CopySettingsModal } from "./components/CopySettingsModal";
import { MobileSyncModal } from "./components/MobileSyncModal";
import { ShortcutsModal } from "./components/ShortcutsModal";
import { SyncSettingsModal } from "./components/SyncSettingsModal";
import { TetherHudBar } from "./components/TetherHudBar";
import { TetherModal } from "./components/TetherModal";
import { ToastContainer } from "./components/ToastContainer";
import { UpdateModal } from "./components/UpdateModal";
import { LibraryView } from "./pages/LibraryView";
import { useLayoutStore } from "./stores/layoutStore";
import { useStudioStore } from "./stores/studioStore";
import { requestOsNotificationPermission, useToastStore } from "./stores/toastStore";
import type { TetherStatus } from "./types/studio";
import { getPhysicalKey, isEditableTarget } from "./utils/shortcuts";
import { subscribeNativeOpenPaths } from "./utils/nativeBridge";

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
const BackdropView = lazy(() =>
  import("./pages/BackdropView").then((m) => ({ default: m.BackdropView }))
);
const BackdropDisplayPage = lazy(() =>
  import("./pages/BackdropDisplayPage").then((m) => ({ default: m.BackdropDisplayPage }))
);
const BatchExportModal = lazy(() =>
  import("./components/BatchExportModal").then((m) => ({ default: m.BatchExportModal }))
);
const ImportModal = lazy(() =>
  import("./components/ImportModal").then((m) => ({ default: m.ImportModal }))
);
const SettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal }))
);

export const App: React.FC = () => {
  // Standalone Fullscreen Live Slideshow Display route (/backdrop-display) for TV / Projector
  if (typeof window !== "undefined" && window.location.pathname === "/backdrop-display") {
    return (
      <Suspense fallback={<div style={{ background: "#05070c", color: "#fff", height: "100vh" }} />}>
        <BackdropDisplayPage />
      </Suspense>
    );
  }

  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tetherModalOpen, setTetherModalOpen] = useState(false);
  const [mobileSyncOpen, setMobileSyncOpen] = useState(false);
  const [mobileSyncStatus, setMobileSyncStatus] = useState<MobileSyncStatus | null>(null);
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
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [skippedVersion, setSkippedVersion] = useState<string>(() => {
    try {
      return window.localStorage.getItem("amezi_skipped_update_version") || "";
    } catch {
      return "";
    }
  });
  const [autoCheckUpdates, setAutoCheckUpdates] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("amezi_auto_check_updates") !== "0";
    } catch {
      return true;
    }
  });
  const updateCheckedStartupRef = useRef(false);
  const notifiedImportJobRef = useRef<string | null>(null);
  const notifiedExportJobRef = useRef<string | null>(null);
  const { toggleSidePanels, toggleFilmstrip, toggleFocusMode, syncViewportWidth, uiScale } = useLayoutStore();
  const {
    mode,
    setMode,
    backendStatus,
    catalogs,
    activeCatalog,
    switchCatalog,
    createCatalog,
    bootstrap,
    setExportModalOpen,
    setImportModalOpen,
    setImportJob,
    setActiveJob,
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

  // Phase 88: Sync live viewport width (rAF-throttled) for responsive sidebar clamping & auto-collapse <1060px
  useEffect(() => {
    let rafId: number | null = null;
    const handleResize = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncViewportWidth(window.innerWidth);
      });
    };
    syncViewportWidth(window.innerWidth);
    window.addEventListener("resize", handleResize);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", handleResize);
    };
  }, [syncViewportWidth]);

  // Phase 88: Apply persisted UI Scale (90% / 100% / 110%) cleanly across Windows DPI & displays
  useEffect(() => {
    const root = document.documentElement;
    (root.style as unknown as { zoom: string }).zoom = uiScale === 1 ? "" : String(uiScale);
    window.dispatchEvent(new Event("resize"));
  }, [uiScale]);

  const handleCheckForUpdates = async () => {
    if (updateChecking) return;
    setUpdateChecking(true);
    try {
      const res = await studioApi.checkForUpdates();
      setUpdateInfo(res);
    } catch {
      // ignore transient network errors
    } finally {
      setUpdateChecking(false);
    }
  };

  // Phase 59: Silent background update check 3s after worker becomes ready
  useEffect(() => {
    if (backendStatus !== "ready" || !autoCheckUpdates || updateCheckedStartupRef.current) return;
    updateCheckedStartupRef.current = true;
    const timer = window.setTimeout(() => {
      studioApi
        .checkForUpdates()
        .then((res) => setUpdateInfo(res))
        .catch(() => {});
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [backendStatus, autoCheckUpdates]);

  // Phase 86: Windows Native "Open With" CLI & Explorer Drag-and-Drop path receiver
  useEffect(() => {
    if (backendStatus !== "ready") return;
    return subscribeNativeOpenPaths((paths) => {
      void (async () => {
        try {
          const res = await studioApi.importPaths(paths);
          await bootstrap();
          const firstItem = res.items?.[0];
          if (firstItem?.id) {
            const st = useStudioStore.getState();
            const visible = st.items.some((it) => it.id === firstItem.id);
            if (!visible && (st.activeFolder || st.activeCollectionId)) {
              useStudioStore.setState({ activeFolder: null, activeCollectionId: null });
              await refreshCatalog();
            }
            setActiveId(firstItem.id);
            if (paths.length === 1 && res.items.length === 1) {
              setMode("develop");
            }
          }
          useToastStore.getState().pushToast({
            title: res.imported > 0 ? `Opened ${res.imported} photo(s)` : "Files already in Catalog",
            message: firstItem?.fileName ?? paths[0],
            kind: "success",
            actionLabel: firstItem?.id ? "Develop" : undefined,
            onAction: firstItem?.id
              ? () => {
                  setActiveId(firstItem.id);
                  setMode("develop");
                }
              : undefined,
          });
        } catch (err) {
          useToastStore.getState().pushToast({
            title: "Open / Drop Import Failed",
            message: err instanceof Error ? err.message : String(err),
            kind: "error",
          });
        }
      })();
    });
  }, [backendStatus, bootstrap, refreshCatalog, setActiveId, setMode]);

  // Phase 81: Live Mobile-to-PC SSE listener (auto-reloads Catalog, selects new image & shows Toast)
  useEffect(() => {
    if (backendStatus !== "ready") return;
    let lastCount = -1;

    const handleIncomingPhoto = async (upload?: { id?: string | null; fileName?: string; deviceName?: string }) => {
      if (chimeRef.current) playTetherChime();
      await bootstrap();
      const newId = upload?.id || null;
      if (newId) {
        const st = useStudioStore.getState();
        const visible = st.items.some((it) => it.id === newId);
        if (!visible && (st.activeFolder || st.activeCollectionId)) {
          useStudioStore.setState({ activeFolder: null, activeCollectionId: null });
          await refreshCatalog();
        }
        setActiveId(newId);
      }
      useToastStore.getState().pushToast({
        title: `Mobile Sync: ${upload?.fileName ?? "photo"}`,
        message: `Received from ${upload?.deviceName ?? "Mobile App"}`,
        kind: "success",
        actionLabel: newId ? "Develop" : undefined,
        onAction: newId
          ? () => {
              setActiveId(newId);
              setMode("develop");
            }
          : undefined,
      });
    };

    studioApi
      .getMobileSyncStatus()
      .then((st) => {
        lastCount = st.receivedCount;
        setMobileSyncStatus(st);
      })
      .catch(() => {});

    const es = new EventSource(studioApi.mobileSyncEventsUrl());
    es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as {
          type?: string;
          upload?: { id?: string | null; fileName?: string; deviceName?: string };
        };
        if (msg.type === "mobile_photo_received") {
          studioApi
            .getMobileSyncStatus()
            .then((st) => {
              lastCount = st.receivedCount;
              setMobileSyncStatus(st);
            })
            .catch(() => {});
          void handleIncomingPhoto(msg.upload);
        }
      } catch {
        // ignore keepalive
      }
    };

    // Resilient fallback poll every 3s in case SSE drops across proxy/sleep
    const pollId = window.setInterval(() => {
      studioApi
        .getMobileSyncStatus()
        .then((st) => {
          setMobileSyncStatus(st);
          if (lastCount >= 0 && st.receivedCount > lastCount) {
            lastCount = st.receivedCount;
            const latest = st.recentUploads?.[0];
            void handleIncomingPhoto(latest);
          } else if (lastCount < 0) {
            lastCount = st.receivedCount;
          }
        })
        .catch(() => {});
    }, 3000);

    return () => {
      es.close();
      window.clearInterval(pollId);
    };
  }, [backendStatus, bootstrap, refreshCatalog, setActiveId, setMode]);

  // Poll background 16-bit preview queue only while active/paused (zero idle overhead)
  useEffect(() => {
    if (backendStatus !== "ready" || previewQueue.status === "idle") return;
    const timer = window.setInterval(() => {
      studioApi.getPreviewQueueStatus().then(setPreviewQueue).catch(() => {});
    }, 1200);
    return () => window.clearInterval(timer);
  }, [backendStatus, previewQueue.status]);

  // Wake preview queue status pill immediately on Batch Re-decode, Folder Sync, or Drag & Drop import
  useEffect(() => {
    if (backendStatus !== "ready") return;
    const onWake = () => {
      studioApi.getPreviewQueueStatus().then(setPreviewQueue).catch(() => {});
    };
    window.addEventListener("amezi:preview-queue-wake", onWake);
    return () => window.removeEventListener("amezi:preview-queue-wake", onWake);
  }, [backendStatus]);

  // Phase 56: Global Lightroom Classic Keyboard Shortcuts (100% EN + TH layout via e.code)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = getPhysicalKey(e);
      const ctrl = e.ctrlKey || e.metaKey;

      // Escape always closes open modals even when focused inside inputs
      if (k === "escape") {
        const st = useStudioStore.getState();
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (settingsOpen) {
          setSettingsOpen(false);
          return;
        }
        if (tetherModalOpen) {
          setTetherModalOpen(false);
          return;
        }
        if (updateModalOpen) {
          setUpdateModalOpen(false);
          return;
        }
        if (st.copyModalOpen) {
          st.setCopyModalOpen(false);
          return;
        }
        if (st.syncModalOpen) {
          st.setSyncModalOpen(false);
          return;
        }
        if (st.importModalOpen) {
          st.setImportModalOpen(false);
          return;
        }
        if (st.exportModalOpen) {
          st.setExportModalOpen(false);
          return;
        }
        return;
      }

      if (isEditableTarget(document.activeElement)) return;

      // Alt+1..4: Switch Studio Mode (Library / Develop / Print & Social / Backdrop)
      if (e.altKey && !ctrl && !e.shiftKey) {
        if (k === "1") {
          e.preventDefault();
          setMode("library");
          return;
        }
        if (k === "2") {
          e.preventDefault();
          setMode("develop");
          return;
        }
        if (k === "3") {
          e.preventDefault();
          setMode("print");
          return;
        }
        if (k === "4") {
          e.preventDefault();
          setMode("backdrop");
          return;
        }
      }

      if (k === "tab" && !ctrl && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey) {
          const entered = toggleFocusMode();
          if (entered) {
            useToastStore.getState().pushToast({
              title: "Focus Mode ON",
              message: "Press Shift+Tab to restore panels & filmstrip",
              kind: "info",
            });
          }
        } else {
          toggleSidePanels();
        }
      } else if (k === "f6") {
        e.preventDefault();
        toggleFilmstrip();
      } else if (k === "f1" || (e.shiftKey && k === "/" && !ctrl && !e.altKey) || e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((o) => !o);
      } else if (k === "f11") {
        e.preventDefault();
        if (!document.fullscreenElement) {
          void document.documentElement.requestFullscreen?.().catch(() => {});
        } else {
          void document.exitFullscreen?.().catch(() => {});
        }
      } else if (ctrl && e.shiftKey && k === "i") {
        e.preventDefault();
        setImportModalOpen(true);
      } else if (ctrl && e.shiftKey && k === "e") {
        e.preventDefault();
        setExportModalOpen(true);
      } else if (ctrl && !e.shiftKey && !e.altKey && k === "t") {
        e.preventDefault();
        setTetherModalOpen((o) => !o);
      } else if (ctrl && e.shiftKey && k === "c") {
        e.preventDefault();
        const st = useStudioStore.getState();
        if (st.activeId) st.setCopyModalOpen(true);
      } else if (ctrl && e.shiftKey && !e.altKey && k === "s") {
        e.preventDefault();
        const st = useStudioStore.getState();
        if (st.activeId) st.setSyncModalOpen(true);
      } else if (ctrl && e.altKey && e.shiftKey && k === "a") {
        e.preventDefault();
        useStudioStore.getState().toggleAutoSync();
      } else if (ctrl && e.shiftKey && k === "v") {
        e.preventDefault();
        void useStudioStore.getState().pasteSettingsToSelection();
      } else if (ctrl && !e.shiftKey && k === ",") {
        e.preventDefault();
        setSettingsOpen((o) => !o);
      } else if (ctrl && !e.shiftKey && !e.altKey && (k === "[" || k === "]")) {
        e.preventDefault();
        const st = useStudioStore.getState();
        const ids = st.selectedIds.length > 0 ? st.selectedIds : st.activeId ? [st.activeId] : [];
        if (ids.length > 0) {
          void st.rotateItems90(ids, k === "]" ? 90 : -90);
        }
      } else if (ctrl && !e.shiftKey && !e.altKey && k === "a") {
        // LibraryView handles Ctrl+A against filtered visibleItems; handle Develop/Print/Backdrop globally
        const st = useStudioStore.getState();
        if (st.mode !== "library") {
          e.preventDefault();
          if (st.items.length > 0) {
            st.setSelectedIds(st.items.map((it) => it.id));
          }
        }
      } else if (ctrl && !e.shiftKey && !e.altKey && k === "d") {
        const st = useStudioStore.getState();
        if (st.mode !== "library") {
          e.preventDefault();
          st.setSelectedIds(st.activeId ? [st.activeId] : []);
        }
      } else if (ctrl && !e.shiftKey && !e.altKey && k === "'") {
        e.preventDefault();
        const st = useStudioStore.getState();
        if (st.activeId) void st.createVirtualCopy(st.activeId);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    toggleSidePanels,
    toggleFilmstrip,
    setMode,
    setImportModalOpen,
    setExportModalOpen,
    shortcutsOpen,
    settingsOpen,
    tetherModalOpen,
    updateModalOpen,
  ]);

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
      if (state.status === "running") {
        requestOsNotificationPermission();
      }
      if (
        state.status === "completed" ||
        state.status === "completed_with_errors" ||
        state.current % 4 === 0
      ) {
        void refreshCatalog();
      }
      if (state.status === "completed" || state.status === "completed_with_errors") {
        studioApi.getPreviewQueueStatus().then(setPreviewQueue).catch(() => {});
        if (state.jobId && notifiedImportJobRef.current !== state.jobId) {
          notifiedImportJobRef.current = state.jobId;
          const parts: string[] = [
            `${state.importedCount} photo${state.importedCount === 1 ? "" : "s"} imported`,
          ];
          if (state.skippedDuplicates > 0) {
            parts.push(`${state.skippedDuplicates} skipped`);
          }
          if (state.errors.length > 0) {
            parts.push(`${state.errors.length} failed`);
          }
          useToastStore.getState().pushToast({
            kind: state.errors.length > 0 ? "warning" : "success",
            title: state.errors.length > 0 ? "Import Completed with Warnings" : "Import Complete",
            message: parts.join(" · "),
            sound: true,
            osNotify: true,
          });
        }
      }
    });

    // Global Export WebSocket listener so Export completion toasts fire even if modal was closed
    const exportWs = studioApi.connectJobSocket((job) => {
      setActiveJob(job);
      if (job.status === "running") {
        requestOsNotificationPermission();
      }
      if (
        job.jobId &&
        job.status.startsWith("completed") &&
        notifiedExportJobRef.current !== job.jobId
      ) {
        notifiedExportJobRef.current = job.jobId;
        const okCount = job.outputs?.length ?? 0;
        const errCount = job.errors?.length ?? 0;
        const firstOut = job.outputs?.[0] ?? "";
        const outDir = firstOut
          ? firstOut.replace(/[\\/][^\\/]+$/, "")
          : "";
        useToastStore.getState().pushToast({
          kind: errCount > 0 ? "warning" : "success",
          title: errCount > 0 ? "Export Completed with Warnings" : "Export Complete",
          message:
            errCount > 0
              ? `Exported ${okCount} file${okCount === 1 ? "" : "s"} · ${errCount} error${errCount === 1 ? "" : "s"}`
              : `Successfully exported ${okCount} file${okCount === 1 ? "" : "s"}`,
          actionLabel: outDir ? "Open Folder" : undefined,
          onAction: outDir ? () => void studioApi.openExportFolder(outDir) : undefined,
          sound: true,
          osNotify: true,
        });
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
      exportWs.close();
      tetherWs.close();
    };
  }, [backendStatus, setImportJob, setActiveJob, refreshCatalog, setStudioSettings, setActiveId]);

  // Sync currently selected photo to backend when Next Capture = "Copy from Active Photo"
  useEffect(() => {
    if (!tetherStatus.active || tetherStatus.copyMode !== "active_photo" || !activeId) return;
    void studioApi.updateTetherConfig({ activeSourceId: activeId }).catch(() => {});
  }, [tetherStatus.active, tetherStatus.copyMode, activeId]);

  // Electron/Chromium D3D11 compositor guard: gently force a fresh UI layer repaint after
  // switching workspaces (especially leaving WebGL2 Develop) so no blank/black tiles ever linger.
  useEffect(() => {
    const root = document.getElementById("root");
    if (!root) return;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      root.style.opacity = "0.9999";
      raf2 = window.requestAnimationFrame(() => {
        root.style.opacity = "";
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      root.style.opacity = "";
    };
  }, [mode]);

  const rawBrand = (studioSettings.studioName || "").trim();
  const isDefaultBrand = !rawBrand || rawBrand.toLowerCase() === "amezi lumina studio";

  return (
    <div className="studio-shell">
      <header className="topbar">
        {/* Zone 1 (Left): Compact Brand Lockup + Hairline Divider + Catalog Switcher */}
        <div className="topbar-left">
          <div className="brand" title={rawBrand || "AMEZI Lumina Studio"}>
            <img
              src="/logo.png"
              alt={rawBrand || "AMEZI Lumina Studio"}
              className="brand-logo"
            />
            {isDefaultBrand ? (
              <span className="brand-title">
                <strong>AMEZI</strong> <span className="brand-sub">Lumina</span>
              </span>
            ) : (
              <span className="brand-title">
                <strong>{rawBrand}</strong>
              </span>
            )}
          </div>

          <span className="topbar-divider" aria-hidden="true" />

          <div
            className="catalog-pill"
            title="Switch or create a separate Studio Catalog (.lumina_catalog.db)"
          >
            <Database size={12} className="catalog-pill-icon" />
            <select
              className="catalog-select"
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
                <option key={c} value={c} style={{ background: "#1e2024", color: "#f0f2f5" }}>
                  {c}
                </option>
              ))}
              <option value="__new__" style={{ background: "#1e2024", color: "#38bdf8" }}>
                + New Catalog...
              </option>
            </select>
          </div>
        </div>

        {/* Zone 2 (Center): macOS / DaVinci Resolve Dark Inset Segmented Pill */}
        <nav className="mode-tabs" aria-label="Studio Workspaces">
          <button
            data-mode="library"
            className={`mode-tab ${mode === "library" ? "active" : ""}`}
            onClick={() => setMode("library")}
            title="Library Grid & Culling (G)"
          >
            <LayoutGrid size={13} className="mode-tab-icon" />
            <span>Library</span>
          </button>
          <button
            data-mode="develop"
            className={`mode-tab ${mode === "develop" ? "active" : ""}`}
            onClick={() => setMode("develop")}
            title="16-bit WebGL2 Develop Studio (D)"
          >
            <SlidersHorizontal size={13} className="mode-tab-icon" />
            <span>Develop</span>
          </button>
          <button
            data-mode="print"
            className={`mode-tab ${mode === "print" ? "active" : ""}`}
            onClick={() => setMode("print")}
            title="Print, Frames, Collage & IG Carousel Studio"
          >
            <Printer size={13} className="mode-tab-icon" />
            <span>Print &amp; Social</span>
          </button>
          <button
            data-mode="backdrop"
            className={`mode-tab ${mode === "backdrop" ? "active" : ""}`}
            onClick={() => setMode("backdrop")}
            title="Event Backdrop, Auto-Print & Immich Booth"
          >
            <Sparkles size={13} className="mode-tab-icon" />
            <span>Backdrop</span>
          </button>
        </nav>

        {/* Zone 3 (Right): 3 Clean Grouped Clusters */}
        <div className="topbar-actions">
          {previewQueue.status !== "idle" && previewQueue.total > 0 && (
            <div
              className="status-pill"
              title={
                previewQueue.reason === "export"
                  ? "Paused automatically during Batch Export"
                  : `Decoding 16-bit RAW & Camera Match: ${previewQueue.currentFile || ""}`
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
                  ? `Paused (${previewQueue.completed}/${previewQueue.total})`
                  : `${previewQueue.completed}/${previewQueue.total}`}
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

          {updateInfo?.status === "update_available" &&
            updateInfo.latestVersion !== skippedVersion && (
              <button
                className="topbar-update-pill"
                onClick={() => setUpdateModalOpen(true)}
                title={`AMEZI Lumina Studio v${updateInfo.latestVersion} is available — click to view release notes & update`}
              >
                <Download size={12} />
                <span>v{updateInfo.latestVersion}</span>
              </button>
            )}

          {/* Cluster 1: Studio Connections (Mobile · Tether) */}
          <div className="topbar-conn-group">
            <button
              className={`topbar-conn-btn ${mobileSyncStatus && mobileSyncStatus.receivedCount > 0 ? "is-accent" : ""}`}
              onClick={() => setMobileSyncOpen(true)}
              title="Receive Photos from AMEZI Lumina Mobile App (Wi-Fi LAN / Tailscale / USB)"
            >
              <Smartphone size={13} />
              <span className="topbar-conn-label">Mobile</span>
              {mobileSyncStatus && mobileSyncStatus.receivedCount > 0 && (
                <span className="topbar-mini-badge">{mobileSyncStatus.receivedCount}</span>
              )}
            </button>

            <span className="topbar-conn-sep" aria-hidden="true" />

            <button
              className={`topbar-conn-btn ${
                tetherStatus.active ? (tetherStatus.paused ? "is-warn" : "is-live") : ""
              }`}
              onClick={() => setTetherModalOpen(true)}
              title="Pro Live Tethering — Direct USB Camera, digiCamControl Remote, or Watched Folder"
            >
              <Radio size={13} />
              <span className="topbar-conn-label">Tether</span>
              {tetherStatus.active && (
                <span className="topbar-mini-badge live">{tetherStatus.importedCount}</span>
              )}
            </button>
          </div>

          <span className="topbar-divider" aria-hidden="true" />

          {/* Cluster 2: System Utilities (Ghost Icons) */}
          <div className="topbar-icon-group">
            <button
              className="topbar-ghost-btn"
              onClick={() => setSettingsOpen(true)}
              title="Studio System Settings (Ctrl+,)"
              aria-label="Studio System Settings"
            >
              <Settings size={15} />
            </button>
            <button
              className="topbar-ghost-btn"
              onClick={() => setShortcutsOpen(true)}
              title="Keyboard Shortcuts (?)"
              aria-label="Keyboard Shortcuts"
            >
              <HelpCircle size={15} />
            </button>
          </div>

          <span className="topbar-divider" aria-hidden="true" />

          {/* Cluster 3: Primary Workflow Actions */}
          <div className="topbar-cta-group">
            <button
              className="btn topbar-import-btn"
              onClick={() => setImportModalOpen(true)}
              title="Import Photos / Folders into Catalog"
            >
              <FolderPlus size={14} />
              <span>Import</span>
            </button>
            <button
              className="btn btn-primary topbar-export-btn"
              onClick={() => setExportModalOpen(true)}
              title="Open Batch Export Studio"
            >
              <Download size={14} />
              <span>Export</span>
              {selectedIds.length > 0 && (
                <span className="topbar-count-badge">{selectedIds.length}</span>
              )}
            </button>
          </div>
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
        ) : mode === "backdrop" ? (
          <BackdropView />
        ) : (
          <PrintSocialView />
        )}
        <ImportModal />
        <SettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          updateInfo={updateInfo}
          updateChecking={updateChecking}
          autoCheckUpdates={autoCheckUpdates}
          onToggleAutoCheckUpdates={(enabled) => {
            setAutoCheckUpdates(enabled);
            try {
              window.localStorage.setItem("amezi_auto_check_updates", enabled ? "1" : "0");
            } catch {
              // ignore
            }
          }}
          onCheckForUpdates={() => void handleCheckForUpdates()}
          onOpenUpdateModal={() => {
            setSettingsOpen(false);
            setUpdateModalOpen(true);
          }}
        />
        <BatchExportModal />
      </Suspense>
      <CopySettingsModal />
      <SyncSettingsModal />
      <UpdateModal
        open={updateModalOpen}
        updateInfo={updateInfo}
        checking={updateChecking}
        onCheckNow={() => void handleCheckForUpdates()}
        onSkipVersion={(ver) => {
          setSkippedVersion(ver);
          try {
            window.localStorage.setItem("amezi_skipped_update_version", ver);
          } catch {
            // ignore
          }
        }}
        onClose={() => setUpdateModalOpen(false)}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <MobileSyncModal
        open={mobileSyncOpen}
        status={mobileSyncStatus}
        onStatusChange={setMobileSyncStatus}
        onOpenPhoto={(vcId) => {
          setActiveId(vcId);
          setMode("develop");
        }}
        onClose={() => setMobileSyncOpen(false)}
      />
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
      <ToastContainer />
    </div>
  );
};
