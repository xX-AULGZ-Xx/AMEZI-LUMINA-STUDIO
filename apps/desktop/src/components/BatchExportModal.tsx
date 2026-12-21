import React, { useEffect, useRef, useState } from "react";
import {
  Archive,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderOpen,
  RotateCcw,
  Save,
  Square,
  Upload,
  X,
} from "lucide-react";
import { studioApi } from "../api/client";
import { useStudioStore } from "../stores/studioStore";
import type { ExportSettings } from "../types/studio";
import { FolderPickerModal } from "./FolderPickerModal";
import { setTaskbarProgress } from "../utils/nativeBridge";
import { isWebGL2ExportSupported, runGpuBatchExport } from "../engine/gpuExportRunner";
import { useToastStore } from "../stores/toastStore";

interface ExportPresetEntry {
  id: string;
  name: string;
  builtin?: boolean;
  desc: string;
  patch: Partial<ExportSettings>;
}

const DEFAULT_SETTINGS: ExportSettings = {
  outputDir: "C:\\Users\\Administrator\\Pictures\\AMEZI_Exports",
  subfolder: "",
  conflictMode: "unique",
  seqStart: 1,
  format: "jpeg",
  quality: 92,
  limitFileSizeKb: null,
  filenameTemplate: "{orig}_{seq}_{date}",
  resizeMode: "none",
  resizeLongEdge: null,
  resizeWidth: 2048,
  resizeHeight: 2048,
  resizeMegapixels: 12,
  dontEnlarge: true,
  aiUpscale: "off",
  concurrency: 3,
  dpi: 300,
  outputSharpening: "screen",
  sharpeningAmount: "standard",
  colorSpace: "sRGB",
  metadataMode: "all",
  copyright: "",
  creator: "",
  watermark: {
    enabled: false,
    mode: "text",
    text: "AMEZI Lumina Studio",
    imagePath: null,
    opacity: 0.5,
    position: "bottom-right",
    scale: 0.15,
    marginPct: 3.0,
    offsetXPct: 0,
    offsetYPct: 0,
  },
};

const BUILTIN_EXPORT_PRESETS: ExportPresetEntry[] = [
  {
    id: "exp_social",
    name: "Social Media (IG / FB)",
    builtin: true,
    desc: "JPEG Q88 · 2048px · sRGB · 72 DPI",
    patch: {
      format: "jpeg",
      quality: 88,
      limitFileSizeKb: null,
      resizeMode: "long_edge",
      resizeLongEdge: 2048,
      dontEnlarge: true,
      dpi: 72,
      colorSpace: "sRGB",
      outputSharpening: "screen",
      sharpeningAmount: "standard",
      metadataMode: "copyright",
    },
  },
  {
    id: "exp_client",
    name: "Client Full-Res JPEG",
    builtin: true,
    desc: "JPEG Q95 · Full Res · 300 DPI · EXIF",
    patch: {
      format: "jpeg",
      quality: 95,
      limitFileSizeKb: null,
      resizeMode: "none",
      resizeLongEdge: null,
      dpi: 300,
      colorSpace: "sRGB",
      outputSharpening: "screen",
      sharpeningAmount: "low",
      metadataMode: "all",
    },
  },
  {
    id: "exp_print",
    name: "Print Master (16-bit TIFF)",
    builtin: true,
    desc: "TIFF 16-bit · ProPhoto RGB · 300 DPI",
    patch: {
      format: "tiff16",
      limitFileSizeKb: null,
      resizeMode: "none",
      resizeLongEdge: null,
      dpi: 300,
      colorSpace: "ProPhotoRGB",
      outputSharpening: "glossy",
      sharpeningAmount: "high",
      metadataMode: "all",
    },
  },
  {
    id: "exp_webp",
    name: "Web Fast (WebP < 500 KB)",
    builtin: true,
    desc: "WebP · 1920px · ≤500 KB · Strip EXIF",
    patch: {
      format: "webp",
      quality: 86,
      limitFileSizeKb: 500,
      resizeMode: "long_edge",
      resizeLongEdge: 1920,
      dontEnlarge: true,
      dpi: 72,
      colorSpace: "sRGB",
      outputSharpening: "screen",
      sharpeningAmount: "standard",
      metadataMode: "strip",
    },
  },
];

const WATERMARK_ANCHORS: {
  id: ExportSettings["watermark"]["position"];
  label: string;
}[] = [
  { id: "top-left", label: "Top Left" },
  { id: "top-center", label: "Top Center" },
  { id: "top-right", label: "Top Right" },
  { id: "center-left", label: "Center Left" },
  { id: "center", label: "Center" },
  { id: "center-right", label: "Center Right" },
  { id: "bottom-left", label: "Bottom Left" },
  { id: "bottom-center", label: "Bottom Center" },
  { id: "bottom-right", label: "Bottom Right" },
];

function computeOutputDimensions(
  w: number,
  h: number,
  settings: ExportSettings
): [number, number] {
  if (!w || !h) return [0, 0];
  if (settings.aiUpscale === "2x") {
    w = w * 2;
    h = h * 2;
  }
  let mode = settings.resizeMode ?? "none";
  if (mode === "none" && settings.resizeLongEdge) mode = "long_edge";

  let scale = 1.0;
  if (mode === "long_edge" && settings.resizeLongEdge) {
    scale = settings.resizeLongEdge / Math.max(1, Math.max(w, h));
  } else if (mode === "short_edge" && settings.resizeLongEdge) {
    scale = settings.resizeLongEdge / Math.max(1, Math.min(w, h));
  } else if (mode === "fit" && (settings.resizeWidth || settings.resizeHeight)) {
    const tw = settings.resizeWidth || w;
    const th = settings.resizeHeight || h;
    scale = Math.min(tw / Math.max(1, w), th / Math.max(1, h));
  } else if (mode === "megapixels" && settings.resizeMegapixels) {
    const curMp = (w * h) / 1_000_000;
    if (curMp > 0) scale = Math.sqrt(settings.resizeMegapixels / curMp);
  } else {
    return [w, h];
  }

  if ((settings.dontEnlarge ?? true) && scale >= 1.0) return [w, h];
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
}

function estimateExportSizeMb(w: number, h: number, settings: ExportSettings): number {
  const px = Math.max(1, w * h);
  if ((settings.format === "jpeg" || settings.format === "webp") && settings.limitFileSizeKb) {
    return settings.limitFileSizeKb / 1024;
  }
  const q = Math.max(0.5, Math.min(1.0, (settings.quality ?? 92) / 100));
  if (settings.format === "jpeg") {
    const bpp = 0.22 + Math.pow((q - 0.5) / 0.5, 1.8) * 1.15;
    return (px * bpp) / (1024 * 1024);
  }
  if (settings.format === "webp") {
    const bpp = 0.16 + Math.pow((q - 0.5) / 0.5, 1.8) * 0.85;
    return (px * bpp) / (1024 * 1024);
  }
  if (settings.format === "png") return (px * 2.1) / (1024 * 1024);
  if (settings.format === "png16") return (px * 3.5) / (1024 * 1024);
  if (settings.format === "tiff8") return (px * 3.0) / (1024 * 1024);
  return (px * 3.8) / (1024 * 1024); // tiff16 (Lossless Deflate + Predictor2)
}

