import React, { useEffect, useRef, useState } from "react";
import {
  Cloud,
  Cpu,
  Download,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Layers,
  Link2,
  QrCode,
  RefreshCw,
  Server,
  Sliders,
  Trash2,
} from "lucide-react";
import { QrScannerModal } from "../components/QrScannerModal";
import { WatermarkPreviewCanvas } from "../components/WatermarkPreviewCanvas";
import { ExportFolder } from "../plugins/exportFolder";
import { OnnxAi, type OnnxModelInfo } from "../plugins/onnxAi";
import { RawPreview, type NativeCacheStats } from "../plugins/rawPreview";
import {
  createImmichAlbum,
  createImmichSharedLink,
  listImmichAlbums,
  testImmichConnection,
  type ImmichAlbum,
} from "../services/immichService";
import { checkForMobileUpdate, MOBILE_APP_VERSION, type MobileUpdateInfo } from "../services/mobileUpdater";
import { syncPresetsFromPc, testPcServerConnection } from "../services/pcHybridClient";
import { parseQrPairingPayload } from "../services/qrPairing";
import { useMobileStore } from "../stores/mobileStore";
import type { ExportFormat, RawDecodeMode, WatermarkPosition } from "../types/mobile";

const POS_GRID: WatermarkPosition[] = [
  "top-left", "top-center", "top-right",
  "mid-left", "center", "mid-right",
  "bottom-left", "bottom-center", "bottom-right",
];

type SettingsSubTab = "raw_display" | "export_storage" | "immich_ai" | "system";

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb < 0.1 ? `${Math.round(bytes / 1024)} KB` : `${mb.toFixed(1)} MB`;
}

