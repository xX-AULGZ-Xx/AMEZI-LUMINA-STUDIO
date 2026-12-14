import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { openNativeSecondaryWindow } from "../utils/nativeBridge";
import {
  Calendar,
  Check,
  CheckCircle2,
  CloudUpload,
  Copy,
  FolderSync,
  Image as ImageIcon,
  Layers,
  Maximize2,
  MonitorPlay,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import {
  studioApi,
  type BackdropConfig,
  type BackdropEventSummary,
  type BackdropFastSyncStatus,
  type BackdropFraming,
  type BackdropJobRecord,
  type BackdropOverlayItem,
  type BackdropPrinterItem,
  type BackdropQueueItem,
} from "../api/client";
import { useStudioStore } from "../stores/studioStore";
import { getPhysicalKey, isEditableTarget } from "../utils/shortcuts";

const DEFAULT_CFG: BackdropConfig = {
  eventId: "default",
  eventName: "Event Backdrop",
  eventDate: "",
  paperSize: "4x6",
  dpi: 300,
  landscapeOverlay: "",
  portraitOverlay: "",
  overlayOpacity: 1.0,
  presetId: "",
  printMode: "direct",
  printerName: "",
  copies: 1,
  hotFolderDir: "",
  exportDir: "",
  watchFolderDir: "",
  moderationMode: "auto",
  beautyEnabled: false,
  beautySkinSmooth: 0.35,
  beautyBrighten: 0.15,
  slideshowIntervalSec: 6,
  autoApplyPreset: false,
  autoOverlay: true,
  autoExport: false,
  autoPrint: false,
  autoUploadImmich: false,
  automationEnabled: false,
  immich: {
    enabled: false,
    serverUrl: "",
    apiKey: "",
    albumId: "",
    albumName: "",
    shareUrl: "",
  },
};

export const BackdropView: React.FC = () => {
  const { items, activeId, setActiveId, presets, refreshCatalog, editedThumbById } = useStudioStore();
  const [cfg, setCfg] = useState<BackdropConfig>(DEFAULT_CFG);
  const [cfgLoaded, setCfgLoaded] = useState(false);
  const [events, setEvents] = useState<BackdropEventSummary[]>([]);
  const [newEventName, setNewEventName] = useState("");
  const [showNewEvent, setShowNewEvent] = useState(false);

  const [overlays, setOverlays] = useState<BackdropOverlayItem[]>([]);
  const [printers, setPrinters] = useState<BackdropPrinterItem[]>([]);
  const [history, setHistory] = useState<BackdropJobRecord[]>([]);
  const [pendingQueue, setPendingQueue] = useState<BackdropQueueItem[]>([]);
  const [activeQueueId, setActiveQueueId] = useState<string | null>(null);
  const [leftTab, setLeftTab] = useState<"overlays" | "pending" | "catalog">("overlays");

  const [fastSync, setFastSync] = useState<BackdropFastSyncStatus>({
    active: false,
    folder: "",
    syncedCount: 0,
    lastFile: "",
  });

  const [framing, setFraming] = useState<BackdropFraming>({ scale: 1.0, offsetX: 0, offsetY: 0 });
  const [previewUrl, setPreviewUrl] = useState<string>("");
  const [previewBusy, setPreviewBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [immichStatus, setImmichStatus] = useState<string>("");
  const [immichAlbums, setImmichAlbums] = useState<{ id: string; albumName: string; assetCount: number }[]>([]);
  const [newAlbumName, setNewAlbumName] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [qrFullscreen, setQrFullscreen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const activePendingItem = useMemo(
    () => pendingQueue.find((q) => q.id === activeQueueId) ?? null,
    [pendingQueue, activeQueueId]
  );

  const currentVcId = activePendingItem?.vcId ?? activeId ?? items[0]?.id ?? null;
  const currentFileName =
    activePendingItem?.fileName ??
    items.find((i) => i.id === currentVcId)?.fileName ??
    "";

  const loadAll = useCallback(async () => {
    try {
      const [cRes, eRes, oRes, pRes, hRes, qRes, fsRes] = await Promise.all([
        studioApi.getBackdropConfig(),
        studioApi.listBackdropEvents(),
        studioApi.listBackdropOverlays(),
        studioApi.listBackdropPrinters(),
        studioApi.getBackdropHistory(),
        studioApi.getBackdropQueue("pending"),
        studioApi.getBackdropFastSyncStatus(),
      ]);
      setCfg(cRes.config);
      setEvents(eRes.events);
      setOverlays(oRes.overlays);
      setPrinters(pRes.printers);
      setHistory(hRes.history);
      setPendingQueue(qRes.queue);
      setFastSync(fsRes);
      setCfgLoaded(true);
    } catch {
      setCfgLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Poll pending moderation queue, history, and Fast Sync status while active
  useEffect(() => {
    if (!cfg.automationEnabled && !fastSync.active && cfg.moderationMode !== "manual") return;
    const t = window.setInterval(async () => {
      try {
        const [qRes, hRes, fsRes] = await Promise.all([
          studioApi.getBackdropQueue("pending"),
          studioApi.getBackdropHistory(),
          studioApi.getBackdropFastSyncStatus(),
        ]);
        setPendingQueue((prev) => {
          if (qRes.queue.length > prev.length) {
            void refreshCatalog();
            if (!activeQueueId && qRes.queue[0]) {
              setActiveQueueId(qRes.queue[0].id);
            }
          }
          return qRes.queue;
        });
        setHistory(hRes.history);
        setFastSync(fsRes);
      } catch {
        // ignore transient poll errors
      }
    }, 1800);
    return () => window.clearInterval(t);
  }, [cfg.automationEnabled, cfg.moderationMode, fastSync.active, activeQueueId, refreshCatalog]);

  // Auto-save Backdrop config debounced
  useEffect(() => {
    if (!cfgLoaded) return;
    const t = window.setTimeout(() => {
      studioApi.saveBackdropConfig(cfg).catch(() => {});
    }, 350);
    return () => window.clearTimeout(t);
  }, [cfg, cfgLoaded]);

  // Reset framing when switching photo
  useEffect(() => {
    setFraming({ scale: 1.0, offsetX: 0, offsetY: 0 });
  }, [currentVcId]);

  // Render live composited Backdrop preview (photo + Beauty AI + auto landscape/portrait overlay + pan/zoom)
  useEffect(() => {
    if (!currentVcId) {
      setPreviewUrl("");
      return;
    }
    let cancelled = false;
    let objectUrl = "";
    const timer = window.setTimeout(async () => {
      setPreviewBusy(true);
      try {
        const blob = await studioApi.renderBackdropPreview({
          vcId: currentVcId,
          config: cfg,
          framing,
          maxEdge: 1200,
        });
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return objectUrl;
        });
      } catch {
        // ignore transient preview errors
      } finally {
        if (!cancelled) setPreviewBusy(false);
      }
    }, 140);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    currentVcId,
    cfg.paperSize,
    cfg.autoOverlay,
    cfg.landscapeOverlay,
    cfg.portraitOverlay,
    cfg.overlayOpacity,
    cfg.beautyEnabled,
    cfg.beautySkinSmooth,
    cfg.beautyBrighten,
    framing.scale,
    framing.offsetX,
    framing.offsetY,
  ]);

  // Generate crisp offline QR Code data URL from Immich Shared Album URL
  useEffect(() => {
    const url = cfg.immich.shareUrl?.trim();
    if (!url) {
      setQrDataUrl("");
      return;
    }
    QRCode.toDataURL(url, { width: 320, margin: 2, color: { dark: "#0f172a", light: "#ffffff" } })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(""));
  }, [cfg.immich.shareUrl]);

  const runProcess = useCallback(
    async (opts: { doPrint?: boolean; doExport?: boolean; doImmich?: boolean }) => {
      if (!currentVcId || actionBusy) return;
      setActionBusy(true);
      setStatusMsg(opts.doPrint ? "Printing..." : "Processing...");
      try {
        const res = await studioApi.processBackdropPhoto({
          vcId: currentVcId,
          config: cfg,
          framing,
          doPrint: opts.doPrint ?? false,
          doExport: opts.doExport ?? false,
          doImmich: opts.doImmich ?? false,
          copies: cfg.copies,
        });
        const hRes = await studioApi.getBackdropHistory();
        setHistory(hRes.history);
        if (res.job.errors.length > 0) {
          setStatusMsg(`Warning: ${res.job.errors.join(" | ")}`);
        } else {
          const tags: string[] = [];
          if (res.job.printed) tags.push(`Printed ×${res.job.copies}`);
          if (res.job.exportedPaths.length > 0) tags.push("Exported");
          if (res.job.immichUploaded) tags.push("Immich ✓");
          setStatusMsg(tags.length ? tags.join(" · ") : "Live Display Updated ✓");
        }
      } catch (err) {
        setStatusMsg(`Error: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setActionBusy(false);
      }
    },
    [currentVcId, actionBusy, cfg, framing]
  );

  const handleApprovePending = useCallback(
    async (withPrint: boolean) => {
      if (!activePendingItem || actionBusy) return;
      setActionBusy(true);
      setStatusMsg("Approving...");
      try {
        await studioApi.approveBackdropQueueItem(activePendingItem.id, {
          framing,
          doPrint: withPrint,
          doExport: cfg.autoExport,
          doImmich: cfg.autoUploadImmich && cfg.immich.enabled,
          copies: cfg.copies,
        });
        const [qRes, hRes] = await Promise.all([
          studioApi.getBackdropQueue("pending"),
          studioApi.getBackdropHistory(),
        ]);
        setPendingQueue(qRes.queue);
        setHistory(hRes.history);
        setActiveQueueId(qRes.queue[0]?.id ?? null);
        setStatusMsg(withPrint ? `Approved & Printed ×${cfg.copies}` : "Approved ✓");
      } catch (err) {
        setStatusMsg(`Approve error: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setActionBusy(false);
      }
    },
    [activePendingItem, actionBusy, framing, cfg]
  );

  const handleRejectPending = useCallback(async () => {
    if (!activePendingItem || actionBusy) return;
    setActionBusy(true);
    try {
      await studioApi.rejectBackdropQueueItem(activePendingItem.id);
      const qRes = await studioApi.getBackdropQueue("pending");
      setPendingQueue(qRes.queue);
      setActiveQueueId(qRes.queue[0]?.id ?? null);
      setStatusMsg("Rejected photo");
    } catch (err) {
      setStatusMsg(`Reject error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setActionBusy(false);
    }
  }, [activePendingItem, actionBusy]);

  // Phase 56: Backdrop Mode shortcuts (EN + TH layout via e.code)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditableTarget(document.activeElement)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = getPhysicalKey(e);
      if (k === "space" || (k === "enter" && activePendingItem)) {
        e.preventDefault();
        if (activePendingItem) {
          void handleApprovePending(true);
        } else {
          void runProcess({
            doPrint: true,
            doExport: cfg.autoExport,
            doImmich: cfg.autoUploadImmich && cfg.immich.enabled,
          });
        }
      } else if (k === "x" && activePendingItem) {
        e.preventDefault();
        void handleRejectPending();
      } else if (k === "f" && qrDataUrl) {
        e.preventDefault();
        setQrFullscreen((v) => !v);
      } else if (k === "escape" && qrFullscreen) {
        setQrFullscreen(false);
      } else if (k === "g") {
        useStudioStore.getState().setMode("library");
      } else if (k === "d") {
        useStudioStore.getState().setMode("develop");
      } else if ((k === "arrowleft" || k === "arrowright") && items.length > 0) {
        e.preventDefault();
        const curIdx = items.findIndex((it) => it.id === currentVcId);
        const nextIdx =
          k === "arrowright"
            ? Math.min(items.length - 1, Math.max(0, curIdx + 1))
            : Math.max(0, curIdx - 1);
        setActiveQueueId(null);
        setActiveId(items[nextIdx].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activePendingItem, handleApprovePending, handleRejectPending, runProcess, cfg, qrDataUrl, qrFullscreen, items, currentVcId, setActiveId]);

  const handleCreateEvent = async () => {
    const name = newEventName.trim();
    if (!name) return;
    try {
      const res = await studioApi.createBackdropEvent(name);
      setCfg(res.config);
      setEvents(res.events);
      setNewEventName("");
      setShowNewEvent(false);
      setStatusMsg(`Switched to event "${res.config.eventName}"`);
    } catch (err) {
      setStatusMsg(`Event error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSwitchEvent = async (eventId: string) => {
    try {
      const res = await studioApi.activateBackdropEvent(eventId);
      setCfg(res.config);
      setEvents(res.events);
      const [hRes, qRes] = await Promise.all([
        studioApi.getBackdropHistory(),
        studioApi.getBackdropQueue("pending"),
      ]);
      setHistory(hRes.history);
      setPendingQueue(qRes.queue);
      setActiveQueueId(qRes.queue[0]?.id ?? null);
    } catch (err) {
      setStatusMsg(`Switch error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDeleteEvent = async () => {
    if (events.length <= 1) return;
    try {
      const res = await studioApi.deleteBackdropEvent(cfg.eventId);
      setCfg(res.config);
      setEvents(res.events);
    } catch (err) {
      setStatusMsg(`Delete error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleToggleFastSync = async () => {
    try {
      if (fastSync.active) {
        const res = await studioApi.stopBackdropFastSync();
        setFastSync(res);
        setStatusMsg("Fast Sync stopped");
      } else {
        if (!cfg.watchFolderDir.trim()) {
          setStatusMsg("Please enter a Watched Folder path first");
          return;
        }
        const res = await studioApi.startBackdropFastSync(cfg.watchFolderDir.trim());
        setFastSync(res);
        setStatusMsg(`Fast Sync active: ${res.folder}`);
      }
    } catch (err) {
      setStatusMsg(`Fast Sync error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleUploadOverlay = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await studioApi.uploadBackdropOverlay(file);
      const oRes = await studioApi.listBackdropOverlays();
      setOverlays(oRes.overlays);
      if (res.overlay.orientation === "landscape" && !cfg.landscapeOverlay) {
        setCfg((prev) => ({ ...prev, landscapeOverlay: res.overlay.name }));
      } else if (res.overlay.orientation === "portrait" && !cfg.portraitOverlay) {
        setCfg((prev) => ({ ...prev, portraitOverlay: res.overlay.name }));
      }
    } catch (err) {
      setStatusMsg(`Overlay upload failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      e.target.value = "";
    }
  };

  const handleDeleteOverlay = async (name: string) => {
    await studioApi.deleteBackdropOverlay(name);
    const oRes = await studioApi.listBackdropOverlays();
    setOverlays(oRes.overlays);
    setCfg((prev) => ({
      ...prev,
      landscapeOverlay: prev.landscapeOverlay === name ? "" : prev.landscapeOverlay,
      portraitOverlay: prev.portraitOverlay === name ? "" : prev.portraitOverlay,
    }));
  };

  const handleTestImmich = async () => {
    setImmichStatus("Connecting...");
    try {
      const res = await studioApi.testBackdropImmich(cfg.immich.serverUrl, cfg.immich.apiKey);
      if (res.ok) {
        setImmichStatus(`Connected as ${res.user}`);
        const aRes = await studioApi.listBackdropImmichAlbums(cfg.immich.serverUrl, cfg.immich.apiKey);
        setImmichAlbums(aRes.albums);
      } else {
        setImmichStatus(`Failed: ${res.error || "Unknown error"}`);
      }
    } catch (err) {
      setImmichStatus(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleSelectImmichAlbum = async (albumId: string) => {
    const found = immichAlbums.find((a) => a.id === albumId);
    setCfg((prev) => ({
      ...prev,
      immich: { ...prev.immich, albumId, albumName: found?.albumName || prev.immich.albumName },
    }));
    if (!albumId) return;
    try {
      const sRes = await studioApi.getBackdropImmichShareLink(cfg.immich.serverUrl, cfg.immich.apiKey, albumId);
      setCfg((prev) => ({ ...prev, immich: { ...prev.immich, shareUrl: sRes.shareUrl } }));
      setImmichStatus("Shared Album QR Ready");
    } catch (err) {
      setImmichStatus(`Share link error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCreateImmichAlbum = async () => {
    const name = newAlbumName.trim() || cfg.eventName.trim() || "Event Backdrop";
    setImmichStatus("Creating album...");
    try {
      const res = await studioApi.createBackdropImmichAlbum(cfg.immich.serverUrl, cfg.immich.apiKey, name);
      setImmichAlbums((prev) => [res.album, ...prev]);
      setCfg((prev) => ({
        ...prev,
        immich: {
          ...prev.immich,
          enabled: true,
          albumId: res.album.id,
          albumName: res.album.albumName,
          shareUrl: res.shareUrl,
        },
      }));
      setNewAlbumName("");
      setImmichStatus(`Created "${res.album.albumName}" + QR Ready`);
    } catch (err) {
      setImmichStatus(`Create failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleReprint = async (jobId: string) => {
    setActionBusy(true);
    try {
      await studioApi.reprintBackdropJob(jobId, cfg.copies);
      const hRes = await studioApi.getBackdropHistory();
      setHistory(hRes.history);
      setStatusMsg(`Reprinted ×${cfg.copies}`);
    } catch (err) {
      setStatusMsg(`Reprint error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setActionBusy(false);
    }
  };

  const sectionStyle: React.CSSProperties = {
    padding: 10,
    borderRadius: 8,
    background: "rgba(255,255,255,0.03)",
    border: "1px solid var(--border)",
    display: "flex",
    flexDirection: "column",
    gap: 7,
  };

  const labelStyle: React.CSSProperties = {
    fontSize: 11,
    fontWeight: 600,
    color: "var(--text-2)",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  };

  const inputStyle: React.CSSProperties = {
    width: "100%",
    padding: "5px 8px",
    borderRadius: 6,
    border: "1px solid var(--border)",
    background: "var(--bg-0)",
    color: "var(--text-1)",
    fontSize: 12,
  };

  return (
    <div className="workspace-backdrop" style={{ flex: 1, display: "flex", overflow: "hidden", background: "var(--bg-0)" }}>
      {/* LEFT PANEL: Overlays / Photo Lab Pending Queue / Catalog Strip */}
      <aside
        style={{
          width: 270,
          borderRight: "1px solid var(--border)",
          background: "var(--bg-1)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div style={{ padding: 6, borderBottom: "1px solid var(--border)", display: "flex", gap: 4 }}>
          <button
            className={`btn ${leftTab === "overlays" ? "btn-primary" : ""}`}
            style={{ flex: 1, fontSize: 11, padding: "5px 4px" }}
            onClick={() => setLeftTab("overlays")}
          >
            <Layers size={12} /> Overlays
          </button>
          <button
            className={`btn ${leftTab === "pending" ? "btn-primary" : ""}`}
            style={{ flex: 1, fontSize: 11, padding: "5px 4px", position: "relative" }}
            onClick={() => setLeftTab("pending")}
          >
            Lab {pendingQueue.length > 0 ? `(${pendingQueue.length})` : ""}
          </button>
          <button
            className={`btn ${leftTab === "catalog" ? "btn-primary" : ""}`}
            style={{ flex: 1, fontSize: 11, padding: "5px 4px" }}
            onClick={() => setLeftTab("catalog")}
          >
            <ImageIcon size={12} /> Photos
          </button>
        </div>

        <div style={{ padding: 10, display: "flex", flexDirection: "column", gap: 8, overflowY: "auto", flex: 1 }}>
          {leftTab === "overlays" && (
            <>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)" }}>PNG Frames</span>
                <button className="btn" style={{ padding: "3px 8px", fontSize: 11 }} onClick={() => fileInputRef.current?.click()}>
                  <Upload size={11} /> Add PNG
                </button>
                <input ref={fileInputRef} type="file" accept=".png,.webp" style={{ display: "none" }} onChange={handleUploadOverlay} />
              </div>

              <div style={{ fontSize: 11, color: "var(--text-2)", display: "flex", justifyContent: "space-between" }}>
                <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={cfg.autoOverlay}
                    onChange={(e) => setCfg((p) => ({ ...p, autoOverlay: e.target.checked }))}
                  />
                  Auto Land / Port
                </label>
                <span>{Math.round(cfg.overlayOpacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={cfg.overlayOpacity}
                onChange={(e) => setCfg((p) => ({ ...p, overlayOpacity: parseFloat(e.target.value) }))}
              />

              {overlays.length === 0 ? (
                <div style={{ padding: 14, textAlign: "center", fontSize: 11, color: "var(--text-2)", border: "1px dashed var(--border)", borderRadius: 6 }}>
                  Upload transparent PNG frames (4×6 / 6×8). Assign separate Landscape &amp; Portrait frames.
                </div>
              ) : (
                overlays.map((ov) => {
                  const isLand = cfg.landscapeOverlay === ov.name;
                  const isPort = cfg.portraitOverlay === ov.name;
                  return (
                    <div
                      key={ov.name}
                      style={{
                        padding: 6,
                        borderRadius: 6,
                        border: `1px solid ${isLand || isPort ? "#38bdf8" : "var(--border)"}`,
                        background: "rgba(0,0,0,0.22)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 5,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <img
                          src={studioApi.backdropOverlayUrl(ov.name)}
                          alt={ov.name}
                          style={{
                            width: 48,
                            height: 36,
                            objectFit: "contain",
                            background: "repeating-conic-gradient(#333 0% 25%, #222 0% 50%) 50% / 10px 10px",
                            borderRadius: 4,
                          }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 11, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {ov.name}
                          </div>
                          <div style={{ fontSize: 10, color: "var(--text-2)" }}>
                            {ov.width}×{ov.height} · {ov.orientation}
                          </div>
                        </div>
                        <button className="btn" style={{ padding: 4 }} onClick={() => void handleDeleteOverlay(ov.name)}>
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button
                          className={`btn ${isLand ? "btn-primary" : ""}`}
                          style={{ flex: 1, fontSize: 10, padding: "3px 6px" }}
                          onClick={() => setCfg((p) => ({ ...p, landscapeOverlay: isLand ? "" : ov.name }))}
                        >
                          {isLand ? "✓ Landscape" : "Landscape"}
                        </button>
                        <button
                          className={`btn ${isPort ? "btn-primary" : ""}`}
                          style={{ flex: 1, fontSize: 10, padding: "3px 6px" }}
                          onClick={() => setCfg((p) => ({ ...p, portraitOverlay: isPort ? "" : ov.name }))}
                        >
                          {isPort ? "✓ Portrait" : "Portrait"}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </>
          )}

          {leftTab === "pending" && (
            <>
              <div style={{ fontSize: 11, color: "var(--text-2)" }}>
                Photo Lab Moderation Queue ({pendingQueue.length} pending)
              </div>
              {pendingQueue.length === 0 ? (
                <div style={{ padding: 14, textAlign: "center", fontSize: 11, color: "var(--text-2)", border: "1px dashed var(--border)", borderRadius: 6 }}>
                  No pending shots. Switch Photo Lab Mode to &quot;Manual Approve&quot; to inspect shots before printing/uploading.
                </div>
              ) : (
                pendingQueue.map((q) => (
                  <button
                    key={q.id}
                    onClick={() => setActiveQueueId(q.id)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      padding: 6,
                      borderRadius: 6,
                      border: q.id === activeQueueId ? "2px solid #f59e0b" : "1px solid var(--border)",
                      background: "rgba(0,0,0,0.25)",
                      color: "var(--text-1)",
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <img
                      src={editedThumbById[q.vcId] || studioApi.thumbUrl(q.vcId)}
                      alt={q.fileName}
                      style={{ width: 52, height: 38, objectFit: "cover", borderRadius: 4 }}
                    />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 11, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {q.fileName}
                      </div>
                      <div style={{ fontSize: 10, color: "#f59e0b" }}>Pending · {q.source}</div>
                    </div>
                  </button>
                ))
              )}
            </>
          )}

          {leftTab === "catalog" && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 4 }}>
              {items.slice(0, 48).map((it) => (
                <button
                  key={it.id}
                  onClick={() => {
                    setActiveQueueId(null);
                    setActiveId(it.id);
                  }}
                  style={{
                    padding: 0,
                    border: it.id === currentVcId && !activeQueueId ? "2px solid #38bdf8" : "1px solid var(--border)",
                    borderRadius: 4,
                    overflow: "hidden",
                    cursor: "pointer",
                    aspectRatio: "4/3",
                    background: "#111",
                  }}
                  title={it.fileName}
                >
                  <img
                    src={editedThumbById[it.id] || studioApi.thumbUrl(it.id)}
                    alt={it.fileName}
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* CENTER STAGE: Event Switcher + Framing Bar + Live Composite Canvas + Action Bar */}
      <main style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        {/* Event Switcher & Live Display Bar */}
        <div
          style={{
            padding: "7px 14px",
            borderBottom: "1px solid var(--border)",
            background: "rgba(15, 23, 42, 0.55)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Calendar size={14} color="#38bdf8" />
            <select
              style={{ ...inputStyle, width: 190, fontWeight: 600 }}
              value={cfg.eventId}
              onChange={(e) => void handleSwitchEvent(e.target.value)}
            >
              {events.map((ev) => (
                <option key={ev.eventId} value={ev.eventId}>
                  {ev.eventName} {ev.eventDate ? `(${ev.eventDate})` : ""}
                </option>
              ))}
            </select>
            {showNewEvent ? (
              <div style={{ display: "flex", gap: 4 }}>
                <input
                  style={{ ...inputStyle, width: 150 }}
                  placeholder="Event name..."
                  value={newEventName}
                  onChange={(e) => setNewEventName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleCreateEvent();
                  }}
                />
                <button className="btn btn-primary" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => void handleCreateEvent()}>
                  Save
                </button>
                <button className="btn" style={{ padding: "4px 6px", fontSize: 11 }} onClick={() => setShowNewEvent(false)}>
                  <X size={12} />
                </button>
              </div>
            ) : (
              <button className="btn" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => setShowNewEvent(true)}>
                <Plus size={12} /> New Event
              </button>
            )}
            {events.length > 1 && (
              <button className="btn" style={{ padding: "4px 6px" }} onClick={() => void handleDeleteEvent()} title="Delete current event">
                <Trash2 size={12} />
              </button>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              className="btn btn-primary"
              style={{ padding: "5px 11px", fontSize: 11, background: "#0284c7", borderColor: "transparent" }}
              onClick={() => void openNativeSecondaryWindow("backdrop")}
              title="Open Fullscreen Live Slideshow + Floating QR for TV / Projector"
            >
              <MonitorPlay size={13} /> Open Live Display (TV)
            </button>
          </div>
        </div>

        {/* Paper Size & Pan/Zoom Bar */}
        <div
          style={{
            padding: "6px 14px",
            borderBottom: "1px solid var(--border)",
            background: "var(--bg-1)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)" }}>Paper:</span>
            {(["4x6", "5x7", "6x8", "original"] as const).map((sz) => (
              <button
                key={sz}
                className={`btn ${cfg.paperSize === sz ? "btn-primary" : ""}`}
                style={{ padding: "3px 8px", fontSize: 11 }}
                onClick={() => setCfg((p) => ({ ...p, paperSize: sz }))}
              >
                {sz === "original" ? "Original" : `${sz}"`}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {activePendingItem && (
              <span style={{ fontSize: 11, fontWeight: 700, color: "#f59e0b" }}>
                MODERATION: {activePendingItem.fileName}
              </span>
            )}
            <span style={{ fontSize: 11, color: "var(--text-2)" }}>Zoom {framing.scale.toFixed(2)}×</span>
            <input
              type="range"
              min={1}
              max={2.5}
              step={0.05}
              value={framing.scale}
              onChange={(e) => setFraming((f) => ({ ...f, scale: parseFloat(e.target.value) }))}
              style={{ width: 90 }}
            />
            <button
              className="btn"
              style={{ padding: "3px 7px", fontSize: 11 }}
              onClick={() => setFraming({ scale: 1.0, offsetX: 0, offsetY: 0 })}
            >
              <RotateCcw size={12} /> Reset
            </button>
          </div>
        </div>

        {/* Interactive Canvas */}
        <div
          style={{
            flex: 1,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            position: "relative",
            overflow: "hidden",
            padding: 18,
            background: "radial-gradient(circle at center, #1b1e26 0%, #0d0f14 100%)",
            cursor: framing.scale > 1.01 ? "grab" : "default",
          }}
          onPointerDown={(e) => {
            if (framing.scale <= 1.01) return;
            dragRef.current = { x: e.clientX, y: e.clientY, ox: framing.offsetX, oy: framing.offsetY };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current) return;
            const dx = (e.clientX - dragRef.current.x) / 220;
            const dy = (e.clientY - dragRef.current.y) / 220;
            setFraming((f) => ({
              ...f,
              offsetX: Math.max(-1, Math.min(1, dragRef.current!.ox + dx)),
              offsetY: Math.max(-1, Math.min(1, dragRef.current!.oy + dy)),
            }));
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
        >
          {!currentVcId ? (
            <div style={{ color: "var(--text-2)", fontSize: 13 }}>
              Start Fast Sync Watched Folder, Live Tether, or import photos to begin Backdrop Mode.
            </div>
          ) : previewUrl ? (
            <img
              src={previewUrl}
              alt={currentFileName}
              draggable={false}
              style={{
                maxWidth: "100%",
                maxHeight: "100%",
                objectFit: "contain",
                borderRadius: 6,
                boxShadow: "0 16px 48px rgba(0,0,0,0.65)",
                userSelect: "none",
              }}
            />
          ) : (
            <div style={{ color: "var(--text-2)", fontSize: 12 }}>Rendering Backdrop preview...</div>
          )}

          {previewBusy && (
            <div
              style={{
                position: "absolute",
                top: 12,
                right: 12,
                padding: "4px 10px",
                borderRadius: 99,
                background: "rgba(0,0,0,0.7)",
                fontSize: 11,
                color: "#38bdf8",
              }}
            >
              Updating...
            </div>
          )}
        </div>

        {/* Bottom Big Event Action Bar */}
        <div
          style={{
            padding: "10px 16px",
            borderTop: "1px solid var(--border)",
            background: "var(--bg-1)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 12, color: "var(--text-2)" }}>Copies:</span>
            <select
              value={cfg.copies}
              onChange={(e) => setCfg((p) => ({ ...p, copies: parseInt(e.target.value, 10) || 1 }))}
              style={{ ...inputStyle, width: 62 }}
            >
              {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                <option key={n} value={n}>
                  {n}×
                </option>
              ))}
            </select>

            {activePendingItem ? (
              <>
                <button
                  className="btn btn-primary"
                  disabled={actionBusy}
                  style={{ padding: "8px 16px", fontSize: 13, fontWeight: 700, background: "#059669", borderColor: "transparent" }}
                  onClick={() => void handleApprovePending(true)}
                >
                  <CheckCircle2 size={15} /> Approve &amp; Print (Space)
                </button>
                <button
                  className="btn"
                  disabled={actionBusy}
                  style={{ padding: "8px 12px", fontSize: 12 }}
                  onClick={() => void handleApprovePending(false)}
                >
                  Approve Only
                </button>
                <button
                  className="btn"
                  disabled={actionBusy}
                  style={{ padding: "8px 12px", fontSize: 12, color: "#f87171", borderColor: "rgba(248,113,113,0.4)" }}
                  onClick={() => void handleRejectPending()}
                >
                  <XCircle size={14} /> Reject (X)
                </button>
              </>
            ) : (
              <>
                <button
                  className="btn btn-primary"
                  disabled={!currentVcId || actionBusy}
                  style={{ padding: "8px 18px", fontSize: 13, fontWeight: 700 }}
                  onClick={() =>
                    void runProcess({
                      doPrint: true,
                      doExport: cfg.autoExport,
                      doImmich: cfg.autoUploadImmich && cfg.immich.enabled,
                    })
                  }
                >
                  <Printer size={15} /> Print Now (Space)
                </button>
                <button
                  className="btn"
                  disabled={!currentVcId || actionBusy}
                  style={{ padding: "8px 12px", fontSize: 12 }}
                  onClick={() =>
                    void runProcess({
                      doPrint: false,
                      doExport: true,
                      doImmich: cfg.immich.enabled,
                    })
                  }
                >
                  <CloudUpload size={14} /> Send to Display + Immich
                </button>
              </>
            )}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {statusMsg && <span style={{ fontSize: 11, color: "#38bdf8" }}>{statusMsg}</span>}
            {qrDataUrl && (
              <button className="btn" style={{ padding: "7px 12px", fontSize: 12 }} onClick={() => setQrFullscreen(true)}>
                <QrCode size={14} /> Guest QR
              </button>
            )}
          </div>
        </div>
      </main>

      {/* RIGHT PANEL: Fast Sync, Photo Lab Automation, Beauty AI, Printer, Immich QR & Queue */}
      <aside
        style={{
          width: 325,
          borderLeft: "1px solid var(--border)",
          background: "var(--bg-1)",
          overflowY: "auto",
          padding: 12,
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        {/* 1. Fast Sync Watched Folder */}
        <div style={sectionStyle}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
              <FolderSync size={14} color={fastSync.active ? "#22c55e" : undefined} /> Fast Sync Folder
            </span>
            <span style={{ fontSize: 10, color: fastSync.active ? "#22c55e" : "var(--text-2)", fontWeight: 700 }}>
              {fastSync.active ? `LIVE · ${fastSync.syncedCount} synced` : "IDLE"}
            </span>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              style={{ ...inputStyle, flex: 1 }}
              placeholder="C:\Camera\Incoming_Shots"
              value={cfg.watchFolderDir}
              onChange={(e) => setCfg((p) => ({ ...p, watchFolderDir: e.target.value }))}
            />
            <button
              className={`btn ${fastSync.active ? "" : "btn-primary"}`}
              style={{ fontSize: 11, whiteSpace: "nowrap", ...(fastSync.active ? { color: "#f87171" } : {}) }}
              onClick={() => void handleToggleFastSync()}
            >
              {fastSync.active ? "Stop" : "Start"}
            </button>
          </div>
        </div>

        {/* 2. Photo Lab Moderation & Automation */}
        <div style={sectionStyle}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
              <Zap size={14} color={cfg.automationEnabled ? "#22c55e" : undefined} /> Photo Lab &amp; Automation
            </span>
            <label style={{ fontSize: 11, fontWeight: 700, display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={cfg.automationEnabled}
                onChange={(e) => setCfg((p) => ({ ...p, automationEnabled: e.target.checked }))}
              />
              {cfg.automationEnabled ? "ON" : "OFF"}
            </label>
          </div>

          <div style={{ display: "flex", gap: 4 }}>
            <button
              className={`btn ${cfg.moderationMode === "auto" ? "btn-primary" : ""}`}
              style={{ flex: 1, fontSize: 11, padding: "4px 6px" }}
              onClick={() => setCfg((p) => ({ ...p, moderationMode: "auto" }))}
            >
              Auto-Approve
            </button>
            <button
              className={`btn ${cfg.moderationMode === "manual" ? "btn-primary" : ""}`}
              style={{ flex: 1, fontSize: 11, padding: "4px 6px" }}
              onClick={() => setCfg((p) => ({ ...p, moderationMode: "manual" }))}
            >
              Manual Photo Lab
            </button>
          </div>

          <label style={labelStyle}>
            <span>
              <input
                type="checkbox"
                checked={cfg.autoApplyPreset}
                onChange={(e) => setCfg((p) => ({ ...p, autoApplyPreset: e.target.checked }))}
              />{" "}
              Auto-Apply Preset
            </span>
          </label>
          {cfg.autoApplyPreset && (
            <select
              style={inputStyle}
              value={cfg.presetId}
              onChange={(e) => setCfg((p) => ({ ...p, presetId: e.target.value }))}
            >
              <option value="">-- Select Preset --</option>
              {presets.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.name}
                </option>
              ))}
            </select>
          )}

          <label style={labelStyle}>
            <span>
              <input
                type="checkbox"
                checked={cfg.autoExport}
                onChange={(e) => setCfg((p) => ({ ...p, autoExport: e.target.checked }))}
              />{" "}
              Auto-Export JPEG (300 DPI)
            </span>
          </label>
          {cfg.autoExport && (
            <input
              style={inputStyle}
              placeholder="C:\Event\Backdrop_Output"
              value={cfg.exportDir}
              onChange={(e) => setCfg((p) => ({ ...p, exportDir: e.target.value }))}
            />
          )}

          <label style={labelStyle}>
            <span>
              <input
                type="checkbox"
                checked={cfg.autoUploadImmich}
                onChange={(e) => setCfg((p) => ({ ...p, autoUploadImmich: e.target.checked }))}
              />{" "}
              Auto-Upload to Immich Album
            </span>
          </label>

          <label style={labelStyle}>
            <span>
              <input
                type="checkbox"
                checked={cfg.autoPrint}
                onChange={(e) => setCfg((p) => ({ ...p, autoPrint: e.target.checked }))}
              />{" "}
              Full Auto-Print on Shot
            </span>
          </label>
        </div>

        {/* 3. Beauty AI Quick Retouch */}
        <div style={sectionStyle}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
              <Wand2 size={14} color={cfg.beautyEnabled ? "#f472b6" : undefined} /> Beauty AI Quick Retouch
            </span>
            <label style={{ fontSize: 11, display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={cfg.beautyEnabled}
                onChange={(e) => setCfg((p) => ({ ...p, beautyEnabled: e.target.checked }))}
              />
              {cfg.beautyEnabled ? "ON" : "OFF"}
            </label>
          </div>
          {cfg.beautyEnabled && (
            <>
              <div style={labelStyle}>
                <span>Skin Smooth</span>
                <span>{Math.round(cfg.beautySkinSmooth * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={cfg.beautySkinSmooth}
                onChange={(e) => setCfg((p) => ({ ...p, beautySkinSmooth: parseFloat(e.target.value) }))}
              />
              <div style={labelStyle}>
                <span>Face Brighten</span>
                <span>+{cfg.beautyBrighten.toFixed(2)} EV</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.5}
                step={0.05}
                value={cfg.beautyBrighten}
                onChange={(e) => setCfg((p) => ({ ...p, beautyBrighten: parseFloat(e.target.value) }))}
              />
            </>
          )}
        </div>

        {/* 4. Printer & Hot Folder */}
        <div style={sectionStyle}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
              <Printer size={14} /> Printer &amp; Hot Folder
            </span>
            <button
              className="btn"
              style={{ padding: "3px 6px", fontSize: 10 }}
              onClick={() => studioApi.listBackdropPrinters().then((r) => setPrinters(r.printers)).catch(() => {})}
            >
              <RefreshCw size={11} />
            </button>
          </div>

          <select
            style={inputStyle}
            value={cfg.printMode}
            onChange={(e) => setCfg((p) => ({ ...p, printMode: e.target.value as BackdropConfig["printMode"] }))}
          >
            <option value="direct">Direct Windows Printer (Silent)</option>
            <option value="hot_folder">Hot Folder (DNP / Darkroom)</option>
            <option value="both">Both Direct + Hot Folder</option>
          </select>

          {(cfg.printMode === "direct" || cfg.printMode === "both") && (
            <select
              style={inputStyle}
              value={cfg.printerName}
              onChange={(e) => setCfg((p) => ({ ...p, printerName: e.target.value }))}
            >
              <option value="">(Windows Default Printer)</option>
              {printers.map((pr) => (
                <option key={pr.name} value={pr.name}>
                  {pr.name} {pr.isDefault ? "★" : ""}
                </option>
              ))}
            </select>
          )}

          {(cfg.printMode === "hot_folder" || cfg.printMode === "both") && (
            <input
              style={inputStyle}
              placeholder="Hot Folder Path (e.g. C:\DNP\HotFolder\4x6)"
              value={cfg.hotFolderDir}
              onChange={(e) => setCfg((p) => ({ ...p, hotFolderDir: e.target.value }))}
            />
          )}
        </div>

        {/* 5. Immich Event Album & Shared QR Code */}
        <div style={sectionStyle}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 12, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
              <Sparkles size={14} /> Immich Shared Album &amp; QR
            </span>
            <label style={{ fontSize: 11, display: "flex", alignItems: "center", gap: 4, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={cfg.immich.enabled}
                onChange={(e) => setCfg((p) => ({ ...p, immich: { ...p.immich, enabled: e.target.checked } }))}
              />
              Enable
            </label>
          </div>

          <input
            style={inputStyle}
            placeholder="Immich URL (e.g. https://photos.yourdomain.com)"
            value={cfg.immich.serverUrl}
            onChange={(e) => setCfg((p) => ({ ...p, immich: { ...p.immich, serverUrl: e.target.value } }))}
          />
          <input
            style={inputStyle}
            type="password"
            placeholder="Immich API Key"
            value={cfg.immich.apiKey}
            onChange={(e) => setCfg((p) => ({ ...p, immich: { ...p.immich, apiKey: e.target.value } }))}
          />

          <button className="btn" style={{ fontSize: 11 }} onClick={() => void handleTestImmich()}>
            Test &amp; Load Albums
          </button>
          {immichStatus && <div style={{ fontSize: 11, color: "#38bdf8" }}>{immichStatus}</div>}

          {immichAlbums.length > 0 && (
            <select
              style={inputStyle}
              value={cfg.immich.albumId}
              onChange={(e) => void handleSelectImmichAlbum(e.target.value)}
            >
              <option value="">-- Select Event Album --</option>
              {immichAlbums.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.albumName} ({a.assetCount})
                </option>
              ))}
            </select>
          )}

          <div style={{ display: "flex", gap: 6 }}>
            <input
              style={{ ...inputStyle, flex: 1 }}
              placeholder="New Event Album Name..."
              value={newAlbumName}
              onChange={(e) => setNewAlbumName(e.target.value)}
            />
            <button className="btn" style={{ fontSize: 11, whiteSpace: "nowrap" }} onClick={() => void handleCreateImmichAlbum()}>
              + Create
            </button>
          </div>

          {qrDataUrl && (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, paddingTop: 4 }}>
              <img
                src={qrDataUrl}
                alt="Immich Event Album QR"
                style={{ width: 144, height: 144, borderRadius: 8, background: "#fff", padding: 4 }}
              />
              <div style={{ fontSize: 10, color: "var(--text-2)", wordBreak: "break-all", textAlign: "center" }}>
                {cfg.immich.shareUrl}
              </div>
              <div style={{ display: "flex", gap: 6, width: "100%" }}>
                <button
                  className="btn"
                  style={{ flex: 1, fontSize: 11 }}
                  onClick={() => {
                    void navigator.clipboard.writeText(cfg.immich.shareUrl);
                    setCopiedLink(true);
                    window.setTimeout(() => setCopiedLink(false), 1500);
                  }}
                >
                  {copiedLink ? <Check size={12} /> : <Copy size={12} />} {copiedLink ? "Copied" : "Copy"}
                </button>
                <button className="btn btn-primary" style={{ flex: 1, fontSize: 11 }} onClick={() => setQrFullscreen(true)}>
                  <Maximize2 size={12} /> Full QR
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 6. Print & Upload Queue / Reprint */}
        <div style={sectionStyle}>
          <div style={{ fontSize: 12, fontWeight: 700 }}>Print &amp; Upload Queue ({history.length})</div>
          {history.length === 0 ? (
            <div style={{ fontSize: 11, color: "var(--text-2)" }}>No backdrop jobs yet.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 200, overflowY: "auto" }}>
              {history.slice(0, 15).map((job) => (
                <div
                  key={job.id}
                  style={{
                    padding: 6,
                    borderRadius: 6,
                    background: "rgba(0,0,0,0.22)",
                    border: "1px solid var(--border)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 6,
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {job.fileName}
                    </div>
                    <div style={{ fontSize: 10, color: job.errors.length ? "#f87171" : "var(--text-2)" }}>
                      {job.printed ? `Printed ×${job.copies}` : "Rendered"}
                      {job.immichUploaded ? " · Immich ✓" : ""}
                      {job.errors.length ? ` · ${job.errors[0]}` : ""}
                    </div>
                  </div>
                  <button
                    className="btn"
                    style={{ padding: "3px 7px", fontSize: 10 }}
                    disabled={actionBusy}
                    onClick={() => void handleReprint(job.id)}
                  >
                    Reprint
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Fullscreen Guest QR Display Modal */}
      {qrFullscreen && qrDataUrl && (
        <div
          onClick={() => setQrFullscreen(false)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            background: "rgba(8,10,16,0.92)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 18,
            padding: 32,
          }}
        >
          <button
            className="btn"
            style={{ position: "absolute", top: 20, right: 20 }}
            onClick={() => setQrFullscreen(false)}
          >
            <X size={16} /> Close
          </button>
          <div style={{ fontSize: 26, fontWeight: 800, color: "#fff" }}>
            {cfg.immich.albumName || cfg.eventName || "Scan to Download Your Photos"}
          </div>
          <img
            src={qrDataUrl}
            alt="Event QR Code"
            style={{ width: 340, height: 340, borderRadius: 16, background: "#fff", padding: 12, boxShadow: "0 20px 60px rgba(0,0,0,0.6)" }}
          />
          <div style={{ fontSize: 15, color: "#94a3b8" }}>สแกน QR Code เพื่อดาวน์โหลดภาพจากหน้า Backdrop ลงมือถือได้ทันที</div>
        </div>
      )}
    </div>
  );
};