const ExportStagePreview: React.FC<{
  photoUrl: string | null;
  fallbackUrl?: string | null;
  watermark: ExportSettings["watermark"];
  onWatermarkOffsetChange?: (offsetXPct: number, offsetYPct: number) => void;
}> = ({ photoUrl, fallbackUrl, watermark, onWatermarkOffsetChange }) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const wmDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [stageBox, setStageBox] = useState({ w: 640, h: 440 });
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [, setLoadingEdited] = useState(false);

  useEffect(() => {
    if (!photoUrl) {
      setLoadedUrl(null);
      setNaturalSize(null);
      setLoadingEdited(false);
      return;
    }
    let cancelled = false;
    setLoadingEdited(true);
    const img = new Image();
    img.onload = () => {
      if (!cancelled) {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
        }
        setLoadedUrl(photoUrl);
        setLoadingEdited(false);
      }
    };
    img.onerror = () => {
      if (!cancelled) {
        setLoadedUrl(fallbackUrl ?? photoUrl);
        setLoadingEdited(false);
      }
    };
    img.src = photoUrl;
    return () => {
      cancelled = true;
    };
  }, [photoUrl, fallbackUrl]);

  const displayUrl = loadedUrl === photoUrl ? photoUrl : (fallbackUrl ?? photoUrl);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 20 && r.height > 20) {
        setStageBox({ w: r.width, h: r.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Compute exact aspect-preserving fitted rectangle inside the stage (padding 16px on each side)
  const availW = Math.max(40, stageBox.w - 32);
  const availH = Math.max(40, stageBox.h - 32);
  const imgRatio =
    naturalSize && naturalSize.w > 0 && naturalSize.h > 0
      ? naturalSize.w / naturalSize.h
      : 3 / 2;
  const stageRatio = availW / availH;
  const fitW = Math.max(1, Math.round(stageRatio > imgRatio ? availH * imgRatio : availW));
  const fitH = Math.max(1, Math.round(stageRatio > imgRatio ? availH : availW / imgRatio));

  const minSide = Math.min(fitW, fitH);
  const marginPx = Math.max(0, minSide * ((watermark.marginPct ?? 3) / 100));
  const fontSizePx = Math.max(3, minSide * watermark.scale * 0.35);
  const logoWidthPx = Math.max(4, fitW * watermark.scale);
  const offsetXPx = ((watermark.offsetXPct ?? 0) / 100) * fitW;
  const offsetYPx = ((watermark.offsetYPct ?? 0) / 100) * fitH;

  const pos = watermark.position;
  const justifyContent = pos.endsWith("-left")
    ? "flex-start"
    : pos.endsWith("-right")
    ? "flex-end"
    : "center";
  const alignItems = pos.startsWith("top-")
    ? "flex-start"
    : pos.startsWith("bottom-")
    ? "flex-end"
    : "center";

  return (
    <div
      ref={stageRef}
      style={{
        flex: 1,
        minHeight: 0,
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        background: "#0a0c10",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: 16,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "relative",
          width: displayUrl ? fitW : 480,
          height: displayUrl ? fitH : 320,
          maxWidth: "100%",
          maxHeight: "100%",
          flexShrink: 0,
          overflow: "hidden",
          borderRadius: 4,
          boxShadow: "0 10px 36px rgba(0,0,0,0.65)",
          background: displayUrl ? "transparent" : "linear-gradient(135deg, #1f2937 0%, #0f172a 100%)",
        }}
      >
        {displayUrl ? (
          <img
            src={displayUrl}
            alt="Export preview"
            style={{
              display: "block",
              width: "100%",
              height: "100%",
              objectFit: "fill",
              userSelect: "none",
              pointerEvents: "none",
            }}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setNaturalSize((prev) =>
                  prev && prev.w === img.naturalWidth && prev.h === img.naturalHeight
                    ? prev
                    : { w: img.naturalWidth, h: img.naturalHeight }
                );
              }
            }}
          />
        ) : (
          <div
            style={{
              width: "100%",
              height: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "var(--text-2)",
              fontSize: 12,
            }}
          >
            Select a photo to preview export
          </div>
        )}

        {/* Exact 1:1 WYSIWYG Watermark Overlay (supports click-drag X/Y positioning) */}
        {watermark.enabled && (
          <div
            onPointerDown={(e) => {
              if (!onWatermarkOffsetChange) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              wmDragRef.current = {
                pointerId: e.pointerId,
                startX: e.clientX,
                startY: e.clientY,
                origX: watermark.offsetXPct ?? 0,
                origY: watermark.offsetYPct ?? 0,
              };
            }}
            onPointerMove={(e) => {
              const drag = wmDragRef.current;
              if (!drag || drag.pointerId !== e.pointerId || !onWatermarkOffsetChange) return;
              const dxPct = ((e.clientX - drag.startX) / Math.max(20, fitW)) * 100;
              const dyPct = ((e.clientY - drag.startY) / Math.max(20, fitH)) * 100;
              const nextX = Math.max(-50, Math.min(50, Math.round((drag.origX + dxPct) * 2) / 2));
              const nextY = Math.max(-50, Math.min(50, Math.round((drag.origY + dyPct) * 2) / 2));
              onWatermarkOffsetChange(nextX, nextY);
            }}
            onPointerUp={(e) => {
              if (wmDragRef.current?.pointerId === e.pointerId) {
                wmDragRef.current = null;
              }
            }}
            onPointerCancel={(e) => {
              if (wmDragRef.current?.pointerId === e.pointerId) {
                wmDragRef.current = null;
              }
            }}
            title={onWatermarkOffsetChange ? "Drag to move watermark X / Y" : undefined}
            style={{
              position: "absolute",
              inset: 0,
              padding: `${marginPx}px`,
              display: "flex",
              justifyContent,
              alignItems,
              pointerEvents: onWatermarkOffsetChange ? "auto" : "none",
              cursor: onWatermarkOffsetChange ? "grab" : "default",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                transform: `translate(${offsetXPx}px, ${offsetYPx}px)`,
                pointerEvents: "none",
              }}
            >
              {watermark.mode === "image" && watermark.imagePath ? (
                <img
                  src={studioApi.watermarkLogoUrl(watermark.imagePath)}
                  alt="Logo watermark"
                  style={{
                    width: `${logoWidthPx}px`,
                    height: "auto",
                    opacity: watermark.opacity,
                    objectFit: "contain",
                    display: "block",
                  }}
                />
              ) : (
                <span
                  style={{
                    fontFamily: "Arial, sans-serif",
                    fontSize: `${fontSizePx}px`,
                    lineHeight: 1.15,
                    color: `rgba(255, 255, 255, ${watermark.opacity})`,
                    textShadow: `1px 1px 2px rgba(0, 0, 0, ${watermark.opacity * 0.65})`,
                    whiteSpace: "nowrap",
                    userSelect: "none",
                  }}
                >
                  {watermark.text || "AMEZI Lumina Studio"}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const ExportSection: React.FC<{
  title: string;
  summary?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ title, summary, defaultOpen = true, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div
      style={{
        flexShrink: 0,
        border: "1px solid var(--border)",
        borderRadius: 6,
        background: "rgba(255,255,255,0.02)",
        overflow: "hidden",
      }}
    >
      <div
        onClick={() => setOpen((o) => !o)}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "7px 10px",
          cursor: "pointer",
          background: "rgba(255,255,255,0.03)",
          userSelect: "none",
        }}
      >
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontSize: 11.5,
            fontWeight: 600,
            color: "var(--text-1)",
          }}
        >
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          {title}
        </span>
        {summary && (
          <span
            style={{
              fontSize: 10.5,
              color: "var(--text-2)",
              maxWidth: 160,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {summary}
          </span>
        )}
      </div>
      {open && <div style={{ padding: "10px 12px" }}>{children}</div>}
    </div>
  );
};

const LAST_EXPORT_STORAGE_KEY = "amezi_last_export_settings_v1";

interface PersistedExportState {
  settings: ExportSettings;
  activePresetId: string;
  checkedRecipeIds: string[];
  rightTab: "dest" | "format" | "finish";
}

function loadPersistedExportState(): PersistedExportState | null {
  try {
    const raw = localStorage.getItem(LAST_EXPORT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedExportState>;
    if (!parsed || typeof parsed !== "object" || !parsed.settings) return null;
    return {
      settings: {
        ...DEFAULT_SETTINGS,
        ...parsed.settings,
        watermark: {
          ...DEFAULT_SETTINGS.watermark,
          ...(parsed.settings.watermark ?? {}),
        },
      },
      activePresetId: typeof parsed.activePresetId === "string" ? parsed.activePresetId : "exp_client",
      checkedRecipeIds: Array.isArray(parsed.checkedRecipeIds) ? parsed.checkedRecipeIds : [],
      rightTab:
        parsed.rightTab === "dest" || parsed.rightTab === "format" || parsed.rightTab === "finish"
          ? parsed.rightTab
          : "dest",
    };
  } catch {
    return null;
  }
}

export const BatchExportModal: React.FC = () => {
  const {
    exportModalOpen,
    setExportModalOpen,
    selectedIds,
    activeId,
    items,
    activeJob,
    setActiveJob,
    studioSettings,
  } = useStudioStore();
  const editedThumbById = useStudioStore((s) => s.editedThumbById);

  const initialPersistedRef = useRef<PersistedExportState | null>(loadPersistedExportState());
  const [settings, setSettings] = useState<ExportSettings>(
    () => initialPersistedRef.current?.settings ?? DEFAULT_SETTINGS
  );
  const [activePresetId, setActivePresetId] = useState<string>(
    () => initialPersistedRef.current?.activePresetId ?? "exp_client"
  );
  const [checkedRecipeIds, setCheckedRecipeIds] = useState<string[]>(
    () => initialPersistedRef.current?.checkedRecipeIds ?? []
  );
  const [rightTab, setRightTab] = useState<"dest" | "format" | "finish">(
    () => initialPersistedRef.current?.rightTab ?? "dest"
  );
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [previewIdx, setPreviewIdx] = useState(0);
  const autoOpenedJobRef = useRef<string | null>(null);
  const [customPresets, setCustomPresets] = useState<ExportPresetEntry[]>(() => {
    try {
      const raw = localStorage.getItem("amezi_export_presets");
      return raw ? (JSON.parse(raw) as ExportPresetEntry[]) : [];
    } catch {
      return [];
    }
  });
  const [newPresetName, setNewPresetName] = useState("");
  const [logoUploading, setLogoUploading] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  // Auto-save last-used Export settings to localStorage whenever anything changes
  useEffect(() => {
    try {
      const payload: PersistedExportState = {
        settings,
        activePresetId,
        checkedRecipeIds,
        rightTab,
      };
      localStorage.setItem(LAST_EXPORT_STORAGE_KEY, JSON.stringify(payload));
      initialPersistedRef.current = payload;
    } catch {
      // ignore storage quota errors
    }
  }, [settings, activePresetId, checkedRecipeIds, rightTab]);

  const handleResetDefaults = () => {
    try {
      localStorage.removeItem(LAST_EXPORT_STORAGE_KEY);
    } catch {
      // ignore
    }
    initialPersistedRef.current = null;
    setSettings({
      ...DEFAULT_SETTINGS,
      outputDir: studioSettings.defaultExportDir?.trim() || DEFAULT_SETTINGS.outputDir,
      format: studioSettings.defaultExportFormat || DEFAULT_SETTINGS.format,
      quality: studioSettings.defaultExportQuality || DEFAULT_SETTINGS.quality,
      concurrency: studioSettings.defaultExportConcurrency || DEFAULT_SETTINGS.concurrency,
      creator: studioSettings.defaultCreator || DEFAULT_SETTINGS.creator,
      copyright: studioSettings.defaultCopyright || DEFAULT_SETTINGS.copyright,
      watermark: {
        ...DEFAULT_SETTINGS.watermark,
        text: studioSettings.defaultWatermarkText || DEFAULT_SETTINGS.watermark.text,
      },
    });
    setActivePresetId("exp_client");
    setCheckedRecipeIds([]);
    setRightTab("dest");
  };

  useEffect(() => {
    if (!exportModalOpen) return;
    setPreviewIdx(0);
    // Only seed from Studio Defaults if the user has never saved custom Export settings yet
    if (!initialPersistedRef.current) {
      setSettings((prev) => ({
        ...prev,
        outputDir: studioSettings.defaultExportDir?.trim() || prev.outputDir,
        format: studioSettings.defaultExportFormat || prev.format,
        quality: studioSettings.defaultExportQuality || prev.quality,
        concurrency: studioSettings.defaultExportConcurrency || prev.concurrency,
        creator: studioSettings.defaultCreator || prev.creator,
        copyright: studioSettings.defaultCopyright || prev.copyright,
        watermark: {
          ...prev.watermark,
          text: studioSettings.defaultWatermarkText || prev.watermark.text,
        },
      }));
    }
    const ws = studioApi.connectJobSocket((state) => setActiveJob(state));
    return () => ws.close();
  }, [exportModalOpen, setActiveJob, studioSettings]);

  useEffect(() => {
    if (!exportModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setExportModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exportModalOpen, setExportModalOpen]);

  const targetIds = selectedIds.length > 0 ? selectedIds : activeId ? [activeId] : [];
  const targetItems = targetIds
    .map((id) => items.find((it) => it.id === id))
    .filter((it): it is NonNullable<typeof it> => Boolean(it));
  const safeIdx = targetItems.length > 0 ? Math.min(previewIdx, targetItems.length - 1) : 0;
  const previewItem = targetItems[safeIdx] ?? items[0] ?? null;

  const applyPreset = (p: ExportPresetEntry) => {
    setActivePresetId(p.id);
    setSettings((prev) => ({
      ...prev,
      ...p.patch,
      watermark: { ...prev.watermark, ...(p.patch.watermark ?? {}) },
    }));
  };

  const saveCustomPreset = () => {
    const clean = newPresetName.trim();
    if (!clean) return;
    const entry: ExportPresetEntry = {
      id: `user_${Date.now()}`,
      name: clean,
      desc: `${settings.format.toUpperCase()} · ${settings.colorSpace} · ${settings.dpi ?? 300} DPI`,
      patch: { ...settings },
    };
    const next = [...customPresets, entry];
    setCustomPresets(next);
    setActivePresetId(entry.id);
    setNewPresetName("");
    try {
      localStorage.setItem("amezi_export_presets", JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const deleteCustomPreset = (id: string) => {
    const next = customPresets.filter((p) => p.id !== id);
    setCustomPresets(next);
    try {
      localStorage.setItem("amezi_export_presets", JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const allPresets = [...BUILTIN_EXPORT_PRESETS, ...customPresets];
  const checkedRecipes = allPresets.filter((p) => checkedRecipeIds.includes(p.id));
  const isMultiRecipe = checkedRecipes.length >= 2;

  const toggleRecipeCheck = (id: string) => {
    setCheckedRecipeIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const gpuAbortRef = useRef<AbortController | null>(null);
  const [gpuTelemetry, setGpuTelemetry] = useState<{ engineLabel: string; photosPerSec: number } | null>(null);

  const handleStartExport = async (overrideIds?: string[]) => {
    const idsToRun = overrideIds && overrideIds.length > 0 ? overrideIds : targetIds;
    if (idsToRun.length === 0) return;
    autoOpenedJobRef.current = null;
    const recipesPayload: ExportSettings[] | undefined = isMultiRecipe
      ? checkedRecipes.map((p) => ({
          ...settings,
          ...p.patch,
          outputDir: settings.outputDir,
          sameFolderAsOriginal: settings.sameFolderAsOriginal,
          subfolder: settings.subfolder,
          concurrency: settings.concurrency,
          creator: settings.creator,
          copyright: settings.copyright,
          recipeLabel: p.name,
          watermark: { ...settings.watermark, ...(p.patch.watermark ?? {}) },
        }))
      : undefined;

    const useGpu = settings.gpuAccelerate !== false && isWebGL2ExportSupported();
    if (useGpu) {
      const byId = new Map(items.map((it) => [it.id, it]));
      const targetItems = idsToRun
        .map((id) => byId.get(id))
        .filter((it): it is NonNullable<typeof it> => Boolean(it));
      if (targetItems.length > 0) {
        const ac = new AbortController();
        gpuAbortRef.current = ac;
        setGpuTelemetry({ engineLabel: "GPU WebGL2", photosPerSec: 0 });
        try {
          const finalSnap = await runGpuBatchExport({
            items: targetItems,
            settings,
            recipes: recipesPayload,
            signal: ac.signal,
            onProgress: (p) => {
              setGpuTelemetry({ engineLabel: p.engineLabel, photosPerSec: p.photosPerSec });
              setActiveJob({
                jobId: p.jobId,
                status: p.status,
                current: p.current,
                total: p.total,
                filename: p.filename,
                etaMs: p.etaMs,
                outputs: p.outputs,
                errors: p.errors,
              });
            },
          });
          if (finalSnap.status === "completed" || finalSnap.status === "completed_with_errors") {
            const firstOut = finalSnap.outputs[0] ?? "";
            const outDir = firstOut ? firstOut.replace(/[\\/][^\\/]+$/, "") : "";
            useToastStore.getState().pushToast({
              kind: finalSnap.errors.length > 0 ? "warning" : "success",
              title: finalSnap.errors.length > 0 ? "GPU Export Completed with Warnings" : "GPU Export Complete",
              message: `${finalSnap.outputs.length} file(s) · ${finalSnap.engineLabel}${finalSnap.photosPerSec > 0 ? ` (${finalSnap.photosPerSec} img/s)` : ""}`,
              actionLabel: outDir ? "Open Folder" : undefined,
              onAction: outDir ? () => void studioApi.openExportFolder(outDir) : undefined,
              sound: true,
              osNotify: true,
            });
          }
          return;
        } catch {
          // Seamless fallback to backend CPU queue if WebGL2 context fails
        } finally {
          gpuAbortRef.current = null;
        }
      }
    }

    setGpuTelemetry(null);
    const job = recipesPayload
      ? await studioApi.startBatchExport(idsToRun, settings, recipesPayload)
      : await studioApi.startBatchExport(idsToRun, settings);
    setActiveJob(job);
  };

  const handleCancelExport = async () => {
    if (gpuAbortRef.current) {
      gpuAbortRef.current.abort();
      return;
    }
    if (!activeJob) return;
    try {
      await studioApi.cancelExportJob(activeJob.jobId);
    } catch {
      // ignore
    }
  };

  const resolvedFolder = (() => {
    const base = settings.sameFolderAsOriginal
      ? previewItem?.filePath
        ? previewItem.filePath.replace(/[\\/][^\\/]+$/, "")
        : "<Same Folder as Original>"
      : settings.outputDir.trim();
    const sub = (settings.subfolder ?? "").trim();
    if (!sub) return base;
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    return `${base}\\${sub.replace("{date}", dateStr)}`;
  })();

  const liveFilenamePreview = (() => {
    const orig = previewItem ? previewItem.fileName.replace(/\.[^.]+$/, "") : "IMG_0001";
    const seq = String((settings.seqStart ?? 1) + safeIdx).padStart(4, "0");
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const cam = (previewItem?.cameraModel ?? "Camera").replace(/[^A-Za-z0-9_-]+/g, "_");
    const rating = `${previewItem?.rating ?? 0}star`;
    const extMap: Record<ExportSettings["format"], string> = {
      jpeg: "jpg",
      webp: "webp",
      png: "png",
      png16: "png",
      tiff8: "tiff",
      tiff16: "tiff",
    };
    const body = (settings.filenameTemplate || "{orig}_{seq}")
      .replace(/\{orig\}/g, orig)
      .replace(/\{seq\}/g, seq)
      .replace(/\{date\}/g, dateStr)
      .replace(/\{camera\}/g, cam)
      .replace(/\{rating\}/g, rating);
    return `${body}.${extMap[settings.format]}`;
  })();

  const [outW, outH] = previewItem
    ? computeOutputDimensions(previewItem.width, previewItem.height, settings)
    : [0, 0];

  const estPerPhotoMb = previewItem ? estimateExportSizeMb(outW, outH, settings) : 0;
  const estTotalMb = isMultiRecipe
    ? checkedRecipes.reduce((acc, p) => {
        const merged: ExportSettings = { ...settings, ...p.patch };
        const [rw, rh] = previewItem
          ? computeOutputDimensions(previewItem.width, previewItem.height, merged)
          : [outW, outH];
        return acc + estimateExportSizeMb(rw, rh, merged) * targetIds.length;
      }, 0)
    : estPerPhotoMb * targetIds.length;

  const pct =
    activeJob && activeJob.total > 0 ? Math.round((activeJob.current / activeJob.total) * 100) : 0;
  const isRunning = Boolean(activeJob && (activeJob.status === "running" || activeJob.status === "queued"));
  const isCompleted = Boolean(activeJob && activeJob.status.startsWith("completed"));

  useEffect(() => {
    if (!activeJob) {
      setTaskbarProgress("none", 0, 100);
      return;
    }
    if (activeJob.status === "queued") {
      setTaskbarProgress("indeterminate", 0, 100);
    } else if (activeJob.status === "running") {
      setTaskbarProgress("normal", activeJob.current, Math.max(1, activeJob.total));
    } else if (activeJob.status === "failed" || activeJob.status === "error") {
      setTaskbarProgress("error", activeJob.current, Math.max(1, activeJob.total));
      const t = window.setTimeout(() => setTaskbarProgress("none", 0, 100), 3000);
      return () => window.clearTimeout(t);
    } else {
      setTaskbarProgress("none", 0, 100);
    }
  }, [activeJob]);

  useEffect(() => {
    if (
      exportModalOpen &&
      isCompleted &&
      settings.openFolderWhenDone &&
      activeJob &&
      activeJob.outputs.length > 0 &&
      autoOpenedJobRef.current !== activeJob.jobId
    ) {
      autoOpenedJobRef.current = activeJob.jobId;
      void studioApi.openExportFolder(resolvedFolder);
    }
  }, [exportModalOpen, isCompleted, settings.openFolderWhenDone, activeJob, resolvedFolder]);

  if (!exportModalOpen) return null;

  return (
    <div className="modal-backdrop" style={{ padding: 0 }}>
      <div
        className="modal-card"
        style={{
          width: "96vw",
          height: "94vh",
          maxWidth: "none",
          maxHeight: "none",
          display: "flex",
          flexDirection: "column",
          gap: 10,
          padding: "14px 16px",
        }}
      >
        {/* Top Studio Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderBottom: "1px solid var(--border)",
            paddingBottom: 10,
            flexShrink: 0,
          }}
        >
          <div>
            <h3 style={{ fontSize: 15, margin: 0 }}>
              Pro Export Studio ({targetIds.length} {targetIds.length === 1 ? "photo" : "photos"})
            </h3>
            <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 2 }}>
              16-bit Linear RAW → Resize → Sharpen → Color Space → Watermark → Metadata
            </div>
          </div>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <button
              className="btn"
              onClick={handleResetDefaults}
              title="Reset all Export settings back to Studio Defaults"
              style={{ fontSize: 11 }}
            >
              <RotateCcw size={12} /> Reset Defaults
            </button>
            <button
              className="btn"
              onClick={() => setExportModalOpen(false)}
              title="Close Export Studio (Esc)"
            >
              <X size={14} /> Close
            </button>
          </div>
        </div>

        {/* Full-Screen 3-Column Workspace */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "235px 1fr 385px",
            gap: 14,
            minHeight: 0,
            flex: 1,
            overflow: "hidden",
          }}
        >
          {/* Left Column: Export Presets + Queue Thumbnails */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 10,
              borderRight: "1px solid var(--border)",
              paddingRight: 12,
              minHeight: 0,
              overflow: "hidden",
            }}
          >
            {/* Presets List */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 5,
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-2)", letterSpacing: 0.4 }}>
                  EXPORT RECIPES
                </span>
                {isMultiRecipe && (
                  <span
                    style={{
                      fontSize: 9.5,
                      fontWeight: 700,
                      color: "var(--accent)",
                      background: "rgba(56,189,248,0.14)",
                      border: "1px solid rgba(56,189,248,0.35)",
                      borderRadius: 999,
                      padding: "1px 6px",
                    }}
                  >
                    {checkedRecipes.length} Multi-Recipe
                  </span>
                )}
              </div>
              {BUILTIN_EXPORT_PRESETS.map((p) => {
                const isChecked = checkedRecipeIds.includes(p.id);
                return (
                  <div
                    key={p.id}
                    className="list-item"
                    style={{
                      alignItems: "center",
                      gap: 7,
                      padding: "6px 8px",
                      background: activePresetId === p.id ? "rgba(59,130,246,0.20)" : undefined,
                      borderLeft:
                        activePresetId === p.id ? "2px solid var(--accent)" : "2px solid transparent",
                    }}
                    onClick={() => applyPreset(p)}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      title="Check multiple recipes to batch-export all specs at once"
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleRecipeCheck(p.id)}
                      style={{ flexShrink: 0, cursor: "pointer" }}
                    />
                    <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
                      <span style={{ fontSize: 11.5, fontWeight: 600 }}>{p.name}</span>
                      <span style={{ fontSize: 9.5, color: "var(--text-2)" }}>{p.desc}</span>
                    </div>
                  </div>
                );
              })}

              {customPresets.length > 0 && (
                <>
                  <div
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      color: "var(--text-2)",
                      letterSpacing: 0.4,
                      marginTop: 6,
                    }}
                  >
                    USER RECIPES
                  </div>
                  {customPresets.map((p) => {
                    const isChecked = checkedRecipeIds.includes(p.id);
                    return (
                      <div
                        key={p.id}
                        className="list-item"
                        style={{
                          alignItems: "center",
                          gap: 7,
                          padding: "6px 8px",
                          background: activePresetId === p.id ? "rgba(59,130,246,0.20)" : undefined,
                          borderLeft:
                            activePresetId === p.id ? "2px solid var(--accent)" : "2px solid transparent",
                        }}
                        onClick={() => applyPreset(p)}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          title="Check multiple recipes to batch-export all specs at once"
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggleRecipeCheck(p.id)}
                          style={{ flexShrink: 0, cursor: "pointer" }}
                        />
                        <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
                          <span
                            style={{
                              fontSize: 11.5,
                              fontWeight: 600,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {p.name}
                          </span>
                          <span style={{ fontSize: 9.5, color: "var(--text-2)" }}>{p.desc}</span>
                        </div>
                        <span
                          role="button"
                          title="Delete export preset"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteCustomPreset(p.id);
                          }}
                          style={{ color: "var(--text-2)", fontSize: 12, padding: "0 3px", cursor: "pointer" }}
                        >
                          ×
                        </span>
                      </div>
                    );
                  })}
                </>
              )}

              <div style={{ display: "flex", gap: 4, marginTop: 6 }}>
                <input
                  className="input"
                  style={{ fontSize: 11, padding: "4px 6px" }}
                  placeholder="Save preset..."
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                />
                <button className="btn" title="Save current export settings" onClick={saveCustomPreset}>
                  <Save size={12} />
                </button>
              </div>
            </div>

            {/* Export Queue List */}
            <div
              style={{
                borderTop: "1px solid var(--border)",
                paddingTop: 8,
                display: "flex",
                flexDirection: "column",
                gap: 4,
                maxHeight: "40%",
                minHeight: 110,
              }}
            >
              <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-2)", letterSpacing: 0.4 }}>
                EXPORT QUEUE ({targetItems.length})
              </div>
              <div style={{ overflowY: "auto", display: "flex", flexDirection: "column", gap: 3 }}>
                {targetItems.map((it, idx) => {
                  const active = idx === safeIdx;
                  return (
                    <div
                      key={it.id}
                      className="list-item"
                      onClick={() => setPreviewIdx(idx)}
                      style={{
                        padding: "4px 6px",
                        gap: 8,
                        justifyContent: "flex-start",
                        background: active ? "rgba(59,130,246,0.22)" : undefined,
                        borderLeft: active ? "2px solid var(--accent)" : "2px solid transparent",
                      }}
                    >
                      <img
                        src={editedThumbById[it.id] || studioApi.thumbUrl(it.id)}
                        alt={it.fileName}
                        style={{
                          width: 34,
                          height: 26,
                          objectFit: "cover",
                          borderRadius: 3,
                          flexShrink: 0,
                          background: "#111",
                        }}
                      />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            fontSize: 11,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            color: active ? "#fff" : "var(--text-1)",
                          }}
                        >
                          {it.fileName}
                        </div>
                        <div style={{ fontSize: 9.5, color: "var(--text-2)" }}>
                          {it.width} × {it.height}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Center Stage: Giant Live WYSIWYG Preview + Output Resolution HUD */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              minHeight: 0,
              minWidth: 0,
            }}
          >
            {/* Preview Info & Switcher Bar */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                flexShrink: 0,
              }}
            >
              <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                {targetItems.length > 1 && (
                  <>
                    <button
                      className="btn"
                      style={{ padding: "2px 6px" }}
                      disabled={safeIdx <= 0}
                      onClick={() => setPreviewIdx((i) => Math.max(0, i - 1))}
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <span style={{ fontSize: 11, color: "var(--text-1)", fontVariantNumeric: "tabular-nums" }}>
                      {safeIdx + 1} / {targetItems.length}
                    </span>
                    <button
                      className="btn"
                      style={{ padding: "2px 6px" }}
                      disabled={safeIdx >= targetItems.length - 1}
                      onClick={() => setPreviewIdx((i) => Math.min(targetItems.length - 1, i + 1))}
                    >
                      <ChevronRight size={13} />
                    </button>
                  </>
                )}
                <span style={{ fontSize: 12, fontWeight: 600, color: "var(--text-0)" }}>
                  {previewItem?.fileName ?? "No Photo"}
                </span>
              </div>

              {previewItem && (
                <div
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 8,
                    fontSize: 11,
                    color: "var(--text-1)",
                    background: "rgba(255,255,255,0.04)",
                    border: "1px solid var(--border)",
                    borderRadius: 999,
                    padding: "3px 10px",
                  }}
                >
                  <span style={{ color: "var(--text-2)" }}>
                    {previewItem.width}×{previewItem.height}
                  </span>
                  <span>→</span>
                  <strong style={{ color: "var(--accent)" }}>
                    {outW}×{outH}
                  </strong>
                  <span>·</span>
                  <span>{settings.format.toUpperCase()}</span>
                  {(settings.format === "jpeg" || settings.format === "webp") && (
                    <span>Q{settings.quality}</span>
                  )}
                  <span>·</span>
                  <span>{settings.colorSpace}</span>
                  <span>·</span>
                  <span>{settings.dpi ?? 300} DPI</span>
                  <span>·</span>
                  <strong style={{ color: "var(--pick)" }} title="Estimated output file size">
                    ~{estPerPhotoMb < 1 ? `${Math.round(estPerPhotoMb * 1024)} KB` : `${estPerPhotoMb.toFixed(1)} MB`}
                    {targetIds.length > 1 || isMultiRecipe ? ` (Total ~${estTotalMb.toFixed(1)} MB)` : ""}
                  </strong>
                </div>
              )}
            </div>

            {/* Huge Live Edited Photo + Watermark Stage */}
            <ExportStagePreview
              photoUrl={
                previewItem
                  ? studioApi.exportPreviewUrl(
                      previewItem.id,
                      1200,
                      (() => {
                        const s = JSON.stringify(previewItem.recipe ?? {});
                        let h = 2166136261;
                        for (let i = 0; i < s.length; i++) {
                          h ^= s.charCodeAt(i);
                          h = Math.imul(h, 16777619);
                        }
                        return `${previewItem.updatedAt ?? ""}_${(h >>> 0).toString(36)}`;
                      })()
                    )
                  : null
              }
              fallbackUrl={previewItem ? studioApi.proxyUrl(previewItem.id) : null}
              watermark={settings.watermark}
              onWatermarkOffsetChange={(offsetXPct, offsetYPct) =>
                setSettings((prev) => ({
                  ...prev,
                  watermark: { ...prev.watermark, offsetXPct, offsetYPct },
                }))
              }
            />

            {/* Output Path & Live Filename Bar */}
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: 11,
                color: "var(--text-2)",
                flexShrink: 0,
                padding: "0 2px",
              }}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                Output: <strong style={{ color: "var(--text-1)" }}>{liveFilenamePreview}</strong>
              </span>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "48%" }}>
                {resolvedFolder}
              </span>
            </div>
          </div>

          {/* Right Column: Clean 3-Tab Settings Studio */}
          <div
            style={{
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              gap: 8,
              borderLeft: "1px solid var(--border)",
              paddingLeft: 12,
              overflow: "hidden",
            }}
          >
            {/* 3-Tab Switcher */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr 1fr",
                gap: 4,
                background: "var(--bg-0)",
                padding: 3,
                borderRadius: 7,
                border: "1px solid var(--border)",
                flexShrink: 0,
              }}
            >
              {(
                [
                  { id: "dest", label: "1. Destination" },
                  { id: "format", label: "2. Format & Size" },
                  { id: "finish", label: "3. Sharpen & Meta" },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  className="btn"
                  style={{
                    justifyContent: "center",
                    fontSize: 11,
                    padding: "5px 4px",
                    fontWeight: rightTab === t.id ? 700 : 500,
                    background: rightTab === t.id ? "rgba(56,189,248,0.18)" : "transparent",
                    color: rightTab === t.id ? "#fff" : "var(--text-2)",
                    borderColor: rightTab === t.id ? "rgba(56,189,248,0.45)" : "transparent",
                  }}
                  onClick={() => setRightTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div
              style={{
                minHeight: 0,
                flex: 1,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: 8,
                paddingRight: 4,
              }}
            >
            {rightTab === "dest" && (
              <>
            {/* 1. Export Location */}
            <ExportSection
              title="Export Location"
              summary={
                settings.sameFolderAsOriginal
                  ? "Same Folder"
                  : settings.conflictMode === "unique"
                  ? "Unique"
                  : settings.conflictMode === "overwrite"
                  ? "Overwrite"
                  : "Skip"
              }
              defaultOpen={true}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.sameFolderAsOriginal)}
                    onChange={(e) => setSettings({ ...settings, sameFolderAsOriginal: e.target.checked })}
                  />
                  <span>Same Folder as Original Photo</span>
                </label>

                {!settings.sameFolderAsOriginal && (
                  <div>
                    <label className="label-sm">Output Folder</label>
                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        className="input"
                        style={{ flex: 1 }}
                        value={settings.outputDir}
                        onChange={(e) => setSettings({ ...settings, outputDir: e.target.value })}
                      />
                      <button
                        className="btn"
                        onClick={() => setFolderPickerOpen(true)}
                        title="Browse folders & create new folder"
                        style={{ flexShrink: 0 }}
                      >
                        <FolderOpen size={13} /> Browse...
                      </button>
                    </div>
                  </div>
                )}
                <div className="form-grid">
                  <div>
                    <label className="label-sm">Subfolder (supports {"{date}"})</label>
                    <input
                      className="input"
                      placeholder="e.g. Client_{date}"
                      value={settings.subfolder ?? ""}
                      onChange={(e) => setSettings({ ...settings, subfolder: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="label-sm">Existing Files</label>
                    <select
                      className="select"
                      value={settings.conflictMode ?? "unique"}
                      onChange={(e) =>
                        setSettings({
                          ...settings,
                          conflictMode: e.target.value as ExportSettings["conflictMode"],
                        })
                      }
                    >
                      <option value="unique">New Name (_1, _2)</option>
                      <option value="overwrite">Overwrite</option>
                      <option value="skip">Skip Existing</option>
                    </select>
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <label className="label-sm" style={{ margin: 0 }}>
                    Parallel Workers (Multi-Core Speed)
                  </label>
                  <select
                    className="select"
                    style={{ width: 140 }}
                    value={settings.concurrency ?? 3}
                    onChange={(e) =>
                      setSettings({ ...settings, concurrency: Number(e.target.value) || 3 })
                    }
                  >
                    <option value={1}>1 Worker (Low RAM)</option>
                    <option value={2}>2 Workers</option>
                    <option value={3}>3 Workers (Fast)</option>
                    <option value={4}>4 Workers (Max)</option>
                  </select>
                </div>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, cursor: "pointer", paddingTop: 4, borderTop: "1px solid var(--border)" }}>
                  <input
                    type="checkbox"
                    checked={Boolean(settings.openFolderWhenDone)}
                    onChange={(e) => setSettings({ ...settings, openFolderWhenDone: e.target.checked })}
                  />
                  <span>Open output folder automatically when export finishes</span>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, color: "var(--text-1)", cursor: "pointer", marginTop: 4 }}>
                  <input
                    type="checkbox"
                    checked={settings.gpuAccelerate !== false}
                    onChange={(e) => setSettings({ ...settings, gpuAccelerate: e.target.checked })}
                  />
                  <span>
                    GPU Accelerated Export (WebGL2 16-bit + DirectML)
                    {(settings.format === "tiff16" || settings.format === "png16") && (
                      <span style={{ color: "var(--text-2)", marginLeft: 5 }}>
                        (16-bit Master uses full Float32 CPU + Embedded ICC automatically)
                      </span>
                    )}
                  </span>
                </label>
              </div>
            </ExportSection>

            {/* 2. File Naming */}
            <ExportSection title="File Naming" summary={liveFilenamePreview} defaultOpen={true}>
              <div className="form-grid">
                <div>
                  <label className="label-sm">Filename Template</label>
                  <input
                    className="input"
                    value={settings.filenameTemplate}
                    onChange={(e) => setSettings({ ...settings, filenameTemplate: e.target.value })}
                  />
                </div>
                <div>
                  <label className="label-sm">Start Seq #</label>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    value={settings.seqStart ?? 1}
                    onChange={(e) =>
                      setSettings({ ...settings, seqStart: Math.max(0, Number(e.target.value) || 0) })
                    }
                  />
                </div>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 6, alignItems: "center" }}>
                <span style={{ fontSize: 10, color: "var(--text-2)" }}>Tokens:</span>
                {["{orig}", "{seq}", "{date}", "{camera}", "{rating}"].map((tok) => (
                  <button
                    key={tok}
                    className="btn"
                    style={{ fontSize: 10, padding: "1px 6px" }}
                    onClick={() =>
                      setSettings({
                        ...settings,
                        filenameTemplate: `${settings.filenameTemplate}${settings.filenameTemplate ? "_" : ""}${tok}`,
                      })
                    }
                  >
                    {tok}
                  </button>
                ))}
              </div>
            </ExportSection>
              </>
            )}

            {rightTab === "format" && (
              <>
            {/* 3. File Settings */}
            <ExportSection
              title="File Settings"
              summary={`${settings.format.toUpperCase()} · ${settings.colorSpace}${settings.limitFileSizeKb ? ` · ≤${settings.limitFileSizeKb}KB` : ""}`}
              defaultOpen={true}
            >
              <div className="form-grid">
                <div>
                  <label className="label-sm">Image Format</label>
                  <select
                    className="select"
                    value={settings.format}
                    onChange={(e) =>
                      setSettings({ ...settings, format: e.target.value as ExportSettings["format"] })
                    }
                  >
                    <option value="jpeg">JPEG (8-bit Standard)</option>
                    <option value="webp">WebP (Modern Web)</option>
                    <option value="png">PNG (Lossless 8-bit)</option>
                    <option value="png16">PNG (16-bit Lossless + ICC)</option>
                    <option value="tiff8">TIFF (8-bit Print)</option>
                    <option value="tiff16">TIFF (16-bit Studio Master + ICC)</option>
                  </select>
                </div>
                <div>
                  <label className="label-sm">Color Space</label>
                  <select
                    className="select"
                    value={settings.colorSpace}
                    onChange={(e) =>
                      setSettings({ ...settings, colorSpace: e.target.value as ExportSettings["colorSpace"] })
                    }
                  >
                    <option value="sRGB">sRGB (Web & Standard)</option>
                    <option value="DisplayP3">Display P3 (Wide Gamut)</option>
                    <option value="AdobeRGB">AdobeRGB (1998 Print)</option>
                    <option value="ProPhotoRGB">ProPhoto RGB (16-bit Master)</option>
                  </select>
                </div>
                {(settings.format === "jpeg" || settings.format === "webp") && (
                  <>
                    <div>
                      <label className="label-sm">Quality ({settings.quality})</label>
                      <input
                        type="range"
                        className="lr-slider"
                        min={50}
                        max={100}
                        value={settings.quality}
                        onChange={(e) => setSettings({ ...settings, quality: Number(e.target.value) })}
                      />
                    </div>
                    <div>
                      <label className="label-sm">Limit Size (KB)</label>
                      <input
                        className="input"
                        type="number"
                        min={20}
                        max={50000}
                        placeholder="No limit"
                        value={settings.limitFileSizeKb ?? ""}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            limitFileSizeKb: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                      />
                    </div>
                  </>
                )}
              </div>
            </ExportSection>

            {/* 4. Image Sizing & DPI */}
            <ExportSection
              title="4. Image Sizing & DPI"
              summary={`${settings.resizeMode === "none" ? "Original" : settings.resizeMode} · ${settings.dpi ?? 300} DPI`}
              defaultOpen={true}
            >
              <div className="form-grid">
                <div>
                  <label className="label-sm">Resize Mode</label>
                  <select
                    className="select"
                    value={settings.resizeMode ?? "none"}
                    onChange={(e) => {
                      const rm = e.target.value as NonNullable<ExportSettings["resizeMode"]>;
                      setSettings({
                        ...settings,
                        resizeMode: rm,
                        resizeLongEdge:
                          rm === "long_edge" || rm === "short_edge"
                            ? settings.resizeLongEdge ?? 2048
                            : null,
                      });
                    }}
                  >
                    <option value="none">Original (Full Res)</option>
                    <option value="long_edge">Long Edge (px)</option>
                    <option value="short_edge">Short Edge (px)</option>
                    <option value="fit">Width & Height (Fit)</option>
                    <option value="megapixels">Megapixels (MP)</option>
                  </select>
                </div>
                <div>
                  <label className="label-sm">Resolution (DPI)</label>
                  <input
                    className="input"
                    type="number"
                    min={36}
                    max={1200}
                    value={settings.dpi ?? 300}
                    onChange={(e) =>
                      setSettings({ ...settings, dpi: Math.max(36, Number(e.target.value) || 300) })
                    }
                  />
                </div>

                {(settings.resizeMode === "long_edge" || settings.resizeMode === "short_edge") && (
                  <div>
                    <label className="label-sm">
                      {settings.resizeMode === "long_edge" ? "Long Edge (px)" : "Short Edge (px)"}
                    </label>
                    <input
                      className="input"
                      type="number"
                      min={256}
                      max={16000}
                      value={settings.resizeLongEdge ?? 2048}
                      onChange={(e) =>
                        setSettings({ ...settings, resizeLongEdge: Number(e.target.value) || 2048 })
                      }
                    />
                  </div>
                )}

                {settings.resizeMode === "fit" && (
                  <>
                    <div>
                      <label className="label-sm">Max Width (px)</label>
                      <input
                        className="input"
                        type="number"
                        min={64}
                        max={16000}
                        value={settings.resizeWidth ?? 2048}
                        onChange={(e) =>
                          setSettings({ ...settings, resizeWidth: Number(e.target.value) || 2048 })
                        }
                      />
                    </div>
                    <div>
                      <label className="label-sm">Max Height (px)</label>
                      <input
                        className="input"
                        type="number"
                        min={64}
                        max={16000}
                        value={settings.resizeHeight ?? 2048}
                        onChange={(e) =>
                          setSettings({ ...settings, resizeHeight: Number(e.target.value) || 2048 })
                        }
                      />
                    </div>
                  </>
                )}

                {settings.resizeMode === "megapixels" && (
                  <div>
                    <label className="label-sm">Target Megapixels</label>
                    <input
                      className="input"
                      type="number"
                      step={0.5}
                      min={0.5}
                      max={150}
                      value={settings.resizeMegapixels ?? 12}
                      onChange={(e) =>
                        setSettings({ ...settings, resizeMegapixels: Number(e.target.value) || 12 })
                      }
                    />
                  </div>
                )}
              </div>
              {settings.resizeMode !== "none" && (
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 11, marginTop: 8, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={settings.dontEnlarge ?? true}
                    onChange={(e) => setSettings({ ...settings, dontEnlarge: e.target.checked })}
                  />
                  Don&apos;t Enlarge
                </label>
              )}
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  fontSize: 11,
                  marginTop: 8,
                  paddingTop: 8,
                  borderTop: "1px solid var(--border)",
                  cursor: "pointer",
                  color: settings.aiUpscale === "2x" ? "var(--accent)" : "var(--text-1)",
                  fontWeight: settings.aiUpscale === "2x" ? 600 : 400,
                }}
              >
                <input
                  type="checkbox"
                  checked={settings.aiUpscale === "2x"}
                  onChange={(e) =>
                    setSettings({ ...settings, aiUpscale: e.target.checked ? "2x" : "off" })
                  }
                />
                AI Super-Resolution (2× Upscale)
              </label>
            </ExportSection>
              </>
            )}

            {rightTab === "finish" && (
              <>
            {/* 5. Output Sharpening */}
            <ExportSection
              title="Output Sharpening (Capture One Halo-Free)"
              summary={
                settings.outputSharpening === "none"
                  ? "Off"
                  : `${settings.outputSharpening} (${settings.sharpeningAmount ?? "standard"})`
              }
              defaultOpen={true}
            >
              <div className="form-grid">
                <div>
                  <label className="label-sm">Sharpen For</label>
                  <select
                    className="select"
                    value={settings.outputSharpening}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        outputSharpening: e.target.value as ExportSettings["outputSharpening"],
                      })
                    }
                  >
                    <option value="none">None</option>
                    <option value="screen">Screen (Web)</option>
                    <option value="glossy">Glossy Paper</option>
                    <option value="matte">Matte Paper</option>
                    <option value="print">Print (General)</option>
                  </select>
                </div>
                <div>
                  <label className="label-sm">Amount</label>
                  <select
                    className="select"
                    disabled={settings.outputSharpening === "none"}
                    value={settings.sharpeningAmount ?? "standard"}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        sharpeningAmount: e.target.value as ExportSettings["sharpeningAmount"],
                      })
                    }
                  >
                    <option value="low">Low</option>
                    <option value="standard">Standard</option>
                    <option value="high">High</option>
                  </select>
                </div>
              </div>
            </ExportSection>

            {/* 6. Metadata & Copyright */}
            <ExportSection
              title="6. Metadata & Copyright"
              summary={
                settings.metadataMode === "strip"
                  ? "Strip All"
                  : settings.metadataMode === "copyright"
                  ? "Copyright Only"
                  : "All EXIF"
              }
              defaultOpen={false}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div>
                  <label className="label-sm">Include Metadata</label>
                  <select
                    className="select"
                    value={settings.metadataMode ?? "all"}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        metadataMode: e.target.value as ExportSettings["metadataMode"],
                      })
                    }
                  >
                    <option value="all">All Metadata (Preserve EXIF)</option>
                    <option value="copyright">Copyright & Creator Only</option>
                    <option value="strip">Strip All (Privacy — remove GPS)</option>
                  </select>
                </div>
                {settings.metadataMode !== "strip" && (
                  <div className="form-grid">
                    <div>
                      <label className="label-sm">Copyright</label>
                      <input
                        className="input"
                        placeholder="© 2026 Studio"
                        value={settings.copyright ?? ""}
                        onChange={(e) => setSettings({ ...settings, copyright: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="label-sm">Creator</label>
                      <input
                        className="input"
                        placeholder="Photographer"
                        value={settings.creator ?? ""}
                        onChange={(e) => setSettings({ ...settings, creator: e.target.value })}
                      />
                    </div>
                  </div>
                )}
              </div>
            </ExportSection>

            {/* 7. Watermarking (Live on Center Stage!) */}
            <ExportSection
              title="7. Watermarking"
              summary={
                settings.watermark.enabled
                  ? `${settings.watermark.mode} (${Number((settings.watermark.scale * 100).toFixed(1))}%)`
                  : "Off"
              }
              defaultOpen={true}
            >
              <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 11.5 }}>
                <input
                  type="checkbox"
                  checked={settings.watermark.enabled}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      watermark: { ...settings.watermark, enabled: e.target.checked },
                    })
                  }
                />
                <span>Enable Watermark Overlay</span>
              </label>

              {settings.watermark.enabled && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 8 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 10, alignItems: "start" }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <div>
                        <label className="label-sm">Type</label>
                        <select
                          className="select"
                          value={settings.watermark.mode}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              watermark: {
                                ...settings.watermark,
                                mode: e.target.value as "text" | "image",
                              },
                            })
                          }
                        >
                          <option value="text">Text Overlay</option>
                          <option value="image">Image Logo (PNG)</option>
                        </select>
                      </div>

                      {settings.watermark.mode === "text" ? (
                        <div>
                          <label className="label-sm">Text</label>
                          <input
                            className="input"
                            value={settings.watermark.text}
                            onChange={(e) =>
                              setSettings({
                                ...settings,
                                watermark: { ...settings.watermark, text: e.target.value },
                              })
                            }
                            placeholder="Watermark text"
                          />
                        </div>
                      ) : (
                        <div>
                          <label className="label-sm">Logo PNG / WebP</label>
                          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                            <input
                              ref={logoInputRef}
                              type="file"
                              accept=".png,.webp,.svg"
                              style={{ display: "none" }}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = "";
                                if (!f) return;
                                setLogoUploading(true);
                                void studioApi
                                  .uploadWatermarkLogo(f)
                                  .then((res) =>
                                    setSettings((prev) => ({
                                      ...prev,
                                      watermark: { ...prev.watermark, imagePath: res.path },
                                    }))
                                  )
                                  .finally(() => setLogoUploading(false));
                              }}
                            />
                            <button
                              className="btn"
                              style={{ whiteSpace: "nowrap" }}
                              disabled={logoUploading}
                              onClick={() => logoInputRef.current?.click()}
                            >
                              <Upload size={12} /> {logoUploading ? "..." : "Upload Logo"}
                            </button>
                            <span
                              style={{
                                fontSize: 10,
                                color: "var(--text-2)",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              {settings.watermark.imagePath
                                ? settings.watermark.imagePath.split(/[\\/]/).pop()
                                : "None"}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* 9-Point Position Anchor Grid */}
                    <div>
                      <label className="label-sm">Anchor</label>
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(3, 24px)",
                          gap: 4,
                          padding: 5,
                          borderRadius: 6,
                          border: "1px solid var(--border)",
                          background: "rgba(0,0,0,0.28)",
                        }}
                      >
                        {WATERMARK_ANCHORS.map((anc) => {
                          const active = settings.watermark.position === anc.id;
                          return (
                            <button
                              key={anc.id}
                              type="button"
                              title={anc.label}
                              onClick={() =>
                                setSettings({
                                  ...settings,
                                  watermark: {
                                    ...settings.watermark,
                                    position: anc.id,
                                    offsetXPct: 0,
                                    offsetYPct: 0,
                                  },
                                })
                              }
                              style={{
                                width: 24,
                                height: 22,
                                borderRadius: 4,
                                border: active
                                  ? "1px solid var(--accent)"
                                  : "1px solid rgba(255,255,255,0.12)",
                                background: active
                                  ? "rgba(59,130,246,0.32)"
                                  : "rgba(255,255,255,0.04)",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                cursor: "pointer",
                                padding: 0,
                              }}
                            >
                              <span
                                style={{
                                  width: 6,
                                  height: 6,
                                  borderRadius: "50%",
                                  background: active ? "var(--accent)" : "var(--text-2)",
                                }}
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Scale (0.5% - 150%), Opacity, Margin */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
                        <label className="label-sm" style={{ margin: 0 }}>Scale</label>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
                          <input
                            type="number"
                            className="input"
                            min={0.5}
                            max={150}
                            step={0.5}
                            value={Number((settings.watermark.scale * 100).toFixed(1))}
                            onChange={(e) => {
                              const pctVal = Math.max(0.5, Math.min(150, Number(e.target.value) || 0.5));
                              setSettings({
                                ...settings,
                                watermark: { ...settings.watermark, scale: pctVal / 100 },
                              });
                            }}
                            style={{ width: 56, padding: "1px 4px", fontSize: 10.5, textAlign: "right" }}
                          />
                          <span style={{ fontSize: 10, color: "var(--text-2)" }}>%</span>
                        </div>
                      </div>
                      <input
                        type="range"
                        className="lr-slider"
                        min={0.005}
                        max={1.2}
                        step={0.005}
                        value={Math.min(1.2, settings.watermark.scale)}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            watermark: { ...settings.watermark, scale: Number(e.target.value) },
                          })
                        }
                      />
                    </div>
                    <div className="form-grid">
                      <div>
                        <label className="label-sm">Opacity ({Math.round(settings.watermark.opacity * 100)}%)</label>
                        <input
                          type="range"
                          className="lr-slider"
                          min={0.05}
                          max={1}
                          step={0.05}
                          value={settings.watermark.opacity}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              watermark: { ...settings.watermark, opacity: Number(e.target.value) },
                            })
                          }
                        />
                      </div>
                      <div>
                        <label className="label-sm">Margin ({(settings.watermark.marginPct ?? 3).toFixed(1)}%)</label>
                        <input
                          type="range"
                          className="lr-slider"
                          min={0}
                          max={20}
                          step={0.5}
                          value={settings.watermark.marginPct ?? 3}
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              watermark: { ...settings.watermark, marginPct: Number(e.target.value) },
                            })
                          }
                        />
                      </div>
                    </div>
                    <div className="form-grid">
                      <div>
                        <label
                          className="label-sm"
                          title="Double-click to reset X offset"
                          onDoubleClick={() =>
                            setSettings({
                              ...settings,
                              watermark: { ...settings.watermark, offsetXPct: 0 },
                            })
                          }
                          style={{ cursor: "pointer" }}
                        >
                          Position X ({(settings.watermark.offsetXPct ?? 0) > 0 ? "+" : ""}
                          {(settings.watermark.offsetXPct ?? 0).toFixed(1)}%)
                        </label>
                        <input
                          type="range"
                          className="lr-slider"
                          min={-50}
                          max={50}
                          step={0.5}
                          value={settings.watermark.offsetXPct ?? 0}
                          onDoubleClick={() =>
                            setSettings({
                              ...settings,
                              watermark: { ...settings.watermark, offsetXPct: 0 },
                            })
                          }
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              watermark: { ...settings.watermark, offsetXPct: Number(e.target.value) },
                            })
                          }
                        />
                      </div>
                      <div>
                        <label
                          className="label-sm"
                          title="Double-click to reset Y offset"
                          onDoubleClick={() =>
                            setSettings({
                              ...settings,
                              watermark: { ...settings.watermark, offsetYPct: 0 },
                            })
                          }
                          style={{ cursor: "pointer" }}
                        >
                          Position Y ({(settings.watermark.offsetYPct ?? 0) > 0 ? "+" : ""}
                          {(settings.watermark.offsetYPct ?? 0).toFixed(1)}%)
                        </label>
                        <input
                          type="range"
                          className="lr-slider"
                          min={-50}
                          max={50}
                          step={0.5}
                          value={settings.watermark.offsetYPct ?? 0}
                          onDoubleClick={() =>
                            setSettings({
                              ...settings,
                              watermark: { ...settings.watermark, offsetYPct: 0 },
                            })
                          }
                          onChange={(e) =>
                            setSettings({
                              ...settings,
                              watermark: { ...settings.watermark, offsetYPct: Number(e.target.value) },
                            })
                          }
                        />
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </ExportSection>
              </>
            )}
            </div>
          </div>
        </div>

        {/* Live Job Progress */}
        {activeJob && (
          <div style={{ display: "flex", flexDirection: "column", gap: 5, borderTop: "1px solid var(--border)", paddingTop: 8, flexShrink: 0 }}>
            <div className="slider-header">
              <span>
                {activeJob.status.toUpperCase()} — {activeJob.current}/{activeJob.total}{" "}
                {activeJob.filename}
                {gpuTelemetry && (
                  <span
                    style={{
                      marginLeft: 6,
                      padding: "1px 6px",
                      borderRadius: 4,
                      fontSize: 10,
                      fontWeight: 600,
                      background: "rgba(56,189,248,0.18)",
                      color: "#38bdf8",
                    }}
                  >
                    {gpuTelemetry.engineLabel}
                    {gpuTelemetry.photosPerSec > 0 ? ` · ${gpuTelemetry.photosPerSec} img/s` : ""}
                  </span>
                )}
                {activeJob.etaMs > 0 ? ` · ETA ${Math.ceil(activeJob.etaMs / 1000)}s` : ""}
              </span>
              <span>{pct}%</span>
            </div>
            <div className="progress-bar">
              <div className="progress-fill" style={{ width: `${pct}%` }} />
            </div>
            {activeJob.outputs.length > 0 && isCompleted && (
              <div style={{ fontSize: 11, color: "var(--pick)" }}>
                Exported {activeJob.outputs.length} file(s) to {resolvedFolder}
              </div>
            )}
            {activeJob.errors.length > 0 && (
              <div
                style={{
                  fontSize: 11,
                  color: "var(--reject)",
                  background: "rgba(239, 68, 68, 0.1)",
                  border: "1px solid rgba(239, 68, 68, 0.3)",
                  borderRadius: 5,
                  padding: "6px 8px",
                  maxHeight: 80,
                  overflowY: "auto",
                }}
              >
                {activeJob.errors.map((e, idx) => (
                  <div key={idx}>{e.error}</div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Sticky Footer */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            borderTop: "1px solid var(--border)",
            paddingTop: 10,
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", gap: 6 }}>
            <button
              className="btn"
              onClick={() => void studioApi.openExportFolder(resolvedFolder)}
              title="Open output folder in File Explorer"
            >
              <FolderOpen size={13} /> Open Folder
            </button>
            {activeJob && isCompleted && activeJob.outputs.length > 0 && (
              <a
                className="btn"
                href={studioApi.exportJobZipUrl(activeJob.jobId)}
                download={`AMEZI_Export_${activeJob.jobId.slice(0, 8)}.zip`}
                style={{ textDecoration: "none" }}
                title="Download all exported files as a .zip archive"
              >
                <Archive size={13} /> Download .zip
              </a>
            )}
            {activeJob && !isRunning && activeJob.errors.length > 0 && (
              <button
                type="button"
                className="btn"
                style={{
                  color: "#fbbf24",
                  borderColor: "rgba(251, 191, 36, 0.45)",
                  background: "rgba(251, 191, 36, 0.1)",
                }}
                onClick={() => {
                  const failedIds = Array.from(
                    new Set(activeJob.errors.map((e) => e.id).filter(Boolean))
                  );
                  if (failedIds.length > 0) {
                    void handleStartExport(failedIds);
                  }
                }}
                title="Re-export only the photos that failed"
              >
                Retry Failed ({activeJob.errors.length})
              </button>
            )}
          </div>

          <div style={{ display: "flex", gap: 8 }}>
            {isRunning && (
              <button
                className="btn"
                style={{ color: "var(--reject)", borderColor: "rgba(239,68,68,0.45)" }}
                onClick={() => void handleCancelExport()}
                title="Cancel running export job"
              >
                <Square size={12} /> Cancel Export
              </button>
            )}
            <button className="btn" onClick={() => setExportModalOpen(false)}>
              Close
            </button>
            <button
              className="btn btn-primary"
              disabled={targetIds.length === 0 || isRunning}
              onClick={() => void handleStartExport()}
            >
              <Download size={14} />{" "}
              {isMultiRecipe
                ? `Export ${targetIds.length} × ${checkedRecipes.length} Recipes (${targetIds.length * checkedRecipes.length} files)`
                : `Start Batch Export (${targetIds.length})`}
            </button>
          </div>
        </div>
      </div>

      <FolderPickerModal
        open={folderPickerOpen}
        initialPath={settings.outputDir}
        onSelect={(path) => setSettings((prev) => ({ ...prev, outputDir: path, sameFolderAsOriginal: false }))}
        onClose={() => setFolderPickerOpen(false)}
      />
    </div>
  );
};
