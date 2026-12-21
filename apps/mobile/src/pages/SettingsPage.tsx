import React, { useEffect, useRef, useState } from "react";
import CloudRoundedIcon from "@mui/icons-material/CloudRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import DnsRoundedIcon from "@mui/icons-material/DnsRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import FolderOpenRoundedIcon from "@mui/icons-material/FolderOpenRounded";
import ImageRoundedIcon from "@mui/icons-material/ImageRounded";
import LayersRoundedIcon from "@mui/icons-material/LayersRounded";
import LinkRoundedIcon from "@mui/icons-material/LinkRounded";
import MemoryRoundedIcon from "@mui/icons-material/MemoryRounded";
import QrCodeScannerRoundedIcon from "@mui/icons-material/QrCodeScannerRounded";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import StorageRoundedIcon from "@mui/icons-material/StorageRounded";
import TuneRoundedIcon from "@mui/icons-material/TuneRounded";
import {
  Alert,
  AppBar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Divider,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Select,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Toolbar,
  Typography,
} from "@mui/material";
import { QrScannerModal } from "../components/QrScannerModal";
import { StudioSlider } from "../components/StudioSlider";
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
import { clearAllRaw16Buffers, getRaw16CacheStats } from "../services/libraryDb";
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
  const [raw16Cache, setRaw16Cache] = useState<{ count: number; totalMb: number; maxItems: number }>({
    count: 0,
    totalMb: 0,
    maxItems: 15,
  });
  useEffect(() => {
    void getRaw16CacheStats().then(setRaw16Cache);
  }, []);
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
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <AppBar position="static">
        <Toolbar variant="dense" sx={{ justifyContent: "space-between" }}>
          <Typography variant="h6">Settings Hub</Typography>
          <Chip label={`v${MOBILE_APP_VERSION}`} color="primary" variant="outlined" sx={{ height: 24 }} />
        </Toolbar>
      </AppBar>

      {/* 4 Sub-Tabs */}
      <Box sx={{ bgcolor: "background.default", borderBottom: "1px solid", borderColor: "divider", flexShrink: 0 }}>
        <Tabs
          value={subTab}
          onChange={(_, val: SettingsSubTab) => {
            setSubTab(val);
            if (val === "export_storage") void refreshCacheStats();
          }}
          variant="scrollable"
          scrollButtons={false}
          sx={{ px: 0.75 }}
        >
          <Tab value="raw_display" label="RAW & Display" />
          <Tab value="export_storage" label="Export & Storage" />
          <Tab value="immich_ai" label="Immich & AI" />
          <Tab value="system" label="System" />
        </Tabs>
      </Box>

      <div className="scroll-body">
        {/* TAB 1: RAW & DISPLAY */}
        {subTab === "raw_display" && (
          <div className="landscape-two-col">
            <Card>
              <CardContent>
                <Stack spacing={1.5}>
                  <Stack direction="row" spacing={0.75} alignItems="center">
                    <LayersRoundedIcon sx={{ fontSize: 18, color: "primary.main" }} />
                    <Typography variant="subtitle2" sx={{ fontSize: 13.5 }}>
                      RAW Engine &amp; Preview Decoder
                    </Typography>
                  </Stack>
                  <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.45 }}>
                    Structured Zero-RAM parser (TIFF IFD/SubIFD · Nikon PreviewIFD · Canon CR3 PRVW · Fuji RAF) with
                    automatic Android ImageDecoder fallback.
                  </Typography>

                  <FormControl size="small" fullWidth>
                    <InputLabel>RAW Decode Mode</InputLabel>
                    <Select
                      label="RAW Decode Mode"
                      value={rawEngine.decodeMode}
                      onChange={(e) => updateRawEngine({ decodeMode: e.target.value as RawDecodeMode })}
                    >
                      <MenuItem value="auto">Auto (Embedded Preview → ImageDecoder if &lt; min size)</MenuItem>
                      <MenuItem value="embedded_only">Embedded Preview Only (Fastest)</MenuItem>
                      <MenuItem value="image_decoder">Android ImageDecoder First (Real RAW Decode)</MenuItem>
                      <MenuItem value="pc_16bit">PC Hybrid 16-bit Auto (when PC Server connected)</MenuItem>
                    </Select>
                  </FormControl>

                  <Box>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.6 }}>
                      Preview Cache Max Resolution
                    </Typography>
                    <ToggleButtonGroup
                      exclusive
                      fullWidth
                      value={rawEngine.previewMaxEdge}
                      onChange={(_, sz) => {
                        if (sz !== null) updateRawEngine({ previewMaxEdge: sz });
                      }}
                    >
                      {([1600, 2560, 4096] as const).map((sz) => (
                        <ToggleButton key={sz} value={sz}>
                          {sz}px
                        </ToggleButton>
                      ))}
                    </ToggleButtonGroup>
                  </Box>

                  <Box>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.6 }}>
                      ImageDecoder Fallback Threshold
                    </Typography>
                    <ToggleButtonGroup
                      exclusive
                      fullWidth
                      value={rawEngine.minEmbeddedEdge}
                      onChange={(_, sz) => {
                        if (sz !== null) updateRawEngine({ minEmbeddedEdge: sz });
                      }}
                    >
                      {([800, 1200, 1600] as const).map((sz) => (
                        <ToggleButton key={sz} value={sz}>
                          &lt; {sz}px
                        </ToggleButton>
                      ))}
                    </ToggleButtonGroup>
                  </Box>

                  <FormControlLabel
                    control={
                      <Switch
                        checked={rawEngine.autoRotateExif}
                        onChange={(e) => updateRawEngine({ autoRotateExif: e.target.checked })}
                      />
                    }
                    label={<Typography variant="body2">Auto-rotate Portrait RAW/JPEG by EXIF Orientation</Typography>}
                  />
                </Stack>
              </CardContent>
            </Card>

            <Card>
              <CardContent>
                <Stack spacing={1.5}>
                  <Stack direction="row" spacing={0.75} alignItems="center">
                    <TuneRoundedIcon sx={{ fontSize: 18, color: "primary.main" }} />
                    <Typography variant="subtitle2" sx={{ fontSize: 13.5 }}>
                      Display &amp; Library Preferences
                    </Typography>
                  </Stack>

                  <Box>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.6 }}>
                      Default Library Thumbnail Fit
                    </Typography>
                    <ToggleButtonGroup
                      exclusive
                      fullWidth
                      value={display.libraryFit}
                      onChange={(_, val) => {
                        if (val) updateDisplay({ libraryFit: val });
                      }}
                    >
                      <ToggleButton value="contain">Fit (Full Portrait)</ToggleButton>
                      <ToggleButton value="cover">Fill (Square Crop)</ToggleButton>
                    </ToggleButtonGroup>
                  </Box>

                  <Box>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.6 }}>
                      Library Grid Columns (Portrait / Auto +2 in Landscape)
                    </Typography>
                    <ToggleButtonGroup
                      exclusive
                      fullWidth
                      value={display.libraryColumns}
                      onChange={(_, cols) => {
                        if (cols !== null) updateDisplay({ libraryColumns: cols });
                      }}
                    >
                      {([2, 3, 4] as const).map((cols) => (
                        <ToggleButton key={cols} value={cols}>
                          {cols} Cols
                        </ToggleButton>
                      ))}
                    </ToggleButtonGroup>
                  </Box>

                  <FormControlLabel
                    control={
                      <Switch
                        checked={display.showRawSourceBadge}
                        onChange={(e) => updateDisplay({ showRawSourceBadge: e.target.checked })}
                      />
                    }
                    label={<Typography variant="body2">Show RAW Decode Source Badge (RAW / RAW·DEC / RAW·PC)</Typography>}
                  />
                </Stack>
              </CardContent>
            </Card>
          </div>
        )}

        {/* TAB 2: EXPORT & STORAGE */}
        {subTab === "export_storage" && (
          <div className="landscape-two-col">
            <Card>
              <CardContent>
                <Stack spacing={1.5}>
                  <Stack direction="row" spacing={0.75} alignItems="center">
                    <DownloadRoundedIcon sx={{ fontSize: 18, color: "primary.main" }} />
                    <Typography variant="subtitle2" sx={{ fontSize: 13.5 }}>
                      Default Export &amp; Watermark
                    </Typography>
                  </Stack>

                  <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1 }}>
                    <FormControl size="small" fullWidth>
                      <InputLabel>Long Edge Size</InputLabel>
                      <Select
                        label="Long Edge Size"
                        value={exportSettings.maxEdge}
                        onChange={(e) => updateExportSettings({ maxEdge: Number(e.target.value) })}
                      >
                        <MenuItem value={0}>Original</MenuItem>
                        <MenuItem value={4096}>4096px (4K+)</MenuItem>
                        <MenuItem value={2048}>2048px (Web/FB)</MenuItem>
                        <MenuItem value={1600}>1600px (Fast)</MenuItem>
                        <MenuItem value={1080}>1080px (IG)</MenuItem>
                      </Select>
                    </FormControl>
                    <FormControl size="small" fullWidth>
                      <InputLabel>Format</InputLabel>
                      <Select
                        label="Format"
                        value={exportSettings.format}
                        onChange={(e) => updateExportSettings({ format: e.target.value as ExportFormat })}
                      >
                        <MenuItem value="jpeg">JPEG</MenuItem>
                        <MenuItem value="webp">WebP</MenuItem>
                        <MenuItem value="png">PNG</MenuItem>
                      </Select>
                    </FormControl>
                  </Box>

                  <StudioSlider
                    label="Quality"
                    value={exportSettings.quality}
                    min={60}
                    max={100}
                    step={1}
                    defaultValue={92}
                    formatValue={(v) => `${Math.round(v)}%`}
                    onChange={(v) => updateExportSettings({ quality: v })}
                  />

                  <Button
                    variant="outlined"
                    fullWidth
                    startIcon={<FolderOpenRoundedIcon fontSize="small" />}
                    onClick={() => void handlePickSafFolder()}
                  >
                    {exportSettings.locationMode === "saf" && exportSettings.safDisplayName
                      ? `Folder: ${exportSettings.safDisplayName}`
                      : `Save Root: ${exportSettings.locationMode.toUpperCase()}`}
                  </Button>

                  <TextField
                    label="Default Subfolder (optional)"
                    placeholder="e.g. AMEZI_Exports"
                    value={exportSettings.subfolder}
                    onChange={(e) => updateExportSettings({ subfolder: e.target.value })}
                    fullWidth
                  />

                  <Divider />
                  <Typography variant="subtitle2" sx={{ fontSize: 12.5 }}>
                    Watermark Default
                  </Typography>

                  <ToggleButtonGroup
                    exclusive
                    fullWidth
                    value={wm.mode}
                    onChange={(_, val) => {
                      if (val) updateExportSettings({ watermark: { ...wm, mode: val } });
                    }}
                  >
                    <ToggleButton value="off">Off</ToggleButton>
                    <ToggleButton value="text">Text</ToggleButton>
                    <ToggleButton value="logo">PNG Logo</ToggleButton>
                  </ToggleButtonGroup>

                  {wm.mode === "text" && (
                    <TextField
                      fullWidth
                      value={wm.text}
                      placeholder="© AMEZI Studio"
                      onChange={(e) => updateExportSettings({ watermark: { ...wm, text: e.target.value } })}
                    />
                  )}
                  {wm.mode === "logo" && (
                    <>
                      <Button
                        variant="outlined"
                        startIcon={<ImageRoundedIcon fontSize="small" />}
                        onClick={() => logoInputRef.current?.click()}
                      >
                        {wm.logoDataUrl ? "Change PNG Logo" : "Pick PNG Logo"}
                      </Button>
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
                      <WatermarkPreviewCanvas
                        previewUrl={photos[0]?.previewUrl}
                        watermark={wm}
                        maxHeight={160}
                        onOffsetChange={(offsetXPct, offsetYPct) =>
                          updateExportSettings({ watermark: { ...wm, offsetXPct, offsetYPct } })
                        }
                      />
                      <Stack direction="row" spacing={1.5} alignItems="center">
                        <Typography variant="caption" color="text.secondary" sx={{ width: 60 }}>
                          Position
                        </Typography>
                        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 28px)", gap: 0.5 }}>
                          {POS_GRID.map((pos) => (
                            <Button
                              key={pos}
                              variant={wm.position === pos ? "contained" : "outlined"}
                              onClick={() =>
                                updateExportSettings({
                                  watermark: { ...wm, position: pos, offsetXPct: 0, offsetYPct: 0 },
                                })
                              }
                              title={pos}
                              sx={{ minWidth: 28, width: 28, height: 22, p: 0 }}
                            >
                              •
                            </Button>
                          ))}
                        </Box>
                      </Stack>
                      <StudioSlider
                        label="Size"
                        value={wm.sizePct}
                        min={wm.mode === "logo" ? 5 : 2}
                        max={wm.mode === "logo" ? 45 : 14}
                        step={1}
                        defaultValue={wm.mode === "logo" ? 18 : 4}
                        formatValue={(v) => `${Math.round(v)}%`}
                        onChange={(v) => updateExportSettings({ watermark: { ...wm, sizePct: v } })}
                      />
                      <StudioSlider
                        label="Opacity"
                        value={wm.opacity}
                        min={15}
                        max={100}
                        step={5}
                        defaultValue={80}
                        formatValue={(v) => `${Math.round(v)}%`}
                        onChange={(v) => updateExportSettings({ watermark: { ...wm, opacity: v } })}
                      />
                      <StudioSlider
                        label="Position X"
                        value={wm.offsetXPct ?? 0}
                        min={-50}
                        max={50}
                        step={1}
                        defaultValue={0}
                        formatValue={(v) => `${v > 0 ? `+${Math.round(v)}` : Math.round(v)}%`}
                        onChange={(v) => updateExportSettings({ watermark: { ...wm, offsetXPct: v } })}
                      />
                      <StudioSlider
                        label="Position Y"
                        value={wm.offsetYPct ?? 0}
                        min={-50}
                        max={50}
                        step={1}
                        defaultValue={0}
                        formatValue={(v) => `${v > 0 ? `+${Math.round(v)}` : Math.round(v)}%`}
                        onChange={(v) => updateExportSettings({ watermark: { ...wm, offsetYPct: v } })}
                      />
                      <FormControlLabel
                        control={
                          <Switch
                            checked={wm.applyOnImmich}
                            onChange={(e) =>
                              updateExportSettings({ watermark: { ...wm, applyOnImmich: e.target.checked } })
                            }
                          />
                        }
                        label={<Typography variant="body2">Apply Watermark &amp; Resize on Immich Upload</Typography>}
                      />
                    </>
                  )}
                </Stack>
              </CardContent>
            </Card>

            <Card>
              <CardContent>
                <Stack spacing={1.25}>
                  <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      <StorageRoundedIcon sx={{ fontSize: 18, color: "primary.main" }} />
                      <Typography variant="subtitle2" sx={{ fontSize: 13.5 }}>
                        Storage &amp; Cache Management
                      </Typography>
                    </Stack>
                    <Button
                      variant="outlined"
                      startIcon={<RefreshRoundedIcon sx={{ fontSize: 14 }} />}
                      onClick={() => void refreshCacheStats()}
                    >
                      Refresh
                    </Button>
                  </Box>

                  <Box
                    sx={{
                      p: 1.25,
                      borderRadius: 2,
                      bgcolor: "background.default",
                      border: "1px solid",
                      borderColor: "divider",
                    }}
                  >
                    <Stack spacing={0.75}>
                      <Box sx={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                        <Typography variant="caption" color="text.secondary">
                          Library Photos (IndexedDB)
                        </Typography>
                        <Typography variant="caption" fontWeight={700}>
                          {photos.length} photos
                        </Typography>
                      </Box>
                      <Box sx={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                        <Typography variant="caption" color="text.secondary">
                          RAW Preview Cache
                        </Typography>
                        <Typography variant="caption" fontWeight={700}>
                          {cacheStats
                            ? `${formatBytes(cacheStats.rawCacheBytes)} (${cacheStats.rawCacheFiles} files)`
                            : "0 MB"}
                        </Typography>
                      </Box>
                      <Box sx={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                        <Typography variant="caption" color="text.secondary">
                          Tether Incoming Temp
                        </Typography>
                        <Typography variant="caption" fontWeight={700}>
                          {cacheStats
                            ? `${formatBytes(cacheStats.tetherCacheBytes)} (${cacheStats.tetherCacheFiles} files)`
                            : "0 MB"}
                        </Typography>
                      </Box>
                    </Stack>
                  </Box>

                  <Button
                    variant="outlined"
                    startIcon={<DeleteOutlineRoundedIcon fontSize="small" />}
                    disabled={clearingCache}
                    onClick={() => void handleClearNativeCache()}
                  >
                    {clearingCache ? "Clearing..." : "Clear RAW & Tether Temp Cache"}
                  </Button>

                  {!confirmClearLib ? (
                    <Button
                      variant="outlined"
                      color="error"
                      startIcon={<DeleteOutlineRoundedIcon fontSize="small" />}
                      disabled={photos.length === 0}
                      onClick={() => setConfirmClearLib(true)}
                      sx={{ borderColor: "error.main", color: "error.main" }}
                    >
                      Clear All Library Photos ({photos.length})
                    </Button>
                  ) : (
                    <Stack direction="row" spacing={1}>
                      <Button
                        fullWidth
                        variant="contained"
                        color="error"
                        onClick={() => {
                          clearLibrary();
                          setConfirmClearLib(false);
                        }}
                      >
                        Confirm Clear Library
                      </Button>
                      <Button variant="outlined" onClick={() => setConfirmClearLib(false)}>
                        Cancel
                      </Button>
                    </Stack>
                  )}
                </Stack>
              </CardContent>
            </Card>
          </div>
        )}

        {/* TAB 3: IMMICH & AI */}
        {subTab === "immich_ai" && (
          <div className="landscape-two-col">
            {/* Immich Direct Upload Card */}
            <Card>
              <CardContent>
                <Stack spacing={1.25}>
                  <Stack direction="row" spacing={0.75} alignItems="center">
                    <CloudRoundedIcon sx={{ fontSize: 18, color: "primary.main" }} />
                    <Typography variant="subtitle2" sx={{ fontSize: 13.5 }}>
                      Immich Direct Upload
                    </Typography>
                  </Stack>

                  <TextField
                    label="Immich Server URL"
                    placeholder="http://192.168.1.100:2283 or https://photos.yourdomain.com"
                    value={immich.serverUrl}
                    onChange={(e) => updateImmich({ serverUrl: e.target.value })}
                    fullWidth
                  />
                  <TextField
                    label="Immich API Key"
                    type="password"
                    placeholder="Paste API Key from Immich Account Settings"
                    value={immich.apiKey}
                    onChange={(e) => updateImmich({ apiKey: e.target.value })}
                    fullWidth
                  />
                  <Button
                    variant="contained"
                    startIcon={<RefreshRoundedIcon fontSize="small" />}
                    disabled={testingImmich}
                    onClick={() => void handleTestImmich()}
                  >
                    {testingImmich ? "Connecting..." : "Test & Load Immich Albums"}
                  </Button>

                  {albums.length > 0 && (
                    <FormControl size="small" fullWidth>
                      <InputLabel>Target Event Album</InputLabel>
                      <Select
                        label="Target Event Album"
                        value={immich.albumId}
                        onChange={(e) => {
                          const found = albums.find((a) => a.id === e.target.value);
                          updateImmich({ albumId: e.target.value, albumName: found?.albumName ?? "" });
                        }}
                      >
                        <MenuItem value="">-- No Album (Timeline only) --</MenuItem>
                        {albums.map((a) => (
                          <MenuItem key={a.id} value={a.id}>
                            {a.albumName} ({a.assetCount ?? 0})
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  )}

                  <Stack direction="row" spacing={0.75}>
                    <TextField
                      fullWidth
                      placeholder="New Event Album name..."
                      value={newAlbumName}
                      onChange={(e) => setNewAlbumName(e.target.value)}
                    />
                    <Button variant="outlined" onClick={() => void handleCreateAlbum()}>
                      Create
                    </Button>
                  </Stack>

                  <Button
                    variant="outlined"
                    startIcon={<QrCodeScannerRoundedIcon fontSize="small" />}
                    onClick={() => void handleCreateShareLink()}
                  >
                    Generate Guest QR Link
                  </Button>

                  {immich.shareUrl && (
                    <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: "success.main" }}>
                      <LinkRoundedIcon sx={{ fontSize: 14 }} />
                      <Typography variant="caption" sx={{ wordBreak: "break-all" }}>
                        {immich.shareUrl}
                      </Typography>
                    </Stack>
                  )}

                  <FormControlLabel
                    control={
                      <Switch
                        checked={immich.uploadEdited}
                        onChange={(e) => updateImmich({ uploadEdited: e.target.checked })}
                      />
                    }
                    label={<Typography variant="body2">Render edited Develop recipe before uploading</Typography>}
                  />
                </Stack>
              </CardContent>
            </Card>

            <Stack spacing={1.5}>
              {/* Optional Hybrid PC Server Card */}
              <Card>
                <CardContent>
                  <Stack spacing={1.25}>
                    <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        <DnsRoundedIcon sx={{ fontSize: 18, color: "primary.main" }} />
                        <Typography variant="subtitle2" sx={{ fontSize: 13.5 }}>
                          Hybrid PC Server (Optional)
                        </Typography>
                      </Stack>
                      <Chip
                        label={pcHybrid.connected ? `Online (${pcHybrid.serverVersion ?? "PC"})` : "Offline Mode"}
                        color={pcHybrid.connected ? "success" : "default"}
                        variant="outlined"
                        sx={{ height: 22, fontSize: 10.5 }}
                      />
                    </Box>

                    <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.45 }}>
                      Connect over LAN / Tailscale for 16-bit RAW Demosaic (`rawpy`), Heavy GPU AI Offload, and Desktop
                      Preset Sync.
                    </Typography>

                    <Stack direction="row" spacing={0.75}>
                      <TextField
                        fullWidth
                        label="PC Server URL (LAN / Tailscale)"
                        placeholder="http://192.168.1.50:8765"
                        value={pcHybrid.serverUrl}
                        onChange={(e) => updatePcHybrid({ serverUrl: e.target.value })}
                      />
                      <Button
                        variant="contained"
                        startIcon={<QrCodeScannerRoundedIcon fontSize="small" />}
                        onClick={() => setQrScannerOpen(true)}
                        sx={{ whiteSpace: "nowrap", px: 1.5 }}
                      >
                        Scan QR
                      </Button>
                    </Stack>

                    <TextField
                      label="Studio PIN (Optional)"
                      type="password"
                      placeholder="Leave blank if no PIN set on PC"
                      value={pcHybrid.pin}
                      onChange={(e) => updatePcHybrid({ pin: e.target.value })}
                      fullWidth
                    />

                    <FormControlLabel
                      control={
                        <Switch
                          checked={pcHybrid.autoDecodeRawViaPc}
                          onChange={(e) => updatePcHybrid({ autoDecodeRawViaPc: e.target.checked })}
                        />
                      }
                      label={<Typography variant="body2">Auto-Decode RAW to 16-bit on PC when connected</Typography>}
                    />

                    <Stack
                      direction="row"
                      alignItems="center"
                      justifyContent="space-between"
                      sx={{
                        px: 1.25,
                        py: 0.75,
                        borderRadius: 1.5,
                        bgcolor: "rgba(56, 189, 248, 0.08)",
                        border: "1px solid rgba(56, 189, 248, 0.22)",
                      }}
                    >
                      <Box>
                        <Typography variant="caption" sx={{ fontWeight: 700, display: "block" }}>
                          Offline 16-bit RAW Cache (Smart LRU)
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>
                          {raw16Cache.count}/{raw16Cache.maxItems} photos · {raw16Cache.totalMb} MB
                        </Typography>
                      </Box>
                      <Button
                        size="small"
                        variant="outlined"
                        disabled={raw16Cache.count === 0}
                        onClick={async () => {
                          await clearAllRaw16Buffers();
                          setRaw16Cache(await getRaw16CacheStats());
                          showToast("Cleared offline 16-bit RAW cache", "success");
                        }}
                        sx={{ fontSize: 11, py: 0.25 }}
                      >
                        Clear
                      </Button>
                    </Stack>

                    <FormControlLabel
                      control={
                        <Switch
                          checked={pcHybrid.autoSyncTetherToPc}
                          onChange={(e) => updatePcHybrid({ autoSyncTetherToPc: e.target.checked })}
                        />
                      }
                      label={<Typography variant="body2">Auto-Send incoming Tether shots to PC Studio</Typography>}
                    />

                    <FormControl size="small" fullWidth>
                      <InputLabel>Send to PC Mode</InputLabel>
                      <Select
                        label="Send to PC Mode"
                        value={pcHybrid.sendMode}
                        onChange={(e) =>
                          updatePcHybrid({
                            sendMode: e.target.value as "original_with_recipe" | "baked_jpeg",
                          })
                        }
                      >
                        <MenuItem value="original_with_recipe">Original RAW/JPEG + EditRecipe (Non-Destructive)</MenuItem>
                        <MenuItem value="baked_jpeg">Baked Edited JPEG (with Watermark/Resize)</MenuItem>
                      </Select>
                    </FormControl>

                    <Stack direction="row" spacing={1}>
                      <Button
                        fullWidth
                        variant="contained"
                        disabled={testingPc}
                        onClick={() => void handleTestPc()}
                      >
                        {testingPc ? "Testing..." : "Test PC"}
                      </Button>
                      <Button
                        fullWidth
                        variant="outlined"
                        disabled={syncingPresets}
                        onClick={() => void handleSyncPcPresets()}
                      >
                        {syncingPresets ? "Syncing..." : "Sync Presets"}
                      </Button>
                    </Stack>
                  </Stack>
                </CardContent>
              </Card>

              {/* On-Device ONNX AI Model Manager Card */}
              <Card>
                <CardContent>
                  <Stack spacing={1}>
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      <MemoryRoundedIcon sx={{ fontSize: 18, color: "primary.main" }} />
                      <Typography variant="subtitle2" sx={{ fontSize: 13.5 }}>
                        On-Device AI Models (ONNX Offline)
                      </Typography>
                    </Stack>
                    {models.map((m) => {
                      const pct = dlProgress[m.id];
                      const downloading = pct !== undefined;
                      return (
                        <Box
                          key={m.id}
                          sx={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 1,
                            p: 1,
                            borderRadius: 2,
                            bgcolor: "background.default",
                            border: "1px solid",
                            borderColor: "divider",
                          }}
                        >
                          <Box sx={{ minWidth: 0, flex: 1 }}>
                            <Typography variant="subtitle2" sx={{ fontSize: 12.5 }}>
                              {m.name}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {m.approxMb} MB · {m.installed ? "Installed (Offline Ready)" : "Not installed"}
                            </Typography>
                            {downloading && (
                              <LinearProgress
                                variant="determinate"
                                value={pct}
                                sx={{ mt: 0.75, borderRadius: 1 }}
                              />
                            )}
                          </Box>
                          {m.installed ? (
                            <IconButton color="error" onClick={() => void handleDeleteModel(m.id)}>
                              <DeleteOutlineRoundedIcon fontSize="small" />
                            </IconButton>
                          ) : (
                            <Button
                              variant="contained"
                              startIcon={<DownloadRoundedIcon sx={{ fontSize: 14 }} />}
                              disabled={downloading}
                              onClick={() => void handleDownloadModel(m.id)}
                            >
                              {downloading ? `${pct}%` : "Download"}
                            </Button>
                          )}
                        </Box>
                      );
                    })}
                  </Stack>
                </CardContent>
              </Card>
            </Stack>
          </div>
        )}

        {/* TAB 4: SYSTEM */}
        {subTab === "system" && (
          <div className="landscape-two-col">
            <Card>
              <CardContent>
                <Stack spacing={1.25}>
                  <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      <DownloadRoundedIcon sx={{ fontSize: 18, color: "primary.main" }} />
                      <Typography variant="subtitle2" sx={{ fontSize: 13.5 }}>
                        App Updates (GitHub Releases)
                      </Typography>
                    </Stack>
                    <Chip label={`v${MOBILE_APP_VERSION}`} color="primary" variant="outlined" sx={{ height: 22 }} />
                  </Box>
                  <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.45 }}>
                    Checks GitHub Releases (`mobile-v*`) safely when online. Never blocks offline tethering or editing.
                  </Typography>
                  <Button
                    variant="contained"
                    startIcon={<RefreshRoundedIcon fontSize="small" />}
                    disabled={checkingUpdate}
                    onClick={() => void handleCheckUpdate()}
                  >
                    {checkingUpdate ? "Checking..." : "Check for Updates"}
                  </Button>
                  {updateInfo && (
                    <Alert
                      severity={
                        updateInfo.offline
                          ? "warning"
                          : updateInfo.updateAvailable
                          ? "info"
                          : "success"
                      }
                      variant="outlined"
                      sx={{ borderRadius: 2 }}
                    >
                      <Stack spacing={1}>
                        <Typography variant="caption" fontWeight={600}>
                          {updateInfo.offline
                            ? "Offline — cannot reach GitHub right now."
                            : updateInfo.updateAvailable
                            ? `New update v${updateInfo.latestVersion} available!`
                            : `Up to date (v${updateInfo.currentVersion})`}
                        </Typography>
                        {updateInfo.updateAvailable && (
                          <Button
                            component="a"
                            variant="contained"
                            startIcon={<DownloadRoundedIcon fontSize="small" />}
                            href={updateInfo.apkUrl || updateInfo.releaseUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Download v{updateInfo.latestVersion} APK
                          </Button>
                        )}
                      </Stack>
                    </Alert>
                  )}
                </Stack>
              </CardContent>
            </Card>

            <Card>
              <CardContent>
                <Stack spacing={1}>
                  <Typography variant="subtitle2" sx={{ fontSize: 13.5 }}>
                    AMEZI Lumina Mobile Engine
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.65 }}>
                    • WebGL2 GLES3 Bradford WB + 4-Zone HDR + 8-Band HSL
                    <br />• Native Canon EOS (Zero-BUSY PTP) &amp; Nikon (0x90C7 Event Mode) USB-C OTG
                    <br />• Structured Zero-RAM RAW Parser + Android ImageDecoder Fallback
                    <br />• Material UI Pro Studio Dark + Split-Screen Landscape &amp; Tablet UI
                  </Typography>
                </Stack>
              </CardContent>
            </Card>
          </div>
        )}
      </div>

      <QrScannerModal
        open={qrScannerOpen}
        title="Scan PC Pairing QR Code"
        onScan={handleQrScanned}
        onClose={() => setQrScannerOpen(false)}
      />
    </Box>
  );
};