export const SettingsPage: React.FC = () => {
  const {
    photos,
    immich,
    updateImmich,
    pcHybrid,
    updatePcHybrid,
    rawEngine,
    updateRawEngine,
    display,
    updateDisplay,
    exportSettings,
    updateExportSettings,
    clearLibrary,
    mergeSyncedPresets,
    showToast,
  } = useMobileStore();

  const [subTab, setSubTab] = useState<SettingsSubTab>("raw_display");
  const [testingImmich, setTestingImmich] = useState(false);
  const [albums, setAlbums] = useState<ImmichAlbum[]>([]);
  const [newAlbumName, setNewAlbumName] = useState("");
  const [testingPc, setTestingPc] = useState(false);
  const [syncingPresets, setSyncingPresets] = useState(false);
  const [models, setModels] = useState<OnnxModelInfo[]>([]);
  const [dlProgress, setDlProgress] = useState<Record<string, number>>({});
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<MobileUpdateInfo | null>(null);
  const [cacheStats, setCacheStats] = useState<NativeCacheStats | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [confirmClearLib, setConfirmClearLib] = useState(false);
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const refreshCacheStats = async () => {
    try {
      const stats = await RawPreview.getCacheStats();
      setCacheStats(stats);
    } catch {
      // ignore on web
    }
  };

  const refreshModels = async () => {
    try {
      const list = await OnnxAi.listModels();
      setModels(list);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void refreshModels();
    void refreshCacheStats();
    let handle: { remove: () => Promise<void> } | null = null;
    void OnnxAi.onDownloadProgress((ev) => {
      setDlProgress((prev) => ({ ...prev, [ev.modelId]: ev.progress }));
    }).then((h) => {
      handle = h;
    });
    return () => {
      void handle?.remove();
    };
  }, []);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const info = await checkForMobileUpdate();
      setUpdateInfo(info);
      if (info.offline) {
        showToast("Offline — unable to check GitHub updates", "info");
      } else if (info.updateAvailable) {
        showToast(`New version v${info.latestVersion} available!`, "success");
      } else {
        showToast(`You're up to date (v${info.currentVersion})`, "success");
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleClearNativeCache = async () => {
    setClearingCache(true);
    try {
      const res = await RawPreview.clearCache();
      showToast(`Cleared ${res.clearedFiles} cached files (${formatBytes(res.clearedBytes)})`, "success");
      await refreshCacheStats();
    } catch {
      showToast("Cache clear failed", "error");
    } finally {
      setClearingCache(false);
    }
  };

  const handlePickSafFolder = async () => {
    try {
      const picked = await ExportFolder.pickFolder();
      updateExportSettings({
        locationMode: "saf",
        safTreeUri: picked.treeUri,
        safDisplayName: picked.displayName,
      });
      showToast(`Default folder: ${picked.displayName}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Folder picker cancelled", "info");
    }
  };

  const handlePickLogo = async (file: File | null) => {
    if (!file) return;
    try {
      const reader = new FileReader();
      const dataUrl = await new Promise<string>((res, rej) => {
        reader.onload = () => res(String(reader.result || ""));
        reader.onerror = () => rej(new Error("Failed to read PNG logo"));
        reader.readAsDataURL(file);
      });
      updateExportSettings({
        watermark: { ...exportSettings.watermark, mode: "logo", logoDataUrl: dataUrl },
      });
      showToast(`Loaded logo: ${file.name}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Logo load failed", "error");
    }
  };

  const handleDownloadModel = async (modelId: string) => {
    setDlProgress((prev) => ({ ...prev, [modelId]: 1 }));
    try {
      await OnnxAi.downloadModel(modelId);
      showToast("ONNX AI Model downloaded!", "success");
      await refreshModels();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Download failed", "error");
    } finally {
      setDlProgress((prev) => {
        const next = { ...prev };
        delete next[modelId];
        return next;
      });
    }
  };

  const handleDeleteModel = async (modelId: string) => {
    await OnnxAi.deleteModel(modelId);
    showToast("Removed model from device storage", "info");
    await refreshModels();
  };

  const handleTestImmich = async () => {
    setTestingImmich(true);
    try {
      const res = await testImmichConnection(immich.serverUrl, immich.apiKey);
      showToast(res.message, res.ok ? "success" : "error");
      if (res.ok) {
        const list = await listImmichAlbums(immich.serverUrl, immich.apiKey);
        setAlbums(list);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to connect", "error");
    } finally {
      setTestingImmich(false);
    }
  };

  const handleCreateAlbum = async () => {
    if (!newAlbumName.trim()) return;
    try {
      const created = await createImmichAlbum(immich.serverUrl, immich.apiKey, newAlbumName);
      setAlbums((prev) => [created, ...prev]);
      updateImmich({ albumId: created.id, albumName: created.albumName });
      setNewAlbumName("");
      showToast(`Created album: ${created.albumName}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create album", "error");
    }
  };

  const handleCreateShareLink = async () => {
    if (!immich.albumId) {
      showToast("Select or create an Immich album first", "error");
      return;
    }
    try {
      const url = await createImmichSharedLink(immich.serverUrl, immich.apiKey, immich.albumId);
      updateImmich({ shareUrl: url });
      showToast("Generated Guest QR Share Link!", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create share link", "error");
    }
  };

  const handleTestPc = async (overrideUrl?: string) => {
    setTestingPc(true);
    try {
      const targetUrl = overrideUrl ?? pcHybrid.serverUrl;
      const res = await testPcServerConnection(targetUrl, pcHybrid.pin);
      updatePcHybrid({
        connected: res.ok,
        serverVersion: res.version,
        lastCheckedAt: new Date().toISOString(),
      });
      showToast(res.message, res.ok ? "success" : "error");
    } finally {
      setTestingPc(false);
    }
  };

  const handleQrScanned = (rawText: string) => {
    setQrScannerOpen(false);
    const parsed = parseQrPairingPayload(rawText);
    if (!parsed.ok) {
      showToast(parsed.error || "Invalid QR code", "error");
      return;
    }
    updatePcHybrid({ serverUrl: parsed.url, enabled: true });
    showToast(
      parsed.pinRequired
        ? `Paired ${parsed.url} — enter Studio PIN & test`
        : `Scanned PC URL: ${parsed.url}`,
      "success"
    );
    if (!parsed.pinRequired) {
      void handleTestPc(parsed.url);
    }
  };

  const handleSyncPcPresets = async () => {
    setSyncingPresets(true);
    try {
      const pcPresets = await syncPresetsFromPc(pcHybrid.serverUrl, pcHybrid.pin);
      mergeSyncedPresets(pcPresets);
      showToast(`Synced ${pcPresets.length} presets from PC`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Preset sync failed", "error");
    } finally {
      setSyncingPresets(false);
    }
  };

  const wm = exportSettings.watermark;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <header className="mobile-header">
        <h1>Settings Hub</h1>
        <span className="badge accent">v{MOBILE_APP_VERSION}</span>
      </header>

      {/* 4 Sub-Tabs */}
      <div className="sub-tabs">
        {(
          [
            ["raw_display", "RAW & Display"],
            ["export_storage", "Export & Storage"],
            ["immich_ai", "Immich & AI"],
            ["system", "System"],
          ] as Array<[SettingsSubTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            className={`sub-tab ${subTab === id ? "active" : ""}`}
            onClick={() => {
              setSubTab(id);
              if (id === "export_storage") void refreshCacheStats();
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="scroll-body">
        {/* TAB 1: RAW & DISPLAY */}
        {subTab === "raw_display" && (
          <div className="landscape-two-col">
            <div className="card">
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5 }}>
                <Layers size={16} color="var(--accent)" /> RAW Engine &amp; Preview Decoder
              </div>
              <div style={{ fontSize: 11.5, color: "var(--text-2)", lineHeight: 1.45 }}>
                Structured Zero-RAM parser (TIFF IFD/SubIFD · Nikon PreviewIFD · Canon CR3 PRVW · Fuji RAF) with
                automatic Android ImageDecoder fallback.
              </div>
              <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                RAW Decode Mode
                <select
                  className="select"
                  value={rawEngine.decodeMode}
                  onChange={(e) => updateRawEngine({ decodeMode: e.target.value as RawDecodeMode })}
                >
                  <option value="auto">Auto (Embedded Preview → ImageDecoder if &lt; min size)</option>
                  <option value="embedded_only">Embedded Preview Only (Fastest)</option>
                  <option value="image_decoder">Android ImageDecoder First (Real RAW Decode)</option>
                  <option value="pc_16bit">PC Hybrid 16-bit Auto (when PC Server connected)</option>
                </select>
              </label>

              <div>
                <div style={{ fontSize: 11.5, marginBottom: 5 }}>Preview Cache Max Resolution</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                  {([1600, 2560, 4096] as const).map((sz) => (
                    <button
                      key={sz}
                      className={`btn ${rawEngine.previewMaxEdge === sz ? "btn-primary" : ""}`}
                      style={{ padding: "6px 4px", fontSize: 11.5 }}
                      onClick={() => updateRawEngine({ previewMaxEdge: sz })}
                    >
                      {sz}px
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11.5, marginBottom: 5 }}>ImageDecoder Fallback Threshold</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                  {([800, 1200, 1600] as const).map((sz) => (
                    <button
                      key={sz}
                      className={`btn ${rawEngine.minEmbeddedEdge === sz ? "btn-primary" : ""}`}
                      style={{ padding: "6px 4px", fontSize: 11.5 }}
                      onClick={() => updateRawEngine({ minEmbeddedEdge: sz })}
                    >
                      &lt; {sz}px
                    </button>
                  ))}
                </div>
              </div>

              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <input
                  type="checkbox"
                  checked={rawEngine.autoRotateExif}
                  onChange={(e) => updateRawEngine({ autoRotateExif: e.target.checked })}
                />
                Auto-rotate Portrait RAW/JPEG by EXIF Orientation
              </label>
            </div>

            <div className="card">
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5 }}>
                <Sliders size={16} color="var(--accent)" /> Display &amp; Library Preferences
              </div>

              <div>
                <div style={{ fontSize: 11.5, marginBottom: 5 }}>Default Library Thumbnail Fit</div>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  <button
                    className={`btn ${display.libraryFit === "contain" ? "btn-primary" : ""}`}
                    style={{ fontSize: 12 }}
                    onClick={() => updateDisplay({ libraryFit: "contain" })}
                  >
                    Fit (Full Portrait)
                  </button>
                  <button
                    className={`btn ${display.libraryFit === "cover" ? "btn-primary" : ""}`}
                    style={{ fontSize: 12 }}
                    onClick={() => updateDisplay({ libraryFit: "cover" })}
                  >
                    Fill (Square Crop)
                  </button>
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11.5, marginBottom: 5 }}>Library Grid Columns (Portrait / Auto +2 in Landscape)</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                  {([2, 3, 4] as const).map((cols) => (
                    <button
                      key={cols}
                      className={`btn ${display.libraryColumns === cols ? "btn-primary" : ""}`}
                      style={{ fontSize: 12 }}
                      onClick={() => updateDisplay({ libraryColumns: cols })}
                    >
                      {cols} Cols
                    </button>
                  ))}
                </div>
              </div>

              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <input
                  type="checkbox"
                  checked={display.showRawSourceBadge}
                  onChange={(e) => updateDisplay({ showRawSourceBadge: e.target.checked })}
                />
                Show RAW Decode Source Badge (RAW / RAW·DEC / RAW·PC)
              </label>
            </div>
          </div>
        )}

        {/* TAB 2: EXPORT & STORAGE */}
        {subTab === "export_storage" && (
          <div className="landscape-two-col">
            <div className="card">
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5 }}>
                <Download size={16} color="var(--accent)" /> Default Export &amp; Watermark
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                  Long Edge Size
                  <select
                    className="select"
                    value={exportSettings.maxEdge}
                    onChange={(e) => updateExportSettings({ maxEdge: Number(e.target.value) })}
                  >
                    <option value={0}>Original</option>
                    <option value={4096}>4096px (4K+)</option>
                    <option value={2048}>2048px (Web/FB)</option>
                    <option value={1600}>1600px (Fast)</option>
                    <option value={1080}>1080px (IG)</option>
                  </select>
                </label>
                <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                  Format
                  <select
                    className="select"
                    value={exportSettings.format}
                    onChange={(e) => updateExportSettings({ format: e.target.value as ExportFormat })}
                  >
                    <option value="jpeg">JPEG</option>
                    <option value="webp">WebP</option>
                    <option value="png">PNG</option>
                  </select>
                </label>
              </div>

              <div className="slider-row">
                <div className="slider-header">
                  <span>Quality</span>
                  <strong>{exportSettings.quality}%</strong>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={60}
                  max={100}
                  step={1}
                  value={exportSettings.quality}
                  onChange={(e) => updateExportSettings({ quality: Number(e.target.value) })}
                />
              </div>

              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <button className="btn" style={{ flex: 1, fontSize: 12 }} onClick={() => void handlePickSafFolder()}>
                  <FolderOpen size={13} />
                  {exportSettings.locationMode === "saf" && exportSettings.safDisplayName
                    ? `Folder: ${exportSettings.safDisplayName}`
                    : `Save Root: ${exportSettings.locationMode.toUpperCase()}`}
                </button>
              </div>

              <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                Default Subfolder (optional)
                <input
                  className="input"
                  placeholder="e.g. AMEZI_Exports"
                  value={exportSettings.subfolder}
                  onChange={(e) => updateExportSettings({ subfolder: e.target.value })}
                />
              </label>

              <div style={{ borderTop: "1px solid var(--border)", paddingTop: 8, display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 700 }}>Watermark Default</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                  {(["off", "text", "logo"] as const).map((m) => (
                    <button
                      key={m}
                      className={`btn ${wm.mode === m ? "btn-primary" : ""}`}
                      style={{ fontSize: 11.5, padding: "6px 4px" }}
                      onClick={() => updateExportSettings({ watermark: { ...wm, mode: m } })}
                    >
                      {m === "off" ? "Off" : m === "text" ? "Text" : "PNG Logo"}
                    </button>
                  ))}
                </div>
                {wm.mode === "text" && (
                  <input
                    className="input"
                    value={wm.text}
                    placeholder="© AMEZI Studio"
                    onChange={(e) => updateExportSettings({ watermark: { ...wm, text: e.target.value } })}
                  />
                )}
                {wm.mode === "logo" && (
                  <>
                    <button className="btn" style={{ fontSize: 12 }} onClick={() => logoInputRef.current?.click()}>
                      <ImageIcon size={13} /> {wm.logoDataUrl ? "Change PNG Logo" : "Pick PNG Logo"}
                    </button>
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/webp"
                      style={{ display: "none" }}
                      onChange={(e) => void handlePickLogo(e.target.files?.[0] ?? null)}
                    />
                  </>
                )}
                {wm.mode !== "off" && (
                  <>
                    <WatermarkPreviewCanvas previewUrl={photos[0]?.previewUrl} watermark={wm} maxHeight={160} />
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span style={{ fontSize: 11, color: "var(--text-2)", width: 60 }}>Position</span>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 26px)", gap: 4 }}>
                        {POS_GRID.map((pos) => (
                          <button
                            key={pos}
                            className={`btn ${wm.position === pos ? "btn-primary" : ""}`}
                            style={{ width: 26, height: 22, padding: 0, fontSize: 10 }}
                            onClick={() => updateExportSettings({ watermark: { ...wm, position: pos } })}
                            title={pos}
                          >
                            •
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="slider-row">
                      <div className="slider-header">
                        <span>Size</span>
                        <strong>{wm.sizePct}%</strong>
                      </div>
                      <input
                        type="range"
                        className="studio-slider"
                        min={wm.mode === "logo" ? 5 : 2}
                        max={wm.mode === "logo" ? 45 : 14}
                        step={1}
                        value={wm.sizePct}
                        onChange={(e) => updateExportSettings({ watermark: { ...wm, sizePct: Number(e.target.value) } })}
                      />
                    </div>
                    <div className="slider-row">
                      <div className="slider-header">
                        <span>Opacity</span>
                        <strong>{wm.opacity}%</strong>
                      </div>
                      <input
                        type="range"
                        className="studio-slider"
                        min={15}
                        max={100}
                        step={5}
                        value={wm.opacity}
                        onChange={(e) => updateExportSettings({ watermark: { ...wm, opacity: Number(e.target.value) } })}
                      />
                    </div>
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                      <input
                        type="checkbox"
                        checked={wm.applyOnImmich}
                        onChange={(e) => updateExportSettings({ watermark: { ...wm, applyOnImmich: e.target.checked } })}
                      />
                      Apply Watermark &amp; Resize on Immich Upload
                    </label>
                  </>
                )}
              </div>
            </div>

            <div className="card">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5 }}>
                  <HardDrive size={16} color="var(--accent)" /> Storage &amp; Cache Management
                </div>
                <button className="btn" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => void refreshCacheStats()}>
                  <RefreshCw size={11} /> Refresh
                </button>
              </div>

              <div
                style={{
                  padding: "10px",
                  borderRadius: 8,
                  background: "var(--bg-0)",
                  border: "1px solid var(--border)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  fontSize: 12,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--text-2)" }}>Library Photos (IndexedDB)</span>
                  <strong>{photos.length} photos</strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--text-2)" }}>RAW Preview Cache</span>
                  <strong>
                    {cacheStats ? `${formatBytes(cacheStats.rawCacheBytes)} (${cacheStats.rawCacheFiles} files)` : "0 MB"}
                  </strong>
                </div>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span style={{ color: "var(--text-2)" }}>Tether Incoming Temp</span>
                  <strong>
                    {cacheStats
                      ? `${formatBytes(cacheStats.tetherCacheBytes)} (${cacheStats.tetherCacheFiles} files)`
                      : "0 MB"}
                  </strong>
                </div>
              </div>

              <button className="btn" disabled={clearingCache} onClick={() => void handleClearNativeCache()}>
                <Trash2 size={13} /> {clearingCache ? "Clearing..." : "Clear RAW & Tether Temp Cache"}
              </button>

              {!confirmClearLib ? (
                <button
                  className="btn"
                  style={{ color: "var(--danger)", borderColor: "var(--danger)" }}
                  disabled={photos.length === 0}
                  onClick={() => setConfirmClearLib(true)}
                >
                  <Trash2 size={13} /> Clear All Library Photos ({photos.length})
                </button>
              ) : (
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    className="btn"
                    style={{ flex: 1, background: "var(--danger)", color: "#fff", borderColor: "var(--danger)" }}
                    onClick={() => {
                      clearLibrary();
                      setConfirmClearLib(false);
                    }}
                  >
                    Confirm Clear Library
                  </button>
                  <button className="btn" onClick={() => setConfirmClearLib(false)}>
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: IMMICH & AI */}
        {subTab === "immich_ai" && (
          <div className="landscape-two-col">
            {/* Immich Direct Upload Card */}
            <div className="card">
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5 }}>
                <Cloud size={16} color="var(--accent)" /> Immich Direct Upload
              </div>
              <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                Immich Server URL
                <input
                  className="input"
                  placeholder="http://192.168.1.100:2283 or https://photos.yourdomain.com"
                  value={immich.serverUrl}
                  onChange={(e) => updateImmich({ serverUrl: e.target.value })}
                />
              </label>
              <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                Immich API Key
                <input
                  className="input"
                  type="password"
                  placeholder="Paste API Key from Immich Account Settings"
                  value={immich.apiKey}
                  onChange={(e) => updateImmich({ apiKey: e.target.value })}
                />
              </label>
              <button className="btn btn-primary" disabled={testingImmich} onClick={() => void handleTestImmich()}>
                <RefreshCw size={13} /> {testingImmich ? "Connecting..." : "Test & Load Immich Albums"}
              </button>

              {albums.length > 0 && (
                <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                  Target Event Album
                  <select
                    className="select"
                    value={immich.albumId}
                    onChange={(e) => {
                      const found = albums.find((a) => a.id === e.target.value);
                      updateImmich({ albumId: e.target.value, albumName: found?.albumName ?? "" });
                    }}
                  >
                    <option value="">-- No Album (Timeline only) --</option>
                    {albums.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.albumName} ({a.assetCount ?? 0})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div style={{ display: "flex", gap: 6 }}>
                <input
                  className="input"
                  placeholder="New Event Album name..."
                  value={newAlbumName}
                  onChange={(e) => setNewAlbumName(e.target.value)}
                />
                <button className="btn" onClick={() => void handleCreateAlbum()}>
                  Create
                </button>
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button className="btn" onClick={() => void handleCreateShareLink()}>
                  <QrCode size={13} /> Generate Guest QR Link
                </button>
              </div>
              {immich.shareUrl && (
                <div style={{ fontSize: 11, color: "var(--ok)", wordBreak: "break-all" }}>
                  <Link2 size={11} style={{ verticalAlign: "middle" }} /> {immich.shareUrl}
                </div>
              )}

              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <input
                  type="checkbox"
                  checked={immich.uploadEdited}
                  onChange={(e) => updateImmich({ uploadEdited: e.target.checked })}
                />
                Render edited Develop recipe before uploading
              </label>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* Optional Hybrid PC Server Card */}
              <div className="card">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5 }}>
                    <Server size={16} color="var(--accent)" /> Hybrid PC Server (Optional)
                  </div>
                  <span className={`badge ${pcHybrid.connected ? "ok" : ""}`}>
                    {pcHybrid.connected ? `Online (${pcHybrid.serverVersion ?? "PC"})` : "Offline Mode"}
                  </span>
                </div>
                <div style={{ fontSize: 11.5, color: "var(--text-2)", lineHeight: 1.45 }}>
                  Connect over LAN / Tailscale for 16-bit RAW Demosaic (`rawpy`), Heavy GPU AI Offload, and Desktop
                  Preset Sync.
                </div>
                <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                  PC Server URL (LAN / Tailscale)
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      placeholder="http://192.168.1.50:8765"
                      value={pcHybrid.serverUrl}
                      onChange={(e) => updatePcHybrid({ serverUrl: e.target.value })}
                    />
                    <button
                      className="btn btn-primary"
                      style={{ padding: "8px 10px", whiteSpace: "nowrap" }}
                      onClick={() => setQrScannerOpen(true)}
                      title="Scan Pairing QR Code from PC Studio"
                    >
                      <QrCode size={14} /> Scan QR
                    </button>
                  </div>
                </label>
                <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                  Studio PIN (Optional)
                  <input
                    className="input"
                    type="password"
                    placeholder="Leave blank if no PIN set on PC"
                    value={pcHybrid.pin}
                    onChange={(e) => updatePcHybrid({ pin: e.target.value })}
                  />
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={pcHybrid.autoDecodeRawViaPc}
                    onChange={(e) => updatePcHybrid({ autoDecodeRawViaPc: e.target.checked })}
                  />
                  Auto-Decode RAW to 16-bit on PC when connected
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={pcHybrid.autoSyncTetherToPc}
                    onChange={(e) => updatePcHybrid({ autoSyncTetherToPc: e.target.checked })}
                  />
                  Auto-Send incoming Tether shots to PC Studio
                </label>
                <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                  Send to PC Mode
                  <select
                    className="select"
                    value={pcHybrid.sendMode}
                    onChange={(e) =>
                      updatePcHybrid({
                        sendMode: e.target.value as "original_with_recipe" | "baked_jpeg",
                      })
                    }
                  >
                    <option value="original_with_recipe">Original RAW/JPEG + EditRecipe (Non-Destructive)</option>
                    <option value="baked_jpeg">Baked Edited JPEG (with Watermark/Resize)</option>
                  </select>
                </label>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn btn-primary" style={{ flex: 1 }} disabled={testingPc} onClick={() => void handleTestPc()}>
                    {testingPc ? "Testing..." : "Test PC"}
                  </button>
                  <button className="btn" style={{ flex: 1 }} disabled={syncingPresets} onClick={() => void handleSyncPcPresets()}>
                    {syncingPresets ? "Syncing..." : "Sync Presets"}
                  </button>
                </div>
              </div>

              {/* On-Device ONNX AI Model Manager Card */}
              <div className="card">
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5 }}>
                  <Cpu size={16} color="var(--accent)" /> On-Device AI Models (ONNX Offline)
                </div>
                {models.map((m) => {
                  const pct = dlProgress[m.id];
                  const downloading = pct !== undefined;
                  return (
                    <div
                      key={m.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        padding: "8px 10px",
                        borderRadius: 8,
                        background: "var(--bg-0)",
                        border: "1px solid var(--border)",
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 700 }}>{m.name}</div>
                        <div style={{ fontSize: 11, color: "var(--text-2)" }}>
                          {m.approxMb} MB · {m.installed ? "Installed (Offline Ready)" : "Not installed"}
                        </div>
                        {downloading && (
                          <div style={{ height: 4, background: "var(--bg-2)", borderRadius: 4, marginTop: 5, overflow: "hidden" }}>
                            <div style={{ width: `${pct}%`, height: "100%", background: "var(--accent)" }} />
                          </div>
                        )}
                      </div>
                      {m.installed ? (
                        <button className="btn" style={{ padding: "6px 8px" }} onClick={() => void handleDeleteModel(m.id)}>
                          <Trash2 size={13} />
                        </button>
                      ) : (
                        <button
                          className="btn btn-primary"
                          style={{ padding: "6px 10px", fontSize: 11.5 }}
                          disabled={downloading}
                          onClick={() => void handleDownloadModel(m.id)}
                        >
                          <Download size={12} /> {downloading ? `${pct}%` : "Download"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: SYSTEM */}
        {subTab === "system" && (
          <div className="landscape-two-col">
            <div className="card">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5 }}>
                  <Download size={16} color="var(--accent)" /> App Updates (GitHub Releases)
                </div>
                <span className="badge accent">v{MOBILE_APP_VERSION}</span>
              </div>
              <div style={{ fontSize: 11.5, color: "var(--text-2)", lineHeight: 1.45 }}>
                Checks GitHub Releases (`mobile-v*`) safely when online. Never blocks offline tethering or editing.
              </div>
              <button className="btn btn-primary" disabled={checkingUpdate} onClick={() => void handleCheckUpdate()}>
                <RefreshCw size={13} /> {checkingUpdate ? "Checking..." : "Check for Updates"}
              </button>
              {updateInfo && (
                <div
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "var(--bg-0)",
                    border: `1px solid ${updateInfo.updateAvailable ? "var(--accent)" : "var(--border)"}`,
                    fontSize: 12,
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  <div>
                    {updateInfo.offline ? (
                      <span style={{ color: "var(--text-2)" }}>Offline — cannot reach GitHub right now.</span>
                    ) : updateInfo.updateAvailable ? (
                      <span style={{ color: "var(--accent)", fontWeight: 700 }}>
                        New update v{updateInfo.latestVersion} available!
                      </span>
                    ) : (
                      <span style={{ color: "var(--ok)", fontWeight: 600 }}>
                        Up to date (v{updateInfo.currentVersion})
                      </span>
                    )}
                  </div>
                  {updateInfo.updateAvailable && (
                    <a
                      className="btn btn-primary"
                      href={updateInfo.apkUrl || updateInfo.releaseUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{ textDecoration: "none" }}
                    >
                      <Download size={13} /> Download v{updateInfo.latestVersion} APK
                    </a>
                  )}
                </div>
              )}
            </div>

            <div className="card">
              <div style={{ fontWeight: 700, fontSize: 13.5 }}>AMEZI Lumina Mobile Engine</div>
              <div style={{ fontSize: 12, color: "var(--text-2)", lineHeight: 1.6 }}>
                • WebGL2 GLES3 Bradford WB + 4-Zone HDR + 8-Band HSL
                <br />• Native Canon EOS (Zero-BUSY PTP) &amp; Nikon (0x90C7 Event Mode) USB-C OTG
                <br />• Structured Zero-RAM RAW Parser + Android ImageDecoder Fallback
                <br />• Studio Split-Screen Landscape &amp; Tablet Responsive UI
              </div>
            </div>
          </div>
        )}
      </div>
      <QrScannerModal
        open={qrScannerOpen}
        title="Scan PC Pairing QR Code"
        onScan={handleQrScanned}
        onClose={() => setQrScannerOpen(false)}
      />
    </div>
  );
};
