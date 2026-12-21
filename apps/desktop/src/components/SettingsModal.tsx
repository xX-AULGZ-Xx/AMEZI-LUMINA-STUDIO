import React, { useEffect, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  FolderOpen,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { studioApi, type UpdateCheckResult } from "../api/client";
import { FolderPickerModal } from "./FolderPickerModal";
import { useLayoutStore, type UiScale } from "../stores/layoutStore";
import { useStudioStore } from "../stores/studioStore";
import {
  getNativeDesktopInfo,
  isNativeDesktop,
  minimizeToTray,
  pickNativeFolder,
  relaunchNativeApp,
  setCloseToTray,
  setNativeGpuMode,
  type NativeDesktopInfo,
  type NativeGpuMode,
} from "../utils/nativeBridge";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  updateInfo?: UpdateCheckResult | null;
  updateChecking?: boolean;
  autoCheckUpdates?: boolean;
  onToggleAutoCheckUpdates?: (enabled: boolean) => void;
  onCheckForUpdates?: () => void;
  onOpenUpdateModal?: () => void;
}

type SettingsTab = "general" | "performance" | "ai_models" | "storage" | "defaults" | "diagnostics";

const ACCENT_SWATCHES = [
  { label: "Lumina Sky", hex: "#38bdf8" },
  { label: "Emerald Pro", hex: "#10b981" },
  { label: "Studio Amber", hex: "#f59e0b" },
  { label: "Cinema Violet", hex: "#a855f7" },
  { label: "Coral Red", hex: "#f43f5e" },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  updateInfo = null,
  updateChecking = false,
  autoCheckUpdates = true,
  onToggleAutoCheckUpdates,
  onCheckForUpdates,
  onOpenUpdateModal,
}) => {
  const [tab, setTab] = useState<SettingsTab>("general");
  const [settings, setSettings] = useState<
    Awaited<ReturnType<typeof studioApi.getSystemSettings>>["settings"] | null
  >(null);
  const [paths, setPaths] = useState<
    Awaited<ReturnType<typeof studioApi.getSystemSettings>>["paths"] | null
  >(null);
  const [gpuStatus, setGpuStatus] = useState<Awaited<ReturnType<typeof studioApi.getGpuStatus>> | null>(null);
  const [cacheStats, setCacheStats] = useState<Awaited<ReturnType<typeof studioApi.getCacheStats>> | null>(null);
  const [diag, setDiag] = useState<Awaited<ReturnType<typeof studioApi.getDiagnostics>> | null>(null);
  const [aiModels, setAiModels] = useState<Awaited<ReturnType<typeof studioApi.listModels>>["models"]>([]);
  const [modelsDir, setModelsDir] = useState("");
  const [downloadingModelId, setDownloadingModelId] = useState<string | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [pendingCacheDir, setPendingCacheDir] = useState<string | null>(null);
  const [deleteOldOnFresh, setDeleteOldOnFresh] = useState(false);
  const [cachePickerOpen, setCachePickerOpen] = useState(false);
  const [cacheError, setCacheError] = useState<string | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [nativeInfo, setNativeInfo] = useState<NativeDesktopInfo | null>(null);
  const [selectedGpuMode, setSelectedGpuMode] = useState<NativeGpuMode>("native_d3d11");
  const { uiScale, setUiScale, resetLayout } = useLayoutStore();

  const loadAll = async () => {
    const [stRes, gpuRes, cacheRes, diagRes, modelsRes, natRes] = await Promise.all([
      studioApi.getSystemSettings().catch(() => null),
      studioApi.getGpuStatus().catch(() => null),
      studioApi.getCacheStats().catch(() => null),
      studioApi.getDiagnostics().catch(() => null),
      studioApi.listModels().catch(() => null),
      isNativeDesktop() ? getNativeDesktopInfo() : Promise.resolve(null),
    ]);
    if (stRes) {
      setSettings(stRes.settings);
      setPaths(stRes.paths);
    }
    if (gpuRes) setGpuStatus(gpuRes);
    if (cacheRes) setCacheStats(cacheRes);
    if (diagRes) setDiag(diagRes);
    if (modelsRes) {
      setAiModels(modelsRes.models);
      setModelsDir(modelsRes.modelsDir);
    }
    if (natRes) {
      setNativeInfo(natRes);
      if (natRes.gpuMode) setSelectedGpuMode(natRes.gpuMode);
    }
  };

  const handleDownloadModel = async (id: string) => {
    setDownloadingModelId(id);
    setModelError(null);
    try {
      await studioApi.downloadModel(id);
      const refreshed = await studioApi.listModels().catch(() => null);
      if (refreshed) {
        setAiModels(refreshed.models);
        setModelsDir(refreshed.modelsDir);
      }
      setSavedNotice("Model Installed ✓");
      window.setTimeout(() => setSavedNotice(null), 1800);
    } catch (err) {
      setModelError(err instanceof Error ? err.message : "Download failed");
    } finally {
      setDownloadingModelId(null);
    }
  };

  useEffect(() => {
    if (open) {
      setSavedNotice(null);
      setBackupNotice(null);
      void loadAll();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const patchSettings = async (patch: Record<string, unknown>) => {
    setSaving(true);
    try {
      const updated = await studioApi.updateSystemSettings(patch);
      setSettings(updated.settings);
      setPaths(updated.paths);
      useStudioStore.getState().setStudioSettings(updated.settings);
      setSavedNotice("Saved ✓");
      window.setTimeout(() => setSavedNotice(null), 1800);
    } finally {
      setSaving(false);
    }
  };

  const handleGpuPatch = async (patch: Parameters<typeof studioApi.updateGpuConfig>[0]) => {
    setBusyAction(true);
    try {
      const updated = await studioApi.updateGpuConfig(patch);
      setGpuStatus(updated);
      useStudioStore.setState({ accelerator: updated.accelerator });
      setSavedNotice("GPU Updated ✓");
      window.setTimeout(() => setSavedNotice(null), 1800);
    } finally {
      setBusyAction(false);
    }
  };

  const formatCacheSize = (mb: number) =>
    mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;

  const handleClearCache = async (
    scope: "ram" | "stale" | "raw16" | "ai_masks" | "all_disk"
  ) => {
    setBusyAction(true);
    setCacheError(null);
    try {
      const updated = await studioApi.clearCache(scope);
      setCacheStats(updated);
      const freedTxt =
        updated.freedMb && updated.freedMb > 0 ? ` (freed ${formatCacheSize(updated.freedMb)})` : "";
      const labels: Record<typeof scope, string> = {
        ram: "Cleared RAM Cache ✓",
        stale: `Cleaned Old/Orphans${freedTxt} ✓`,
        raw16: `Cleared 16-bit RAW Cache${freedTxt} ✓`,
        ai_masks: `Cleared AI Masks Cache${freedTxt} ✓`,
        all_disk: `Cleared All Disk Cache${freedTxt} ✓`,
      };
      setSavedNotice(labels[scope]);
      window.setTimeout(() => setSavedNotice(null), 2400);
    } finally {
      setBusyAction(false);
    }
  };

  const handlePruneCache = async (limitGb?: number) => {
    setBusyAction(true);
    setCacheError(null);
    try {
      const updated = await studioApi.pruneCache(limitGb);
      setCacheStats(updated);
      const msg =
        updated.prunedFiles > 0
          ? `Pruned ${updated.prunedFiles} files (${formatCacheSize(updated.freedMb)}) ✓`
          : "Disk Cache is already within limit ✓";
      setSavedNotice(msg);
      window.setTimeout(() => setSavedNotice(null), 2400);
    } finally {
      setBusyAction(false);
    }
  };

  const handleBrowseCacheDir = async () => {
    setCacheError(null);
    const initial = cacheStats?.cacheDir || paths?.cacheDir || undefined;
    if (isNativeDesktop()) {
      const picked = await pickNativeFolder(initial, "Select Cache Folder");
      if (picked) {
        setPendingCacheDir(picked);
        setDeleteOldOnFresh(false);
      }
      return;
    }
    setCachePickerOpen(true);
  };

  const handleApplyCacheLocation = async (targetPath: string, mode: "move" | "fresh") => {
    setBusyAction(true);
    setCacheError(null);
    try {
      const res = await studioApi.setCacheLocation({
        path: targetPath,
        mode,
        deleteOld: mode === "fresh" ? deleteOldOnFresh : false,
      });
      setPaths(res.paths);
      setCacheStats(res.cacheStats);
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              customCacheDir: String((res.settings as { customCacheDir?: string }).customCacheDir ?? ""),
            }
          : prev
      );
      setPendingCacheDir(null);
      const rel = res.relocation;
      const msg =
        mode === "move"
          ? `Moved ${rel.movedFiles} files (${formatCacheSize(rel.movedMb)}) & switched live ✓`
          : `Switched cache folder live ✓`;
      setSavedNotice(msg);
      window.setTimeout(() => setSavedNotice(null), 2600);
    } catch (err) {
      setCacheError(err instanceof Error ? err.message : "Failed to switch cache folder");
    } finally {
      setBusyAction(false);
    }
  };

  const handleOpenCacheFolder = async () => {
    try {
      await studioApi.openCacheFolder();
    } catch {
      // ignore if headless
    }
  };

  const handleBackup = async () => {
    setBusyAction(true);
    setBackupNotice(null);
    try {
      const res = await studioApi.backupCatalog();
      setBackupNotice(`Backed up (${res.sizeMb} MB) → ${res.backupPath}`);
    } finally {
      setBusyAction(false);
    }
  };

  const handleReset = async () => {
    if (!window.confirm("Reset all Studio Settings to factory defaults?")) return;
    setBusyAction(true);
    try {
      const res = await studioApi.resetSystemSettings();
      setSettings(res.settings);
      setPaths(res.paths);
      useStudioStore.getState().setStudioSettings(res.settings);
      setSavedNotice("Reset to Defaults ✓");
      window.setTimeout(() => setSavedNotice(null), 2000);
    } finally {
      setBusyAction(false);
    }
  };

  const navItems: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { id: "general", label: "General & Studio", icon: <Settings size={14} /> },
    { id: "performance", label: "Performance & GPU", icon: <Cpu size={14} /> },
    { id: "ai_models", label: "Local AI Models", icon: <Sparkles size={14} /> },
    { id: "storage", label: "Storage & Catalog", icon: <Database size={14} /> },
    { id: "defaults", label: "Import & Export", icon: <SlidersHorizontal size={14} /> },
    { id: "diagnostics", label: "About & Diagnostics", icon: <Activity size={14} /> },
  ];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{
          width: "min(860px, 94vw)",
          height: "min(640px, 88vh)",
          padding: 0,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "11px 16px",
            borderBottom: "1px solid var(--border)",
            background: "var(--bg-1)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Settings size={16} color="var(--accent)" />
            <h3 style={{ fontSize: 14.5, margin: 0 }}>Studio System Settings</h3>
            <span style={{ fontSize: 11, color: "var(--text-2)" }}>(Ctrl+,)</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {savedNotice && (
              <span style={{ fontSize: 11, color: "#34d399", fontWeight: 600 }}>{savedNotice}</span>
            )}
            <button className="btn" style={{ padding: "4px 6px" }} onClick={onClose}>
              <X size={14} />
            </button>
          </div>
        </div>

        {/* 2-Pane Body */}
        <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
          {/* Left Navigation */}
          <nav
            style={{
              width: 210,
              borderRight: "1px solid var(--border)",
              background: "var(--bg-1)",
              padding: 10,
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            {navItems.map((n) => (
              <button
                key={n.id}
                className={`btn ${tab === n.id ? "btn-primary" : ""}`}
                style={{
                  justifyContent: "flex-start",
                  padding: "8px 10px",
                  fontSize: 12,
                  border: tab === n.id ? undefined : "1px solid transparent",
                  background: tab === n.id ? undefined : "transparent",
                }}
                onClick={() => setTab(n.id)}
              >
                {n.icon}
                <span>{n.label}</span>
              </button>
            ))}
          </nav>

          {/* Right Content */}
          <div
            style={{
              flex: 1,
              overflowY: "auto",
              padding: 18,
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            {!settings ? (
              <div style={{ color: "var(--text-2)", fontSize: 12.5 }}>Loading system settings...</div>
            ) : (
              <>
                {/* TAB 1: GENERAL & STUDIO */}
                {tab === "general" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>General &amp; Studio Identity</div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                        Interface Language
                        <select
                          className="select"
                          value={settings.language}
                          onChange={(e) => void patchSettings({ language: e.target.value })}
                        >
                          <option value="th">ไทย (Thai)</option>
                          <option value="en">English (US)</option>
                        </select>
                      </label>

                      <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                        UI Density
                        <select
                          className="select"
                          value={settings.uiDensity}
                          onChange={(e) => void patchSettings({ uiDensity: e.target.value })}
                        >
                          <option value="comfortable">Comfortable (Studio Default)</option>
                          <option value="compact">Compact (More Photos)</option>
                        </select>
                      </label>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 10, alignItems: "end" }}>
                      <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                        UI Scale (High-DPI / Laptop Scaling)
                        <select
                          className="input"
                          value={String(uiScale)}
                          onChange={(e) => {
                            const v = Number(e.target.value) as UiScale;
                            setUiScale(v);
                            setSavedNotice(`UI Scale ${Math.round(v * 100)}% ✓`);
                            window.setTimeout(() => setSavedNotice(null), 1600);
                          }}
                        >
                          <option value="0.9">90% — Compact (1366×768 / 125–150% DPI)</option>
                          <option value="1">100% — Normal (Recommended)</option>
                          <option value="1.1">110% — Large (4K / High-Res Monitor)</option>
                        </select>
                      </label>
                      <button
                        className="btn"
                        style={{ height: 32, fontSize: 11.5, padding: "0 10px" }}
                        onClick={() => {
                          resetLayout();
                          setSavedNotice("Panel Layout Reset ✓");
                          window.setTimeout(() => setSavedNotice(null), 1600);
                        }}
                        title="Reset Left/Right sidebar widths, Filmstrip height & UI Scale to defaults"
                      >
                        <RotateCcw size={12} /> Reset Layout
                      </button>
                    </div>

                    <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                      Studio Brand Name
                      <input
                        className="input"
                        value={settings.studioName}
                        onChange={(e) => setSettings({ ...settings, studioName: e.target.value })}
                        onBlur={(e) => void patchSettings({ studioName: e.target.value })}
                      />
                    </label>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                        Default Creator (EXIF / IPTC)
                        <input
                          className="input"
                          placeholder="Photographer Name"
                          value={settings.defaultCreator}
                          onChange={(e) => setSettings({ ...settings, defaultCreator: e.target.value })}
                          onBlur={(e) => void patchSettings({ defaultCreator: e.target.value })}
                        />
                      </label>
                      <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                        Default Copyright
                        <input
                          className="input"
                          placeholder="© 2026 Your Studio"
                          value={settings.defaultCopyright}
                          onChange={(e) => setSettings({ ...settings, defaultCopyright: e.target.value })}
                          onBlur={(e) => void patchSettings({ defaultCopyright: e.target.value })}
                        />
                      </label>
                    </div>

                    <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                      Default Watermark Text
                      <input
                        className="input"
                        value={settings.defaultWatermarkText}
                        onChange={(e) => setSettings({ ...settings, defaultWatermarkText: e.target.value })}
                        onBlur={(e) => void patchSettings({ defaultWatermarkText: e.target.value })}
                      />
                    </label>

                    <div>
                      <div style={{ fontSize: 11.5, marginBottom: 6 }}>Studio Accent Color</div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        {ACCENT_SWATCHES.map((sw) => (
                          <button
                            key={sw.hex}
                            title={sw.label}
                            onClick={() => void patchSettings({ accentColor: sw.hex })}
                            style={{
                              width: 28,
                              height: 28,
                              borderRadius: 6,
                              background: sw.hex,
                              border:
                                settings.accentColor.toLowerCase() === sw.hex.toLowerCase()
                                  ? "2px solid #fff"
                                  : "1px solid var(--border)",
                              cursor: "pointer",
                            }}
                          />
                        ))}
                      </div>
                    </div>

                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={settings.confirmBeforeDelete}
                        onChange={(e) => void patchSettings({ confirmBeforeDelete: e.target.checked })}
                      />
                      <span>Always confirm before removing or deleting photos from disk</span>
                    </label>

                    {nativeInfo?.isNative && (
                      <div
                        style={{
                          marginTop: 6,
                          padding: 12,
                          borderRadius: 8,
                          background: "var(--bg-elevated)",
                          border: "1px solid var(--border)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 8,
                        }}
                      >
                        <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text)" }}>
                          Windows Native Desktop Integration
                        </div>
                        <div style={{ fontSize: 11, color: "var(--muted)" }}>
                          Electron Native Chromium Engine · {nativeInfo.monitors.length || 1} display(s) detected · Dark Title Bar
                        </div>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8, alignItems: "end" }}>
                          <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                            Display &amp; GPU Renderer Mode (fixes blank scroll panels on Windows GPUs)
                            <select
                              className="select"
                              value={selectedGpuMode}
                              onChange={async (e) => {
                                const next = e.target.value as NativeGpuMode;
                                setSelectedGpuMode(next);
                                await setNativeGpuMode(next);
                                setSavedNotice("Display Mode Saved — Restart to Apply ✓");
                                window.setTimeout(() => setSavedNotice(null), 2600);
                              }}
                            >
                              <option value="native_d3d11">Native D3D11 (Chrome Default — Recommended)</option>
                              <option value="safe_d3d11">D3D11 Safe (No DirectComposition)</option>
                              <option value="compat">Software Compatibility Mode (CPU)</option>
                            </select>
                          </label>
                          {nativeInfo.gpuMode && selectedGpuMode !== nativeInfo.gpuMode && (
                            <button
                              className="btn btn-primary"
                              style={{ fontSize: 11.5, padding: "5px 10px", whiteSpace: "nowrap" }}
                              onClick={() => void relaunchNativeApp()}
                            >
                              Restart to Apply
                            </button>
                          )}
                        </div>
                        <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={nativeInfo.closeToTray}
                            onChange={async (e) => {
                              const next = e.target.checked;
                              const applied = await setCloseToTray(next);
                              setNativeInfo({ ...nativeInfo, closeToTray: applied });
                              setSavedNotice("Tray Setting Saved ✓");
                              window.setTimeout(() => setSavedNotice(null), 1800);
                            }}
                          />
                          <span>Minimize to Windows System Tray when clicking Close (×) — keeps Mobile Sync &amp; Tether running</span>
                        </label>
                        <div>
                          <button
                            className="btn"
                            style={{ fontSize: 11.5, padding: "4px 10px" }}
                            onClick={() => void minimizeToTray()}
                          >
                            Minimize to System Tray Now
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* TAB 2: PERFORMANCE & GPU */}
                {tab === "performance" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>Performance, GPU &amp; Cache</div>

                    {gpuStatus && (
                      <div
                        style={{
                          padding: 12,
                          borderRadius: 8,
                          background: "var(--bg-0)",
                          border: "1px solid var(--border)",
                          display: "flex",
                          flexDirection: "column",
                          gap: 10,
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <span style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600, fontSize: 12 }}>
                            <Zap size={14} color="#22c55e" /> Compute Engine
                          </span>
                          <span style={{ fontSize: 11, color: "var(--accent)", fontWeight: 600 }}>
                            {gpuStatus.accelerator}
                          </span>
                        </div>

                        <div style={{ display: "grid", gridTemplateColumns: "1.4fr 0.8fr 0.8fr", gap: 8, alignItems: "end" }}>
                          <label style={{ fontSize: 11, display: "flex", flexDirection: "column", gap: 4 }}>
                            GPU Backend Preference
                            <select
                              className="select"
                              disabled={busyAction}
                              value={gpuStatus.config.preference}
                              onChange={(e) =>
                                void handleGpuPatch({
                                  preference: e.target.value as "auto" | "tensorrt" | "cuda" | "directml" | "cpu",
                                })
                              }
                            >
                              <option value="auto">Auto (TensorRT → CUDA → DirectML)</option>
                              <option value="tensorrt">NVIDIA TensorRT FP16</option>
                              <option value="cuda">NVIDIA CUDA</option>
                              <option value="directml">Windows DirectML (DX12)</option>
                              <option value="cpu">CPU Only</option>
                            </select>
                          </label>
                          <label style={{ fontSize: 11, display: "flex", flexDirection: "column", gap: 4 }}>
                            VRAM Cap
                            <select
                              className="select"
                              disabled={busyAction}
                              value={String(gpuStatus.config.vramLimitGb)}
                              onChange={(e) => void handleGpuPatch({ vramLimitGb: Number(e.target.value) })}
                            >
                              <option value="0">Auto</option>
                              <option value="4">4 GB</option>
                              <option value="6">6 GB</option>
                              <option value="8">8 GB</option>
                              <option value="12">12 GB</option>
                              <option value="16">16 GB</option>
                            </select>
                          </label>
                          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, paddingBottom: 6 }}>
                            <input
                              type="checkbox"
                              disabled={busyAction}
                              checked={gpuStatus.config.tensorrtFp16}
                              onChange={(e) => void handleGpuPatch({ tensorrtFp16: e.target.checked })}
                            />
                            <span>TRT FP16</span>
                          </label>
                        </div>
                      </div>
                    )}

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                        RAW Develop Preview Resolution
                        <select
                          className="select"
                          value={String(settings.rawPreviewMaxEdge)}
                          onChange={(e) => void patchSettings({ rawPreviewMaxEdge: Number(e.target.value) })}
                        >
                          <option value="1280">1280 px (Fastest)</option>
                          <option value="1600">1600 px (Balanced)</option>
                          <option value="2048">2048 px (Ultra Crisp Recommended)</option>
                        </select>
                      </label>
                      <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                        Filmstrip Smart Pre-Cache
                        <select
                          className="select"
                          value={String(settings.precacheRadius)}
                          onChange={(e) => void patchSettings({ precacheRadius: Number(e.target.value) })}
                        >
                          <option value="0">Off (Lowest RAM)</option>
                          <option value="1">±1 Neighbor Photo</option>
                          <option value="2">±2 Neighbor Photos (Fastest)</option>
                        </select>
                      </label>
                    </div>

                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={settings.autoRawCaptureSharpening ?? true}
                        onChange={(e) => void patchSettings({ autoRawCaptureSharpening: e.target.checked })}
                      />
                      <span>
                        Auto RAW Capture Sharpening (Capture One style subtle base crispness for linear RAW files)
                      </span>
                    </label>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: 10,
                        padding: "10px 12px",
                        borderRadius: 8,
                        background: "rgba(56, 189, 248, 0.06)",
                        border: "1px solid rgba(56, 189, 248, 0.2)",
                      }}
                    >
                      <div>
                        <label className="label-sm" style={{ display: "block", marginBottom: 4 }}>
                          Display Color Space (16-bit PC)
                        </label>
                        <select
                          className="select"
                          value={settings.displayColorSpace ?? "auto"}
                          onChange={(e) =>
                            void patchSettings({
                              displayColorSpace: e.target.value as "auto" | "srgb" | "display-p3",
                            })
                          }
                        >
                          <option value="auto">Auto (Detect P3 / sRGB Monitor)</option>
                          <option value="srgb">sRGB (Standard)</option>
                          <option value="display-p3">Display P3 (Wide Gamut)</option>
                        </select>
                      </div>
                      <div>
                        <label className="label-sm" style={{ display: "block", marginBottom: 4 }}>
                          GPU Display Bit-Depth
                        </label>
                        <select
                          className="select"
                          value={settings.displayBitDepth ?? "auto"}
                          onChange={(e) =>
                            void patchSettings({
                              displayBitDepth: e.target.value as "auto" | "10bit" | "8bit",
                            })
                          }
                        >
                          <option value="auto">Auto (10-bit Float if supported)</option>
                          <option value="10bit">10-bit / RGBA16F Output</option>
                          <option value="8bit">8-bit + IGN TPDF Dithering</option>
                        </select>
                      </div>
                    </div>

                    {cacheStats && (() => {
                      const bd = cacheStats.breakdown ?? {
                        raw16: { files: 0, mb: 0 },
                        proxiesThumbs: { files: 0, mb: 0 },
                        aiMasks: { files: 0, mb: 0 },
                        staleOrphan: { files: 0, mb: 0 },
                      };
                      const totalMb = Math.max(0.01, cacheStats.diskMb || 0);
                      const limGb = settings.diskCacheLimitGb ?? cacheStats.diskLimitGb ?? 10;
                      const pctRaw = Math.min(100, (bd.raw16.mb / totalMb) * 100);
                      const pctProxy = Math.min(100, (bd.proxiesThumbs.mb / totalMb) * 100);
                      const pctAi = Math.min(100, (bd.aiMasks.mb / totalMb) * 100);
                      const pctStale = Math.min(100, (bd.staleOrphan.mb / totalMb) * 100);
                      const overLimit = limGb > 0 && cacheStats.diskMb > limGb * 1024;
                      return (
                        <div
                          style={{
                            padding: 12,
                            borderRadius: 8,
                            background: "var(--bg-0)",
                            border: "1px solid var(--border)",
                            display: "flex",
                            flexDirection: "column",
                            gap: 10,
                            fontSize: 11.5,
                          }}
                        >
                          {/* Header: RAM LRU + Disk Total + Drive Free */}
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <HardDrive size={14} color="var(--accent)" />
                              <span>
                                <strong>Disk Cache:</strong> {formatCacheSize(cacheStats.diskMb)} ({cacheStats.diskFiles} files)
                                {limGb > 0 ? ` / ${limGb} GB cap` : " · Unlimited"}
                                {typeof cacheStats.driveFreeGb === "number" && cacheStats.driveFreeGb > 0
                                  ? ` · Drive Free: ${cacheStats.driveFreeGb.toFixed(1)} GB`
                                  : ""}
                              </span>
                            </div>
                            <span style={{ color: "var(--text-2)", fontSize: 11 }}>
                              RAM LRU: {cacheStats.ramItems}/{cacheStats.ramMaxItems} ({cacheStats.ramMb} MB · {cacheStats.hitRatePct}% hit)
                            </span>
                          </div>

                          {/* Custom Cache Folder Row */}
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <input
                              className="input"
                              readOnly
                              value={cacheStats.cacheDir || paths?.cacheDir || ""}
                              title={cacheStats.cacheDir || paths?.cacheDir || ""}
                              style={{ flex: 1, minWidth: 200, fontSize: 11, color: "var(--text-1)" }}
                            />
                            <button className="btn" disabled={busyAction} onClick={() => void handleBrowseCacheDir()}>
                              <FolderOpen size={12} /> Browse...
                            </button>
                            <button className="btn" disabled={busyAction} onClick={() => void handleOpenCacheFolder()} title="Open in Explorer">
                              Open
                            </button>
                            {cacheStats.isCustomDir && (
                              <button
                                className="btn"
                                disabled={busyAction}
                                onClick={() => {
                                  setPendingCacheDir("");
                                  setDeleteOldOnFresh(false);
                                }}
                                title="Reset to default data/.lumina_cache"
                              >
                                <RotateCcw size={12} /> Default
                              </button>
                            )}
                          </div>

                          {/* Pending Live-Switch Confirmation Strip */}
                          {pendingCacheDir !== null && (
                            <div
                              style={{
                                padding: 10,
                                borderRadius: 6,
                                background: "rgba(56, 189, 248, 0.08)",
                                border: "1px solid rgba(56, 189, 248, 0.35)",
                                display: "flex",
                                flexDirection: "column",
                                gap: 8,
                              }}
                            >
                              <div style={{ fontSize: 11.5 }}>
                                <strong>Switch Cache Folder Live (No Restart):</strong>{" "}
                                <span style={{ color: "var(--accent)", wordBreak: "break-all" }}>
                                  {pendingCacheDir || cacheStats.defaultCacheDir || "Default (.lumina_cache)"}
                                </span>
                              </div>
                              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--text-2)", cursor: "pointer" }}>
                                <input
                                  type="checkbox"
                                  checked={deleteOldOnFresh}
                                  onChange={(e) => setDeleteOldOnFresh(e.target.checked)}
                                />
                                <span>Delete old cache files if choosing "Start Fresh"</span>
                              </label>
                              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                <button
                                  className="btn btn-primary"
                                  disabled={busyAction}
                                  onClick={() => void handleApplyCacheLocation(pendingCacheDir, "move")}
                                >
                                  Move Existing Cache &amp; Switch
                                </button>
                                <button
                                  className="btn"
                                  disabled={busyAction}
                                  onClick={() => void handleApplyCacheLocation(pendingCacheDir, "fresh")}
                                >
                                  Start Fresh Here
                                </button>
                                <button
                                  className="btn"
                                  disabled={busyAction}
                                  onClick={() => setPendingCacheDir(null)}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}

                          {cacheError && (
                            <div style={{ color: "#f87171", fontSize: 11 }}>{cacheError}</div>
                          )}

                          {/* Disk Cache Size Limit Pills + Auto-Prune */}
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                              <span style={{ color: "var(--text-2)", fontSize: 11 }}>Disk Limit (Auto-Prune LRU):</span>
                              {[5, 10, 20, 50, 0].map((gb) => {
                                const active = limGb === gb;
                                return (
                                  <button
                                    key={gb}
                                    type="button"
                                    className={`btn ${active ? "btn-primary" : ""}`}
                                    style={{ padding: "3px 8px", fontSize: 11 }}
                                    disabled={busyAction}
                                    onClick={() => {
                                      void patchSettings({ diskCacheLimitGb: gb }).then(() => {
                                        if (gb > 0 && cacheStats.diskMb > gb * 1024) {
                                          void handlePruneCache(gb);
                                        }
                                      });
                                    }}
                                  >
                                    {gb === 0 ? "Unlimited" : `${gb} GB`}
                                  </button>
                                );
                              })}
                            </div>
                            <button
                              className="btn"
                              style={overLimit ? { borderColor: "#f59e0b", color: "#fbbf24" } : undefined}
                              disabled={busyAction || limGb === 0}
                              onClick={() => void handlePruneCache(limGb)}
                              title="Prune stale/old files and oldest 16-bit RAW caches down to 90% of limit (keeps Thumbs & Proxies intact)"
                            >
                              Prune Now
                            </button>
                          </div>

                          {/* Stacked Category Breakdown Bar */}
                          <div>
                            <div
                              style={{
                                height: 8,
                                width: "100%",
                                borderRadius: 4,
                                overflow: "hidden",
                                background: "rgba(255,255,255,0.06)",
                                display: "flex",
                              }}
                            >
                              {pctRaw > 0 && <div style={{ width: `${pctRaw}%`, background: "#38bdf8" }} title={`16-bit RAW: ${formatCacheSize(bd.raw16.mb)}`} />}
                              {pctProxy > 0 && <div style={{ width: `${pctProxy}%`, background: "#22c55e" }} title={`Thumbs & Proxies: ${formatCacheSize(bd.proxiesThumbs.mb)}`} />}
                              {pctAi > 0 && <div style={{ width: `${pctAi}%`, background: "#a855f7" }} title={`AI Masks: ${formatCacheSize(bd.aiMasks.mb)}`} />}
                              {pctStale > 0 && <div style={{ width: `${pctStale}%`, background: "#f59e0b" }} title={`Old/Orphans: ${formatCacheSize(bd.staleOrphan.mb)}`} />}
                            </div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 6, fontSize: 10.5, color: "var(--text-2)" }}>
                              <span><span style={{ color: "#38bdf8" }}>●</span> 16-bit RAW: <strong>{formatCacheSize(bd.raw16.mb)}</strong> ({bd.raw16.files})</span>
                              <span><span style={{ color: "#22c55e" }}>●</span> Thumbs &amp; Proxies (Protected): <strong>{formatCacheSize(bd.proxiesThumbs.mb)}</strong> ({bd.proxiesThumbs.files})</span>
                              <span><span style={{ color: "#a855f7" }}>●</span> AI Masks: <strong>{formatCacheSize(bd.aiMasks.mb)}</strong> ({bd.aiMasks.files})</span>
                              <span><span style={{ color: "#f59e0b" }}>●</span> Old/Orphans: <strong>{formatCacheSize(bd.staleOrphan.mb)}</strong> ({bd.staleOrphan.files})</span>
                            </div>
                          </div>

                          {/* Selective Clear Buttons */}
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            <button className="btn" disabled={busyAction} onClick={() => void handleClearCache("ram")}>
                              <Trash2 size={12} /> Clear RAM
                            </button>
                            <button
                              className="btn"
                              style={bd.staleOrphan.files > 0 ? { color: "#fbbf24", borderColor: "rgba(245,158,11,0.4)" } : undefined}
                              disabled={busyAction || bd.staleOrphan.files === 0}
                              onClick={() => void handleClearCache("stale")}
                            >
                              Clean Old/Orphans ({bd.staleOrphan.files})
                            </button>
                            <button
                              className="btn"
                              disabled={busyAction || bd.raw16.files === 0}
                              onClick={() => void handleClearCache("raw16")}
                            >
                              Clear 16-bit RAW
                            </button>
                            <button
                              className="btn"
                              disabled={busyAction || bd.aiMasks.files === 0}
                              onClick={() => void handleClearCache("ai_masks")}
                            >
                              Clear AI Masks
                            </button>
                            <button
                              className="btn"
                              style={{ color: "#f87171", marginLeft: "auto" }}
                              disabled={busyAction || cacheStats.diskFiles === 0}
                              onClick={() => void handleClearCache("all_disk")}
                            >
                              Clear All Disk
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* TAB 2B: LOCAL AI MODELS (ZERO-CREDIT ONNX) */}
                {tab === "ai_models" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div style={{ fontSize: 13, fontWeight: 700 }}>Local AI Models (Zero-Credit ONNX)</div>
                      {gpuStatus && (
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: "2px 8px",
                            borderRadius: 999,
                            background: gpuStatus.hasCudaRuntime ? "rgba(34,197,94,0.16)" : "rgba(56,189,248,0.14)",
                            color: gpuStatus.hasCudaRuntime ? "#4ade80" : "var(--accent)",
                            fontWeight: 600,
                          }}
                        >
                          {gpuStatus.accelerator}
                        </span>
                      )}
                    </div>

                    {modelsDir && (
                      <div
                        style={{
                          padding: "7px 10px",
                          borderRadius: 6,
                          background: "var(--bg-0)",
                          border: "1px solid var(--border)",
                          fontSize: 11,
                          color: "var(--text-1)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={modelsDir}
                      >
                        <strong>Models Folder:</strong> {modelsDir}
                      </div>
                    )}

                    {gpuStatus?.cudaUpgradeRecommended && (
                      <div
                        style={{
                          fontSize: 11,
                          color: "#fde047",
                          background: "rgba(250, 204, 21, 0.08)",
                          border: "1px solid rgba(250, 204, 21, 0.28)",
                          borderRadius: 6,
                          padding: "7px 10px",
                        }}
                      >
                        NVIDIA GPU detected! Run <code>.\scripts\enable_nvidia_cuda.ps1</code> for native CUDA 12 / cuDNN acceleration.
                      </div>
                    )}

                    {modelError && <div style={{ color: "var(--reject)", fontSize: 11.5 }}>{modelError}</div>}

                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {aiModels.map((m) => {
                        const isDownloading = downloadingModelId === m.id;
                        return (
                          <div
                            key={m.id}
                            style={{
                              background: "var(--bg-0)",
                              border: "1px solid var(--border)",
                              borderRadius: 7,
                              padding: "10px 12px",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              gap: 12,
                            }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 2 }}>
                                {m.name}{" "}
                                <span style={{ color: "var(--text-2)", fontWeight: 400 }}>
                                  ({m.sizeMb < 1 ? `${Math.round(m.sizeMb * 1024)} KB` : `${m.sizeMb} MB`})
                                </span>
                              </div>
                              <div style={{ fontSize: 11, color: "var(--text-1)" }}>{m.description}</div>
                            </div>
                            {m.installed ? (
                              <span
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: 5,
                                  color: "var(--pick)",
                                  fontWeight: 600,
                                  fontSize: 11,
                                  whiteSpace: "nowrap",
                                }}
                              >
                                <CheckCircle2 size={14} /> Installed
                              </span>
                            ) : (
                              <button
                                className="btn btn-primary"
                                style={{ whiteSpace: "nowrap" }}
                                disabled={downloadingModelId !== null}
                                onClick={() => void handleDownloadModel(m.id)}
                              >
                                <Download size={13} /> {isDownloading ? "Downloading..." : "Download"}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    <div style={{ fontSize: 11, color: "var(--text-2)" }}>
                      Downloaded models activate immediately on {gpuStatus?.accelerator || "GPU"} without restarting.
                    </div>
                  </div>
                )}

                {/* TAB 3: STORAGE & CATALOG */}
                {tab === "storage" && paths && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>Storage Paths &amp; Catalog Backup</div>

                    <div
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        background: "var(--bg-0)",
                        border: "1px solid var(--border)",
                        fontSize: 11.5,
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      <div>
                        <strong>Active Catalog:</strong> {paths.activeCatalog} ({paths.catalogSizeMb} MB)
                      </div>
                      <div style={{ color: "var(--text-2)", wordBreak: "break-all" }}>
                        <strong>Catalog DB:</strong> {paths.catalogPath}
                      </div>
                      <div style={{ color: "var(--text-2)", wordBreak: "break-all" }}>
                        <strong>AI Models Folder:</strong> {paths.modelsDir}
                      </div>
                      <div style={{ color: "var(--text-2)", wordBreak: "break-all" }}>
                        <strong>Proxy Cache Folder:</strong> {paths.cacheDir}
                      </div>
                    </div>

                    <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                      Default Export Folder
                      <input
                        className="input"
                        placeholder={paths.defaultExportDir}
                        value={settings.defaultExportDir}
                        onChange={(e) => setSettings({ ...settings, defaultExportDir: e.target.value })}
                        onBlur={(e) => void patchSettings({ defaultExportDir: e.target.value })}
                      />
                    </label>

                    <div
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        background: "rgba(56, 189, 248, 0.06)",
                        border: "1px solid rgba(56, 189, 248, 0.25)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 12 }}>1-Click SQLite Catalog Backup</div>
                          <div style={{ fontSize: 11, color: "var(--text-2)" }}>
                            Creates a WAL-safe timestamped snapshot of all edits, ratings, collections &amp; presets.
                          </div>
                        </div>
                        <button className="btn btn-primary" disabled={busyAction} onClick={() => void handleBackup()}>
                          <Save size={13} /> Backup Now
                        </button>
                      </div>
                      {backupNotice && (
                        <div style={{ fontSize: 11, color: "#34d399", display: "flex", alignItems: "center", gap: 5 }}>
                          <CheckCircle2 size={13} /> <span style={{ wordBreak: "break-all" }}>{backupNotice}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* TAB 4: IMPORT & EXPORT DEFAULTS */}
                {tab === "defaults" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>Import &amp; Export Defaults</div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                        Default Import Mode
                        <select
                          className="select"
                          value={settings.defaultImportMode}
                          onChange={(e) => void patchSettings({ defaultImportMode: e.target.value })}
                        >
                          <option value="add">ADD (Zero-Copy in Place)</option>
                          <option value="copy">COPY to Destination</option>
                          <option value="move">MOVE to Destination</option>
                        </select>
                      </label>
                      <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                        Default Copy/Move Organization
                        <select
                          className="select"
                          value={settings.defaultOrganizeBy}
                          onChange={(e) => void patchSettings({ defaultOrganizeBy: e.target.value })}
                        >
                          <option value="date_ymd">By Date (YYYY / YYYY-MM-DD)</option>
                          <option value="date_flat">By Date Flat (YYYY-MM-DD)</option>
                          <option value="flat">Into One Folder</option>
                        </select>
                      </label>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                        Default Export Format
                        <select
                          className="select"
                          value={settings.defaultExportFormat}
                          onChange={(e) => void patchSettings({ defaultExportFormat: e.target.value })}
                        >
                          <option value="jpeg">JPEG (.jpg)</option>
                          <option value="webp">WebP (.webp)</option>
                          <option value="png">PNG 8-bit (.png)</option>
                          <option value="tiff8">TIFF 8-bit (.tif)</option>
                          <option value="tiff16">TIFF 16-bit (.tif)</option>
                        </select>
                      </label>
                      <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                        Parallel Export Workers ({settings.defaultExportConcurrency} cores)
                        <input
                          type="range"
                          min={1}
                          max={4}
                          step={1}
                          value={settings.defaultExportConcurrency}
                          onChange={(e) => void patchSettings({ defaultExportConcurrency: Number(e.target.value) })}
                        />
                      </label>
                    </div>

                    <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                      Default JPEG / WebP Quality: <strong>{settings.defaultExportQuality}%</strong>
                      <input
                        type="range"
                        min={60}
                        max={100}
                        step={1}
                        value={settings.defaultExportQuality}
                        onChange={(e) => void patchSettings({ defaultExportQuality: Number(e.target.value) })}
                      />
                    </label>

                    <div
                      style={{
                        marginTop: 4,
                        padding: 12,
                        borderRadius: 8,
                        background: "var(--bg-0)",
                        border: "1px solid var(--border)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 10,
                      }}
                    >
                      <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-0)" }}>
                        Post-Import 16-bit RAW Decode &amp; Camera Match
                      </div>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={settings.autoBuildRaw16AfterImport ?? true}
                          onChange={(e) => void patchSettings({ autoBuildRaw16AfterImport: e.target.checked })}
                        />
                        <span>
                          Auto-decode 16-bit Linear RAW &amp; Camera Match Curve in background after import
                        </span>
                      </label>
                      <div>
                        <label className="field-label">RAW 16-bit Demosaic Quality (+3 EV Wide-Gamut)</label>
                        <select
                          className="select"
                          style={{ width: "100%" }}
                          value={settings.rawDemosaicQuality ?? "high"}
                          onChange={(e) =>
                            void patchSettings({
                              rawDemosaicQuality: e.target.value as "high" | "fast",
                            })
                          }
                        >
                          <option value="high">High Quality — Full 16-bit DCB / AHD (Recommended)</option>
                          <option value="fast">Fast — Half-Size Preview (&gt;20MP faster decode)</option>
                        </select>
                      </div>
                      <div>
                        <label className="field-label">Default RAW Color Profile &amp; Base Curve (applied on import)</label>
                        <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr", gap: 8 }}>
                        <select
                          className="select"
                          style={{ width: "100%" }}
                          value={settings.defaultRawProfile ?? "pro_standard"}
                          onChange={(e) => void patchSettings({ defaultRawProfile: e.target.value })}
                        >
                          <optgroup label="Base Characteristics (Capture One Engine v6)">
                            <option value="pro_standard">Pro Standard — Auto Brand Calibrated (Recommended)</option>
                            <option value="camera_match">Camera Match (As Shot — Embedded JPEG)</option>
                          </optgroup>
                          <optgroup label="Capture One Film Curves">
                            <option value="capture_one_film">Capture One Film Standard (Pro Filmic)</option>
                            <option value="capture_one_high_contrast">Capture One Film High Contrast</option>
                            <option value="capture_one_extra_shadow">Capture One Film Extra Shadow</option>
                            <option value="capture_one_linear">Capture One Linear Response (Flat)</option>
                          </optgroup>
                          <optgroup label="Lumina Built-in">
                            <option value="standard">Lumina Standard</option>
                            <option value="portrait">Lumina Studio Portrait</option>
                            <option value="neutral">Lumina Neutral</option>
                            <option value="flat">Lumina Flat / Log</option>
                          </optgroup>
                          <optgroup label="Creative & Analog Film">
                            <option value="film_portra_400">Kodak Portra 400</option>
                            <option value="film_gold_200">Kodak Gold 200</option>
                            <option value="film_cinestill_800t">CineStill 800T</option>
                            <option value="film_leica_mono">Leica Monochrome</option>
                          </optgroup>
                        </select>
                        <select
                          className="select"
                          style={{ width: "100%" }}
                          value={settings.defaultRawBaseCurve ?? "film_standard"}
                          onChange={(e) => void patchSettings({ defaultRawBaseCurve: e.target.value })}
                          title="Default Capture One Base Curve"
                        >
                          <option value="film_standard">Film Standard</option>
                          <option value="film_high_contrast">Film High Contrast</option>
                          <option value="film_extra_shadow">Film Extra Shadow</option>
                          <option value="linear">Linear Response</option>
                        </select>
                        </div>
                        {settings.cameraDefaultProfiles &&
                          Object.keys(settings.cameraDefaultProfiles).length > 0 && (
                            <div style={{ marginTop: 6, display: "flex", flexWrap: "wrap", gap: 6 }}>
                              {Object.entries(settings.cameraDefaultProfiles).map(([cam, prof]) => (
                                <span
                                  key={cam}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 6,
                                    fontSize: 10.5,
                                    padding: "2px 7px",
                                    borderRadius: 999,
                                    background: "var(--bg-2)",
                                    border: "1px solid var(--border)",
                                    color: "var(--text-1)",
                                  }}
                                >
                                  <strong>{cam}:</strong> {prof.startsWith("dcp:") || prof.startsWith("icc:") ? prof.split(/[\\/]/).pop() : prof}
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const next = { ...(settings.cameraDefaultProfiles ?? {}) };
                                      delete next[cam];
                                      void patchSettings({ cameraDefaultProfiles: next });
                                    }}
                                    style={{
                                      background: "transparent",
                                      border: "none",
                                      color: "var(--text-2)",
                                      cursor: "pointer",
                                      padding: 0,
                                      fontSize: 11,
                                    }}
                                    title={`Remove camera default for ${cam}`}
                                  >
                                    ×
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, alignItems: "end" }}>
                        <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                          Default Highlight Reconstruction (rawpy)
                          <select
                            className="select"
                            value={settings.defaultRawHighlightMode ?? "blend"}
                            onChange={(e) => void patchSettings({ defaultRawHighlightMode: e.target.value })}
                          >
                            <option value="blend">Blend (Natural Recovery)</option>
                            <option value="clip">Clip (Fast Standard)</option>
                            <option value="rebuild">Rebuild (Strong Recovery)</option>
                          </select>
                        </label>
                        <div style={{ display: "flex", alignItems: "center", gap: 14, paddingBottom: 6 }}>
                          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, cursor: "pointer" }}>
                            <input
                              type="checkbox"
                              checked={settings.defaultRawAutoCa ?? true}
                              onChange={(e) => void patchSettings({ defaultRawAutoCa: e.target.checked })}
                            />
                            <span>Auto CA</span>
                          </label>
                          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, cursor: "pointer" }}>
                            <input
                              type="checkbox"
                              checked={settings.defaultRawHotPixelClean ?? false}
                              onChange={(e) => void patchSettings({ defaultRawHotPixelClean: e.target.checked })}
                            />
                            <span>Hot-Pixel Clean</span>
                          </label>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 5: DIAGNOSTICS */}
                {tab === "diagnostics" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>About &amp; System Diagnostics</div>
                    {diag && (
                      <div
                        style={{
                          padding: 12,
                          borderRadius: 8,
                          background: "var(--bg-0)",
                          border: "1px solid var(--border)",
                          fontSize: 12,
                          display: "grid",
                          gridTemplateColumns: "150px 1fr",
                          rowGap: 7,
                        }}
                      >
                        <span style={{ color: "var(--text-2)" }}>Application</span>
                        <strong>AMEZI Lumina Studio {diag.appVersion}</strong>
                        <span style={{ color: "var(--text-2)" }}>Operating System</span>
                        <span>{diag.os}</span>
                        <span style={{ color: "var(--text-2)" }}>Python Runtime</span>
                        <span>Python {diag.pythonVersion} ({diag.cpuCores} CPU threads)</span>
                        <span style={{ color: "var(--text-2)" }}>ONNX Runtime</span>
                        <span>v{diag.onnxRuntimeVersion} · {diag.accelerator}</span>
                        <span style={{ color: "var(--text-2)" }}>ORT Providers</span>
                        <span>{diag.availableProviders.join(", ") || "None"}</span>
                        <span style={{ color: "var(--text-2)" }}>Active Catalog</span>
                        <span>{diag.activeCatalog} ({diag.catalogItems} photos)</span>
                      </div>
                    )}

                    {/* Phase 59: Software Updates Card */}
                    <div
                      style={{
                        padding: 12,
                        borderRadius: 8,
                        background: "var(--bg-0)",
                        border:
                          updateInfo?.status === "update_available"
                            ? "1px solid rgba(52, 211, 153, 0.5)"
                            : "1px solid var(--border)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 10,
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                          flexWrap: "wrap",
                        }}
                      >
                        <div>
                          <div style={{ fontSize: 12.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                            <Download size={13} color={updateInfo?.status === "update_available" ? "#34d399" : "var(--accent)"} />
                            Software Updates
                          </div>
                          <div
                            style={{
                              fontSize: 11,
                              marginTop: 3,
                              color:
                                updateInfo?.status === "update_available"
                                  ? "#6ee7b7"
                                  : updateInfo?.status === "offline" || updateInfo?.status === "error"
                                    ? "#fbbf24"
                                    : "var(--text-2)",
                            }}
                          >
                            {updateChecking
                              ? "Checking GitHub Releases..."
                              : updateInfo
                                ? updateInfo.message
                                : "Click Check for Updates to check GitHub Releases."}
                          </div>
                        </div>

                        <div style={{ display: "flex", gap: 6 }}>
                          {updateInfo?.status === "update_available" && onOpenUpdateModal && (
                            <button
                              className="btn btn-primary"
                              style={{ fontSize: 11, padding: "4px 10px", background: "#10b981", borderColor: "#10b981" }}
                              onClick={onOpenUpdateModal}
                            >
                              <Download size={12} /> Update v{updateInfo.latestVersion}
                            </button>
                          )}
                          {onCheckForUpdates && (
                            <button
                              className="btn"
                              style={{ fontSize: 11, padding: "4px 10px" }}
                              disabled={updateChecking}
                              onClick={onCheckForUpdates}
                            >
                              <RefreshCw size={12} /> {updateChecking ? "Checking..." : "Check for Updates"}
                            </button>
                          )}
                        </div>
                      </div>

                      {onToggleAutoCheckUpdates && (
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            fontSize: 11.5,
                            color: "var(--text-1)",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={autoCheckUpdates}
                            onChange={(e) => onToggleAutoCheckUpdates(e.target.checked)}
                          />
                          <span>Automatically check for updates on startup (silent, offline-safe)</span>
                        </label>
                      )}
                    </div>

                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
                      <span style={{ fontSize: 11, color: "var(--text-2)" }}>
                        100% Offline · Zero-Credit Local RAW &amp; AI Studio
                      </span>
                      <button
                        className="btn"
                        style={{ color: "#f87171" }}
                        disabled={busyAction || saving}
                        onClick={() => void handleReset()}
                      >
                        <RotateCcw size={12} /> Reset Settings to Defaults
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <FolderPickerModal
        open={cachePickerOpen}
        initialPath={cacheStats?.cacheDir || paths?.cacheDir || ""}
        onClose={() => setCachePickerOpen(false)}
        onSelect={(selectedPath) => {
          setCachePickerOpen(false);
          setPendingCacheDir(selectedPath);
          setDeleteOldOnFresh(false);
        }}
      />
    </div>
  );
};
