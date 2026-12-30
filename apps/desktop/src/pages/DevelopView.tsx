import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bandage,
  Camera,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  Columns2,
  Crop,
  Eye,
  History,
  Layers,
  MoveHorizontal,
  Palette,
  Pipette,
  Redo2,
  RefreshCw,
  Save,
  RotateCcw,
  Sparkles,
  SplitSquareHorizontal,
  Star,
  Undo2,
  Upload,
} from "lucide-react";
import {
  studioApi,
  type ColorReferenceCategory,
  type ColorReferenceItem,
} from "../api/client";
import { AiBatchMatchModal } from "../components/AiBatchMatchModal";
import { ColorGradingPanel } from "../components/ColorGradingPanel";
import { ColorReferenceLibraryModal } from "../components/ColorReferenceLibraryModal";
import {
  CropFloatingToolbar,
  CropFrameOverlay,
  fitBoxToAspect,
  type CropGuide,
  type CropRect,
} from "../components/CropOverlay";
import { Filmstrip } from "../components/Filmstrip";
import { FilmstripFilterBar } from "../components/FilmstripFilterBar";
import { ProfileBrowserModal } from "../components/ProfileBrowserModal";
import { FlarePinOverlay } from "../components/FlarePinOverlay";
import { Histogram } from "../components/Histogram";
import { LoupeInfoOverlay } from "../components/LoupeInfoOverlay";
import { MaskCanvasOverlay } from "../components/MaskCanvasOverlay";
import { MaskingPanel } from "../components/MaskingPanel";
import { PhotoContextMenu, type PhotoContextMenuState } from "../components/PhotoContextMenu";
import { ResizeHandle } from "../components/ResizeHandle";
import { loadStudioSession, saveStudioSessionPatch } from "../utils/sessionStorage";
import { getPhysicalKey, isEditableTarget } from "../utils/shortcuts";
import { getRecipeEditStatus } from "../utils/recipeBadges";
import { SpotHealOverlay } from "../components/SpotHealOverlay";
import { SpotHealPanel } from "../components/SpotHealPanel";
import { ToneCurveEditor, type ToneCurveChannel } from "../components/ToneCurveEditor";
import { computePortraitAutoTone } from "../engine/autoTone";
import {
  beginLiveBrushStroke,
  consumeLiveBrushDirtyRect,
  finishLiveBrushStroke,
  packMasksToRgba,
  paintLiveBrushSegment,
} from "../engine/maskRasterizer";
import { blendPresetSafely } from "../engine/presetBlend";
import {
  WebGLDevelopEngine,
  buildMonotoneSplineEvaluator,
  type DisplayOutputCapabilities,
} from "../engine/webglDevelop";
import {
  computeAutoWbFromCanvas,
  kelvinOffsetBetween,
  kelvinToTempSlider,
  offsetToDisplayKelvin,
  solveWbFromSrgbSample,
  tempSliderToKelvin,
} from "../engine/whiteBalance";
import { useZoomPan } from "../hooks/useZoomPan";
import {
  getWgpuInfo,
  isTauriRuntime,
  pushWgpuRecipe,
  recipeToWgpuParams,
  setWgpuView,
  setWgpuViewportRect,
  setWgpuVisible,
  type WgpuCapabilities,
} from "../services/nativeGpuBridge";
import { useHistoryStore } from "../stores/historyStore";
import { computeEffectiveWidths, useLayoutStore } from "../stores/layoutStore";
import { useStudioStore } from "../stores/studioStore";
import {
  defaultAiDenoise,
  defaultBackdropReplace,
  defaultBodyReshape,
  defaultCalibration,
  defaultColorTransfer,
  defaultEffects,
  defaultFaceReshape,
  defaultLensBlur,
  defaultLensTransform,
  defaultMakeup,
  defaultMaskAdjustments,
  defaultRawSettings,
  defaultRecipe,
  defaultRelighting,
  defaultSkyReplace,
  type AiDenoiseSettings,
  type BackdropReplaceSettings,
  type BodyReshapeSettings,
  type CalibrationSettings,
  type CameraProfileEntry,
  type LensBlurSettings,
  type MakeupSettings,
  type RelightingSettings,
  type SkyReplaceSettings,
  type ColorTransferSettings,
  type EditRecipe,
  type EffectsSettings,
  type FaceReshapeSettings,
  type HealSpot,
  type HSLChannels,
  type LensTransformSettings,
  type LocalMaskLayer,
  type PointColorSwatch,
  type PresetItem,
  type RawSettings,
  type SnapshotItem,
} from "../types/studio";

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  gradientClass?: string;
  trackGradient?: string;
  formatValue?: (val: number) => string;
  onChange: (val: number) => void;
  onCommit: (valOverride?: number) => void;
}

const SliderControl: React.FC<SliderProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue = 0,
  gradientClass,
  trackGradient,
  formatValue,
  onChange,
  onCommit,
}) => {
  const isModified = Math.abs(value - defaultValue) > 1e-4;
  const displayVal = formatValue
    ? formatValue(value)
    : step < 1
      ? value.toFixed(2)
      : String(Math.round(value));
  return (
    <div className="slider-row">
      <div
        className="slider-header"
        title="Double-click to reset"
        style={{ cursor: "pointer", userSelect: "none" }}
        onDoubleClick={() => {
          onChange(defaultValue);
          onCommit(defaultValue);
        }}
      >
        <span style={{ color: isModified ? "var(--text-0)" : undefined }}>{label}</span>
        <span style={{ color: isModified ? "var(--panel-accent, var(--accent))" : undefined, fontWeight: isModified ? 600 : 400 }}>
          {displayVal}
        </span>
      </div>
      <div className="slider-track-wrap">
        {min < 0 && max > 0 && <span className="slider-center-tick" />}
        <input
          type="range"
          className={gradientClass ? `lr-grad ${gradientClass}` : trackGradient ? "lr-grad" : undefined}
          style={trackGradient ? { background: trackGradient } : undefined}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          onMouseUp={() => onCommit()}
          onTouchEnd={() => onCommit()}
          onDoubleClick={() => {
            onChange(defaultValue);
            onCommit(defaultValue);
          }}
        />
      </div>
    </div>
  );
};

interface CollapsiblePanelProps {
  panelId?: string;
  title: string;
  accent?: "raw" | "color" | "ai" | "fx";
  defaultOpen?: boolean;
  modified?: boolean;
  rightSlot?: React.ReactNode;
  onReset?: () => void;
  children: React.ReactNode;
}

const CollapsiblePanel: React.FC<CollapsiblePanelProps> = ({
  panelId,
  title,
  accent,
  defaultOpen = true,
  modified = false,
  rightSlot,
  onReset,
  children,
}) => {
  const storageKey = panelId ?? title.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  const [open, setOpen] = useState<boolean>(() => {
    const saved = loadStudioSession().develop.panelOpenMap[storageKey];
    return typeof saved === "boolean" ? saved : defaultOpen;
  });
  const toggleOpen = () => {
    setOpen((prev) => {
      const next = !prev;
      saveStudioSessionPatch({ develop: { panelOpenMap: { [storageKey]: next } } });
      return next;
    });
  };
  return (
    <div className={`panel-section${modified ? " is-modified" : ""}`} data-accent={accent}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <button className="accordion-header" onClick={toggleOpen}>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              minWidth: 0,
              overflow: "hidden",
            }}
          >
            <span className="panel-accent-bar" aria-hidden="true" />
            {open ? <ChevronDown size={13} style={{ flexShrink: 0 }} /> : <ChevronRight size={13} style={{ flexShrink: 0 }} />}
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {title}
            </span>
            {modified && <span className="panel-modified-dot" title="Active adjustments in this panel" />}
          </span>
        </button>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 5, flexShrink: 0 }}>
          {onReset && (
            <button
              type="button"
              className="btn panel-reset-btn"
              style={{ padding: "2px 4px", fontSize: 10, color: "var(--text-2)", border: "none", background: "transparent" }}
              onClick={(e) => {
                e.stopPropagation();
                onReset();
              }}
              title={`Reset ${title} to defaults`}
            >
              <RotateCcw size={11} />
            </button>
          )}
          {rightSlot}
        </div>
      </div>
      {open && <div style={{ marginTop: 8 }}>{children}</div>}
    </div>
  );
};

const AiToggleSwitch: React.FC<{
  checked: boolean;
  onChange: (next: boolean) => void;
  title?: string;
}> = ({ checked, onChange, title }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    className={`ai-switch${checked ? " on" : ""}`}
    onClick={(e) => {
      e.stopPropagation();
      onChange(!checked);
    }}
    title={title}
  >
    <span className="ai-switch-knob" />
  </button>
);

const WB_PRESETS: Record<RawSettings["wbPreset"], { kelvin: number; tint: number } | null> = {
  as_shot: { kelvin: 0, tint: 0 },
  daylight: { kelvin: 5500, tint: 2 },
  cloudy: { kelvin: 6500, tint: 5 },
  shade: { kelvin: 7500, tint: 6 },
  tungsten: { kelvin: 3200, tint: -2 },
  fluorescent: { kelvin: 3800, tint: 20 },
  flash: { kelvin: 5500, tint: 4 },
  custom: null,
};

const RAW_EXT_RE = /\.(cr2|cr3|nef|arw|dng|raf|orf|rw2|pef)$/i;

const HSL_BANDS: { key: keyof HSLChannels; label: string; color: string; leftColor: string; rightColor: string }[] = [
  { key: "red", label: "Red", color: "#ef4444", leftColor: "#ec4899", rightColor: "#f97316" },
  { key: "orange", label: "Orange", color: "#f97316", leftColor: "#ef4444", rightColor: "#eab308" },
  { key: "yellow", label: "Yellow", color: "#eab308", leftColor: "#f97316", rightColor: "#22c55e" },
  { key: "green", label: "Green", color: "#22c55e", leftColor: "#eab308", rightColor: "#06b6d4" },
  { key: "aqua", label: "Aqua", color: "#06b6d4", leftColor: "#22c55e", rightColor: "#3b82f6" },
  { key: "blue", label: "Blue", color: "#3b82f6", leftColor: "#06b6d4", rightColor: "#a855f7" },
  { key: "purple", label: "Purple", color: "#a855f7", leftColor: "#3b82f6", rightColor: "#ec4899" },
  { key: "magenta", label: "Magenta", color: "#ec4899", leftColor: "#a855f7", rightColor: "#ef4444" },
];

function getHslTrackGradient(
  band: (typeof HSL_BANDS)[number],
  channel: "hue" | "saturation" | "luminance"
): string {
  if (channel === "hue") {
    return `linear-gradient(to right, ${band.leftColor}, ${band.color}, ${band.rightColor})`;
  }
  if (channel === "saturation") {
    return `linear-gradient(to right, #52525b, ${band.color})`;
  }
  return `linear-gradient(to right, #18181b, ${band.color}, #f4f4f5)`;
}

export const DevelopView: React.FC = () => {
  const {
    leftWidth,
    rightWidth,
    filmstripHeight,
    leftOpen,
    rightOpen,
    filmstripOpen,
    viewportWidth,
    setLeftWidth,
    setRightWidth,
    setFilmstripHeight,
    toggleLeft,
    toggleRight,
    toggleFilmstrip,
  } = useLayoutStore();
  const { effectiveLeft, effectiveRight } = computeEffectiveWidths(
    viewportWidth,
    leftWidth,
    rightWidth,
    leftOpen,
    rightOpen
  );

  const {
    items,
    presets,
    activeId,
    selectedIds,
    setActiveId,
    toggleSelectId,
    updateActiveRecipe,
    createVirtualCopy,
    syncSelectedFromActive,
    savePreset,
    importPresetFiles,
    deletePreset,
    copiedSettings,
    setCopyModalOpen,
    setSyncModalOpen,
    autoSyncEnabled,
    toggleAutoSync,
    pasteSettingsToSelection,
    pendingRefPhotoId,
    clearPendingRefPhotoId,
  } = useStudioStore();

  const activeItem = items.find((i) => i.id === activeId) ?? null;
  const isActiveRaw = Boolean(activeItem && RAW_EXT_RE.test(activeItem.fileName));
  const [cameraWb, setCameraWb] = useState<{ kelvin: number; tint: number } | null>(null);
  const effectiveRawWb = isActiveRaw ? (cameraWb ?? { kelvin: 5500, tint: 0 }) : null;
  const recipe: EditRecipe = activeItem?.recipe ?? defaultRecipe();
  const rawSettings: RawSettings = {
    ...defaultRawSettings(),
    ...(recipe.raw ?? {}),
    profile:
      !recipe.raw?.profile || recipe.raw.profile === "standard"
        ? "camera_match"
        : recipe.raw.profile,
  };
  const faceReshape: FaceReshapeSettings = recipe.faceReshape ?? defaultFaceReshape();
  const bodyReshape: BodyReshapeSettings = { ...defaultBodyReshape(), ...(recipe.bodyReshape ?? {}) };
  const backdropReplace: BackdropReplaceSettings = {
    ...defaultBackdropReplace(),
    ...(recipe.backdropReplace ?? {}),
  };
  const aiDenoise: AiDenoiseSettings = { ...defaultAiDenoise(), ...(recipe.aiDenoise ?? {}) };
  const lensBlur: LensBlurSettings = { ...defaultLensBlur(), ...(recipe.lensBlur ?? {}) };
  const makeup: MakeupSettings = { ...defaultMakeup(), ...(recipe.makeup ?? {}) };
  const relighting: RelightingSettings = { ...defaultRelighting(), ...(recipe.relighting ?? {}) };
  const skyReplace: SkyReplaceSettings = { ...defaultSkyReplace(), ...(recipe.skyReplace ?? {}) };
  const skyInputRef = useRef<HTMLInputElement | null>(null);
  const [aiMatchModalOpen, setAiMatchModalOpen] = useState(false);
  const [skyLibrary, setSkyLibrary] = useState<{ filename: string; name: string; path: string }[]>([]);
  const [colorReferences, setColorReferences] = useState<ColorReferenceItem[]>([]);
  const [refLibraryOpen, setRefLibraryOpen] = useState(false);
  const [savingCurrentRef, setSavingCurrentRef] = useState(false);
  const [skyModelInstalled, setSkyModelInstalled] = useState<boolean>(false);
  const [skyModelDownloading, setSkyModelDownloading] = useState<boolean>(false);
  const [lamaInstalled, setLamaInstalled] = useState<boolean>(false);
  const [lamaDownloading, setLamaDownloading] = useState<boolean>(false);
  const [modelDownloadErr, setModelDownloadErr] = useState<string | null>(null);

  useEffect(() => {
    studioApi
      .listSkies()
      .then((res) => setSkyLibrary(res.skies))
      .catch(() => {});
    studioApi
      .listColorReferences()
      .then((res) => setColorReferences(res.references))
      .catch(() => {});
    studioApi
      .listModels()
      .then((res) => {
        const m = res.models.find((x) => x.id === "skyseg_u2net");
        setSkyModelInstalled(Boolean(m?.installed));
        const lm = res.models.find((x) => x.id === "lama_inpaint");
        setLamaInstalled(Boolean(lm?.installed));
      })
      .catch(() => {});
  }, []);
  const [focusPickActive, setFocusPickActive] = useState(false);
  const [lightPickActive, setLightPickActive] = useState(false);
  const colorTransfer: ColorTransferSettings = recipe.colorTransfer ?? defaultColorTransfer();
  const effects: EffectsSettings = { ...defaultEffects(), ...(recipe.effects ?? {}) };
  const calibration: CalibrationSettings = { ...defaultCalibration(), ...(recipe.calibration ?? {}) };
  const lensTransform: LensTransformSettings = {
    ...defaultLensTransform(),
    ...(recipe.lensTransform ?? {}),
  };
  const pointColors: PointColorSwatch[] = recipe.pointColor ?? [];
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const backdropInputRef = useRef<HTMLInputElement | null>(null);
  const dcpInputRef = useRef<HTMLInputElement | null>(null);
  const [cameraProfiles, setCameraProfiles] = useState<CameraProfileEntry[]>([]);
  const [detectedBrand, setDetectedBrand] = useState<string | null>(null);
  const [showProfileBrowser, setShowProfileBrowser] = useState(false);
  const [hoveredProfileId, setHoveredProfileId] = useState<string | null>(null);
  const [cameraDefaultProfiles, setCameraDefaultProfiles] = useState<Record<string, string>>({});

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const beforeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<WebGLDevelopEngine | null>(null);
  const [histRev, setHistRev] = useState(0);
  const [compareMode, setCompareMode] = useState<"off" | "split" | "side-by-side" | "before">("off");
  const [holdBefore, setHoldBefore] = useState(false);
  const [split, setSplit] = useState(0.5);
  const splitDragRef = useRef(false);
  const effectiveCompare: "off" | "split" | "side-by-side" | "before" = holdBefore ? "before" : compareMode;
  const [is16BitActive, setIs16BitActive] = useState(false);
  const [displayCaps, setDisplayCaps] = useState<DisplayOutputCapabilities | null>(null);
  const [wgpuCaps, setWgpuCaps] = useState<WgpuCapabilities | null>(null);
  const [hdrFallbackReason, setHdrFallbackReason] = useState<string | null>(null);
  const [rawLoading, setRawLoading] = useState(false);
  const [rawDecodeRev, setRawDecodeRev] = useState(0);
  const [eyedropperActive, setEyedropperActive] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiPreviewUrl, setAiPreviewUrl] = useState<string | null>(null);
  const [aiBuffer16, setAiBuffer16] = useState<{
    width: number;
    height: number;
    data: Uint16Array;
    isLinear: boolean;
  } | null>(null);
  const [aiEngineLabel, setAiEngineLabel] = useState<string | null>(null);
  const [aiTelemetry, setAiTelemetry] = useState<{
    timingMs: number | null;
    cacheHits: number;
    stageTrace: string;
  } | null>(null);
  const [autoAi, setAutoAi] = useState(true);
  const [showMaskOverlay, setShowMaskOverlay] = useState(false);
  const aiAbortRef = useRef<AbortController | null>(null);
  const aiTimerRef = useRef<number | null>(null);
  const [presetName, setPresetName] = useState("");
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [hslTab, setHslTab] = useState<"hue" | "saturation" | "luminance" | "color">("hue");
  const [hslSelectedBand, setHslSelectedBand] = useState<keyof HSLChannels>("orange");
  const [contentSize, setContentSize] = useState({ width: 0, height: 0 });
  const sourceSizeRef = useRef({ width: 0, height: 0 });
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const beforePaneRef = useRef<HTMLDivElement | null>(null);

  // Interactive Crop & Straighten Overlay state (R key)
  const [cropMode, setCropMode] = useState(false);
  const [cropDraft, setCropDraft] = useState<CropRect | null>(null);
  const [cropGuide, setCropGuide] = useState<CropGuide>("thirds");
  const CROP_GUIDES: CropGuide[] = ["thirds", "golden", "diagonals", "center", "none"];

  // Local Masking & AI Selective Edit state (M key)
  const [maskMode, setMaskMode] = useState(false);
  const [activeMaskId, setActiveMaskId] = useState<string | null>(null);
  const [showMaskRedOverlay, setShowMaskRedOverlay] = useState(true);
  const [maskOverlayMode, setMaskOverlayMode] = useState<"red" | "bw">("red");
  const [brushRadius, setBrushRadius] = useState(0.055);
  const [brushFlow, setBrushFlow] = useState(1.0);
  const [brushDensity, setBrushDensity] = useState(1.0);
  const [brushAutoMask, setBrushAutoMask] = useState(false);
  const [brushAutoMaskSensitivity, setBrushAutoMaskSensitivity] = useState(55);
  const [maskColorPicking, setMaskColorPicking] = useState(false);
  const [maskBrushMode, setMaskBrushMode] = useState<"off" | "add" | "subtract">("off");
  const [aiMaskLoading, setAiMaskLoading] = useState<string | null>(null);
  const [aiMaskRev, setAiMaskRev] = useState(0);
  const aiMaskImagesRef = useRef<Record<string, HTMLImageElement>>({});
  const recipeMasks: LocalMaskLayer[] = recipe.masks ?? [];
  const activeMaskObj = recipeMasks.find((m) => m.id === activeMaskId) ?? null;

  type AiMaskKind =
    | "subject"
    | "background"
    | "sky"
    | "skin"
    | "face_skin"
    | "eyes"
    | "eyebrows"
    | "lips"
    | "teeth"
    | "hair"
    | "clothing"
    | "depth";

  const ALL_AI_MASK_KINDS: AiMaskKind[] = [
    "subject",
    "background",
    "sky",
    "skin",
    "face_skin",
    "eyes",
    "eyebrows",
    "lips",
    "teeth",
    "hair",
    "clothing",
    "depth",
  ];

  const maskTypeToAiKind = (type: LocalMaskLayer["type"]): AiMaskKind | null => {
    switch (type) {
      case "ai_subject": return "subject";
      case "ai_background": return "background";
      case "ai_sky": return "sky";
      case "ai_skin": return "skin";
      case "ai_face_skin": return "face_skin";
      case "ai_eyes": return "eyes";
      case "ai_eyebrows": return "eyebrows";
      case "ai_lips": return "lips";
      case "ai_teeth": return "teeth";
      case "ai_hair": return "hair";
      case "ai_clothing": return "clothing";
      case "ai_depth": return "depth";
      default: return null;
    }
  };

  const loadAiMaskKind = (photoId: string, kind: AiMaskKind, personIndex = -1) => {
    const pIdx = personIndex >= 0 ? personIndex : -1;
    const cacheKey = pIdx >= 0 ? `${photoId}:${kind}:p${pIdx}` : `${photoId}:${kind}`;
    if (aiMaskImagesRef.current[cacheKey]?.complete) return;
    setAiMaskLoading(kind);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = studioApi.aiMaskUrl(photoId, kind, pIdx);
    img.onload = () => {
      aiMaskImagesRef.current[cacheKey] = img;
      setAiMaskLoading((cur) => (cur === kind ? null : cur));
      setAiMaskRev((r) => r + 1);
    };
    img.onerror = () => {
      setAiMaskLoading((cur) => (cur === kind ? null : cur));
    };
  };

  const loadObjectMask = (
    photoId: string,
    maskId: string,
    box: { x: number; y: number; w: number; h: number }
  ) => {
    if (box.w <= 0.01 || box.h <= 0.01) return;
    const cacheKey = `${photoId}:object:${maskId}`;
    setAiMaskLoading("object");
    void studioApi
      .fetchObjectMask(photoId, box)
      .then((img) => {
        aiMaskImagesRef.current[cacheKey] = img;
        setAiMaskLoading((cur) => (cur === "object" ? null : cur));
        setAiMaskRev((r) => r + 1);
      })
      .catch(() => {
        setAiMaskLoading((cur) => (cur === "object" ? null : cur));
      });
  };

  const handleAddMask = (type: LocalMaskLayer["type"]) => {
    if (!activeItem) return;
    const latest = getLatestRecipe();
    const curMasks = latest.masks ?? [];
    if (curMasks.length >= 8) return;

    const labelMap: Record<LocalMaskLayer["type"], string> = {
      radial: "Radial",
      linear: "Linear",
      brush: "Brush",
      ai_subject: "AI Subject",
      ai_background: "AI Background",
      ai_sky: "AI Sky",
      ai_skin: "AI Skin",
      ai_face_skin: "AI Face Skin",
      ai_eyes: "AI Eyes",
      ai_eyebrows: "AI Eyebrows",
      ai_lips: "AI Lips",
      ai_teeth: "AI Teeth",
      ai_hair: "AI Hair",
      ai_clothing: "AI Clothing",
      ai_depth: "Depth Range",
      ai_object: "Object Select",
      color_range: "Color Range",
      luminance_range: "Luma Range",
    };
    const initRange =
      type === "color_range"
        ? {
            mode: "color" as const,
            lumaMin: 0,
            lumaMax: 1,
            lumaSmooth: 0.15,
            colorHue: 30,
            colorSat: 0.5,
            colorTolerance: 0.35,
            colorSmooth: 0.2,
          }
        : type === "luminance_range"
          ? {
              mode: "luminance" as const,
              lumaMin: 0.25,
              lumaMax: 1.0,
              lumaSmooth: 0.15,
              colorHue: 30,
              colorSat: 0.5,
              colorTolerance: 0.35,
              colorSmooth: 0.2,
            }
          : type === "ai_depth"
            ? {
                mode: "off" as const,
                lumaMin: 0.5,
                lumaMax: 1.0,
                lumaSmooth: 0.15,
                colorHue: 30,
                colorSat: 0.5,
                colorTolerance: 0.35,
                colorSmooth: 0.2,
              }
            : undefined;

    const isPersonMask =
      type === "ai_skin" ||
      type === "ai_face_skin" ||
      type === "ai_eyes" ||
      type === "ai_eyebrows" ||
      type === "ai_lips" ||
      type === "ai_teeth" ||
      type === "ai_hair" ||
      type === "ai_clothing" ||
      type === "ai_subject";
    const pIdx = isPersonMask && detectedPeopleCount > 1 ? selectedPersonIndex : -1;
    const pSuffix = pIdx >= 0 ? ` (P${pIdx + 1})` : "";

    const newMask: LocalMaskLayer = {
      id: `mask_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `${labelMap[type]}${pSuffix} ${curMasks.length + 1}`,
      type,
      enabled: true,
      invert: false,
      opacity: 1.0,
      feather: type === "radial" ? 0.55 : type === "brush" ? 0.45 : 0.08,
      edgeShift: 0,
      personIndex: pIdx,
      radial: { cx: 0.5, cy: 0.45, rx: 0.25, ry: 0.3, angleDeg: 0 },
      linear: { x0: 0.5, y0: 0.12, x1: 0.5, y1: 0.68 },
      objectBox: { x: 0, y: 0, w: 0, h: 0 },
      strokes: [],
      ...(initRange ? { rangeMask: initRange } : {}),
      adjustments: defaultMaskAdjustments(),
    };

    const aiKind = maskTypeToAiKind(type);
    if (aiKind) loadAiMaskKind(activeItem.id, aiKind, pIdx);

    setMaskMode(true);
    setCropMode(false);
    setEyedropperActive(false);
    setActiveMaskId(newMask.id);
    setMaskBrushMode(type === "brush" ? "add" : "off");
    setMaskColorPicking(type === "color_range");
    setShowMaskRedOverlay(true);
    void updateActiveRecipe(
      { ...latest, masks: [...curMasks, newMask] },
      true,
      `Add ${newMask.name}`
    );
  };

  const handleUpdateMask = (next: LocalMaskLayer, commit: boolean) => {
    const latest = getLatestRecipe();
    const curMasks = latest.masks ?? [];
    const updated = curMasks.map((m) => (m.id === next.id ? next : m));
    void updateActiveRecipe(
      { ...latest, masks: updated },
      commit,
      commit ? `Mask: ${next.name}` : undefined
    );
  };

  const handleDeleteMask = (id: string) => {
    const latest = getLatestRecipe();
    const curMasks = latest.masks ?? [];
    const removed = curMasks.find((m) => m.id === id);
    const updated = curMasks.filter((m) => m.id !== id);
    if (activeMaskId === id) {
      setActiveMaskId(updated[0]?.id ?? null);
    }
    void updateActiveRecipe(
      { ...latest, masks: updated },
      true,
      removed ? `Delete ${removed.name}` : "Delete Mask"
    );
  };

  // Spot Healing & Clone Brush state (Q key)
  const [healMode, setHealMode] = useState(false);
  const [selectedSpotId, setSelectedSpotId] = useState<string | null>(null);
  const [showHealPins, setShowHealPins] = useState(true);
  const [healToolMode, setHealToolMode] = useState<"heal" | "clone" | "erase">("heal");
  const [healRadius, setHealRadius] = useState(0.018);
  const [detectedPeopleCount, setDetectedPeopleCount] = useState(0);
  const [selectedPersonIndex, setSelectedPersonIndex] = useState(-1);
  const [healFeather, setHealFeather] = useState(0.45);
  const [healOpacity, setHealOpacity] = useState(1.0);
  const [showFlarePin, setShowFlarePin] = useState(true);
  const _initDevSession = useMemo(() => loadStudioSession().develop, []);
  const [devTab, setDevTab] = useState<"all" | "color" | "ai" | "fx">(_initDevSession.devTab);
  const [histogramCollapsed, setHistogramCollapsed] = useState<boolean>(_initDevSession.histogramCollapsed);
  const rightBodyRef = useRef<HTMLDivElement | null>(null);
  const [rightBodyScrolled, setRightBodyScrolled] = useState(false);
  const infoOverlayMode = useLayoutStore((s) => s.infoOverlayMode);
  const cycleInfoOverlay = useLayoutStore((s) => s.cycleInfoOverlay);
  const [clipShadow, setClipShadow] = useState(false);
  const [clipHighlight, setClipHighlight] = useState(false);
  const [pcPickerActive, setPcPickerActive] = useState(false);
  const [curveChannel, setCurveChannel] = useState<ToneCurveChannel>("luma");
  const [curveTatActive, setCurveTatActive] = useState(false);
  const [curveTatHoverVal, setCurveTatHoverVal] = useState<number | null>(null);
  const [activePcIdx, setActivePcIdx] = useState(0);
  const [pcVisualize, setPcVisualize] = useState(false);
  const [snapshots, setSnapshots] = useState<SnapshotItem[]>([]);
  const [snapName, setSnapName] = useState("");
  const [hoveredSnap, setHoveredSnap] = useState<SnapshotItem | null>(null);
  const [refCompareMode, setRefCompareMode] = useState(_initDevSession.refCompareMode);
  const [refPhotoId, setRefPhotoId] = useState<string | null>(_initDevSession.refPhotoId);
  const [refLayout, setRefLayout] = useState<"lr" | "tb">(_initDevSession.refLayout);
  const [refSyncZoom, setRefSyncZoom] = useState(_initDevSession.refSyncZoom);
  const [refExternal, setRefExternal] = useState<{
    file?: File;
    url: string;
    name: string;
    referencePath?: string;
  } | null>(null);
  const [refLoadedUrl, setRefLoadedUrl] = useState<string | null>(null);
  const [refLoading, setRefLoading] = useState(false);
  const [refMatching, setRefMatching] = useState(false);
  const [refZoom, setRefZoom] = useState(1.0);
  const [refPan, setRefPan] = useState({ x: 0, y: 0 });
  const [refDragging, setRefDragging] = useState(false);
  const [refDropActive, setRefDropActive] = useState(false);
  const refDragRef = useRef<{ active: boolean; sx: number; sy: number; ox: number; oy: number }>({
    active: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
  });
  const refFileInputRef = useRef<HTMLInputElement | null>(null);

  // Reset independent Ref zoom/pan when changing Reference photo
  useEffect(() => {
    setRefZoom(1.0);
    setRefPan({ x: 0, y: 0 });
  }, [refPhotoId, refExternal?.url]);
  const [ctxMenu, setCtxMenu] = useState<(PhotoContextMenuState & { surface: "develop" | "filmstrip" }) | null>(null);

  // Persist Develop inspector tab, Histogram collapse & Pro Reference View state across refreshes/reopens
  useEffect(() => {
    saveStudioSessionPatch({
      develop: { devTab, refCompareMode, refPhotoId, refLayout, refSyncZoom, histogramCollapsed },
    });
  }, [devTab, refCompareMode, refPhotoId, refLayout, refSyncZoom, histogramCollapsed]);

  // Apply right-click "Set as Reference Photo" trigger from Library or Filmstrip
  useEffect(() => {
    if (!pendingRefPhotoId) return;
    setRefExternal(null);
    setRefPhotoId(pendingRefPhotoId);
    setRefCompareMode(true);
    clearPendingRefPhotoId();
  }, [pendingRefPhotoId, clearPendingRefPhotoId]);

  // Validate restored refPhotoId once catalog items load
  useEffect(() => {
    if (!refCompareMode || refExternal || items.length === 0) return;
    if (refPhotoId && items.some((it) => it.id === refPhotoId)) return;
    const fallback = items.find((it) => it.id !== activeId) ?? items[0] ?? null;
    if (fallback) {
      setRefPhotoId(fallback.id);
    } else {
      setRefCompareMode(false);
    }
  }, [items, activeId, refCompareMode, refPhotoId, refExternal]);
  const studioSettings = useStudioStore((s) => s.studioSettings);
  const previewMaxEdge = studioSettings.rawPreviewMaxEdge || 2048;
  const precacheRadius = studioSettings.precacheRadius ?? 2;
  const autoRawCaptureSharpening = studioSettings.autoRawCaptureSharpening ?? true;
  const displayColorSpace = studioSettings.displayColorSpace ?? "auto";
  const displayBitDepth = studioSettings.displayBitDepth ?? "auto";
  const hdZoomLoadedRef = useRef<string | null>(null);
  const [hdZoomStatus, setHdZoomStatus] = useState<"idle" | "loading" | "ready">("idle");
  const [loadedFitKey, setLoadedFitKey] = useState<string | null>(null);

  useEffect(() => {
    engineRef.current?.setAutoRawCaptureSharpening(autoRawCaptureSharpening);
    if (engineRef.current) {
      const caps = engineRef.current.configureDisplayOutput(displayColorSpace, displayBitDepth);
      setDisplayCaps(caps);
    }
    if (canvasRef.current && canvasRef.current.width > 0) {
      renderViewport(getLatestRecipe());
    }
  }, [autoRawCaptureSharpening, displayColorSpace, displayBitDepth]);
  const [lensProfiles, setLensProfiles] = useState<
    { id: string; make: string; name: string; source: string }[]
  >([]);
  const [detectedLens, setDetectedLens] = useState<string | null>(null);
  const [autoLensMatchId, setAutoLensMatchId] = useState<string | null>(null);
  const [resolvedLensName, setResolvedLensName] = useState<string | null>(null);
  const [resolvedLensOptical, setResolvedLensOptical] = useState<{
    source: string;
    k1: number;
    k2: number;
    v1: number;
  } | null>(null);
  const [lensMakeFilter, setLensMakeFilter] = useState<string>("all");
  const [lensSearch, setLensSearch] = useState<string>("");
  const [syncingLensfun, setSyncingLensfun] = useState(false);
  const lcpInputRef = useRef<HTMLInputElement | null>(null);
  const [hoveredPreset, setHoveredPreset] = useState<PresetItem | null>(null);
  const [appliedPreset, setAppliedPreset] = useState<{
    preset: PresetItem;
    baseRecipe: EditRecipe;
    amount: number;
  } | null>(null);
  const [openPresetGroups, setOpenPresetGroups] = useState<Record<string, boolean>>({
    Favorites: true,
    "Retro 70s–80s": true,
    "90s & Y2K CCD": true,
    "Wedding & Bridal": true,
    "Portrait & Skin Glow": true,
    "Cafe & Travel": false,
    "Moody & Fashion": false,
    Fujifilm: false,
    Kodak: false,
    Cinema: false,
    "Street & Classic": false,
    "Asian Mood": false,
    "B&W": false,
    User: true,
  });
  const [presetQuery, setPresetQuery] = useState("");
  const [presetNotice, setPresetNotice] = useState<string | null>(null);
  const xmpFileInputRef = useRef<HTMLInputElement | null>(null);
  const lutFileInputRef = useRef<HTMLInputElement | null>(null);
  const [lutLibrary, setLutLibrary] = useState<
    { id: string; name: string; filename: string; path: string; size: number }[]
  >([]);
  const [hoveredLutPath, setHoveredLutPath] = useState<string | null>(null);
  const [lutNotice, setLutNotice] = useState<string | null>(null);
  const lutCacheRef = useRef<
    Map<
      string,
      {
        size: number;
        data: Uint8Array;
        domainMin: [number, number, number];
        domainMax: [number, number, number];
      }
    >
  >(new Map());

  useEffect(() => {
    studioApi
      .listLuts()
      .then((res) => setLutLibrary(res.luts))
      .catch(() => {});
  }, []);
  const [favoritePresetIds, setFavoritePresetIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem("amezi_favorite_presets");
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const toggleFavoritePreset = (id: string) => {
    setFavoritePresetIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem("amezi_favorite_presets", JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };
  const recipeHealSpots: HealSpot[] = recipe.healSpots ?? [];

  useEffect(() => {
    setHoveredPreset(null);
    setAppliedPreset(null);
    setHoveredSnap(null);
    setPcPickerActive(false);
    setPcVisualize(false);
    if (!activeItem) {
      setSnapshots([]);
      return;
    }
    studioApi
      .listSnapshots(activeItem.id)
      .then((res) => setSnapshots(res.snapshots))
      .catch(() => setSnapshots([]));
    studioApi
      .listLensProfiles(activeItem.id)
      .then((res) => {
        setLensProfiles(res.profiles);
        setDetectedLens(res.detectedLens);
        setAutoLensMatchId(res.autoMatchId);
      })
      .catch(() => {});
    // Auto-pick a sensible default reference photo (previous item in filmstrip) if none pinned
    if (!refPhotoId || refPhotoId === activeItem.id) {
      const idx = items.findIndex((i) => i.id === activeItem.id);
      const cand = idx > 0 ? items[idx - 1] : items[idx + 1] ?? null;
      setRefPhotoId(cand?.id ?? null);
    }
  }, [activeItem?.id]);

  const isCurvePtsModified = (pts?: [number, number][]) =>
    Boolean(
      pts &&
        (pts.length !== 2 ||
          Math.abs(pts[0][0]) > 1e-3 ||
          Math.abs(pts[0][1]) > 1e-3 ||
          Math.abs(pts[1][0] - 1) > 1e-3 ||
          Math.abs(pts[1][1] - 1) > 1e-3)
    );
  const toneCurveModified =
    isCurvePtsModified(recipe.toneCurve.luma) ||
    isCurvePtsModified(recipe.toneCurve.rgb) ||
    isCurvePtsModified(recipe.toneCurve.r) ||
    isCurvePtsModified(recipe.toneCurve.g) ||
    isCurvePtsModified(recipe.toneCurve.b);
  const calibrationModified = Object.values(calibration).some((v) => Math.abs(Number(v)) > 1e-4);
  const colorModified =
    Object.values(recipe.basic).some((v) => Math.abs(Number(v)) > 1e-4) ||
    toneCurveModified ||
    JSON.stringify(recipe.hsl) !== JSON.stringify(defaultRecipe().hsl) ||
    JSON.stringify(recipe.colorGrading) !== JSON.stringify(defaultRecipe().colorGrading) ||
    calibrationModified;
  const aiModified =
    recipe.retouch.enabled ||
    Boolean(faceReshape.enabled) ||
    Boolean(bodyReshape.enabled) ||
    Boolean(backdropReplace.enabled) ||
    Boolean(aiDenoise.enabled) ||
    Boolean(lensBlur.enabled) ||
    Boolean(makeup.enabled) ||
    Boolean(relighting.enabled) ||
    Boolean(skyReplace.enabled) ||
    Boolean(colorTransfer.enabled);
  const fxModified =
    Math.abs(effects.vignetteAmount) > 1e-4 ||
    effects.grainAmount > 1e-4 ||
    effects.glowAmount > 1e-4 ||
    effects.halationAmount > 1e-4 ||
    effects.flareAmount > 1e-4 ||
    recipe.detail.sharpening > 0 ||
    recipe.detail.noiseReduction > 0 ||
    (recipe.detail.colorNoiseReduction ?? 0) > 0;
  const showColor = devTab === "all" || devTab === "color";
  const showAi = devTab === "all" || devTab === "ai";
  const showFx = devTab === "all" || devTab === "fx";

  const applyHealSpotsUpdate = (nextSpots: HealSpot[], commit: boolean, label?: string) => {
    const latest = getLatestRecipe();
    const nextRec: EditRecipe = { ...latest, healSpots: nextSpots };
    void updateActiveRecipe(nextRec, commit, label);
    if (commit) {
      const stillHasAi =
        nextRec.retouch.enabled ||
        Boolean(nextRec.faceReshape?.enabled) ||
        Boolean(nextRec.bodyReshape?.enabled) ||
        Boolean(nextRec.backdropReplace?.enabled) ||
        Boolean(nextRec.aiDenoise?.enabled) ||
        Boolean(nextRec.lensBlur?.enabled) ||
        Boolean(nextRec.makeup?.enabled) ||
        Boolean(nextRec.relighting?.enabled) ||
        Boolean(nextRec.skyReplace?.enabled) ||
        Boolean(nextRec.colorTransfer?.enabled) ||
        nextSpots.length > 0;
      if (stillHasAi) {
        void runAiRetouchPreview(nextRec);
      } else {
        setAiBuffer16(null);
        setAiPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
      }
    }
  };

  const handleAddHealSpot = (spot: HealSpot) => {
    const latest = getLatestRecipe();
    const nextSpots = [...(latest.healSpots ?? []), spot];
    setSelectedSpotId(spot.id);
    applyHealSpotsUpdate(
      nextSpots,
      true,
      spot.mode === "erase" ? "AI Magic Eraser" : spot.mode === "heal" ? "Spot Heal" : "Clone Spot"
    );
  };

  const handleUpdateHealSpot = (spot: HealSpot, commit: boolean) => {
    const latest = getLatestRecipe();
    const nextSpots = (latest.healSpots ?? []).map((s) => (s.id === spot.id ? spot : s));
    applyHealSpotsUpdate(nextSpots, commit, commit ? "Adjust Heal Spot" : undefined);
  };

  const handleDeleteSelectedSpot = () => {
    if (!selectedSpotId) return;
    const latest = getLatestRecipe();
    const nextSpots = (latest.healSpots ?? []).filter((s) => s.id !== selectedSpotId);
    setSelectedSpotId(nextSpots[nextSpots.length - 1]?.id ?? null);
    applyHealSpotsUpdate(nextSpots, true, "Delete Heal Spot");
  };

  // Per-photo Undo / Redo History Store
  const historyByPhoto = useHistoryStore((s) => s.byPhoto);
  const initPhotoHistory = useHistoryStore((s) => s.initPhoto);
  const undoHistory = useHistoryStore((s) => s.undo);
  const redoHistory = useHistoryStore((s) => s.redo);
  const jumpHistory = useHistoryStore((s) => s.jumpTo);
  const activeHistory = activeItem ? historyByPhoto[activeItem.id] : undefined;
  const canUndo = Boolean(activeHistory && activeHistory.index > 0);
  const canRedo = Boolean(activeHistory && activeHistory.index < activeHistory.entries.length - 1);

  useEffect(() => {
    if (activeItem) {
      initPhotoHistory(activeItem.id, activeItem.recipe);
    }
  }, [activeItem?.id, initPhotoHistory]);

  const handleUndo = () => {
    if (!activeItem) return;
    const prev = undoHistory(activeItem.id);
    if (prev) {
      void updateActiveRecipe(prev, true, false);
      scheduleAutoAi(prev);
    }
  };

  const handleRedo = () => {
    if (!activeItem) return;
    const next = redoHistory(activeItem.id);
    if (next) {
      void updateActiveRecipe(next, true, false);
      scheduleAutoAi(next);
    }
  };

  const enterCropMode = () => {
    if (!activeItem) return;
    setEyedropperActive(false);
    setCompareMode("off");
    setCropDraft({
      x: recipe.crop.x ?? 0,
      y: recipe.crop.y ?? 0,
      w: recipe.crop.w ?? 1,
      h: recipe.crop.h ?? 1,
      angleDeg: recipe.crop.angleDeg ?? 0,
      rotate90: recipe.crop.rotate90 ?? 0,
      flipH: recipe.crop.flipH ?? false,
      flipV: recipe.crop.flipV ?? false,
      aspectRatio: recipe.crop.aspectRatio ?? "original",
    });
    setCropMode(true);
    zoomPan.resetToFit();
  };

  const confirmCropMode = () => {
    if (cropDraft) {
      const latest = getLatestRecipe();
      void updateActiveRecipe({ ...latest, crop: cropDraft }, true, "Crop & Transform");
    }
    setCropMode(false);
    setCropDraft(null);
    zoomPan.resetToFit();
  };

  const cancelCropMode = () => {
    setCropMode(false);
    setCropDraft(null);
    zoomPan.resetToFit();
  };

  const resetCropDraft = () => {
    setCropDraft({
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      angleDeg: 0,
      rotate90: 0,
      flipH: false,
      flipV: false,
      aspectRatio: "original",
    });
  };

  const zoomPan = useZoomPan({
    minScale: 0.1,
    maxScale: 8.0,
    contentWidth: contentSize.width,
    contentHeight: contentSize.height,
    disabled: !activeItem,
  });

  // Phase 149/150: Native Rust wgpu bridge (active ONLY inside Tauri v2; zero impact on Electron)
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let alive = true;
    getWgpuInfo().then((info) => {
      if (alive && info) setWgpuCaps(info);
    });
    void setWgpuVisible(true);
    const el = zoomPan.containerRef.current;
    const syncRect = () => {
      if (!el) return;
      const r = el.getBoundingClientRect();
      void setWgpuViewportRect(r.left, r.top, r.width, r.height, window.devicePixelRatio || 1);
    };
    syncRect();
    const ro = typeof ResizeObserver !== "undefined" && el ? new ResizeObserver(syncRect) : null;
    if (ro && el) ro.observe(el);
    window.addEventListener("resize", syncRect);
    return () => {
      alive = false;
      ro?.disconnect();
      window.removeEventListener("resize", syncRect);
      void setWgpuVisible(false);
    };
  }, [zoomPan.containerRef]);

  useEffect(() => {
    if (!wgpuCaps) return;
    void pushWgpuRecipe(
      recipeToWgpuParams(recipe, {
        isLinear: is16BitActive,
        outputIsP3: displayCaps?.activeSpace === "display-p3",
        outputIs10bit: displayCaps?.activeBitDepth === 10,
      })
    );
  }, [wgpuCaps, recipe, is16BitActive, displayCaps]);

  useEffect(() => {
    if (!wgpuCaps) return;
    const z = zoomPan.zoom === "fit" ? 1 : Number(zoomPan.zoom) || 1;
    void setWgpuView(z, zoomPan.pan.x / 1000, zoomPan.pan.y / 1000);
  }, [wgpuCaps, zoomPan.zoom, zoomPan.pan.x, zoomPan.pan.y]);

  // Non-passive wheel listener so cursor-anchored zoom & trackpad pinch never trigger browser zoom
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const target = e.target as Node | null;
      const inBeforePane =
        effectiveCompare === "side-by-side" &&
        beforePaneRef.current &&
        target &&
        beforePaneRef.current.contains(target);
      const anchorRect = inBeforePane
        ? beforePaneRef.current!.getBoundingClientRect()
        : zoomPan.containerRef.current?.getBoundingClientRect();
      zoomPan.handleWheel(e, anchorRect);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [effectiveCompare, zoomPan.handleWheel, zoomPan.containerRef]);

  // Phase 56: Lightroom Classic Develop shortcuts (100% EN + TH layout via e.code)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(document.activeElement)) return;

      const k = getPhysicalKey(e);
      const ctrl = e.ctrlKey || e.metaKey;

      // Ctrl/Cmd Shortcuts (Undo/Redo, Auto Tone, Reset All, Zoom Fit/100%)
      if (ctrl && !e.altKey) {
        if (k === "z") {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if (k === "y") {
          e.preventDefault();
          handleRedo();
          return;
        }
        if (k === "u" && !e.shiftKey) {
          e.preventDefault();
          handleAutoTone();
          return;
        }
        if (k === "r" && e.shiftKey) {
          e.preventDefault();
          handleResetAll();
          return;
        }
        if (k === "0" && !e.shiftKey) {
          e.preventDefault();
          zoomPan.resetToFit();
          return;
        }
        if (k === "1" && !e.shiftKey) {
          e.preventDefault();
          zoomPan.zoomToAtPoint(1.0);
          return;
        }
        return;
      }

      if (e.altKey) return;

      // Interactive Crop shortcuts
      if (k === "r") {
        e.preventDefault();
        if (cropMode) confirmCropMode();
        else enterCropMode();
        return;
      }
      if (cropMode) {
        if (k === "enter") {
          e.preventDefault();
          confirmCropMode();
          return;
        }
        if (k === "escape") {
          e.preventDefault();
          cancelCropMode();
          return;
        }
        if (k === "o") {
          e.preventDefault();
          setCropGuide((g) => CROP_GUIDES[(CROP_GUIDES.indexOf(g) + 1) % CROP_GUIDES.length]);
          return;
        }
        if (k === "x" && cropDraft) {
          e.preventDefault();
          const sw = sourceSizeRef.current.width || 1;
          const sh = sourceSizeRef.current.height || 1;
          const postRotAspect = (cropDraft.rotate90 ?? 0) % 2 === 1 ? sh / sw : sw / sh;
          const curPixAspect = (cropDraft.w * postRotAspect) / Math.max(1e-4, cropDraft.h);
          const fitted = fitBoxToAspect(
            1 / Math.max(1e-4, curPixAspect),
            postRotAspect,
            cropDraft.x + cropDraft.w / 2,
            cropDraft.y + cropDraft.h / 2,
            1,
            1
          );
          setCropDraft({ ...cropDraft, ...fitted });
          return;
        }
      }

      // Spot Healing shortcuts (Q toggle, H pins, Delete/Backspace remove pin, [ / ] size)
      if (k === "q") {
        e.preventDefault();
        setHealMode((v) => {
          const next = !v;
          if (next) {
            setCropMode(false);
            setMaskMode(false);
            setEyedropperActive(false);
          }
          return next;
        });
        return;
      }
      if (healMode && !cropMode) {
        if (k === "h") {
          e.preventDefault();
          setShowHealPins((s) => !s);
          return;
        }
        if ((k === "delete" || k === "backspace") && selectedSpotId) {
          e.preventDefault();
          handleDeleteSelectedSpot();
          return;
        }
        if (k === "[") {
          e.preventDefault();
          if (e.shiftKey) {
            setHealFeather((f) => Math.max(0, Number((f - 0.08).toFixed(2))));
          } else {
            setHealRadius((r) => Math.max(0.004, Number((r - 0.004).toFixed(4))));
          }
          return;
        }
        if (k === "]") {
          e.preventDefault();
          if (e.shiftKey) {
            setHealFeather((f) => Math.min(1, Number((f + 0.08).toFixed(2))));
          } else {
            setHealRadius((r) => Math.min(0.12, Number((r + 0.004).toFixed(4))));
          }
          return;
        }
      }

      // Local Masking shortcuts (M toggle, O overlay, [ / ] size, Shift+[/] feather)
      if (k === "m") {
        e.preventDefault();
        setMaskMode((v) => {
          const next = !v;
          if (next) {
            setCropMode(false);
            setHealMode(false);
            setEyedropperActive(false);
          }
          return next;
        });
        return;
      }
      if (maskMode && !cropMode) {
        if (k === "o") {
          e.preventDefault();
          setShowMaskRedOverlay((s) => !s);
          return;
        }
        if (k === "[") {
          e.preventDefault();
          if (e.shiftKey && activeMaskObj) {
            handleUpdateMask({ ...activeMaskObj, feather: Math.max(0, Number((activeMaskObj.feather - 0.08).toFixed(2))) }, true);
          } else {
            setBrushRadius((r) => Math.max(0.01, Number((r - 0.01).toFixed(3))));
          }
          return;
        }
        if (k === "]") {
          e.preventDefault();
          if (e.shiftKey && activeMaskObj) {
            handleUpdateMask({ ...activeMaskObj, feather: Math.min(1, Number((activeMaskObj.feather + 0.08).toFixed(2))) }, true);
          } else {
            setBrushRadius((r) => Math.min(0.25, Number((r + 0.01).toFixed(3))));
          }
          return;
        }
      }

      if (k === "g") {
        useStudioStore.getState().setMode("library");
        return;
      }
      if (k === "i") {
        e.preventDefault();
        cycleInfoOverlay();
        return;
      }
      if (k === "j") {
        e.preventDefault();
        const nextOn = !(clipShadow || clipHighlight);
        setClipShadow(nextOn);
        setClipHighlight(nextOn);
        return;
      }
      if (k === "c" && !e.shiftKey) {
        e.preventDefault();
        setRefCompareMode((v) => {
          const next = !v;
          if (next) setCompareMode("off");
          return next;
        });
        return;
      }
      if (k === "\\") {
        setCompareMode((m) => (m === "before" ? "off" : "before"));
        return;
      }
      if (k === "y") {
        setCompareMode((m) => (m === "side-by-side" ? "off" : "side-by-side"));
        return;
      }
      if (k === "space" && !e.repeat) {
        if (document.activeElement instanceof HTMLButtonElement) {
          document.activeElement.blur();
        }
        e.preventDefault();
        setHoldBefore(true);
        return;
      }
      if (k === "z") {
        if (zoomPan.zoom === "fit") zoomPan.zoomToAtPoint(1.0);
        else zoomPan.resetToFit();
        return;
      }
      if (k === "=") {
        e.preventDefault();
        zoomPan.zoomIn();
        return;
      }
      if (k === "-") {
        e.preventDefault();
        zoomPan.zoomOut();
        return;
      }
      if (k === "escape") {
        setEyedropperActive(false);
        setPcPickerActive(false);
        setCurveTatActive(false);
        setCurveTatHoverVal(null);
        setFocusPickActive(false);
        setLightPickActive(false);
        setMaskColorPicking(false);
        setMaskMode(false);
        setHealMode(false);
        return;
      }
      if (k === "w") {
        setEyedropperActive((a) => !a);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && k === "l") {
        e.preventDefault();
        useStudioStore.getState().resetFilters();
        return;
      }
      if (k === "arrowright" && items.length > 0) {
        e.preventDefault();
        useStudioStore.getState().stepSelection(1, e.shiftKey);
        return;
      }
      if (k === "arrowleft" && items.length > 0) {
        e.preventDefault();
        useStudioStore.getState().stepSelection(-1, e.shiftKey);
        return;
      }

      // Lightroom Classic Universal Culling in Develop (0-5 stars, 6-9 color labels, P/X/U flags)
      // Applies to ALL selected photos when multiple photos are selected on Filmstrip!
      if (activeId && !e.shiftKey) {
        const st = useStudioStore.getState();
        const targetIds = st.selectedIds.length > 0 ? st.selectedIds : [activeId];
        if (k >= "0" && k <= "5") {
          void st.batchUpdateCulling(targetIds, { rating: Number(k) });
        } else if (k === "6") {
          void st.batchUpdateCulling(targetIds, { colorLabel: activeItem?.colorLabel === "red" ? "none" : "red" });
        } else if (k === "7") {
          void st.batchUpdateCulling(targetIds, { colorLabel: activeItem?.colorLabel === "yellow" ? "none" : "yellow" });
        } else if (k === "8") {
          void st.batchUpdateCulling(targetIds, { colorLabel: activeItem?.colorLabel === "green" ? "none" : "green" });
        } else if (k === "9") {
          void st.batchUpdateCulling(targetIds, { colorLabel: activeItem?.colorLabel === "blue" ? "none" : "blue" });
        } else if (k === "p") {
          void st.batchUpdateCulling(targetIds, { pickFlag: "pick" });
        } else if (k === "x") {
          void st.batchUpdateCulling(targetIds, { pickFlag: "reject" });
        } else if (k === "u") {
          void st.batchUpdateCulling(targetIds, { pickFlag: "unflagged" });
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        setHoldBefore(false);
      }
    };
    const onBlur = () => setHoldBefore(false);

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    items,
    activeId,
    setActiveId,
    cropMode,
    cropDraft,
    zoomPan.zoom,
    zoomPan.zoomToAtPoint,
    zoomPan.resetToFit,
    zoomPan.zoomIn,
    zoomPan.zoomOut,
  ]);

  // Live Tethering WS Auto-Jump is now managed globally in App.tsx (Phase 44)

  const histTimerRef = useRef<number | null>(null);
  const thumbCaptureTimerRef = useRef<number | null>(null);
  const thumbCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hadMasksRef = useRef<boolean>(false);

  // Reset AI preview, pickers, crop overlay & zoom when switching image; auto-load AI if saved on photo
  useEffect(() => {
    zoomPan.resetToFit();
    setEyedropperActive(false);
    setFocusPickActive(false);
    setLightPickActive(false);
    setCropMode(false);
    setCropDraft(null);
    if (aiTimerRef.current !== null) {
      window.clearTimeout(aiTimerRef.current);
      aiTimerRef.current = null;
    }
    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
    }
    setAiBuffer16(null);
    setAiPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });

    if (activeId) {
      const cur = useStudioStore.getState().items.find((i) => i.id === activeId);
      if (cur && hasAnyAiEnabled(cur.recipe)) {
        aiTimerRef.current = window.setTimeout(() => {
          void runAiRetouchPreview(cur.recipe);
        }, 250);
      }
    }
  }, [activeId, zoomPan.resetToFit]);

  // Fetch available Camera Profiles (Camera Match, Brand Profiles, Adobe .dcp) for active photo
  useEffect(() => {
    if (!activeItem) return;
    let cancelled = false;
    studioApi
      .listCameraProfiles(activeItem.id, activeItem.cameraModel)
      .then((res) => {
        if (!cancelled) {
          setCameraProfiles(res.profiles);
          setDetectedBrand(res.detectedBrand);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeItem?.id]);

  const renderViewport = (
    rec: EditRecipe,
    mode: "off" | "split" | "side-by-side" | "before" = effectiveCompare,
    sp: number = split,
    editingCrop: boolean = cropMode,
    draftCrop: CropRect | null = cropDraft,
    fastInteractive = false
  ) => {
    const engine = engineRef.current;
    const glCanvas = canvasRef.current;
    const sw = sourceSizeRef.current.width;
    const sh = sourceSizeRef.current.height;
    if (!engine || !glCanvas || sw === 0 || sh === 0) return;

    const effectiveRec: EditRecipe =
      editingCrop && draftCrop ? { ...rec, crop: draftCrop } : rec;
    const c = effectiveRec.crop;
    const rot90 = ((c.rotate90 ?? 0) % 4 + 4) % 4;
    const postW = rot90 % 2 === 1 ? sh : sw;
    const postH = rot90 % 2 === 1 ? sw : sh;
    const targetW = editingCrop ? postW : Math.max(1, Math.round(postW * Math.max(0.05, c.w)));
    const targetH = editingCrop ? postH : Math.max(1, Math.round(postH * Math.max(0.05, c.h)));

    if (glCanvas.width !== targetW || glCanvas.height !== targetH) {
      glCanvas.width = targetW;
      glCanvas.height = targetH;
      setContentSize({ width: targetW, height: targetH });
    }

    engine.setPhotoIso(activeItem?.iso);
    const srcAspect = sw / Math.max(1, sh);
    if (mode === "side-by-side" && !editingCrop) {
      engine.render(effectiveRec, "before", sp, false, srcAspect);
      const bCanvas = beforeCanvasRef.current;
      if (bCanvas) {
        if (bCanvas.width !== glCanvas.width || bCanvas.height !== glCanvas.height) {
          bCanvas.width = glCanvas.width;
          bCanvas.height = glCanvas.height;
        }
        const bCtx = bCanvas.getContext("2d");
        if (bCtx) bCtx.drawImage(glCanvas, 0, 0);
      }
      engine.render(effectiveRec, "off", sp, false, srcAspect, fastInteractive);
    } else {
      const bCanvas = beforeCanvasRef.current;
      if (bCanvas && (bCanvas.width > 1 || bCanvas.height > 1)) {
        bCanvas.width = 1;
        bCanvas.height = 1;
      }
      engine.render(
        effectiveRec,
        editingCrop || mode === "side-by-side" ? "off" : mode,
        sp,
        editingCrop,
        srcAspect,
        fastInteractive
      );
    }
    if (fastInteractive) return;
    // Debounce Histogram/Vectorscope state bump so rapid photo switches never trigger 6x React re-renders
    if (histTimerRef.current !== null) {
      window.clearTimeout(histTimerRef.current);
    }
    histTimerRef.current = window.setTimeout(() => {
      histTimerRef.current = null;
      setHistRev((r) => r + 1);
    }, 80);

    // Live WYSIWYG Filmstrip & Library Thumbnail Capture:
    // After Develop settles (not hovering a preset/snapshot, not comparing before/after, not cropping),
    // snapshot the WebGL2 canvas into a compact 240px JPEG so Filmstrip & Library match Develop 1:1!
    const curId = activeItem?.id;
    if (curId && mode === "off" && !editingCrop && !hoveredPreset && !hoveredSnap) {
      const editStatus = getRecipeEditStatus(effectiveRec);
      if (thumbCaptureTimerRef.current !== null) {
        window.clearTimeout(thumbCaptureTimerRef.current);
      }
      thumbCaptureTimerRef.current = window.setTimeout(() => {
        thumbCaptureTimerRef.current = null;
        const srcCanvas = canvasRef.current;
        if (!srcCanvas || srcCanvas.width < 16 || srcCanvas.height < 16) return;
        if (useStudioStore.getState().activeId !== curId) return;
        if (!editStatus.anyEdited) return;
        try {
          if (!thumbCanvasRef.current) {
            thumbCanvasRef.current = document.createElement("canvas");
          }
          const tc = thumbCanvasRef.current;
          const maxDim = 240;
          const scale = Math.min(1, maxDim / Math.max(srcCanvas.width, srcCanvas.height));
          tc.width = Math.max(1, Math.round(srcCanvas.width * scale));
          tc.height = Math.max(1, Math.round(srcCanvas.height * scale));
          const ctx = tc.getContext("2d");
          if (!ctx) return;
          ctx.drawImage(srcCanvas, 0, 0, tc.width, tc.height);
          const dataUrl = tc.toDataURL("image/jpeg", 0.82);
          useStudioStore.getState().setEditedThumb(curId, dataUrl);
          tc.toBlob(
            (blob) => {
              if (blob && blob.size > 0) {
                void studioApi.uploadEditedThumb(curId, blob).catch(() => {});
              }
            },
            "image/jpeg",
            0.82
          );
        } catch {
          // ignore transient WebGL readback errors
        }
      }, 240);
    }
  };

  // Phase 75: Dispose WebGL2 textures, FBOs & context immediately when leaving DevelopView
  useEffect(() => {
    return () => {
      if (engineRef.current) {
        engineRef.current.dispose();
        engineRef.current = null;
      }
      if (canvasRef.current) {
        canvasRef.current.width = 1;
        canvasRef.current.height = 1;
      }
      if (beforeCanvasRef.current) {
        beforeCanvasRef.current.width = 1;
        beforeCanvasRef.current.height = 1;
      }
    };
  }, []);

  // Effect A: Load TRUE UNTOUCHED original image (16-bit Linear RAW or 8-bit JPG/PNG) into origTexture
  useEffect(() => {
    if (!activeItem || !canvasRef.current) return;
    if (!engineRef.current) {
      engineRef.current = new WebGLDevelopEngine(canvasRef.current);
    }

    let cancelled = false;
    // Stage progression guard: 0 = instant thumb, 1 = 2048px proxy8, 2 = 16-bit Linear RAW
    let loadedStage = -1;
    const controller = new AbortController();
    let rawFetchTimer: number | null = null;

    const applyDecodedImg = (img: HTMLImageElement, stage: 0 | 1) => {
      if (cancelled || !canvasRef.current || !engineRef.current) return;
      if (stage <= loadedStage) return;
      loadedStage = stage;
      sourceSizeRef.current = { width: img.naturalWidth, height: img.naturalHeight };
      canvasRef.current.width = img.naturalWidth;
      canvasRef.current.height = img.naturalHeight;
      setContentSize({ width: img.naturalWidth, height: img.naturalHeight });
      engineRef.current.uploadImage(img, true);
      setIs16BitActive(false);
      renderViewport(getLatestRecipe());
    };

    const loadOrigImg = (src: string, stage: 0 | 1 = 1) => {
      // 0ms Synchronous RAM Hit: if already decoded in JS LRU cache, upload on the exact same frame!
      const cached = studioApi.getCachedImage(src);
      if (cached) {
        applyDecodedImg(cached, stage);
        return true;
      }
      studioApi
        .loadCachedImage(src)
        .then((img) => applyDecodedImg(img, stage))
        .catch(() => {});
      return false;
    };

    const loadProgressiveProxy = () => {
      const hitProxy = loadOrigImg(studioApi.proxyUrl(activeItem.id), 1);
      // Cold jump-select: paint already-cached 320px Filmstrip thumbnail immediately (0-2ms)
      // so the previous photo NEVER stays frozen on canvas while proxy8 downloads!
      if (!hitProxy) {
        loadOrigImg(studioApi.thumbUrl(activeItem.id), 0);
      }
    };

    const isRaw = RAW_EXT_RE.test(activeItem.fileName);
    if (!isRaw) {
      setCameraWb(null);
      setRawLoading(false);
      setHdrFallbackReason(null);
      engineRef.current.setBeforeCameraMatchLut(null);
      loadProgressiveProxy();
      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    // Apply cached Camera Match LUT synchronously if already in RAM (0ms, zero double-render!)
    // Otherwise clear previous photo's LUT immediately so Photo A's curve never overexposes Photo B!
    const cachedCamMatch = studioApi.getCachedProfileParams(activeItem.id, "camera_match");
    if (cachedCamMatch) {
      engineRef.current.setBeforeCameraMatchLut(cachedCamMatch.lut256 ?? null);
      if (rawSettings.profile === "camera_match") {
        engineRef.current.setProfileParams(cachedCamMatch);
      }
    } else {
      engineRef.current.setBeforeCameraMatchLut(null);
      if (rawSettings.profile === "camera_match") {
        engineRef.current.setProfileParams(null);
      }
      studioApi
        .fetchProfileParams(activeItem.id, "camera_match", controller.signal)
        .then((params) => {
          if (cancelled || !engineRef.current) return;
          engineRef.current.setBeforeCameraMatchLut(params.lut256 ?? null);
          if (rawSettings.profile === "camera_match") {
            engineRef.current.setProfileParams(params);
          }
          if (canvasRef.current && canvasRef.current.width > 0) {
            renderViewport(getLatestRecipe());
          }
        })
        .catch(() => {
          if (!cancelled && engineRef.current) {
            engineRef.current.setBeforeCameraMatchLut(null);
          }
        });
    }

    // Phase 31 & 34: Instant 0ms RAM Hit OR Progressive 2-Stage RAW Display with AbortController
    hdZoomLoadedRef.current = null;
    setHdZoomStatus("idle");
    const fitKey = `${activeItem.id}:${rawDecodeRev}`;
    const targetEdge = previewMaxEdge || 2048;

    const apply16BitResult = (res: {
      width: number;
      height: number;
      data: Uint16Array;
      isLinear: boolean;
      channels: 3 | 4;
      cameraWbKelvin: number | null;
      cameraWbTint: number | null;
    }) => {
      if (cancelled || !canvasRef.current || !engineRef.current) return;
      loadedStage = 2;
      setCameraWb(
        res.cameraWbKelvin !== null
          ? { kelvin: res.cameraWbKelvin, tint: res.cameraWbTint ?? 0 }
          : null
      );
      sourceSizeRef.current = { width: res.width, height: res.height };
      canvasRef.current.width = res.width;
      canvasRef.current.height = res.height;
      setContentSize({ width: res.width, height: res.height });
      engineRef.current.setAutoRawCaptureSharpening(autoRawCaptureSharpening);
      const caps = engineRef.current.configureDisplayOutput(displayColorSpace, displayBitDepth);
      setDisplayCaps(caps);
      engineRef.current.uploadFloat16Buffer(res.data, res.width, res.height, res.isLinear, true, res.channels);
      setIs16BitActive(true);
      setHdrFallbackReason(null);
      setLoadedFitKey(fitKey);
      setRawLoading(false);
      renderViewport(getLatestRecipe());
    };

    const cached16 =
      rawDecodeRev === 0
        ? studioApi.getCachedProxy16(
            activeItem.id,
            targetEdge,
            rawSettings.profile,
            rawSettings.profileAmount ?? 1.0
          )
        : null;

    if (cached16) {
      // 0ms Synchronous RAM Hit: render 16-bit RAW on the exact same frame!
      apply16BitResult(cached16);
      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    // Not in JS RAM yet: show instant thumbnail (0ms) + 8-bit proxy immediately so jump-select follows your fingers,
    // then debounce the heavy 16-bit RAW transfer by 55ms (aborted instantly if user keeps flicking!)
    setCameraWb(null);
    setLoadedFitKey(null);
    sourceSizeRef.current = { width: 0, height: 0 };
    loadProgressiveProxy();
    setRawLoading(true);

    rawFetchTimer = window.setTimeout(() => {
      if (cancelled) return;
      studioApi
        .fetchProxy16(
          activeItem.id,
          targetEdge,
          rawSettings.profile,
          rawSettings.profileAmount ?? 1.0,
          controller.signal
        )
        .then(apply16BitResult)
        .catch((err) => {
          if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
          const msg = err instanceof Error ? err.message : String(err);
          console.warn("[AMEZI 16-bit HDR fallback]", msg);
          setHdrFallbackReason(msg);
          loadOrigImg(studioApi.proxyUrl(activeItem.id), 1);
        })
        .finally(() => {
          if (!cancelled) setRawLoading(false);
        });
    }, 55);

    return () => {
      cancelled = true;
      if (rawFetchTimer !== null) window.clearTimeout(rawFetchTimer);
      controller.abort();
    };
  }, [activeItem?.id, rawDecodeRev, previewMaxEdge]);

  const expectedFitKey = activeItem ? `${activeItem.id}:${rawDecodeRev}` : null;
  const wants1to1 = zoomPan.zoom !== "fit" && zoomPan.effectiveScale >= 0.75;

  // Phase 144: Predictive Adjacent N+1 Float16 Preload — 350ms after current photo settles at Fit,
  // silently fetch next photo's 2048px RGB16F buffer into client LRU so stepping forward is instant (~15ms)!
  useEffect(() => {
    if (!activeItem || !is16BitActive || loadedFitKey !== expectedFitKey || wants1to1) return;
    if (precacheRadius <= 0 || items.length < 2) return;
    const curIdx = items.findIndex((it) => it.id === activeItem.id);
    if (curIdx < 0 || curIdx + 1 >= items.length) return;
    const nextItem = items[curIdx + 1];
    if (!nextItem || nextItem.id === activeItem.id) return;
    const targetEdge = previewMaxEdge || 2048;
    const nextRaw = nextItem.recipe?.raw ?? defaultRecipe().raw!;
    if (studioApi.hasCachedProxy16(nextItem.id, targetEdge, nextRaw.profile, nextRaw.profileAmount ?? 1.0)) {
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      studioApi
        .fetchProxy16(nextItem.id, targetEdge, nextRaw.profile, nextRaw.profileAmount ?? 1.0, ctrl.signal)
        .catch(() => {
          // Best-effort silent background preload
        });
    }, 350);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [activeItem?.id, items, is16BitActive, loadedFitKey, expectedFitKey, wants1to1, precacheRadius, previewMaxEdge]);

  // Phase 67 + 130: Silent Backend Idle 1:1 Pre-Warm — 400ms after Fit preview of the CURRENT photo settles,
  // warm _FULL16_RAM_CACHE (4096px) on backend (zero HTTP bytes / zero VRAM until user actually zooms in!)

  useEffect(() => {
    if (!activeItem || !is16BitActive || aiBuffer16 || loadedFitKey !== expectedFitKey) return;
    const origLong = Math.max(activeItem.width || 0, activeItem.height || 0);
    const curLong = Math.max(sourceSizeRef.current.width, sourceSizeRef.current.height);
    const gpuCap = engineRef.current?.getMaxTextureSize() ?? 4096;
    const target1to1 = Math.min(origLong > 0 ? origLong : 4096, gpuCap, 4096);
    if (curLong >= target1to1 - 32 || target1to1 <= 2600) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const rawSettings = getLatestRecipe().raw ?? defaultRecipe().raw!;
      void studioApi
        .warm1to1(
          activeItem.id,
          target1to1,
          rawSettings.profile,
          rawSettings.profileAmount ?? 1.0,
          controller.signal
        )
        .catch(() => {
          /* aborted or ignored */
        });
    }, 400);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeItem?.id, activeItem?.width, activeItem?.height, is16BitActive, aiBuffer16, loadedFitKey, expectedFitKey]);

  // Phase 64 + 67 + 130: Classic Full-Canvas 4096px WebGL2 1:1 Progressive Zoom —
  // Upgrades the main WebGL2 <canvas> directly to 4096px 16-bit Linear RAW (zero 2D overlay,
  // zero readPixels, 100% of Sharpening/Clarity/Denoise/Glow/Split/Masking run natively at 60fps!).
  useEffect(() => {
    if (!activeItem || !is16BitActive || aiBuffer16 || loadedFitKey !== expectedFitKey) return;
    if (!wants1to1) return;
    const curLong = Math.max(sourceSizeRef.current.width, sourceSizeRef.current.height);
    const origLong = Math.max(activeItem.width || 0, activeItem.height || 0);
    const gpuCap = engineRef.current?.getMaxTextureSize() ?? 4096;
    const target1to1 = Math.min(origLong > 0 ? origLong : 4096, gpuCap, 4096);
    if (curLong >= target1to1 - 32) {
      if (hdZoomStatus !== "ready") setHdZoomStatus("ready");
      return;
    }
    const zoomKey = `${activeItem.id}:${rawDecodeRev}:${target1to1}`;
    if (hdZoomLoadedRef.current === zoomKey) return;

    let cancelled = false;
    let completed = false;
    const controller = new AbortController();

    hdZoomLoadedRef.current = zoomKey;
    setHdZoomStatus("loading");
    const rawSettings = getLatestRecipe().raw ?? defaultRecipe().raw!;
    studioApi
      .fetchProxy16(
        activeItem.id,
        target1to1,
        rawSettings.profile,
        rawSettings.profileAmount ?? 1.0,
        controller.signal
      )
      .then(({ width, height, data, isLinear, channels }) => {
        if (cancelled || !canvasRef.current || !engineRef.current) return;
        completed = true;
        sourceSizeRef.current = { width, height };
        canvasRef.current.width = width;
        canvasRef.current.height = height;
        setContentSize({ width, height });
        engineRef.current.setAutoRawCaptureSharpening(autoRawCaptureSharpening);
        engineRef.current.uploadFloat16Buffer(data, width, height, isLinear, true, channels);
        renderViewport(getLatestRecipe());
        setHdZoomStatus("ready");
      })
      .catch(() => {
        if (!cancelled) {
          hdZoomLoadedRef.current = null;
          setHdZoomStatus("idle");
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
      if (!completed && hdZoomLoadedRef.current === zoomKey) {
        hdZoomLoadedRef.current = null;
        setHdZoomStatus("idle");
      }
    };
  }, [
    activeItem?.id,
    activeItem?.width,
    activeItem?.height,
    wants1to1,
    is16BitActive,
    aiBuffer16,
    loadedFitKey,
    expectedFitKey,
    rawDecodeRev,
    autoRawCaptureSharpening,
  ]);

  // Phase 105 + 130: Instant 0ms VRAM Release when zooming back out from 4096px 1:1 HD to Fit —
  // Steps the main WebGL2 <canvas> cleanly back down to the RAM-cached 2048px Fit buffer (~80% VRAM freed).
  useEffect(() => {
    if (zoomPan.zoom !== "fit" || !activeItem || !is16BitActive || aiBuffer16) return;
    const targetEdge = previewMaxEdge || 2048;
    const curLong = Math.max(sourceSizeRef.current.width, sourceSizeRef.current.height);
    if (curLong <= targetEdge + 64) return;
    const raw = getLatestRecipe().raw ?? defaultRecipe().raw!;
    const cachedFit = studioApi.getCachedProxy16(
      activeItem.id,
      targetEdge,
      raw.profile,
      raw.profileAmount ?? 1.0
    );
    if (!cachedFit || !canvasRef.current || !engineRef.current) return;
    sourceSizeRef.current = { width: cachedFit.width, height: cachedFit.height };
    canvasRef.current.width = cachedFit.width;
    canvasRef.current.height = cachedFit.height;
    setContentSize({ width: cachedFit.width, height: cachedFit.height });
    engineRef.current.uploadFloat16Buffer(
      cachedFit.data,
      cachedFit.width,
      cachedFit.height,
      cachedFit.isLinear,
      true,
      cachedFit.channels
    );
    renderViewport(getLatestRecipe());
    hdZoomLoadedRef.current = null;
    setHdZoomStatus("idle");
  }, [zoomPan.zoom, activeItem?.id, is16BitActive, aiBuffer16, previewMaxEdge]);

  // Phase 134: Auto 1:1 4096px Upgrade & Fit Step-Down for active Heal / AI Retouch buffer (aiBuffer16)
  // Ensures zooming into 1:1 AFTER healing upgrades cleanly to 4096px, and zooming back to Fit frees VRAM!
  useEffect(() => {
    if (!activeItem || !aiBuffer16 || !is16BitActive || aiLoading) return;
    const curLong = Math.max(aiBuffer16.width, aiBuffer16.height);
    const fitEdge = previewMaxEdge || 2048;
    if (wants1to1) {
      const target1to1 = resolveAiEdge(true);
      if (curLong < target1to1 - 64 && target1to1 > fitEdge + 64) {
        void runAiRetouchPreview(getLatestRecipe(), undefined, target1to1);
      }
    } else if (zoomPan.zoom === "fit" && curLong > fitEdge + 64) {
      void runAiRetouchPreview(getLatestRecipe(), undefined, fitEdge);
    }
  }, [wants1to1, zoomPan.zoom, activeItem?.id, aiBuffer16?.width, aiBuffer16?.height]);

  // Phase 31 + Phase 105: Abortable Sequential ±2 Filmstrip Pre-Cache (never clogs HTTP sockets!)
  useEffect(() => {
    if (!activeItem || items.length < 2 || precacheRadius <= 0) return;
    const idx = items.findIndex((it) => it.id === activeItem.id);
    if (idx < 0) return;
    const offsets = precacheRadius === 1 ? [1, -1] : [1, -1, 2, -2];
    const targetEdge = previewMaxEdge || 2048;
    const controller = new AbortController();
    let cancelled = false;

    const timer = window.setTimeout(() => {
      // 1. Warm lightweight 8-bit proxy JPEGs first for instant finger-tracking flicking
      for (const offset of offsets) {
        const neighbor = items[idx + offset];
        if (neighbor) studioApi.prefetchImage(studioApi.proxyUrl(neighbor.id));
      }
      // 2. Warm heavy 16-bit RAW buffers + profile params SEQUENTIALLY (1 at a time, abortable!)
      void (async () => {
        for (const offset of offsets) {
          if (cancelled || controller.signal.aborted) break;
          const neighbor = items[idx + offset];
          if (!neighbor || !RAW_EXT_RE.test(neighbor.fileName)) continue;
          const nRaw = neighbor.recipe?.raw;
          const prof = !nRaw?.profile || nRaw.profile === "standard" ? "camera_match" : nRaw.profile;
          await studioApi.prefetchProxy16(
            neighbor.id,
            targetEdge,
            prof,
            nRaw?.profileAmount ?? 1.0,
            controller.signal
          );
          if (cancelled || controller.signal.aborted) break;
          await studioApi.fetchProfileParams(neighbor.id, prof, controller.signal).catch(() => {});
        }
      })();
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeItem?.id, items, previewMaxEdge, precacheRadius]);

  // Effect B: Overlay AI-processed texture onto active texture while keeping origTexture 100% untouched!
  useEffect(() => {
    if (!activeItem || !canvasRef.current || !engineRef.current) return;
    let cancelled = false;

    if (aiBuffer16) {
      sourceSizeRef.current = { width: aiBuffer16.width, height: aiBuffer16.height };
      canvasRef.current.width = aiBuffer16.width;
      canvasRef.current.height = aiBuffer16.height;
      setContentSize({ width: aiBuffer16.width, height: aiBuffer16.height });
      engineRef.current.uploadFloat16Buffer(
        aiBuffer16.data,
        aiBuffer16.width,
        aiBuffer16.height,
        aiBuffer16.isLinear,
        false
      );
      setIs16BitActive(true);
      setHdrFallbackReason(null);
      const fitCap = previewMaxEdge || 2048;
      setHdZoomStatus(Math.max(aiBuffer16.width, aiBuffer16.height) > fitCap + 64 ? "ready" : "idle");
      renderViewport(getLatestRecipe());
      return () => {
        cancelled = true;
      };
    }

    if (aiPreviewUrl) {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = aiPreviewUrl;
      img.onload = () => {
        if (cancelled || !canvasRef.current || !engineRef.current) return;
        canvasRef.current.width = img.naturalWidth;
        canvasRef.current.height = img.naturalHeight;
        setContentSize({ width: img.naturalWidth, height: img.naturalHeight });
        engineRef.current.uploadImage(img, false);
        setIs16BitActive(false);
        renderViewport(getLatestRecipe());
      };
      return () => {
        cancelled = true;
      };
    }

    // AI cleared -> switch seamlessly back to untouched origTexture
    engineRef.current.clearAiTexture();
    setIs16BitActive(RAW_EXT_RE.test(activeItem.fileName) && engineRef.current.is16Bit);
    if (canvasRef.current.width > 0) {
      renderViewport(getLatestRecipe());
    }
    return () => {
      cancelled = true;
    };
  }, [aiBuffer16, aiPreviewUrl]);

  // Load per-camera default profile map when Profile Browser opens
  useEffect(() => {
    if (!showProfileBrowser) return;
    studioApi
      .getSystemSettings()
      .then((res) => {
        setCameraDefaultProfiles(res.settings.cameraDefaultProfiles ?? {});
      })
      .catch(() => {});
  }, [showProfileBrowser]);

  // Fetch unified Camera Profile parameters (256x3 Camera Match LUT / Brand Matrix / 17^3 .dcp & .icc LUT)
  // so WebGL2 Develop Preview matches Python Batch Export 100% WYSIWYG — including 60fps Hover-to-Preview!
  useEffect(() => {
    if (!activeItem) return;
    const effectiveProfile = hoveredProfileId ?? rawSettings.profile;
    // Synchronous RAM hit (zero flicker / zero network wait)
    const cached = studioApi.getCachedProfileParams(activeItem.id, effectiveProfile);
    if (cached && engineRef.current) {
      engineRef.current.setProfileParams(cached);
      if (canvasRef.current && canvasRef.current.width > 0) {
        renderViewport(getLatestRecipe());
      }
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    studioApi
      .fetchProfileParams(activeItem.id, effectiveProfile, controller.signal)
      .then((params) => {
        if (cancelled || !engineRef.current) return;
        engineRef.current.setProfileParams(params);
        if (canvasRef.current && canvasRef.current.width > 0) {
          renderViewport(getLatestRecipe());
        }
      })
      .catch(() => {
        if (!cancelled && engineRef.current) {
          engineRef.current.setProfileParams(null);
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeItem?.id, rawSettings.profile, hoveredProfileId, rawDecodeRev]);

  // Phase 87: Auto-detect multiple people when Masking panel opens on a photo
  useEffect(() => {
    setSelectedPersonIndex(-1);
    if (!activeItem?.id || !maskMode) {
      setDetectedPeopleCount(0);
      return;
    }
    let cancelled = false;
    void studioApi
      .getDetectedPeople(activeItem.id)
      .then((res) => {
        if (!cancelled) setDetectedPeopleCount(res.count ?? 0);
      })
      .catch(() => {
        if (!cancelled) setDetectedPeopleCount(0);
      });
    return () => {
      cancelled = true;
    };
  }, [activeItem?.id, maskMode]);

  // Re-rasterize & pack up to 8 Local Masks into WebGL2 TEXTURE5 + TEXTURE6 ONLY when mask geometry/strokes/AI mattes change
  const maskGeoSignature = JSON.stringify(
    recipeMasks.slice(0, 8).map((m) => ({
      id: m.id,
      type: m.type,
      enabled: m.enabled,
      invert: m.invert,
      opacity: m.opacity,
      feather: m.feather,
      edgeShift: m.edgeShift ?? 0,
      personIndex: m.personIndex ?? -1,
      radial: m.radial,
      linear: m.linear,
      objectBox: m.objectBox,
      depthRange: m.type === "ai_depth" ? m.rangeMask : undefined,
      strokes: m.strokes,
    }))
  );

  useEffect(() => {
    if (!activeItem || !engineRef.current) return;
    // Fast skip: if neither previous nor current photo has any local masks, avoid allocating/uploading empty RGBA mask textures!
    if (recipeMasks.length === 0) {
      engineRef.current.clearMaskTextures();
      if (!hadMasksRef.current) {
        return;
      }
    }
    hadMasksRef.current = recipeMasks.length > 0;
    // Ensure any AI / Object mask layers on this photo have their cached grayscale matte loaded
    for (const m of recipeMasks.slice(0, 8)) {
      const k = maskTypeToAiKind(m.type);
      if (k) loadAiMaskKind(activeItem.id, k, m.personIndex ?? -1);
      else if (
        m.type === "ai_object" &&
        m.objectBox &&
        m.objectBox.w > 0.01 &&
        m.objectBox.h > 0.01 &&
        !aiMaskImagesRef.current[`${activeItem.id}:object:${m.id}`]
      ) {
        loadObjectMask(activeItem.id, m.id, m.objectBox);
      }
    }
    const aiMap: Record<string, HTMLImageElement> = {};
    for (const kind of ALL_AI_MASK_KINDS) {
      const img = aiMaskImagesRef.current[`${activeItem.id}:${kind}`];
      if (img) aiMap[kind] = img;
    }
    for (const m of recipeMasks.slice(0, 8)) {
      const k = maskTypeToAiKind(m.type);
      const pIdx = typeof m.personIndex === "number" && m.personIndex >= 0 ? m.personIndex : -1;
      if (k && pIdx >= 0) {
        const pImg = aiMaskImagesRef.current[`${activeItem.id}:${k}:p${pIdx}`];
        if (pImg) aiMap[`${k}:p${pIdx}`] = pImg;
      }
      if (m.type === "ai_object") {
        const img = aiMaskImagesRef.current[`${activeItem.id}:object:${m.id}`];
        if (img) aiMap[`object:${m.id}`] = img;
      }
    }
    const maskImgW = canvasRef.current?.width || activeItem.width || 1024;
    const maskImgH = canvasRef.current?.height || activeItem.height || 1024;
    const { pack0, pack1, width, height } = packMasksToRgba(
      recipeMasks,
      aiMap,
      maskImgW,
      maskImgH,
      canvasRef.current
    );
    engineRef.current.uploadMaskPacks(pack0, pack1, width, height);
    if (canvasRef.current && canvasRef.current.width > 0) {
      renderViewport(getLatestRecipe(), effectiveCompare, split, cropMode, cropDraft);
    }
  }, [activeItem?.id, maskGeoSignature, aiMaskRev]);

  // Phase 70: 60-120fps Live Incremental Brush Painting (0 React re-renders during drag, 1 texSubImage2D per VSync)
  const liveBrushRafRef = useRef<number | null>(null);

  const flushLiveBrushFrame = () => {
    liveBrushRafRef.current = null;
    const engine = engineRef.current;
    if (!engine) return;
    const dirty = consumeLiveBrushDirtyRect();
    if (dirty) {
      engine.uploadMaskSubRect(dirty.packIndex, dirty.x, dirty.y, dirty.w, dirty.h, dirty.subRgba);
    }
    if (canvasRef.current && canvasRef.current.width > 0) {
      renderViewport(getLatestRecipe(), effectiveCompare, split, cropMode, cropDraft, true);
    }
  };

  const handleLiveBrushStart = (
    strokeConfig: Omit<import("../types/studio").LocalMaskBrushStroke, "points">,
    initialPts: [number, number][]
  ) => {
    if (!activeItem || !engineRef.current || !activeMaskObj) return;
    const latestRec = getLatestRecipe();
    const masks = latestRec.masks ?? [];
    const idx = masks.findIndex((m) => m.id === activeMaskObj.id);
    if (idx < 0) return;

    const aiMap: Record<string, HTMLImageElement> = {};
    for (const kind of ALL_AI_MASK_KINDS) {
      const img = aiMaskImagesRef.current[`${activeItem.id}:${kind}`];
      if (img) aiMap[kind] = img;
    }
    for (const m of masks.slice(0, 8)) {
      if (m.type === "ai_object") {
        const img = aiMaskImagesRef.current[`${activeItem.id}:object:${m.id}`];
        if (img) aiMap[`object:${m.id}`] = img;
      }
    }
    const maskImgW = canvasRef.current?.width || activeItem.width || 1024;
    const maskImgH = canvasRef.current?.height || activeItem.height || 1024;

    const init = beginLiveBrushStroke(
      masks,
      idx,
      aiMap,
      maskImgW,
      maskImgH,
      canvasRef.current,
      strokeConfig,
      initialPts
    );
    if (!init) return;
    engineRef.current.setMaskOverlayIndex(idx);
    engineRef.current.uploadMaskPacks(init.pack0, init.pack1, init.width, init.height);
    // Clear initial dirty rect since full pack was just uploaded
    consumeLiveBrushDirtyRect();
    if (canvasRef.current && canvasRef.current.width > 0) {
      renderViewport(latestRec, effectiveCompare, split, cropMode, cropDraft, true);
    }
  };

  const handleLiveBrushSegment = (
    prevPt: [number, number],
    curPt: [number, number],
    flowScale = 1.0
  ) => {
    const updated = paintLiveBrushSegment(prevPt[0], prevPt[1], curPt[0], curPt[1], flowScale);
    if (updated && liveBrushRafRef.current === null) {
      liveBrushRafRef.current = window.requestAnimationFrame(flushLiveBrushFrame);
    }
  };

  const handleLiveBrushEnd = (completedStroke: import("../types/studio").LocalMaskBrushStroke) => {
    if (liveBrushRafRef.current !== null) {
      window.cancelAnimationFrame(liveBrushRafRef.current);
      liveBrushRafRef.current = null;
    }
    const engine = engineRef.current;
    const dirty = consumeLiveBrushDirtyRect();
    if (dirty && engine) {
      engine.uploadMaskSubRect(dirty.packIndex, dirty.x, dirty.y, dirty.w, dirty.h, dirty.subRgba);
    }
    const latestRec = getLatestRecipe();
    const masks = latestRec.masks ?? [];
    const target = masks.find((m) => m.id === activeMaskObj?.id);
    if (!target) {
      finishLiveBrushStroke();
      return;
    }
    const nextLayer = { ...target, strokes: [...target.strokes, completedStroke] };
    // Pre-populate WeakMap layerCache so React effect after commit hits cache in 0ms!
    finishLiveBrushStroke(nextLayer);
    handleUpdateMask(nextLayer, true);
    // Immediately restore full-quality Optical / Sharpening render on mouseup
    if (canvasRef.current && canvasRef.current.width > 0) {
      const nextRec: EditRecipe = {
        ...latestRec,
        masks: masks.map((m) => (m.id === nextLayer.id ? nextLayer : m)),
      };
      renderViewport(nextRec, effectiveCompare, split, cropMode, cropDraft, false);
    }
  };

  // Update Ruby Red / B&W Matte mask overlay index & mode in WebGL2
  useEffect(() => {
    if (!engineRef.current) return;
    const idx =
      maskMode && showMaskRedOverlay && activeMaskId
        ? recipeMasks.slice(0, 8).findIndex((m) => m.id === activeMaskId)
        : -1;
    engineRef.current.setMaskOverlayIndex(idx);
    engineRef.current.setMaskOverlayMode(maskOverlayMode);
    if (canvasRef.current && canvasRef.current.width > 0) {
      renderViewport(getLatestRecipe(), effectiveCompare, split, cropMode, cropDraft);
    }
  }, [maskMode, showMaskRedOverlay, maskOverlayMode, activeMaskId, recipeMasks.length]);

  // Upload active or hovered 3D .cube LUT to WebGL2 hardware sampler3D (TEXTURE7) with LRU cache
  const effectiveLutPath = hoveredLutPath ?? recipe.lut.path ?? null;
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!effectiveLutPath) {
      engine.uploadLut3D(0, null);
      if (canvasRef.current && canvasRef.current.width > 0) {
        const baseRec = hoveredPreset
          ? blendPresetSafely(recipe, hoveredPreset.recipe, 1.0)
          : recipe;
        renderViewport(baseRec, effectiveCompare, split, cropMode, cropDraft);
      }
      return;
    }
    let cancelled = false;
    const applyLoaded = (entry: {
      size: number;
      data: Uint8Array;
      domainMin: [number, number, number];
      domainMax: [number, number, number];
    }) => {
      if (cancelled || !engineRef.current) return;
      engineRef.current.uploadLut3D(entry.size, entry.data, entry.domainMin, entry.domainMax);
      if (canvasRef.current && canvasRef.current.width > 0) {
        const latest = getLatestRecipe();
        const recWithLut: EditRecipe = hoveredLutPath
          ? {
              ...latest,
              lut: {
                path: hoveredLutPath,
                intensity: latest.lut.intensity > 0.01 ? latest.lut.intensity : 1.0,
              },
            }
          : latest;
        renderViewport(recWithLut, effectiveCompare, split, cropMode, cropDraft);
      }
    };
    const cached = lutCacheRef.current.get(effectiveLutPath);
    if (cached) {
      applyLoaded(cached);
    } else {
      studioApi
        .fetchLutData(effectiveLutPath)
        .then((loaded) => {
          lutCacheRef.current.set(effectiveLutPath, loaded);
          applyLoaded(loaded);
        })
        .catch(() => {
          if (!cancelled && engineRef.current) {
            engineRef.current.uploadLut3D(0, null);
          }
        });
    }
    return () => {
      cancelled = true;
    };
  }, [effectiveLutPath]);

  // Sync Lens Profile optical params (k1, k2, v1, v2) into WebGL2 GPU shader
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !activeItem) return;
    if (!lensTransform.profileEnabled) {
      engine.setLensProfileParams(0, 0, 0, 0);
      setResolvedLensName(null);
      setResolvedLensOptical(null);
      if (canvasRef.current && canvasRef.current.width > 0) {
        renderViewport(getLatestRecipe(), effectiveCompare, split, cropMode, cropDraft);
      }
      return;
    }
    let cancelled = false;
    studioApi
      .fetchLensProfileParams(activeItem.id, lensTransform.profileId ?? "auto")
      .then((p) => {
        if (cancelled || !engineRef.current) return;
        engineRef.current.setLensProfileParams(p.k1, p.k2, p.v1, p.v2);
        setResolvedLensName(p.name);
        setResolvedLensOptical({ source: p.source, k1: p.k1, k2: p.k2, v1: p.v1 });
        if (canvasRef.current && canvasRef.current.width > 0) {
          renderViewport(getLatestRecipe(), effectiveCompare, split, cropMode, cropDraft);
        }
      })
      .catch(() => {
        if (!cancelled && engineRef.current) {
          engineRef.current.setLensProfileParams(0, 0, 0, 0);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeItem?.id, lensTransform.profileEnabled, lensTransform.profileId]);

  // Sync Clipping Warning (J) & Point Color Visualize Range into WebGL2 engine
  useEffect(() => {
    if (!engineRef.current) return;
    engineRef.current.setClippingOverlay(clipShadow, clipHighlight);
    engineRef.current.setPointColorVisualizeIdx(
      pcVisualize && pointColors[activePcIdx] ? activePcIdx : -1
    );
    if (canvasRef.current && canvasRef.current.width > 0) {
      renderViewport(getLatestRecipe(), effectiveCompare, split, cropMode, cropDraft);
    }
  }, [clipShadow, clipHighlight, pcVisualize, activePcIdx, pointColors.length]);

  // Re-render WebGL2 at 60fps whenever sliders, curve, HSL, grading, hover preset/snapshot/LUT, compareMode, split, or cropMode change
  useEffect(() => {
    let previewRecipe = hoveredSnap
      ? hoveredSnap.recipe
      : hoveredPreset
      ? blendPresetSafely(recipe, hoveredPreset.recipe, 1.0)
      : recipe;
    if (hoveredLutPath) {
      previewRecipe = {
        ...previewRecipe,
        lut: {
          path: hoveredLutPath,
          intensity: previewRecipe.lut.intensity > 0.01 ? previewRecipe.lut.intensity : 1.0,
        },
      };
    }
    renderViewport(previewRecipe, effectiveCompare, split, cropMode, cropDraft);
  }, [recipe, hoveredSnap, hoveredPreset, hoveredLutPath, effectiveCompare, split, cropMode, cropDraft]);

  const patchBasic = (key: keyof EditRecipe["basic"], val: number) => {
    void updateActiveRecipe({ ...recipe, basic: { ...recipe.basic, [key]: val } }, false);
  };

  const patchRaw = (patch: Partial<RawSettings>, persist = true) => {
    const nextRaw: RawSettings = { ...rawSettings, ...patch };
    void updateActiveRecipe({ ...recipe, raw: nextRaw }, persist);
  };

  const patchRetouch = (patch: Partial<EditRecipe["retouch"]>) => {
    void updateActiveRecipe({ ...recipe, retouch: { ...recipe.retouch, ...patch } }, false);
  };

  const patchFaceReshape = (patch: Partial<FaceReshapeSettings>) => {
    void updateActiveRecipe({ ...recipe, faceReshape: { ...faceReshape, ...patch } }, false);
  };

  const patchBodyReshape = (patch: Partial<BodyReshapeSettings>) => {
    void updateActiveRecipe({ ...recipe, bodyReshape: { ...bodyReshape, ...patch } }, false);
  };

  const patchBackdropReplace = (patch: Partial<BackdropReplaceSettings>, persist = false) => {
    void updateActiveRecipe({ ...recipe, backdropReplace: { ...backdropReplace, ...patch } }, persist);
  };

  const patchAiDenoise = (patch: Partial<AiDenoiseSettings>) => {
    void updateActiveRecipe({ ...recipe, aiDenoise: { ...aiDenoise, ...patch } }, false);
  };

  const patchLensBlur = (patch: Partial<LensBlurSettings>) => {
    void updateActiveRecipe({ ...recipe, lensBlur: { ...lensBlur, ...patch } }, false);
  };

  const patchMakeup = (patch: Partial<MakeupSettings>) => {
    void updateActiveRecipe({ ...recipe, makeup: { ...makeup, ...patch } }, false);
  };

  const patchRelighting = (patch: Partial<RelightingSettings>) => {
    void updateActiveRecipe({ ...recipe, relighting: { ...relighting, ...patch } }, false);
  };

  const patchSkyReplace = (patch: Partial<SkyReplaceSettings>) => {
    void updateActiveRecipe({ ...recipe, skyReplace: { ...skyReplace, ...patch } }, false);
  };

  const patchColorTransfer = (patch: Partial<ColorTransferSettings>) => {
    void updateActiveRecipe({ ...recipe, colorTransfer: { ...colorTransfer, ...patch } }, false);
  };

  const patchEffects = (patch: Partial<EffectsSettings>) => {
    void updateActiveRecipe({ ...recipe, effects: { ...effects, ...patch } }, false);
  };

  const patchCalibration = (patch: Partial<CalibrationSettings>) => {
    void updateActiveRecipe({ ...recipe, calibration: { ...calibration, ...patch } }, false);
  };

  const patchLensTransform = (patch: Partial<LensTransformSettings>) => {
    void updateActiveRecipe(
      { ...recipe, lensTransform: { ...lensTransform, ...patch } },
      false
    );
  };

  const patchPointColorAt = (idx: number, patch: Partial<PointColorSwatch>, commit = false) => {
    const next = pointColors.map((sw, i) => (i === idx ? { ...sw, ...patch } : sw));
    void updateActiveRecipe({ ...recipe, pointColor: next }, commit);
  };

  const handleAutoTone = () => {
    const glCanvas = canvasRef.current;
    const engine = engineRef.current;
    if (!glCanvas || !engine || glCanvas.width === 0) return;
    // Sample neutral Before image so clicking Auto multiple times stays idempotent!
    const sw = sourceSizeRef.current.width || glCanvas.width;
    const sh = sourceSizeRef.current.height || glCanvas.height;
    engine.render(recipe, "before", split, false, sw / Math.max(1, sh));
    const autoBasic = computePortraitAutoTone(glCanvas, recipe.basic);
    const nextRec: EditRecipe = {
      ...getLatestRecipe(),
      basic: { ...recipe.basic, ...autoBasic },
    };
    void updateActiveRecipe(nextRec, true, "Auto Tone");
  };

  const handleAutoWb = () => {
    const glCanvas = canvasRef.current;
    if (!glCanvas || glCanvas.width === 0) return;
    const solved = computeAutoWbFromCanvas(
      glCanvas,
      recipe.basic.temperature,
      recipe.basic.tint
    );
    if (!solved) return;
    const latest = getLatestRecipe();
    void updateActiveRecipe(
      {
        ...latest,
        raw: { ...rawSettings, wbPreset: "custom" },
        basic: {
          ...latest.basic,
          temperature: Math.round(solved.temperature),
          tint: Math.round(solved.tint),
        },
      },
      true,
      "Auto White Balance"
    );
  };

  const getLatestRecipe = (): EditRecipe => {
    const st = useStudioStore.getState();
    const cur = st.items.find((i) => i.id === st.activeId);
    return cur?.recipe ?? defaultRecipe();
  };

  const commitRecipe = () => {
    const latest = getLatestRecipe();
    void updateActiveRecipe(latest, true);
  };

  const handleRedecodeRaw = async () => {
    if (!activeItem) return;
    setRawLoading(true);
    try {
      await updateActiveRecipe({ ...recipe, raw: rawSettings }, true);
      await studioApi.redecodeRaw(activeItem.id, rawSettings);
      setAiPreviewUrl(null);
      setRawDecodeRev((r) => r + 1);
    } finally {
      setRawLoading(false);
    }
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (
      (!eyedropperActive && !pcPickerActive && !focusPickActive && !lightPickActive) ||
      !canvasRef.current ||
      !engineRef.current
    )
      return;
    const rect = canvasRef.current.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));

    if (lightPickActive) {
      const nextRecipe: EditRecipe = {
        ...recipe,
        relighting: {
          ...relighting,
          enabled: true,
          preset: "custom",
          lightX: Number(nx.toFixed(3)),
          lightY: Number(ny.toFixed(3)),
        },
      };
      setLightPickActive(false);
      void updateActiveRecipe(nextRecipe, true, "3D Studio Key Light Position");
      if (autoAi) scheduleAutoAi(nextRecipe);
      return;
    }

    if (focusPickActive) {
      const nextRecipe: EditRecipe = {
        ...recipe,
        lensBlur: {
          ...lensBlur,
          enabled: true,
          focusX: Number(nx.toFixed(3)),
          focusY: Number(ny.toFixed(3)),
        },
      };
      setFocusPickActive(false);
      void updateActiveRecipe(nextRecipe, true, "AI Lens Blur Focus Point");
      if (autoAi) scheduleAutoAi(nextRecipe);
      return;
    }

    const [r, g, b] = engineRef.current.samplePixel(nx, ny);

    if (pcPickerActive) {
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const d = maxC - minC;
      let h = 0;
      if (d > 1e-4) {
        if (maxC === r) h = 60 * (((g - b) / d) % 6);
        else if (maxC === g) h = 60 * ((b - r) / d + 2);
        else h = 60 * ((r - g) / d + 4);
      }
      if (h < 0) h += 360;
      const s = maxC > 1e-4 ? d / maxC : 0;
      const v = maxC;
      const newSw: PointColorSwatch = {
        id: `pc_${Date.now()}`,
        srcHue: Math.round(h),
        srcSat: Number(s.toFixed(3)),
        srcLum: Number(v.toFixed(3)),
        hueShift: 0,
        satShift: 0,
        lumShift: 0,
        range: 50,
        enabled: true,
      };
      const nextList = [...pointColors.slice(0, 3), newSw];
      setActivePcIdx(nextList.length - 1);
      setPcPickerActive(false);
      void updateActiveRecipe({ ...recipe, pointColor: nextList }, true, "Add Point Color Swatch");
      return;
    }

    // Phase 68: 5x5 noise-resistant patch sampling + exact 2D Gauss-Newton inverse Bradford WB solver
    const patchRgb = engineRef.current.samplePatch5x5(nx, ny);
    const avg = (patchRgb[0] + patchRgb[1] + patchRgb[2]) / 3;
    if (avg > 0.02) {
      const solved = solveWbFromSrgbSample(
        patchRgb,
        recipe.basic.temperature,
        recipe.basic.tint
      );
      void updateActiveRecipe(
        {
          ...recipe,
          raw: { ...rawSettings, wbPreset: "custom" },
          basic: {
            ...recipe.basic,
            temperature: Math.round(solved.temperature),
            tint: Math.round(solved.tint),
          },
        },
        true,
        "WB Eyedropper"
      );
    }
    setEyedropperActive(false);
  };

  const resolveAiEdge = (highRes: boolean): number => {
    const baseEdge = previewMaxEdge || 2048;
    if (!highRes || !activeItem) return baseEdge;
    const origLong = Math.max(activeItem.width || 0, activeItem.height || 0);
    const gpuCap = engineRef.current?.getMaxTextureSize() ?? 4096;
    return Math.max(baseEdge, Math.min(origLong > 0 ? origLong : 4096, gpuCap, 4096));
  };

  const runAiRetouchPreview = async (
    recipeOverride?: EditRecipe,
    maskOverride?: boolean,
    edgeOverride?: number
  ) => {
    if (!activeItem) return;
    const targetRecipe = recipeOverride ?? {
      ...recipe,
      retouch: { ...recipe.retouch, enabled: true },
    };
    const wantMask = maskOverride ?? showMaskOverlay;

    if (aiAbortRef.current) aiAbortRef.current.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    const aiEdge = edgeOverride ?? resolveAiEdge(wants1to1);
    if (aiEdge > (previewMaxEdge || 2048) + 64) {
      setHdZoomStatus("loading");
    }
    setAiLoading(true);
    try {
      await updateActiveRecipe(targetRecipe, true);
      const isRaw = RAW_EXT_RE.test(activeItem.fileName);
      if (isRaw) {
        const res16 = await studioApi.renderAiPreview16(
          activeItem.id,
          targetRecipe,
          wantMask,
          controller.signal,
          aiEdge
        );
        if (controller.signal.aborted) return;
        setAiEngineLabel(res16.engine);
        setAiTelemetry({
          timingMs: res16.timingMs,
          cacheHits: res16.cacheHits,
          stageTrace: res16.stageTrace,
        });
        setAiPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
        setAiBuffer16({
          width: res16.width,
          height: res16.height,
          data: res16.data,
          isLinear: res16.isLinear,
        });
      } else {
        const { url, engine, timingMs, cacheHits, stageTrace } = await studioApi.renderAiPreview(
          activeItem.id,
          targetRecipe,
          wantMask,
          controller.signal,
          aiEdge
        );
        if (controller.signal.aborted) {
          URL.revokeObjectURL(url);
          return;
        }
        setAiEngineLabel(engine);
        setAiTelemetry({ timingMs, cacheHits, stageTrace });
        setAiBuffer16(null);
        setAiPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      }
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        console.warn("[AI Preview error]", err);
      }
    } finally {
      if (!controller.signal.aborted) setAiLoading(false);
    }
  };

  const hasAnyAiEnabled = (r: EditRecipe): boolean =>
    Boolean(
      r.retouch?.enabled ||
        r.faceReshape?.enabled ||
        r.bodyReshape?.enabled ||
        r.backdropReplace?.enabled ||
        r.aiDenoise?.enabled ||
        r.lensBlur?.enabled ||
        r.makeup?.enabled ||
        r.relighting?.enabled ||
        r.skyReplace?.enabled ||
        r.colorTransfer?.enabled ||
        (r.healSpots?.length ?? 0) > 0
    );

  const scheduleAutoAi = (nextRecipe: EditRecipe, maskOverride?: boolean) => {
    const anyAiActive = hasAnyAiEnabled(nextRecipe);
    if (aiTimerRef.current !== null) {
      window.clearTimeout(aiTimerRef.current);
      aiTimerRef.current = null;
    }
    if (!anyAiActive) {
      // Immediately clear stale AI preview so canvas snaps back to untouched 16-bit RAW!
      if (aiAbortRef.current) {
        aiAbortRef.current.abort();
        aiAbortRef.current = null;
      }
      setAiLoading(false);
      setAiBuffer16(null);
      setAiPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }
    if (!autoAi) return;
    aiTimerRef.current = window.setTimeout(() => {
      void runAiRetouchPreview(nextRecipe, maskOverride);
    }, 350);
  };

  const commitRetouch = () => {
    const latest = getLatestRecipe();
    void updateActiveRecipe(latest, true);
    scheduleAutoAi(latest);
  };

  const handleSync = () => {
    if (!activeItem) return;
    if (selectedIds.length <= 1) {
      setSyncNotice("Select 2+ photos in filmstrip first (Ctrl+Click / Shift+Click / Ctrl+A)");
      setTimeout(() => setSyncNotice(null), 2800);
      return;
    }
    setSyncModalOpen(true);
  };

  // Phase 42: Load WYSIWYG Edited Preview for Reference photo (with instant proxy fallback)
  const refItem = useMemo(
    () => (refPhotoId ? items.find((it) => it.id === refPhotoId) ?? null : null),
    [items, refPhotoId]
  );
  const refEditedUrl = useMemo(() => {
    if (!refCompareMode || refExternal || !refItem) return null;
    const s = JSON.stringify(refItem.recipe ?? {});
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return studioApi.exportPreviewUrl(refItem.id, 1600, `${refItem.updatedAt ?? ""}_${(h >>> 0).toString(36)}`);
  }, [refCompareMode, refExternal, refItem]);

  useEffect(() => {
    if (!refEditedUrl) {
      setRefLoadedUrl(null);
      setRefLoading(false);
      return;
    }
    let cancelled = false;
    setRefLoading(true);
    const img = new Image();
    img.onload = () => {
      if (!cancelled) {
        setRefLoadedUrl(refEditedUrl);
        setRefLoading(false);
      }
    };
    img.onerror = () => {
      if (!cancelled) {
        setRefLoadedUrl(refPhotoId ? studioApi.proxyUrl(refPhotoId) : null);
        setRefLoading(false);
      }
    };
    img.src = refEditedUrl;
    return () => {
      cancelled = true;
    };
  }, [refEditedUrl, refPhotoId]);

  useEffect(() => {
    return () => {
      if (refExternal?.url && refExternal.url.startsWith("blob:")) {
        URL.revokeObjectURL(refExternal.url);
      }
    };
  }, [refExternal]);

  const refreshColorReferences = async () => {
    try {
      const res = await studioApi.listColorReferences();
      setColorReferences(res.references);
    } catch {
      // ignore
    }
  };

  const applyColorReferenceItem = async (refItem: ColorReferenceItem) => {
    const latest = getLatestRecipe();
    const nextRecipe: EditRecipe = {
      ...latest,
      colorTransfer: {
        ...(latest.colorTransfer ?? defaultColorTransfer()),
        enabled: true,
        referencePath: refItem.path,
      },
    };
    await updateActiveRecipe(nextRecipe, true, `Color Transfer: ${refItem.name}`);
    if (autoAi) scheduleAutoAi(nextRecipe);
  };

  const openColorReferenceCompare = (refItem: ColorReferenceItem) => {
    setRefExternal((prev) => {
      if (prev?.url && prev.url.startsWith("blob:")) URL.revokeObjectURL(prev.url);
      return {
        url: studioApi.colorReferenceImageUrl(refItem.filename),
        name: refItem.name,
        referencePath: refItem.path,
      };
    });
    setRefCompareMode(true);
  };

  const handleUploadColorRefs = async (
    files: File[],
    category: ColorReferenceCategory = "custom",
    applyLast = false
  ) => {
    let lastItem: ColorReferenceItem | null = null;
    for (const f of files) {
      lastItem = await studioApi.uploadColorReference(f, category);
    }
    await refreshColorReferences();
    if (applyLast && lastItem) {
      await applyColorReferenceItem(lastItem);
    }
  };

  const handleSaveCurrentAsRef = async (category: ColorReferenceCategory = "custom") => {
    if (!activeItem || savingCurrentRef) return;
    setSavingCurrentRef(true);
    try {
      const saved = await studioApi.saveItemAsColorReference(activeItem.id, undefined, category);
      await refreshColorReferences();
      setSyncNotice(`Saved "${saved.name}" to Ref Library`);
      setTimeout(() => setSyncNotice(null), 2500);
    } finally {
      setSavingCurrentRef(false);
    }
  };

  const handleMatchFromRef = async () => {
    if (!activeItem || refMatching) return;
    setRefMatching(true);
    try {
      if (refExternal) {
        let refPath = refExternal.referencePath ?? null;
        if (!refPath && refExternal.file) {
          const uploaded = await studioApi.uploadColorReference(refExternal.file);
          refPath = uploaded.path;
          void refreshColorReferences();
        }
        if (!refPath) return;
        const latest = getLatestRecipe();
        const nextRecipe: EditRecipe = {
          ...latest,
          colorTransfer: {
            ...(latest.colorTransfer ?? defaultColorTransfer()),
            enabled: true,
            referencePath: refPath,
            strength: Math.max(latest.colorTransfer?.strength ?? 0, 0.65),
            protectSkin: true,
          },
        };
        await updateActiveRecipe(nextRecipe, true, `Match Color: ${refExternal.name}`);
        if (autoAi) scheduleAutoAi(nextRecipe);
        setSyncNotice(`Matched look from ${refExternal.name}`);
        setTimeout(() => setSyncNotice(null), 2500);
      } else if (refPhotoId && refPhotoId !== activeItem.id) {
        await studioApi.aiBatchMatch({
          anchorId: refPhotoId,
          targetIds: [activeItem.id],
          copyCreativeLook: true,
          matchExposure: true,
          matchWhiteBalance: true,
          matchSkinTone: true,
          strength: 0.85,
        });
        await useStudioStore.getState().refreshCatalog();
        setSyncNotice("Matched Exposure, WB & Look from Reference ✓");
        setTimeout(() => setSyncNotice(null), 2500);
      }
    } catch {
      setSyncNotice("Could not match reference color");
      setTimeout(() => setSyncNotice(null), 2500);
    } finally {
      setRefMatching(false);
    }
  };

  // Phase 41: Complete Reset All — resets Color, ALL AI stages, Masks, Spot Heal, 3D LUT & AI viewport texture
  const handleResetAll = () => {
    if (activeItem) {
      useStudioStore.getState().setEditedThumb(activeItem.id, null);
      void studioApi.clearEditedThumb(activeItem.id).catch(() => {});
    }
    if (aiTimerRef.current !== null) {
      window.clearTimeout(aiTimerRef.current);
      aiTimerRef.current = null;
    }
    if (aiAbortRef.current) {
      aiAbortRef.current.abort();
      aiAbortRef.current = null;
    }
    setAiLoading(false);
    setShowMaskOverlay(false);
    setAiEngineLabel(null);
    setAiBuffer16(null);
    setAiPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setActiveMaskId(null);
    setSelectedSpotId(null);
    engineRef.current?.clearAiTexture();
    const fresh = defaultRecipe();
    void updateActiveRecipe(fresh, true, "Reset All");
  };

  // Phase 41: Reactive AI Viewport Clear Guard — if Undo/History/Snapshot turns off all AI stages,
  // automatically clear any stale AI buffer/preview so the untouched original image is shown immediately!
  const hasHealSpots = (recipe.healSpots?.length ?? 0) > 0;
  useEffect(() => {
    if (!aiModified && !hasHealSpots && !showMaskOverlay && (aiBuffer16 !== null || aiPreviewUrl !== null)) {
      if (aiTimerRef.current !== null) {
        window.clearTimeout(aiTimerRef.current);
        aiTimerRef.current = null;
      }
      if (aiAbortRef.current) {
        aiAbortRef.current.abort();
        aiAbortRef.current = null;
      }
      setAiLoading(false);
      setAiEngineLabel(null);
      setAiBuffer16(null);
      setAiPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    }
  }, [aiModified, hasHealSpots, showMaskOverlay, aiBuffer16, aiPreviewUrl]);

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
      <div className="workspace-body">
        {/* Left Sidebar: Presets & .xmp / .cube Import */}
        {leftOpen && (
          <aside className="sidebar-left" style={{ width: effectiveLeft }}>
          <div className="panel-section">
            <div
              className="panel-title"
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}
            >
              <span>Presets & Film Lab</span>
              <span style={{ fontSize: 10, color: "var(--text-2)", fontWeight: 400 }}>
                Hover to preview
              </span>
            </div>

            {/* Lightroom Classic Style Preset Amount Slider (0% - 150%) */}
            {appliedPreset && (
              <div
                style={{
                  marginBottom: 8,
                  padding: "6px 7px",
                  borderRadius: 4,
                  background: "rgba(59, 130, 246, 0.10)",
                  border: "1px solid rgba(59, 130, 246, 0.28)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    fontSize: 10.5,
                    marginBottom: 4,
                  }}
                >
                  <span style={{ color: "var(--accent)", fontWeight: 600 }}>
                    {appliedPreset.preset.name}
                  </span>
                  <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--text-1)" }}>
                    {Math.round(appliedPreset.amount * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  className="lr-slider"
                  min={0}
                  max={1.5}
                  step={0.01}
                  value={appliedPreset.amount}
                  onChange={(e) => {
                    const nextAmt = Number(e.target.value);
                    setAppliedPreset((prev) => (prev ? { ...prev, amount: nextAmt } : null));
                    const nextRec = blendPresetSafely(
                      appliedPreset.baseRecipe,
                      appliedPreset.preset.recipe,
                      nextAmt
                    );
                    void updateActiveRecipe(nextRec, false);
                  }}
                  onMouseUp={() => {
                    if (!appliedPreset) return;
                    const nextRec = blendPresetSafely(
                      appliedPreset.baseRecipe,
                      appliedPreset.preset.recipe,
                      appliedPreset.amount
                    );
                    void updateActiveRecipe(
                      nextRec,
                      true,
                      `Preset: ${appliedPreset.preset.name} (${Math.round(appliedPreset.amount * 100)}%)`
                    );
                  }}
                  onDoubleClick={() => {
                    setAppliedPreset((prev) => (prev ? { ...prev, amount: 1.0 } : null));
                    const nextRec = blendPresetSafely(
                      appliedPreset.baseRecipe,
                      appliedPreset.preset.recipe,
                      1.0
                    );
                    void updateActiveRecipe(nextRec, true, `Preset: ${appliedPreset.preset.name}`);
                  }}
                />
              </div>
            )}

            {/* Instant Film Search */}
            <div style={{ display: "flex", gap: 4, marginBottom: 6 }}>
              <input
                className="input"
                style={{ fontSize: 11, padding: "4px 7px" }}
                placeholder="Search 70+ tones (70s, Y2K, CCD, Fuji...)"
                value={presetQuery}
                onChange={(e) => setPresetQuery(e.target.value)}
              />
              {presetQuery && (
                <button
                  className="btn"
                  style={{ padding: "2px 7px", fontSize: 11 }}
                  onClick={() => setPresetQuery("")}
                  title="Clear search"
                >
                  ×
                </button>
              )}
            </div>

            {/* Collapsible Film Simulation & User Preset Folders */}
            <div
              style={{ maxHeight: 300, overflowY: "auto", paddingRight: 2 }}
              onMouseLeave={() => setHoveredPreset(null)}
            >
              {(() => {
                const q = presetQuery.trim().toLowerCase();
                const filtered = q
                  ? presets.filter(
                      (p) =>
                        p.name.toLowerCase().includes(q) ||
                        (p.category || "User").toLowerCase().includes(q)
                    )
                  : presets;
                const favSet = new Set(favoritePresetIds);
                const grouped = new Map<string, PresetItem[]>();
                const favItems = filtered.filter((p) => favSet.has(p.id));
                if (favItems.length > 0) {
                  grouped.set("Favorites", favItems);
                }
                for (const p of filtered) {
                  const cat = p.category || "User";
                  if (!grouped.has(cat)) grouped.set(cat, []);
                  grouped.get(cat)!.push(p);
                }
                const preferredOrder = [
                  "Favorites",
                  "Retro 70s–80s",
                  "90s & Y2K CCD",
                  "Wedding & Bridal",
                  "Portrait & Skin Glow",
                  "Cafe & Travel",
                  "Moody & Fashion",
                  "Fujifilm",
                  "Kodak",
                  "Cinema",
                  "Street & Classic",
                  "Asian Mood",
                  "B&W",
                  "User",
                ];
                const cats = [
                  ...preferredOrder.filter((c) => grouped.has(c)),
                  ...[...grouped.keys()].filter((c) => !preferredOrder.includes(c)),
                ];
                const catAccent: Record<string, string> = {
                  Favorites: "#facc15",
                  "Retro 70s–80s": "#fbbf24",
                  "90s & Y2K CCD": "#22d3ee",
                  "Wedding & Bridal": "#f9a8d4",
                  "Portrait & Skin Glow": "#fda4af",
                  "Cafe & Travel": "#34d399",
                  "Moody & Fashion": "#818cf8",
                  Fujifilm: "#22c55e",
                  Kodak: "#f59e0b",
                  Cinema: "#38bdf8",
                  "Street & Classic": "#f97316",
                  "Asian Mood": "#ec4899",
                  "B&W": "#a1a1aa",
                  User: "#c084fc",
                };
                if (cats.length === 0) {
                  return (
                    <div style={{ fontSize: 11, color: "var(--text-2)", padding: "8px 4px" }}>
                      No matching presets
                    </div>
                  );
                }
                return cats.map((cat) => {
                  const list = grouped.get(cat) ?? [];
                  const isOpen = q ? true : (openPresetGroups[cat] ?? true);
                  return (
                    <div key={cat} style={{ marginBottom: 4 }}>
                      <div
                        className="list-item"
                        style={{
                          padding: "3px 6px",
                          fontSize: 11,
                          fontWeight: 600,
                          color: "var(--text-1)",
                          background: "rgba(255,255,255,0.03)",
                          borderRadius: 4,
                        }}
                        onClick={() =>
                          setOpenPresetGroups((prev) => ({ ...prev, [cat]: !isOpen }))
                        }
                      >
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                          {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                          <span
                            style={{
                              width: 6,
                              height: 6,
                              borderRadius: "50%",
                              background: catAccent[cat] ?? "#94a3b8",
                            }}
                          />
                          {cat === "Favorites" ? "★ Favorites" : cat}
                        </span>
                        <span style={{ fontSize: 10, color: "var(--text-2)" }}>{list.length}</span>
                      </div>
                      {isOpen && (
                        <div style={{ paddingLeft: 8, marginTop: 2 }}>
                          {list.map((p) => {
                            const isSelected = appliedPreset?.preset.id === p.id;
                            const isFav = favSet.has(p.id);
                            return (
                              <div
                                key={`${cat}:${p.id}`}
                                className="list-item"
                                style={{
                                  padding: "4px 7px",
                                  fontSize: 11.5,
                                  background: isSelected ? "rgba(59,130,246,0.20)" : undefined,
                                  borderLeft: isSelected
                                    ? "2px solid var(--accent)"
                                    : "2px solid transparent",
                                }}
                                onMouseEnter={() => setHoveredPreset(p)}
                                onClick={() => {
                                  const baseSnap = JSON.parse(
                                    JSON.stringify(
                                      appliedPreset ? appliedPreset.baseRecipe : getLatestRecipe()
                                    )
                                  ) as EditRecipe;
                                  const blended = blendPresetSafely(baseSnap, p.recipe, 1.0);
                                  setHoveredPreset(null);
                                  setAppliedPreset({
                                    preset: p,
                                    baseRecipe: baseSnap,
                                    amount: 1.0,
                                  });
                                  void updateActiveRecipe(blended, true, `Preset: ${p.name}`);
                                }}
                              >
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 6,
                                    minWidth: 0,
                                    overflow: "hidden",
                                  }}
                                >
                                  {p.swatch && p.swatch.length >= 3 && (
                                    <span
                                      style={{
                                        display: "inline-flex",
                                        borderRadius: 3,
                                        overflow: "hidden",
                                        border: "1px solid rgba(255,255,255,0.18)",
                                        flexShrink: 0,
                                      }}
                                      aria-hidden="true"
                                    >
                                      {p.swatch.slice(0, 3).map((hex, si) => (
                                        <span
                                          key={si}
                                          style={{
                                            width: 5,
                                            height: 11,
                                            background: hex,
                                            display: "block",
                                          }}
                                        />
                                      ))}
                                    </span>
                                  )}
                                  <span
                                    style={{
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    {p.name}
                                  </span>
                                </span>
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 4,
                                    flexShrink: 0,
                                  }}
                                >
                                  <span
                                    role="button"
                                    title={isFav ? "Remove from Favorites" : "Add to Favorites"}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleFavoritePreset(p.id);
                                    }}
                                    style={{
                                      fontSize: 12,
                                      lineHeight: 1,
                                      color: isFav ? "#facc15" : "var(--text-2)",
                                      opacity: isFav ? 1 : 0.45,
                                      padding: "0 2px",
                                      cursor: "pointer",
                                    }}
                                  >
                                    {isFav ? "★" : "☆"}
                                  </span>
                                  {!p.id.startsWith("film_") &&
                                    !p.id.startsWith("tone_") &&
                                    !p.id.startsWith("retro_") && (
                                    <span
                                      role="button"
                                      title="Delete preset"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (appliedPreset?.preset.id === p.id) {
                                          setAppliedPreset(null);
                                        }
                                        void deletePreset(p.id);
                                      }}
                                      style={{
                                        fontSize: 12,
                                        lineHeight: 1,
                                        color: "var(--text-2)",
                                        opacity: 0.55,
                                        padding: "0 2px",
                                        cursor: "pointer",
                                      }}
                                    >
                                      ×
                                    </span>
                                  )}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>

            <div style={{ display: "flex", gap: 6, marginTop: 8 }}>
              <input
                className="input"
                placeholder="Save preset name..."
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
              />
              <button
                className="btn"
                title="Save current recipe as preset"
                onClick={() => {
                  if (!presetName.trim()) return;
                  void savePreset(presetName.trim(), recipe);
                  setPresetName("");
                }}
              >
                <Save size={13} />
              </button>
            </div>

            {/* Pro Lightroom .xmp / .lrtemplate / .zip Multi-Import & .xmp Export */}
            <input
              ref={xmpFileInputRef}
              type="file"
              accept=".xmp,.lrtemplate,.zip"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                const fl = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = "";
                if (fl.length === 0) return;
                void importPresetFiles(fl)
                  .then((res) => {
                    const cats = new Set(res.imported.map((p) => p.category || "Imported XMP"));
                    if (cats.size > 0) {
                      setOpenPresetGroups((prev) => {
                        const next = { ...prev };
                        for (const c of cats) next[c] = true;
                        return next;
                      });
                    }
                    const msg =
                      res.imported.length > 0
                        ? `Imported ${res.imported.length} Lightroom preset${res.imported.length > 1 ? "s" : ""}`
                        : `No valid presets found (${res.skipped.length} skipped)`;
                    setPresetNotice(msg);
                    setTimeout(() => setPresetNotice(null), 3500);
                  })
                  .catch((err) => {
                    setPresetNotice(`Import error: ${err instanceof Error ? err.message : String(err)}`);
                    setTimeout(() => setPresetNotice(null), 4000);
                  });
              }}
            />
            <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
              <button
                className="btn"
                style={{
                  flex: 1,
                  fontSize: 10.5,
                  padding: "4px 6px",
                  justifyContent: "center",
                  whiteSpace: "nowrap",
                }}
                onClick={() => xmpFileInputRef.current?.click()}
                title="Import Lightroom .xmp, .lrtemplate, or .zip preset packs"
              >
                <Upload size={11} /> Import XMP
              </button>
              <button
                className="btn"
                style={{
                  flex: 1,
                  fontSize: 10.5,
                  padding: "4px 6px",
                  justifyContent: "center",
                  whiteSpace: "nowrap",
                }}
                disabled={!activeItem}
                onClick={() => {
                  const expName =
                    presetName.trim() ||
                    appliedPreset?.preset.name ||
                    (activeItem ? activeItem.fileName.replace(/\.[^.]+$/, "") : "AMEZI_Preset");
                  void studioApi
                    .exportPresetXmp(expName, recipe)
                    .then((blob) => {
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `${expName}.xmp`;
                      a.click();
                      URL.revokeObjectURL(url);
                      setPresetNotice(`Exported ${expName}.xmp`);
                      setTimeout(() => setPresetNotice(null), 3000);
                    })
                    .catch((err) => {
                      setPresetNotice(`Export error: ${err instanceof Error ? err.message : String(err)}`);
                      setTimeout(() => setPresetNotice(null), 3500);
                    });
                }}
                title="Export current Develop recipe as a Lightroom .xmp preset"
              >
                Export XMP
              </button>
            </div>
            {presetNotice && (
              <div style={{ fontSize: 10, color: "var(--accent)", marginTop: 5 }}>
                {presetNotice}
              </div>
            )}
          </div>

          {/* Per-Photo Snapshots Panel (Save Named Drafts + 60fps Hover Preview) */}
          <div className="panel-section">
            <div
              className="panel-title"
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}
            >
              <span>Snapshots ({snapshots.length})</span>
              <span style={{ fontSize: 10, color: "var(--text-2)", fontWeight: 400 }}>
                Hover to preview
              </span>
            </div>
            <div style={{ display: "flex", gap: 4, marginBottom: 6 }}>
              <input
                className="input"
                style={{ fontSize: 11, padding: "4px 6px" }}
                placeholder="Snapshot name..."
                value={snapName}
                onChange={(e) => setSnapName(e.target.value)}
              />
              <button
                className="btn"
                disabled={!activeItem}
                title="Save Snapshot of current edit"
                onClick={() => {
                  if (!activeItem) return;
                  const label = snapName.trim() || `Snapshot ${snapshots.length + 1}`;
                  void studioApi.createSnapshot(activeItem.id, label, recipe).then((created) => {
                    setSnapshots((prev) => [created, ...prev]);
                    setSnapName("");
                  });
                }}
              >
                <Save size={12} />
              </button>
            </div>
            <div
              style={{ maxHeight: 110, overflowY: "auto", display: "flex", flexDirection: "column", gap: 2 }}
              onMouseLeave={() => setHoveredSnap(null)}
            >
              {snapshots.length > 0 ? (
                snapshots.map((sn) => (
                  <div
                    key={sn.id}
                    className="list-item"
                    style={{ padding: "4px 7px", fontSize: 11 }}
                    onMouseEnter={() => setHoveredSnap(sn)}
                    onClick={() => {
                      setHoveredSnap(null);
                      void updateActiveRecipe(sn.recipe, true, `Snapshot: ${sn.name}`);
                    }}
                    title="Click to restore snapshot"
                  >
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {sn.name}
                    </span>
                    <span
                      role="button"
                      title="Delete snapshot"
                      onClick={(e) => {
                        e.stopPropagation();
                        void studioApi.deleteSnapshot(sn.id).then(() => {
                          setSnapshots((prev) => prev.filter((x) => x.id !== sn.id));
                        });
                      }}
                      style={{ color: "var(--text-2)", fontSize: 12, padding: "0 2px", cursor: "pointer" }}
                    >
                      ×
                    </span>
                  </div>
                ))
              ) : (
                <div style={{ fontSize: 10.5, color: "var(--text-2)", padding: "2px 2px" }}>
                  No snapshots saved yet.
                </div>
              )}
            </div>
          </div>

          {/* Per-Photo History Panel (Lightroom Classic Style — up to 50 steps) */}
          <div className="panel-section">
            <div
              className="panel-title"
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <History size={12} /> History ({activeHistory?.entries.length ?? 0})
              </span>
              <span style={{ fontSize: 10, color: "var(--text-2)", fontWeight: 400 }}>
                Ctrl+Z / Ctrl+Y
              </span>
            </div>
            <div
              style={{
                maxHeight: 170,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: 2,
              }}
            >
              {activeHistory ? (
                [...activeHistory.entries].reverse().map((entry, revIdx) => {
                  const realIdx = activeHistory.entries.length - 1 - revIdx;
                  const isCurrent = realIdx === activeHistory.index;
                  const isFuture = realIdx > activeHistory.index;
                  return (
                    <div
                      key={entry.id}
                      className="list-item"
                      style={{
                        padding: "4px 7px",
                        fontSize: 11,
                        background: isCurrent ? "rgba(59,130,246,0.22)" : undefined,
                        borderLeft: isCurrent ? "2px solid var(--accent)" : "2px solid transparent",
                        opacity: isFuture ? 0.45 : 1,
                      }}
                      onClick={() => {
                        if (!activeItem) return;
                        const target = jumpHistory(activeItem.id, realIdx);
                        if (target) void updateActiveRecipe(target, true, false);
                      }}
                      title="Click to jump to this edit step"
                    >
                      <span
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          color: isCurrent ? "#fff" : "var(--text-1)",
                        }}
                      >
                        {entry.label}
                      </span>
                      <span style={{ fontSize: 9, color: "var(--text-2)", flexShrink: 0 }}>
                        #{realIdx + 1}
                      </span>
                    </div>
                  );
                })
              ) : (
                <div style={{ fontSize: 11, color: "var(--text-2)", padding: "4px 2px" }}>
                  No edits recorded yet.
                </div>
              )}
            </div>
          </div>

          <div className="panel-section">
            <div
              className="panel-title"
              style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}
            >
              <span>3D .cube LUT</span>
              <span style={{ fontSize: 10, color: "var(--text-2)", fontWeight: 400 }}>
                GPU 60fps
              </span>
            </div>

            <input
              ref={lutFileInputRef}
              type="file"
              accept=".cube,.zip"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                const fl = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = "";
                if (fl.length === 0) return;
                void studioApi
                  .importLutFiles(fl)
                  .then(async (res) => {
                    const updated = await studioApi.listLuts();
                    setLutLibrary(updated.luts);
                    const msg =
                      res.imported.length > 0
                        ? `Imported ${res.imported.length} LUT${res.imported.length > 1 ? "s" : ""}`
                        : `No valid .cube LUTs (${res.skipped.length} skipped)`;
                    setLutNotice(msg);
                    setTimeout(() => setLutNotice(null), 3500);
                  })
                  .catch((err) => {
                    setLutNotice(`LUT error: ${err instanceof Error ? err.message : String(err)}`);
                    setTimeout(() => setLutNotice(null), 4000);
                  });
              }}
            />

            <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
              <button
                className="btn"
                style={{
                  flex: 1,
                  fontSize: 10.5,
                  padding: "4px 6px",
                  justifyContent: "center",
                  whiteSpace: "nowrap",
                }}
                onClick={() => lutFileInputRef.current?.click()}
                title="Import .cube or .zip 3D LUT packs"
              >
                <Upload size={11} /> Import .cube
              </button>
              <button
                className="btn"
                style={{
                  flex: 1,
                  fontSize: 10.5,
                  padding: "4px 6px",
                  justifyContent: "center",
                  whiteSpace: "nowrap",
                }}
                disabled={!activeItem}
                onClick={() => {
                  const expName =
                    presetName.trim() ||
                    appliedPreset?.preset.name ||
                    (activeItem ? activeItem.fileName.replace(/\.[^.]+$/, "") : "AMEZI_Grade");
                  void studioApi
                    .exportCubeLut(expName, recipe, 33)
                    .then((blob) => {
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `${expName}.cube`;
                      a.click();
                      URL.revokeObjectURL(url);
                      setLutNotice(`Exported ${expName}.cube (33³)`);
                      setTimeout(() => setLutNotice(null), 3000);
                    })
                    .catch((err) => {
                      setLutNotice(`Export error: ${err instanceof Error ? err.message : String(err)}`);
                      setTimeout(() => setLutNotice(null), 3500);
                    });
                }}
                title="Export current color grade as a 33x33x33 .cube LUT for DaVinci Resolve / cameras"
              >
                Export .cube
              </button>
            </div>

            {/* Scrollable LUT Library with 60fps Hover Preview */}
            <div
              style={{ maxHeight: 130, overflowY: "auto", paddingRight: 2 }}
              onMouseLeave={() => setHoveredLutPath(null)}
            >
              <div
                className="list-item"
                style={{
                  padding: "4px 7px",
                  fontSize: 11,
                  background: !recipe.lut.path ? "rgba(59,130,246,0.18)" : undefined,
                  borderLeft: !recipe.lut.path
                    ? "2px solid var(--accent)"
                    : "2px solid transparent",
                }}
                onMouseEnter={() => setHoveredLutPath(null)}
                onClick={() => {
                  setHoveredLutPath(null);
                  void updateActiveRecipe(
                    { ...recipe, lut: { ...recipe.lut, path: null } },
                    true,
                    "Clear 3D LUT"
                  );
                }}
              >
                <span style={{ color: "var(--text-2)" }}>None (Off)</span>
              </div>
              {lutLibrary.map((lut) => {
                const isActive = recipe.lut.path === lut.path;
                return (
                  <div
                    key={lut.id}
                    className="list-item"
                    style={{
                      padding: "4px 7px",
                      fontSize: 11,
                      background: isActive ? "rgba(59,130,246,0.20)" : undefined,
                      borderLeft: isActive
                        ? "2px solid var(--accent)"
                        : "2px solid transparent",
                    }}
                    onMouseEnter={() => setHoveredLutPath(lut.path)}
                    onClick={() => {
                      setHoveredLutPath(null);
                      const nextInt = recipe.lut.intensity > 0.01 ? recipe.lut.intensity : 1.0;
                      void updateActiveRecipe(
                        { ...recipe, lut: { path: lut.path, intensity: nextInt } },
                        true,
                        `3D LUT: ${lut.name}`
                      );
                    }}
                  >
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {lut.name}
                    </span>
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        flexShrink: 0,
                      }}
                    >
                      <span style={{ fontSize: 9.5, color: "var(--text-2)" }}>{lut.size}³</span>
                      <span
                        role="button"
                        title="Delete LUT"
                        onClick={(e) => {
                          e.stopPropagation();
                          void studioApi.deleteLut(lut.filename).then(async () => {
                            lutCacheRef.current.delete(lut.path);
                            if (recipe.lut.path === lut.path) {
                              void updateActiveRecipe(
                                { ...recipe, lut: { ...recipe.lut, path: null } },
                                true,
                                "Remove 3D LUT"
                              );
                            }
                            const updated = await studioApi.listLuts();
                            setLutLibrary(updated.luts);
                          });
                        }}
                        style={{
                          fontSize: 12,
                          lineHeight: 1,
                          color: "var(--text-2)",
                          opacity: 0.55,
                          cursor: "pointer",
                        }}
                      >
                        ×
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>

            {lutNotice && (
              <div style={{ fontSize: 10, color: "var(--accent)", marginTop: 4 }}>{lutNotice}</div>
            )}

            <div style={{ marginTop: 8 }}>
              <SliderControl
                label="LUT Intensity"
                value={recipe.lut.intensity}
                min={0}
                max={1}
                step={0.02}
                defaultValue={1}
                onChange={(v) =>
                  void updateActiveRecipe({ ...recipe, lut: { ...recipe.lut, intensity: v } }, false)
                }
                onCommit={commitRecipe}
              />
            </div>
          </div>
        </aside>
        )}

        <ResizeHandle
          direction="vertical"
          side="left"
          isOpen={leftOpen}
          onResize={(dx) => setLeftWidth(leftWidth + dx)}
          onToggleOpen={toggleLeft}
          onResetSize={() => setLeftWidth(240)}
        />

        {/* Center: WebGL2 60fps 16-bit HDR Viewport */}
        <main className="center-stage">
          <div className="grid-toolbar" style={{ gap: 4, padding: "0 8px" }}>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 1, background: "rgba(255,255,255,0.04)", padding: 2, borderRadius: 5, border: "1px solid var(--border)" }}>
              <button
                className={`btn ${effectiveCompare === "split" ? "btn-primary" : ""}`}
                style={{ padding: "3px 5px", fontSize: 10.5, border: "none" }}
                onClick={() => setCompareMode((m) => (m === "split" ? "off" : "split"))}
                title="Split Wipe Before / After (drag divider on photo)"
              >
                <SplitSquareHorizontal size={12} /> Split
              </button>
              <button
                className={`btn ${effectiveCompare === "side-by-side" ? "btn-primary" : ""}`}
                style={{ padding: "3px 5px", fontSize: 10.5, border: "none" }}
                onClick={() => setCompareMode((m) => (m === "side-by-side" ? "off" : "side-by-side"))}
                title="Side-by-Side Before / After with Synced Zoom & Pan (Y)"
              >
                <Columns2 size={12} /> Y/Y
              </button>
              <button
                className={`btn ${effectiveCompare === "before" ? "btn-primary" : ""}`}
                style={{ padding: "3px 5px", fontSize: 10.5, border: "none" }}
                onClick={() => {
                  setRefCompareMode(false);
                  setCompareMode((m) => (m === "before" ? "off" : "before"));
                }}
                onMouseDown={() => setHoldBefore(true)}
                onMouseUp={() => setHoldBefore(false)}
                onMouseLeave={() => setHoldBefore(false)}
                title="Full-Screen Before (\ toggle, or hold Space)"
              >
                <Eye size={12} /> Before
              </button>
              <button
                className={`btn ${refCompareMode ? "btn-primary" : ""}`}
                style={{ padding: "3px 5px", fontSize: 10.5, border: "none" }}
                onClick={() => {
                  setRefCompareMode((v) => {
                    const next = !v;
                    if (next) setCompareMode("off");
                    return next;
                  });
                }}
                title="2-Photo Reference Compare View (C)"
              >
                Ref
              </button>
            </div>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
              <button
                className="btn"
                style={{ padding: "4px 6px", fontSize: 11 }}
                onClick={handleUndo}
                disabled={!canUndo}
                title="Undo (Ctrl+Z)"
              >
                <Undo2 size={13} />
              </button>
              <button
                className="btn"
                style={{ padding: "4px 6px", fontSize: 11 }}
                onClick={handleRedo}
                disabled={!canRedo}
                title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
              >
                <Redo2 size={13} />
              </button>
            </div>
            <button
              className="btn"
              style={{ padding: "3px 6px", fontSize: 10.5 }}
              onClick={() => activeItem && setCopyModalOpen(true)}
              disabled={!activeItem}
              title="Copy Develop Settings (Ctrl+Shift+C)"
            >
              <ClipboardCopy size={12} /> Copy
            </button>
            <button
              className={`btn ${copiedSettings ? "btn-primary" : ""}`}
              style={{ padding: "3px 6px", fontSize: 10.5 }}
              onClick={() => {
                void pasteSettingsToSelection().then((count) => {
                  if (count > 0) {
                    setSyncNotice(`Pasted settings to ${count} photo${count > 1 ? "s" : ""}`);
                    setTimeout(() => setSyncNotice(null), 2500);
                  }
                });
              }}
              disabled={!copiedSettings || !activeItem}
              title={
                copiedSettings
                  ? `Paste settings from ${copiedSettings.sourceName} (Ctrl+Shift+V)`
                  : "Copy settings from a photo first (Ctrl+Shift+C)"
              }
            >
              <ClipboardPaste size={12} /> Paste
            </button>
            <button
              className="btn"
              style={{ padding: "3px 6px", fontSize: 10.5 }}
              onClick={() => activeItem && void createVirtualCopy(activeItem.id)}
              disabled={!activeItem}
              title="Create Virtual Copy"
            >
              <Copy size={12} /> V-Copy
            </button>
            <button
              className="btn btn-ai-accent"
              style={{ padding: "3px 7px", fontSize: 10.5 }}
              onClick={() => setAiMatchModalOpen(true)}
              disabled={!activeItem || items.length < 2}
              title="AI Batch Match Exposure, White Balance & Skin Tone to selected/other photos"
            >
              <Sparkles size={12} /> AI Match
            </button>
            {syncNotice && <span style={{ color: "var(--accent)", fontSize: 10.5, whiteSpace: "nowrap" }}>{syncNotice}</span>}

            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
              <span
                className={`brand-badge ${is16BitActive || wgpuCaps ? "badge-16bit" : ""}`}
                style={{ fontSize: 9.5, padding: "2px 6px" }}
                title={
                  wgpuCaps
                    ? `Native Rust wgpu 32-bit Float Engine (${wgpuCaps.backend} · ${wgpuCaps.adapterName} · f32_filterable=${wgpuCaps.float32Filterable ? "ON" : "OFF"})`
                    : is16BitActive
                    ? `16-bit Precision RAW Pipeline (WebGL2 RGB16F · ${displayCaps?.fbo16Bit ? "RGBA16F Optical FBO" : "RGBA8 FBO"} · 1024×1 Float Curve · ${displayCaps?.activeBitDepth ?? 8}-bit ${displayCaps?.activeSpace === "display-p3" ? "Display P3" : "sRGB"} Output)`
                    : hdrFallbackReason
                      ? `8-bit fallback: ${hdrFallbackReason}`
                      : "8-bit Standard Image Pipeline"
                }
              >
                {wgpuCaps
                  ? `WGPU 32F · ${wgpuCaps.backend.toUpperCase()}`
                  : rawLoading
                  ? "16b..."
                  : is16BitActive
                    ? displayCaps?.activeBitDepth === 10
                      ? displayCaps.activeSpace === "display-p3"
                        ? "16-BIT · 10b P3"
                        : "16-BIT · 10b"
                      : displayCaps?.activeSpace === "display-p3"
                        ? "16-BIT · P3"
                        : displayCaps?.fbo16Bit
                          ? "16-BIT · F16"
                          : "16-BIT"
                    : `${(activeItem?.fileName.split(".").pop() ?? "IMG").toUpperCase()} 8b`}
              </span>
              <select
                className="zoom-select"
                style={{ fontSize: 10.5, padding: "3px 4px" }}
                value={
                  zoomPan.zoom === "fit"
                    ? "fit"
                    : [0.5, 1, 2, 4, 8].find((z) => Math.abs((zoomPan.zoom as number) - z) < 0.02)
                      ? String([0.5, 1, 2, 4, 8].find((z) => Math.abs((zoomPan.zoom as number) - z) < 0.02))
                      : "custom"
                }
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "fit") zoomPan.resetToFit();
                  else if (v !== "custom") zoomPan.zoomToAtPoint(Number(v));
                }}
                title="Zoom Level (Wheel at cursor, +/-, 0=Fit, 1=100%)"
              >
                <option value="fit">Fit ({zoomPan.zoomPercent}%)</option>
                {zoomPan.zoom !== "fit" &&
                  ![0.5, 1, 2, 4, 8].some((z) => Math.abs((zoomPan.zoom as number) - z) < 0.02) && (
                    <option value="custom">{zoomPan.zoomPercent}%</option>
                  )}
                <option value="0.5">50%</option>
                <option value="1">100%</option>
                <option value="2">200%</option>
                <option value="4">400%</option>
                <option value="8">800%</option>
              </select>
            </div>
          </div>

          <div
            ref={wrapRef}
            className="develop-canvas-wrap"
            style={{
              position: "relative",
              cursor: splitDragRef.current
                ? "ew-resize"
                : eyedropperActive
                  ? "crosshair"
                  : zoomPan.isDragging
                    ? "grabbing"
                    : zoomPan.canPan
                      ? "grab"
                      : "zoom-in",
              userSelect: "none",
            }}
            onMouseDown={(e) => {
              if (splitDragRef.current || eyedropperActive || e.button !== 0) return;
              zoomPan.startPan(e.clientX, e.clientY);
            }}
            onMouseMove={(e) => {
              if (splitDragRef.current && canvasRef.current) {
                const rect = canvasRef.current.getBoundingClientRect();
                if (rect.width > 0) {
                  const nx = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
                  setSplit(nx);
                }
                return;
              }
              zoomPan.movePan(e.clientX, e.clientY, zoomPan.containerRef.current?.getBoundingClientRect());
            }}
            onMouseUp={() => {
              splitDragRef.current = false;
              zoomPan.endPan();
            }}
            onMouseLeave={() => {
              splitDragRef.current = false;
              zoomPan.endPan();
            }}
            onDoubleClick={(e) => {
              if (eyedropperActive || splitDragRef.current) return;
              const target = e.target as Node | null;
              const inBeforePane =
                effectiveCompare === "side-by-side" &&
                beforePaneRef.current &&
                target &&
                beforePaneRef.current.contains(target);
              const anchorRect = inBeforePane
                ? beforePaneRef.current!.getBoundingClientRect()
                : zoomPan.containerRef.current?.getBoundingClientRect();
              zoomPan.handleDoubleClick(e.clientX, e.clientY, anchorRect);
            }}
          >
            {/* Phase 64: Lightroom Classic 1:1 Progressive Zoom HUD Badge */}
            {(hdZoomStatus === "loading" ||
              (hdZoomStatus === "ready" && zoomPan.zoom !== "fit")) && (
              <div
                style={{
                  position: "absolute",
                  bottom: 12,
                  left: 12,
                  zIndex: 30,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "3px 8px",
                  borderRadius: 999,
                  background: "rgba(15, 23, 42, 0.84)",
                  backdropFilter: "blur(6px)",
                  border:
                    hdZoomStatus === "loading"
                      ? "1px solid rgba(56, 189, 248, 0.6)"
                      : "1px solid rgba(52, 211, 153, 0.55)",
                  color: hdZoomStatus === "loading" ? "#7dd3fc" : "#6ee7b7",
                  fontSize: 10.5,
                  fontWeight: 700,
                  pointerEvents: "none",
                }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: hdZoomStatus === "loading" ? "#38bdf8" : "#34d399",
                  }}
                />
                {hdZoomStatus === "loading"
                  ? "Loading 1:1 HD..."
                  : `1:1 HD · ${contentSize.width}×${contentSize.height}`}
              </div>
            )}
            {/* Phase 58: Auto Sync Active Safety Banner */}
            {autoSyncEnabled && selectedIds.length > 1 && (
              <div
                style={{
                  position: "absolute",
                  top: 10,
                  left: "50%",
                  transform: "translateX(-50%)",
                  zIndex: 35,
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "4px 10px 4px 12px",
                  borderRadius: 999,
                  background: "rgba(180, 83, 9, 0.9)",
                  backdropFilter: "blur(8px)",
                  border: "1px solid rgba(251, 191, 36, 0.7)",
                  boxShadow: "0 6px 20px rgba(0,0,0,0.45)",
                  color: "#fef3c7",
                  fontSize: 11,
                  fontWeight: 600,
                  pointerEvents: "auto",
                }}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <span>
                  AUTO SYNC ON · Syncing edits to {selectedIds.length} selected photos
                </span>
                <button
                  type="button"
                  onClick={() => toggleAutoSync()}
                  style={{
                    padding: "1px 7px",
                    borderRadius: 999,
                    border: "1px solid rgba(254, 243, 199, 0.45)",
                    background: "rgba(0,0,0,0.28)",
                    color: "#fff",
                    fontSize: 10,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  Turn Off
                </button>
              </div>
            )}
            {activeItem ? (
              <div
                style={
                  effectiveCompare === "side-by-side" || refCompareMode
                    ? {
                        display: "grid",
                        gridTemplateColumns:
                          refCompareMode && refLayout === "tb" ? "1fr" : "1fr 1fr",
                        gridTemplateRows:
                          refCompareMode && refLayout === "tb" ? "1fr 1fr" : "1fr",
                        gap: 2,
                        width: "100%",
                        height: "100%",
                        background: "var(--border)",
                      }
                    : {
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        width: "100%",
                        height: "100%",
                      }
                }
              >
                {/* Left/Top Pane (Phase 121 Pro Reference View — Slim Header + Independent Zoom/Pan + Drag-Drop + Copy Recipe) */}
                {refCompareMode && (
                  <div
                    onDragOver={(e) => {
                      const hasPhoto =
                        e.dataTransfer.types.includes("text/amezi-photo-id") ||
                        e.dataTransfer.types.includes("Files");
                      if (!hasPhoto) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "copy";
                      if (!refDropActive) setRefDropActive(true);
                    }}
                    onDragLeave={(e) => {
                      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                      setRefDropActive(false);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setRefDropActive(false);
                      const photoId = e.dataTransfer.getData("text/amezi-photo-id");
                      if (photoId && items.some((it) => it.id === photoId)) {
                        setRefExternal(null);
                        setRefPhotoId(photoId);
                        return;
                      }
                      const file = e.dataTransfer.files?.[0];
                      if (file && file.type.startsWith("image/")) {
                        const url = URL.createObjectURL(file);
                        setRefExternal((prev) => {
                          if (prev?.url) URL.revokeObjectURL(prev.url);
                          return { file, url, name: file.name };
                        });
                      }
                    }}
                    style={{
                      position: "relative",
                      overflow: "hidden",
                      display: "flex",
                      flexDirection: "column",
                      background: "#121316",
                      width: "100%",
                      height: "100%",
                      borderRight: refLayout === "lr" ? "1px solid var(--border)" : undefined,
                      borderBottom: refLayout === "tb" ? "1px solid var(--border)" : undefined,
                    }}
                  >
                    <input
                      ref={refFileInputRef}
                      type="file"
                      accept="image/*"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const url = URL.createObjectURL(file);
                        setRefExternal((prev) => {
                          if (prev?.url) URL.revokeObjectURL(prev.url);
                          return { file, url, name: file.name };
                        });
                        e.target.value = "";
                      }}
                    />

                    {/* Slim Non-Overlapping REF Header Bar */}
                    <div
                      style={{
                        flexShrink: 0,
                        display: "flex",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: 4,
                        padding: "4px 8px",
                        background: "var(--bg-1)",
                        borderBottom: "1px solid var(--border)",
                        zIndex: 4,
                      }}
                    >
                      <span
                        style={{
                          padding: "2px 6px",
                          borderRadius: 4,
                          fontSize: 10,
                          fontWeight: 700,
                          background: "rgba(56, 189, 248, 0.22)",
                          border: "1px solid rgba(56, 189, 248, 0.45)",
                          color: "#7dd3fc",
                        }}
                      >
                        REF{refLoading ? " ···" : ""}
                      </span>
                      {refExternal ? (
                        <span
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 5,
                            fontSize: 11,
                            padding: "2px 7px",
                            borderRadius: 4,
                            background: "var(--bg-0)",
                            border: "1px solid var(--border)",
                            color: "#e2e8f0",
                            maxWidth: 155,
                          }}
                        >
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {refExternal.name}
                          </span>
                          <button
                            type="button"
                            style={{
                              background: "none",
                              border: "none",
                              color: "var(--text-2)",
                              cursor: "pointer",
                              padding: 0,
                              fontSize: 12,
                              lineHeight: 1,
                            }}
                            title="Clear external reference"
                            onClick={() => setRefExternal(null)}
                          >
                            ×
                          </button>
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: "2px 5px", fontSize: 10 }}
                            disabled={items.length < 2}
                            onClick={() => {
                              const idx = items.findIndex((it) => it.id === refPhotoId);
                              const nextIdx = idx <= 0 ? items.length - 1 : idx - 1;
                              setRefPhotoId(items[nextIdx].id);
                            }}
                            title="Previous Reference photo"
                          >
                            ◀
                          </button>
                          <select
                            className="select"
                            style={{ maxWidth: 150, height: 24, fontSize: 11, padding: "1px 6px" }}
                            value={refPhotoId ?? ""}
                            onChange={(e) => setRefPhotoId(e.target.value || null)}
                          >
                            {items.map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.fileName}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: "2px 5px", fontSize: 10 }}
                            disabled={items.length < 2}
                            onClick={() => {
                              const idx = items.findIndex((it) => it.id === refPhotoId);
                              const nextIdx = idx < 0 || idx >= items.length - 1 ? 0 : idx + 1;
                              setRefPhotoId(items[nextIdx].id);
                            }}
                            title="Next Reference photo"
                          >
                            ▶
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: "2px 6px", fontSize: 10.5 }}
                            disabled={!refPhotoId || !activeItem || refPhotoId === activeItem.id}
                            onClick={() => {
                              if (!refPhotoId || !activeItem) return;
                              const prevActive = activeItem.id;
                              const prevRef = refPhotoId;
                              setRefPhotoId(prevActive);
                              setActiveId(prevRef);
                            }}
                            title="Swap Reference photo with Active photo"
                          >
                            ⇄ Swap
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: "2px 6px", fontSize: 10.5 }}
                        onClick={() => refFileInputRef.current?.click()}
                        title="Upload external moodboard / client reference photo (or drag & drop)"
                      >
                        <Upload size={11} /> Upload
                      </button>
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: "2px 6px", fontSize: 10.5 }}
                        onClick={() => setRefLayout((l) => (l === "lr" ? "tb" : "lr"))}
                        title="Toggle Side-by-Side (L|R) / Top-Bottom (T/B) layout"
                      >
                        {refLayout === "lr" ? "L | R" : "T / B"}
                      </button>
                      <button
                        type="button"
                        className={`btn ${refSyncZoom ? "btn-primary" : ""}`}
                        style={{ padding: "2px 6px", fontSize: 10.5 }}
                        onClick={() => {
                          setRefSyncZoom((z) => !z);
                          setRefPan({ x: 0, y: 0 });
                        }}
                        title={
                          refSyncZoom
                            ? "Synced Zoom ON (drag Ref to fine-tune alignment offset; double-click to reset)"
                            : "Independent Zoom ON (wheel & drag Ref freely; double-click to reset)"
                        }
                      >
                        {refSyncZoom ? "Sync" : `${Math.round(refZoom * 100)}%`}
                      </button>
                      {(Math.abs(refPan.x) > 1 || Math.abs(refPan.y) > 1 || (!refSyncZoom && refZoom > 1.01)) && (
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: "2px 5px", fontSize: 10 }}
                          onClick={() => {
                            setRefZoom(1.0);
                            setRefPan({ x: 0, y: 0 });
                          }}
                          title="Reset Ref zoom & pan offset"
                        >
                          Reset View
                        </button>
                      )}
                      {!refExternal && refItem && activeItem && refItem.id !== activeItem.id && (
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: "2px 6px", fontSize: 10.5 }}
                          onClick={() => {
                            const cur = getLatestRecipe();
                            const copied = {
                              ...refItem.recipe,
                              crop: cur.crop,
                            };
                            void updateActiveRecipe(copied, true, `Copy Recipe from ${refItem.fileName}`);
                            setSyncNotice(`Copied recipe from ${refItem.fileName}`);
                            window.setTimeout(() => setSyncNotice(null), 2200);
                          }}
                          title={`Copy color & tone recipe from ${refItem.fileName} (keeps current crop)`}
                        >
                          <ClipboardCopy size={11} /> Copy Recipe
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-ai-accent"
                        style={{ padding: "2px 7px", fontSize: 10.5 }}
                        disabled={refMatching || (!refExternal && (!refPhotoId || refPhotoId === activeItem.id))}
                        onClick={() => void handleMatchFromRef()}
                        title="1-Click Match Exposure, WB & Color Look from Reference"
                      >
                        <Sparkles size={11} /> {refMatching ? "Matching..." : "Match Color"}
                      </button>
                    </div>

                    {/* Ref Image Viewport (Independent Zoom/Pan or Synced + Alignment Offset) */}
                    <div
                      onWheel={(e) => {
                        if (refSyncZoom) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
                        setRefZoom((z) => {
                          const next = Math.max(1.0, Math.min(6.0, Number((z * factor).toFixed(3))));
                          if (next <= 1.01) setRefPan({ x: 0, y: 0 });
                          return next;
                        });
                      }}
                      onDoubleClick={() => {
                        setRefZoom(1.0);
                        setRefPan({ x: 0, y: 0 });
                      }}
                      onMouseDown={(e) => {
                        if (e.button !== 0) return;
                        if (!refSyncZoom && refZoom <= 1.01) return;
                        e.preventDefault();
                        refDragRef.current = {
                          active: true,
                          sx: e.clientX,
                          sy: e.clientY,
                          ox: refPan.x,
                          oy: refPan.y,
                        };
                        setRefDragging(true);
                        const onMove = (ev: MouseEvent) => {
                          if (!refDragRef.current.active) return;
                          setRefPan({
                            x: refDragRef.current.ox + (ev.clientX - refDragRef.current.sx),
                            y: refDragRef.current.oy + (ev.clientY - refDragRef.current.sy),
                          });
                        };
                        const onUp = () => {
                          refDragRef.current.active = false;
                          setRefDragging(false);
                          window.removeEventListener("mousemove", onMove);
                          window.removeEventListener("mouseup", onUp);
                        };
                        window.addEventListener("mousemove", onMove);
                        window.addEventListener("mouseup", onUp);
                      }}
                      style={{
                        flex: 1,
                        minHeight: 0,
                        position: "relative",
                        overflow: "hidden",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        padding: 8,
                        cursor:
                          refSyncZoom || refZoom > 1.01
                            ? refDragging
                              ? "grabbing"
                              : "grab"
                            : "default",
                      }}
                    >
                      {(() => {
                        const imgSrc = refExternal
                          ? refExternal.url
                          : refLoadedUrl === refEditedUrl && refEditedUrl
                            ? refEditedUrl
                            : refPhotoId
                              ? studioApi.proxyUrl(refPhotoId)
                              : null;
                        const relScale =
                          refSyncZoom && zoomPan.fitScale > 0
                            ? zoomPan.effectiveScale / zoomPan.fitScale
                            : refZoom;
                        const tx = refSyncZoom ? zoomPan.pan.x + refPan.x : refPan.x;
                        const ty = refSyncZoom ? zoomPan.pan.y + refPan.y : refPan.y;
                        return imgSrc ? (
                          <img
                            src={imgSrc}
                            alt="Reference photo"
                            draggable={false}
                            style={{
                              maxWidth: "100%",
                              maxHeight: "100%",
                              objectFit: "contain",
                              display: "block",
                              userSelect: "none",
                              pointerEvents: "none",
                              transform:
                                Math.abs(relScale - 1) > 0.002 || Math.abs(tx) > 0.5 || Math.abs(ty) > 0.5
                                  ? `translate(${tx}px, ${ty}px) scale(${relScale})`
                                  : "none",
                              transformOrigin: "center center",
                              willChange: "transform",
                            }}
                          />
                        ) : (
                          <span style={{ fontSize: 12, color: "var(--text-2)" }}>
                            Drag a photo from Filmstrip or drop an image file here
                          </span>
                        );
                      })()}

                      {refDropActive && (
                        <div
                          style={{
                            position: "absolute",
                            inset: 8,
                            borderRadius: 8,
                            border: "2px dashed var(--accent)",
                            background: "rgba(56, 189, 248, 0.14)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: "#e0f2fe",
                            fontSize: 13,
                            fontWeight: 600,
                            pointerEvents: "none",
                            zIndex: 10,
                          }}
                        >
                          Drop photo to set as Reference
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Left Pane (only mounted in Side-by-Side mode): BEFORE (Untouched Original + Camera Match) */}
                {!refCompareMode && effectiveCompare === "side-by-side" && (
                  <div
                    ref={beforePaneRef}
                    style={{
                      position: "relative",
                      overflow: "hidden",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "#141414",
                      width: "100%",
                      height: "100%",
                    }}
                  >
                    <canvas
                      ref={beforeCanvasRef}
                      style={{
                        maxWidth: "none",
                        maxHeight: "none",
                        transform: `translate(${zoomPan.pan.x}px, ${zoomPan.pan.y}px) scale(${zoomPan.effectiveScale})`,
                        transformOrigin: "center center",
                        display: "block",
                        willChange: "transform",
                      }}
                    />
                    <span
                      style={{
                        position: "absolute",
                        top: 10,
                        left: 10,
                        padding: "3px 8px",
                        borderRadius: 4,
                        fontSize: 10,
                        fontWeight: 600,
                        letterSpacing: 0.6,
                        background: "rgba(0,0,0,0.68)",
                        color: "#e5e5e5",
                        border: "1px solid rgba(255,255,255,0.16)",
                        pointerEvents: "none",
                      }}
                    >
                      BEFORE
                    </span>
                  </div>
                )}

                {/* Main WebGL2 Canvas Pane (NEVER unmounts when switching compare modes!) */}
                <div
                  key="main-gl-pane"
                  ref={zoomPan.containerRef}
                  onContextMenu={(e) => {
                    if (!activeItem || cropMode || maskMode || healMode || eyedropperActive || pcPickerActive) {
                      return;
                    }
                    e.preventDefault();
                    e.stopPropagation();
                    setCtxMenu({ x: e.clientX, y: e.clientY, item: activeItem, surface: "develop" });
                  }}
                  style={{
                    position: "relative",
                    overflow: "hidden",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: effectiveCompare === "side-by-side" ? "#141414" : "transparent",
                    width: "100%",
                    height: "100%",
                  }}
                >
                  <div
                    style={{
                      position: "relative",
                      display: "inline-flex",
                      transform: `translate(${zoomPan.pan.x}px, ${zoomPan.pan.y}px) scale(${zoomPan.effectiveScale})`,
                      transformOrigin: "center center",
                      willChange: "transform",
                    }}
                  >
                    <canvas
                      ref={canvasRef}
                      onClick={handleCanvasClick}
                      onMouseMove={(e) => {
                        if (!curveTatActive || !engineRef.current || !canvasRef.current) return;
                        const rect = canvasRef.current.getBoundingClientRect();
                        if (rect.width <= 0 || rect.height <= 0) return;
                        const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                        const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
                        const [r, g, b] = engineRef.current.samplePixel(nx, ny);
                        const val =
                          curveChannel === "r"
                            ? r
                            : curveChannel === "g"
                              ? g
                              : curveChannel === "b"
                                ? b
                                : curveChannel === "rgb"
                                  ? (r + g + b) / 3
                                  : 0.2126 * r + 0.7152 * g + 0.0722 * b;
                        setCurveTatHoverVal(Math.max(0, Math.min(1, val)));
                      }}
                      onMouseLeave={() => {
                        if (curveTatActive) setCurveTatHoverVal(null);
                      }}
                      onMouseDown={(e) => {
                        if (!curveTatActive || e.button !== 0 || !engineRef.current || !canvasRef.current) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const rect = canvasRef.current.getBoundingClientRect();
                        if (rect.width <= 0 || rect.height <= 0) return;
                        const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                        const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
                        const [r, g, b] = engineRef.current.samplePixel(nx, ny);
                        const rawVal =
                          curveChannel === "r"
                            ? r
                            : curveChannel === "g"
                              ? g
                              : curveChannel === "b"
                                ? b
                                : curveChannel === "rgb"
                                  ? (r + g + b) / 3
                                  : 0.2126 * r + 0.7152 * g + 0.0722 * b;
                        const sampleX = Number(Math.max(0.02, Math.min(0.98, rawVal)).toFixed(4));
                        const baseRec = getLatestRecipe();
                        const curPts = [...(baseRec.toneCurve[curveChannel] ?? [[0, 0], [1, 1]])].sort((a, b) => a[0] - b[0]);
                        const evalSpline = buildMonotoneSplineEvaluator(curPts);
                        let targetIdx = curPts.findIndex(([px], idx) => idx > 0 && idx < curPts.length - 1 && Math.abs(px - sampleX) < 0.05);
                        let workingPts: [number, number][];
                        let baseY: number;
                        if (targetIdx >= 0) {
                          workingPts = curPts.map(([px, py]) => [px, py] as [number, number]);
                          baseY = workingPts[targetIdx][1];
                        } else {
                          baseY = Number(Math.max(0, Math.min(1, evalSpline(sampleX))).toFixed(4));
                          workingPts = [...curPts, [sampleX, baseY] as [number, number]].sort((a, b) => a[0] - b[0]);
                          targetIdx = workingPts.findIndex(([px, py]) => px === sampleX && py === baseY);
                        }
                        const startY = e.clientY;
                        const onMove = (ev: MouseEvent) => {
                          if (targetIdx < 0) return;
                          const sens = ev.altKey ? 0.001 : 0.0035;
                          const nextY = Number(Math.max(0, Math.min(1, baseY - (ev.clientY - startY) * sens)).toFixed(4));
                          const updatedPts = workingPts.map((pt, idx) =>
                            idx === targetIdx ? ([pt[0], nextY] as [number, number]) : pt
                          );
                          const latest = getLatestRecipe();
                          void updateActiveRecipe(
                            { ...latest, toneCurve: { ...latest.toneCurve, [curveChannel]: updatedPts } },
                            false
                          );
                        };
                        const onUp = () => {
                          window.removeEventListener("mousemove", onMove);
                          window.removeEventListener("mouseup", onUp);
                          commitRecipe();
                        };
                        window.addEventListener("mousemove", onMove);
                        window.addEventListener("mouseup", onUp);
                      }}
                      style={{
                        width: contentSize.width > 0 ? contentSize.width : undefined,
                        height: contentSize.height > 0 ? contentSize.height : undefined,
                        maxWidth: "none",
                        maxHeight: "none",
                        display: "block",
                        cursor: curveTatActive
                          ? "ns-resize"
                          : eyedropperActive || pcPickerActive || focusPickActive || lightPickActive
                            ? "crosshair"
                            : undefined,
                      }}
                    />
                    {(focusPickActive || lightPickActive || pcPickerActive || eyedropperActive || curveTatActive) && (
                      <div
                        style={{
                          position: "fixed",
                          top: 56,
                          left: "50%",
                          transform: "translateX(-50%)",
                          zIndex: 40,
                          padding: "5px 12px",
                          borderRadius: 999,
                          background: "rgba(15,23,42,0.92)",
                          border: "1px solid var(--accent)",
                          color: "#f8fafc",
                          fontSize: 11.5,
                          fontWeight: 500,
                          pointerEvents: "none",
                          boxShadow: "0 4px 16px rgba(0,0,0,0.45)",
                        }}
                      >
                        {curveTatActive
                          ? `Tone Curve TAT (${curveChannel.toUpperCase()}) — Click & drag up/down on photo (Alt = fine · Esc to exit)`
                          : focusPickActive
                          ? "Click on photo to set AI Lens Blur Focus Point (Esc to cancel)"
                          : lightPickActive
                          ? "Click on photo to place 3D Studio Key Light (Esc to cancel)"
                          : pcPickerActive
                          ? "Click on photo to sample Point Color swatch (Esc to cancel)"
                          : "Click a neutral area for White Balance Eyedropper (Esc to cancel)"}
                      </div>
                    )}

                    {/* Interactive 8-Handle Crop & Straighten Frame Overlay (R key) */}
                    {cropMode && cropDraft && (
                      <CropFrameOverlay
                        crop={cropDraft}
                        imageAspect={
                          (cropDraft.rotate90 ?? 0) % 2 === 1
                            ? (sourceSizeRef.current.height || 1) / Math.max(1, sourceSizeRef.current.width)
                            : (sourceSizeRef.current.width || 1) / Math.max(1, sourceSizeRef.current.height)
                        }
                        uiScale={zoomPan.effectiveScale}
                        guide={cropGuide}
                        onChange={setCropDraft}
                      />
                    )}

                    {/* Interactive Local Masking Canvas Overlay (M key — Radial, Linear, Universal Add/Sub Brush) */}
                    {maskMode && !cropMode && !healMode && activeMaskObj && (
                      <MaskCanvasOverlay
                        activeMask={activeMaskObj}
                        uiScale={zoomPan.effectiveScale}
                        brushRadius={brushRadius}
                        brushMode={maskBrushMode}
                        brushFlow={brushFlow}
                        brushDensity={brushDensity}
                        brushAutoMask={brushAutoMask}
                        brushAutoMaskSensitivity={brushAutoMaskSensitivity}
                        colorPicking={maskColorPicking}
                        onPickColorRange={(nx, ny) => {
                          setMaskColorPicking(false);
                          if (!engineRef.current || !activeMaskObj) return;
                          const [r, g, b] = engineRef.current.samplePixel(nx, ny);
                          const maxC = Math.max(r, g, b);
                          const minC = Math.min(r, g, b);
                          const d = maxC - minC;
                          const sat = maxC > 1e-4 ? d / maxC : 0;
                          let hue = 0;
                          if (d > 1e-4) {
                            if (maxC === r) hue = 60 * (((g - b) / d) % 6);
                            else if (maxC === g) hue = 60 * ((b - r) / d + 2);
                            else hue = 60 * ((r - g) / d + 4);
                            if (hue < 0) hue += 360;
                          }
                          handleUpdateMask(
                            {
                              ...activeMaskObj,
                              rangeMask: {
                                mode: "color",
                                lumaMin: activeMaskObj.rangeMask?.lumaMin ?? 0,
                                lumaMax: activeMaskObj.rangeMask?.lumaMax ?? 1,
                                lumaSmooth: activeMaskObj.rangeMask?.lumaSmooth ?? 0.15,
                                colorHue: Math.round(hue),
                                colorSat: Number(sat.toFixed(2)),
                                colorTolerance: activeMaskObj.rangeMask?.colorTolerance ?? 0.35,
                                colorSmooth: activeMaskObj.rangeMask?.colorSmooth ?? 0.2,
                              },
                            },
                            true
                          );
                          setShowMaskRedOverlay(true);
                        }}
                        onBrushStrokeStart={() => setShowMaskRedOverlay(true)}
                        onObjectBoxSelect={(box) => {
                          if (!activeItem || !activeMaskObj) return;
                          handleUpdateMask({ ...activeMaskObj, objectBox: box }, true);
                          loadObjectMask(activeItem.id, activeMaskObj.id, box);
                          setShowMaskRedOverlay(true);
                        }}
                        onBrushRadiusChange={setBrushRadius}
                        onUpdateMask={handleUpdateMask}
                        onLiveBrushStart={handleLiveBrushStart}
                        onLiveBrushSegment={handleLiveBrushSegment}
                        onLiveBrushEnd={handleLiveBrushEnd}
                      />
                    )}

                    {/* Interactive Optical Lens Flare Light Source Pin */}
                    {!cropMode && !maskMode && !healMode && showFlarePin && effects.flareAmount > 0.5 && (
                      <FlarePinOverlay
                        x={effects.flareX}
                        y={effects.flareY}
                        uiScale={zoomPan.effectiveScale}
                        onChange={(nx, ny, commit) => {
                          const latest = getLatestRecipe();
                          const nextFx: EffectsSettings = {
                            ...defaultEffects(),
                            ...(latest.effects ?? {}),
                            flareX: nx,
                            flareY: ny,
                          };
                          void updateActiveRecipe(
                            { ...latest, effects: nextFx },
                            commit,
                            commit ? "Move Lens Flare" : undefined
                          );
                        }}
                      />
                    )}

                    {/* Interactive Spot Healing & Clone Brush Overlay (Q key) */}
                    {healMode && !cropMode && (
                      <SpotHealOverlay
                        spots={recipeHealSpots}
                        selectedSpotId={selectedSpotId}
                        showPins={showHealPins}
                        uiScale={zoomPan.effectiveScale}
                        toolMode={healToolMode}
                        brushRadius={healRadius}
                        brushFeather={healFeather}
                        brushOpacity={healOpacity}
                        onSelectSpot={setSelectedSpotId}
                        onAddSpot={handleAddHealSpot}
                        onUpdateSpot={handleUpdateHealSpot}
                        onBrushRadiusChange={setHealRadius}
                        onBrushFeatherChange={setHealFeather}
                      />
                    )}

                    {/* Interactive Split Wipe Divider & Grab Handle directly over the photo */}
                    {effectiveCompare === "split" && (
                      <div
                        style={{
                          position: "absolute",
                          top: 0,
                          bottom: 0,
                          left: `${split * 100}%`,
                          width: Math.max(1, 2 / zoomPan.effectiveScale),
                          marginLeft: -Math.max(0.5, 1 / zoomPan.effectiveScale),
                          background: "rgba(255,255,255,0.92)",
                          boxShadow: "0 0 6px rgba(0,0,0,0.75)",
                          cursor: "ew-resize",
                          zIndex: 5,
                        }}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          splitDragRef.current = true;
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          setSplit(0.5);
                        }}
                        title="Drag to compare Before / After (double-click to center)"
                      >
                        <div
                          style={{
                            position: "absolute",
                            top: "50%",
                            left: "50%",
                            transform: `translate(-50%, -50%) scale(${1 / zoomPan.effectiveScale})`,
                            width: 28,
                            height: 28,
                            borderRadius: "50%",
                            background: "rgba(20,20,20,0.88)",
                            border: "2px solid rgba(255,255,255,0.95)",
                            boxShadow: "0 2px 10px rgba(0,0,0,0.6)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            color: "#fff",
                          }}
                        >
                          <MoveHorizontal size={14} />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Viewport-pinned Hover Preset Live Preview Badge */}
                  {hoveredPreset && (
                    <span
                      style={{
                        position: "absolute",
                        top: 10,
                        left: "50%",
                        transform: "translateX(-50%)",
                        padding: "4px 10px",
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 600,
                        letterSpacing: 0.3,
                        background: "rgba(15, 23, 42, 0.84)",
                        color: "#f8fafc",
                        border: "1px solid rgba(56, 189, 248, 0.45)",
                        boxShadow: "0 4px 14px rgba(0,0,0,0.45)",
                        pointerEvents: "none",
                        zIndex: 10,
                      }}
                    >
                      Preview: {hoveredPreset.name}
                    </span>
                  )}

                  {/* Viewport-pinned BEFORE / AFTER badges (always readable even at 800% zoom) */}
                  {effectiveCompare === "side-by-side" && (
                    <span
                      style={{
                        position: "absolute",
                        top: 10,
                        right: 10,
                        padding: "3px 8px",
                        borderRadius: 4,
                        fontSize: 10,
                        fontWeight: 600,
                        letterSpacing: 0.6,
                        background: "rgba(59,130,246,0.78)",
                        color: "#fff",
                        border: "1px solid rgba(255,255,255,0.22)",
                        pointerEvents: "none",
                      }}
                    >
                      AFTER
                    </span>
                  )}

                  {effectiveCompare === "split" && (
                    <>
                      <span
                        style={{
                          position: "absolute",
                          top: 10,
                          left: 10,
                          padding: "3px 8px",
                          borderRadius: 4,
                          fontSize: 10,
                          fontWeight: 600,
                          letterSpacing: 0.6,
                          background: "rgba(0,0,0,0.68)",
                          color: "#e5e5e5",
                          border: "1px solid rgba(255,255,255,0.16)",
                          pointerEvents: "none",
                          zIndex: 4,
                        }}
                      >
                        BEFORE
                      </span>
                      <span
                        style={{
                          position: "absolute",
                          top: 10,
                          right: 10,
                          padding: "3px 8px",
                          borderRadius: 4,
                          fontSize: 10,
                          fontWeight: 600,
                          letterSpacing: 0.6,
                          background: "rgba(59,130,246,0.78)",
                          color: "#fff",
                          border: "1px solid rgba(255,255,255,0.22)",
                          pointerEvents: "none",
                          zIndex: 4,
                        }}
                      >
                        AFTER
                      </span>
                    </>
                  )}

                  {/* Lightroom Classic 3-State EXIF Info Overlay (I Key: Off -> Info 1 -> Info 2) */}
                  <LoupeInfoOverlay
                    mode={infoOverlayMode}
                    item={activeItem}
                    recipe={recipe}
                    cameraWb={cameraWb}
                    zoomLabel={
                      zoomPan.zoom === "fit"
                        ? `Fit (${Math.round(zoomPan.effectiveScale * 100)}%)`
                        : `${Math.round(zoomPan.effectiveScale * 100)}%`
                    }
                    topOffset={effectiveCompare === "split" || effectiveCompare === "before" ? 42 : 12}
                    onCycle={cycleInfoOverlay}
                  />

                  {/* Full-Screen Before Indicator */}
                  {effectiveCompare === "before" && (
                    <span
                      style={{
                        position: "absolute",
                        top: 10,
                        left: 10,
                        padding: "4px 10px",
                        borderRadius: 4,
                        fontSize: 11,
                        fontWeight: 600,
                        letterSpacing: 0.5,
                        background: "rgba(0,0,0,0.76)",
                        color: "#fff",
                        border: "1px solid rgba(255,255,255,0.22)",
                        pointerEvents: "none",
                        zIndex: 4,
                      }}
                    >
                      BEFORE (ORIGINAL){holdBefore ? " — Release Space for After" : " — Press \\ for After"}
                    </span>
                  )}

                  {/* Floating Crop & Transform Toolbar (pinned to viewport bottom-center) */}
                  {cropMode && cropDraft && (
                    <CropFloatingToolbar
                      crop={cropDraft}
                      imageAspect={
                        (cropDraft.rotate90 ?? 0) % 2 === 1
                          ? (sourceSizeRef.current.height || 1) / Math.max(1, sourceSizeRef.current.width)
                          : (sourceSizeRef.current.width || 1) / Math.max(1, sourceSizeRef.current.height)
                      }
                      guide={cropGuide}
                      onChange={setCropDraft}
                      onCycleGuide={() =>
                        setCropGuide((g) => CROP_GUIDES[(CROP_GUIDES.indexOf(g) + 1) % CROP_GUIDES.length])
                      }
                      onConfirm={confirmCropMode}
                      onCancel={cancelCropMode}
                      onReset={resetCropDraft}
                    />
                  )}
                </div>
              </div>
            ) : (
              <div style={{ color: "var(--text-2)" }}>
                Select a photograph in Library mode to start developing.
              </div>
            )}
          </div>
        </main>

        <ResizeHandle
          direction="vertical"
          side="right"
          isOpen={rightOpen}
          onResize={(dx) => setRightWidth(rightWidth - dx)}
          onToggleOpen={toggleRight}
          onResetSize={() => setRightWidth(300)}
        />

        {/* Right Sidebar: Sticky Header (Histogram + Tool Strip + Category Tabs) + Scrollable Develop Panels + Fixed Footer */}
        {rightOpen && (
          <aside className="sidebar-right sidebar-right-develop" style={{ width: effectiveRight }}>
          <div className={`dev-sticky-header ${rightBodyScrolled ? "scrolled" : ""}`}>
            <div
              className="panel-section"
              style={histogramCollapsed ? { padding: "7px 12px" } : undefined}
            >
              <button
                type="button"
                className="dev-histogram-toggle"
                onClick={() => setHistogramCollapsed((c) => !c)}
                title={histogramCollapsed ? "Expand Histogram" : "Collapse Histogram"}
                aria-expanded={!histogramCollapsed}
              >
                <span className="panel-title" style={{ marginBottom: histogramCollapsed ? 0 : undefined }}>
                  Histogram
                </span>
                <span style={{ color: "var(--text-2)", display: "inline-flex", alignItems: "center" }}>
                  {histogramCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </span>
              </button>
              {!histogramCollapsed && (
                <Histogram
                  sourceCanvas={canvasRef.current}
                  revision={histRev}
                  clipShadow={clipShadow}
                  clipHighlight={clipHighlight}
                  onToggleClipShadow={() => setClipShadow((s) => !s)}
                  onToggleClipHighlight={() => setClipHighlight((h) => !h)}
                />
              )}
            </div>

          {/* Lightroom Classic Tool Strip directly under Histogram */}
          <div className="tool-strip">
            <button
              data-tool="crop"
              className={`tool-strip-btn ${cropMode ? "active" : ""}`}
              disabled={!activeItem}
              onClick={() => {
                if (cropMode) confirmCropMode();
                else {
                  setMaskMode(false);
                  setHealMode(false);
                  enterCropMode();
                }
              }}
              title="Interactive Crop & Straighten (R)"
            >
              <Crop size={14} />
              <span>Crop</span>
            </button>
            <button
              data-tool="heal"
              className={`tool-strip-btn ${healMode ? "active" : ""}`}
              disabled={!activeItem}
              onClick={() => {
                setHealMode((v) => {
                  const next = !v;
                  if (next) {
                    setCropMode(false);
                    setMaskMode(false);
                    setEyedropperActive(false);
                  }
                  return next;
                });
              }}
              title="Spot Healing & Clone Brush (Q)"
            >
              <Bandage size={14} />
              <span>Heal</span>
              {recipeHealSpots.length > 0 && (
                <span className="tool-strip-badge">{recipeHealSpots.length}</span>
              )}
            </button>
            <button
              data-tool="mask"
              className={`tool-strip-btn ${maskMode ? "active" : ""}`}
              disabled={!activeItem}
              onClick={() => {
                setMaskMode((v) => {
                  const next = !v;
                  if (next) {
                    setCropMode(false);
                    setHealMode(false);
                    setEyedropperActive(false);
                    if (!activeMaskId && recipeMasks.length > 0) {
                      setActiveMaskId(recipeMasks[0].id);
                    }
                  }
                  return next;
                });
              }}
              title="Local Masking & AI Selective Edit (M)"
            >
              <Layers size={14} />
              <span>Mask</span>
              {recipeMasks.length > 0 && (
                <span className="tool-strip-badge">{recipeMasks.length}</span>
              )}
            </button>
            <button
              data-tool="wb"
              className={`tool-strip-btn ${eyedropperActive ? "active" : ""}`}
              disabled={!activeItem}
              onClick={() => {
                setEyedropperActive((a) => {
                  const next = !a;
                  if (next) {
                    setCropMode(false);
                    setMaskMode(false);
                    setHealMode(false);
                  }
                  return next;
                });
              }}
              title="White Balance Eyedropper (W)"
            >
              <Pipette size={14} />
              <span>WB</span>
            </button>
          </div>

          {/* Develop Right Sidebar Category Tabs (All | Color | AI | FX) */}
          <div className="dev-cat-tabs">
            {(
              [
                ["all", "All", false],
                ["color", "Color", colorModified],
                ["ai", "AI", aiModified],
                ["fx", "FX", fxModified],
              ] as const
            ).map(([id, label, mod]) => (
              <button
                key={id}
                data-cat={id}
                className={`dev-cat-tab ${devTab === id ? "active" : ""}`}
                onClick={() => {
                  setDevTab(id);
                  if (rightBodyRef.current) {
                    rightBodyRef.current.scrollTop = 0;
                    setRightBodyScrolled(false);
                  }
                }}
              >
                <span>{label}</span>
                {mod && <span className="panel-modified-dot" />}
              </button>
            ))}
          </div>
          </div>

          <div
            ref={rightBodyRef}
            className="dev-sidebar-scroll"
            onScroll={(e) => {
              const nextScrolled = e.currentTarget.scrollTop > 4;
              if (nextScrolled !== rightBodyScrolled) {
                setRightBodyScrolled(nextScrolled);
              }
            }}
          >
          {healMode && (
            <SpotHealPanel
              spots={recipeHealSpots}
              selectedSpotId={selectedSpotId}
              showPins={showHealPins}
              toolMode={healToolMode}
              brushRadius={healRadius}
              brushFeather={healFeather}
              brushOpacity={healOpacity}
              lamaInstalled={lamaInstalled}
              lamaDownloading={lamaDownloading}
              onDownloadLama={async () => {
                setLamaDownloading(true);
                setModelDownloadErr(null);
                try {
                  await studioApi.downloadModel("lama_inpaint");
                  setLamaInstalled(true);
                  const latest = getLatestRecipe();
                  if ((latest.healSpots ?? []).some((s) => s.mode === "erase")) {
                    void runAiRetouchPreview(latest);
                  }
                } catch (err) {
                  setModelDownloadErr(`LaMa download failed: ${String(err)}`);
                } finally {
                  setLamaDownloading(false);
                }
              }}
              onToolModeChange={setHealToolMode}
              onBrushRadiusChange={setHealRadius}
              onBrushFeatherChange={setHealFeather}
              onBrushOpacityChange={setHealOpacity}
              onTogglePins={setShowHealPins}
              onUpdateSelectedSpot={(patch, commit) => {
                const sel = recipeHealSpots.find((s) => s.id === selectedSpotId);
                if (sel) handleUpdateHealSpot({ ...sel, ...patch }, commit);
              }}
              onDeleteSelected={handleDeleteSelectedSpot}
              onClearAll={() => {
                setSelectedSpotId(null);
                applyHealSpotsUpdate([], true, "Clear All Heal Spots");
              }}
            />
          )}

          {maskMode && (
            <MaskingPanel
              masks={recipeMasks}
              activeMaskId={activeMaskId}
              showOverlay={showMaskRedOverlay}
              overlayMode={maskOverlayMode}
              brushRadius={brushRadius}
              brushMode={maskBrushMode}
              brushFlow={brushFlow}
              brushDensity={brushDensity}
              brushAutoMask={brushAutoMask}
              brushAutoMaskSensitivity={brushAutoMaskSensitivity}
              colorPicking={maskColorPicking}
              aiMaskLoading={aiMaskLoading}
              detectedPeopleCount={detectedPeopleCount}
              selectedPersonIndex={selectedPersonIndex}
              onSelectPersonIndex={setSelectedPersonIndex}
              onSelectMask={(id) => {
                setActiveMaskId(id);
                setMaskColorPicking(false);
                const sel = recipeMasks.find((m) => m.id === id);
                setMaskBrushMode(sel?.type === "brush" ? "add" : "off");
                setShowMaskRedOverlay(true);
              }}
              onAddMask={handleAddMask}
              onUpdateMask={handleUpdateMask}
              onDuplicateMask={(id) => {
                const src = recipeMasks.find((m) => m.id === id);
                if (!src || recipeMasks.length >= 8) return;
                const dup: LocalMaskLayer = {
                  ...JSON.parse(JSON.stringify(src)),
                  id: `mask_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                  name: `${src.name} Copy`,
                };
                const nextMasks = [...recipeMasks, dup];
                setActiveMaskId(dup.id);
                void updateActiveRecipe({ ...getLatestRecipe(), masks: nextMasks }, true);
              }}
              onDeleteMask={handleDeleteMask}
              onToggleOverlay={setShowMaskRedOverlay}
              onOverlayModeChange={setMaskOverlayMode}
              onBrushRadiusChange={setBrushRadius}
              onBrushModeChange={setMaskBrushMode}
              onBrushFlowChange={setBrushFlow}
              onBrushDensityChange={setBrushDensity}
              onBrushAutoMaskChange={setBrushAutoMask}
              onBrushAutoMaskSensitivityChange={setBrushAutoMaskSensitivity}
              onToggleColorPicking={setMaskColorPicking}
              onSliderInteract={() => {
                if (showMaskRedOverlay) setShowMaskRedOverlay(false);
              }}
            />
          )}

          {/* Pro RAW & Camera Profile Panel */}
          {showColor && (
          <div className="dev-group-color">
          <CollapsiblePanel
            panelId="raw_profile"
            accent="raw"
            title={`RAW & Profile${detectedBrand ? ` (${detectedBrand})` : ""}`}
            defaultOpen={true}
            onReset={() => void updateActiveRecipe({ ...getLatestRecipe(), raw: defaultRawSettings() }, true)}
          >
            <input
              ref={dcpInputRef}
              type="file"
              accept=".dcp,.icc,.icm"
              style={{ display: "none" }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file || !activeItem) return;
                const imported = await studioApi.importDcpProfile(file);
                const listRes = await studioApi.listCameraProfiles(activeItem.id);
                setCameraProfiles(listRes.profiles);
                patchRaw({ profile: imported.id }, true);
                e.target.value = "";
              }}
            />
            <div style={{ marginBottom: 8 }}>
              <label className="label-sm">Process Version</label>
              <select
                className="select"
                value={rawSettings.processVersion ?? "v7"}
                onChange={(e) =>
                  patchRaw(
                    { processVersion: e.target.value as NonNullable<RawSettings["processVersion"]> },
                    true
                  )
                }
                title="Switch RAW Engine Process Version (v7 Capture One Classic default, v6 Balanced Film, v5 Legacy)"
              >
                <option value="v7">Process v7 — Capture One Classic (Default)</option>
                <option value="v6">Process v6 — Balanced Film</option>
                <option value="v5">Process v5 — Legacy</option>
              </select>
            </div>
            <div style={{ marginBottom: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4, gap: 4 }}>
                <label className="label-sm" style={{ marginBottom: 0 }}>
                  Camera Profile
                </label>
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <button
                    className="btn"
                    style={{ padding: "1px 6px", fontSize: 10 }}
                    onClick={() => setShowProfileBrowser((v) => !v)}
                    title="Open Profile Browser with 60fps Hover-to-Preview & Favorites"
                  >
                    Browse
                  </button>
                  <button
                    className="btn"
                    style={{ padding: "1px 6px", fontSize: 10 }}
                    onClick={() => dcpInputRef.current?.click()}
                    title="Import Adobe .dcp or Capture One .icc / .icm Camera Profile"
                  >
                    + .dcp/.icc
                  </button>
                </div>
              </div>
              <ProfileBrowserModal
                open={showProfileBrowser}
                profiles={cameraProfiles}
                activeProfileId={rawSettings.profile}
                cameraModel={activeItem?.cameraModel}
                cameraDefaultProfileId={
                  activeItem?.cameraModel ? cameraDefaultProfiles[activeItem.cameraModel] ?? null : null
                }
                onSelectProfile={(id) => {
                  setHoveredProfileId(null);
                  patchRaw({ profile: id }, true);
                }}
                onHoverProfile={(id) => setHoveredProfileId(id)}
                onImportProfile={() => dcpInputRef.current?.click()}
                onSetCameraDefault={
                  activeItem?.cameraModel
                    ? async (profId) => {
                        const cm = activeItem.cameraModel!;
                        const nextMap = { ...cameraDefaultProfiles, [cm]: profId };
                        const updated = await studioApi.updateSystemSettings({
                          cameraDefaultProfiles: nextMap,
                        });
                        setCameraDefaultProfiles(updated.settings.cameraDefaultProfiles ?? nextMap);
                      }
                    : undefined
                }
                onClose={() => {
                  setHoveredProfileId(null);
                  setShowProfileBrowser(false);
                }}
              />
              <select
                className="select"
                value={rawSettings.profile}
                onChange={(e) => patchRaw({ profile: e.target.value }, true)}
              >
                {cameraProfiles.length > 0 ? (
                  Array.from(new Set(cameraProfiles.map((p) => p.group))).map((group) => (
                    <optgroup key={group} label={group}>
                      {cameraProfiles
                        .filter((p) => p.group === group)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </optgroup>
                  ))
                ) : (
                  <>
                    <option value="pro_standard">Pro Standard (Capture One Engine)</option>
                    <option value="camera_match">Camera Match (As Shot)</option>
                    <option value="standard">Lumina Standard</option>
                    <option value="portrait">Lumina Studio Portrait</option>
                    <option value="neutral">Lumina Neutral</option>
                    <option value="flat">Lumina Flat / Log</option>
                  </>
                )}
              </select>
            </div>

            {/* Phase 125: Capture One Base Characteristics — Independent Base Curve */}
            <div style={{ marginBottom: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <label className="label-sm" style={{ marginBottom: 0 }}>
                  Base Curve
                </label>
                {rawSettings.profile === "camera_match" && (
                  <span style={{ fontSize: 9.5, color: "var(--text-2)" }}>Auto (Camera Match)</span>
                )}
              </div>
              <select
                className="select"
                disabled={rawSettings.profile === "camera_match"}
                style={rawSettings.profile === "camera_match" ? { opacity: 0.55 } : undefined}
                value={rawSettings.baseCurve ?? "film_standard"}
                onChange={(e) =>
                  patchRaw(
                    { baseCurve: e.target.value as NonNullable<RawSettings["baseCurve"]> },
                    true
                  )
                }
                title={
                  rawSettings.profile === "camera_match"
                    ? "Switch Color Profile to Pro Standard (or .dcp / .icc) to customize Base Curve"
                    : "Capture One Base Characteristics Tone Curve"
                }
              >
                <option value="film_standard">Film Standard (Capture One Default)</option>
                <option value="film_high_contrast">Film High Contrast (Editorial / Studio)</option>
                <option value="film_extra_shadow">Film Extra Shadow (Backlit / Wedding)</option>
                <option value="linear">Linear Response (Flat / Custom Grading)</option>
              </select>
            </div>

            {/* Phase 128: Capture One-Grade Dual-Radius RAW Capture Sharpening (ISO-Adaptive) */}
            <div style={{ marginBottom: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                <label className="label-sm" style={{ marginBottom: 0 }}>
                  Capture Sharpening
                </label>
                {activeItem?.iso ? (
                  <span style={{ fontSize: 9.5, color: "var(--text-2)" }}>ISO {activeItem.iso} Adaptive</span>
                ) : null}
              </div>
              <select
                className="select"
                value={rawSettings.captureSharpening ?? "capture_one"}
                onChange={(e) =>
                  patchRaw(
                    { captureSharpening: e.target.value as NonNullable<RawSettings["captureSharpening"]> },
                    true
                  )
                }
                title="Dual-Radius OLPF Deconvolution (0.8px + 1.7px, ISO-Adaptive Threshold, 1:1 with Export)"
              >
                <option value="off">Off (Raw Unsharpened)</option>
                <option value="natural">Natural (Subtle OLPF)</option>
                <option value="capture_one">Capture One (Default)</option>
                <option value="crisp">Crisp (Max Micro-Detail)</option>
              </select>
            </div>

            <SliderControl
              label="Profile Amount"
              value={rawSettings.profileAmount ?? 1.0}
              min={0}
              max={1.5}
              step={0.05}
              defaultValue={1.0}
              onChange={(v) => patchRaw({ profileAmount: v }, false)}
              onCommit={commitRecipe}
            />

            <div style={{ marginBottom: 8 }}>
              <label className="label-sm">White Balance</label>
              <select
                className="select"
                value={rawSettings.wbPreset}
                onChange={(e) => {
                  const preset = e.target.value as RawSettings["wbPreset"];
                  const vals = WB_PRESETS[preset];
                  if (vals) {
                    const nextTemp =
                      preset === "as_shot"
                        ? 0
                        : Math.round(kelvinOffsetBetween(vals.kelvin, effectiveRawWb?.kelvin ?? 5500));
                    const nextTint =
                      preset === "as_shot"
                        ? 0
                        : Math.round(
                            Math.max(-100, Math.min(100, vals.tint - (effectiveRawWb?.tint ?? 0)))
                          );
                    void updateActiveRecipe(
                      {
                        ...recipe,
                        raw: { ...rawSettings, wbPreset: preset },
                        basic: { ...recipe.basic, temperature: nextTemp, tint: nextTint },
                      },
                      true
                    );
                  } else {
                    patchRaw({ wbPreset: preset }, true);
                  }
                }}
              >
                <option value="as_shot">
                  {effectiveRawWb ? `As Shot (${effectiveRawWb.kelvin}K)` : "As Shot"}
                </option>
                <option value="daylight">Daylight (5500K)</option>
                <option value="cloudy">Cloudy (6500K)</option>
                <option value="shade">Shade (7500K)</option>
                <option value="tungsten">Tungsten (3200K)</option>
                <option value="fluorescent">Fluorescent (3800K)</option>
                <option value="flash">Flash (5500K)</option>
                <option value="custom">Custom</option>
              </select>
            </div>

            <div style={{ marginBottom: 8 }}>
              <label className="label-sm">Highlight Reconstruction (rawpy 16-bit)</label>
              <select
                className="select"
                value={rawSettings.highlightMode}
                onChange={(e) =>
                  patchRaw({ highlightMode: e.target.value as RawSettings["highlightMode"] }, true)
                }
              >
                <option value="blend">Blend (Natural Recovery)</option>
                <option value="rebuild">Rebuild (Max Highlight Detail)</option>
                <option value="clip">Clip (Fastest)</option>
              </select>
            </div>

            <div style={{ display: "flex", gap: 12, marginBottom: 8, fontSize: 11 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={rawSettings.chromaticAberration}
                  onChange={(e) => patchRaw({ chromaticAberration: e.target.checked }, true)}
                />
                Auto CA
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={rawSettings.hotPixelClean}
                  onChange={(e) => patchRaw({ hotPixelClean: e.target.checked }, true)}
                />
                Hot-Pixel Clean
              </label>
            </div>

            <button
              className="btn"
              style={{ width: "100%", justifyContent: "center" }}
              disabled={!activeItem || rawLoading}
              onClick={() => void handleRedecodeRaw()}
            >
              <RefreshCw size={13} /> {rawLoading ? "Decoding 16-bit RAW..." : "Re-decode 16-bit RAW"}
            </button>
          </CollapsiblePanel>

          {/* Lightroom Basic Develop */}
          <CollapsiblePanel
            title="Basic Tone & WB"
            defaultOpen={true}
            modified={Object.values(recipe.basic).some((v) => Math.abs(Number(v)) > 1e-4)}
            rightSlot={
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <button
                  className="btn"
                  style={{ padding: "1px 6px", fontSize: 10, color: "#93c5fd" }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleAutoWb();
                  }}
                  disabled={!activeItem}
                  title="Neutral-Weighted Auto White Balance (Bradford)"
                >
                  Auto WB
                </button>
                <button
                  className="btn"
                  style={{ padding: "1px 7px", fontSize: 10, color: "var(--accent)" }}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleAutoTone();
                  }}
                  disabled={!activeItem}
                  title="Portrait-Safe 1-Click Auto Tone"
                >
                  Auto
                </button>
              </div>
            }
            onReset={() => void updateActiveRecipe({ ...getLatestRecipe(), basic: defaultRecipe().basic }, true)}
          >
            <SliderControl
              label="Temp"
              value={
                effectiveRawWb
                  ? kelvinToTempSlider(offsetToDisplayKelvin(recipe.basic.temperature, effectiveRawWb.kelvin))
                  : recipe.basic.temperature
              }
              min={-100}
              max={100}
              step={effectiveRawWb ? 0.5 : 1}
              defaultValue={effectiveRawWb ? kelvinToTempSlider(effectiveRawWb.kelvin) : 0}
              gradientClass="lr-grad-temp"
              formatValue={(v) =>
                effectiveRawWb
                  ? `${offsetToDisplayKelvin(recipe.basic.temperature, effectiveRawWb.kelvin)}K`
                  : v > 0
                    ? `+${Math.round(v)}`
                    : `${Math.round(v)}`
              }
              onChange={(v) => {
                if (effectiveRawWb) {
                  const asShotPos = kelvinToTempSlider(effectiveRawWb.kelvin);
                  if (Math.abs(v - asShotPos) < 0.25) {
                    patchBasic("temperature", 0);
                  } else {
                    const tgtK = tempSliderToKelvin(v);
                    patchBasic("temperature", Math.round(kelvinOffsetBetween(tgtK, effectiveRawWb.kelvin)));
                  }
                } else {
                  patchBasic("temperature", v);
                }
              }}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Tint"
              value={
                effectiveRawWb
                  ? Math.max(-150, Math.min(150, effectiveRawWb.tint + recipe.basic.tint))
                  : recipe.basic.tint
              }
              min={effectiveRawWb ? -150 : -100}
              max={effectiveRawWb ? 150 : 100}
              defaultValue={effectiveRawWb ? effectiveRawWb.tint : 0}
              gradientClass="lr-grad-tint"
              formatValue={(v) => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`)}
              onChange={(v) => {
                if (effectiveRawWb) {
                  patchBasic("tint", Math.round(Math.max(-100, Math.min(100, v - effectiveRawWb.tint))));
                } else {
                  patchBasic("tint", v);
                }
              }}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Exposure"
              value={recipe.basic.exposure}
              min={-5}
              max={5}
              step={0.05}
              gradientClass="lr-grad-tone"
              formatValue={(v) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2))}
              onChange={(v) => patchBasic("exposure", v)}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Contrast"
              value={recipe.basic.contrast}
              min={-100}
              max={100}
              gradientClass="lr-grad-contrast"
              onChange={(v) => patchBasic("contrast", v)}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Brightness"
              value={recipe.basic.brightness ?? 0}
              min={-100}
              max={100}
              gradientClass="lr-grad-tone"
              onChange={(v) => patchBasic("brightness", v)}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Highlights"
              value={recipe.basic.highlights}
              min={-100}
              max={100}
              gradientClass="lr-grad-tone"
              onChange={(v) => patchBasic("highlights", v)}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Shadows"
              value={recipe.basic.shadows}
              min={-100}
              max={100}
              gradientClass="lr-grad-tone"
              onChange={(v) => patchBasic("shadows", v)}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Whites"
              value={recipe.basic.whites}
              min={-100}
              max={100}
              gradientClass="lr-grad-tone"
              onChange={(v) => patchBasic("whites", v)}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Blacks"
              value={recipe.basic.blacks}
              min={-100}
              max={100}
              gradientClass="lr-grad-tone"
              onChange={(v) => patchBasic("blacks", v)}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Texture"
              value={recipe.basic.texture ?? 0}
              min={-100}
              max={100}
              onChange={(v) => patchBasic("texture", v)}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Structure"
              value={recipe.basic.structure ?? 0}
              min={-100}
              max={100}
              onChange={(v) => patchBasic("structure", v)}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Clarity"
              value={recipe.basic.clarity ?? 0}
              min={-100}
              max={100}
              onChange={(v) => patchBasic("clarity", v)}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Dehaze"
              value={recipe.basic.dehaze}
              min={-100}
              max={100}
              onChange={(v) => patchBasic("dehaze", v)}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Vibrance"
              value={recipe.basic.vibrance}
              min={-100}
              max={100}
              gradientClass="lr-grad-vibrance"
              onChange={(v) => patchBasic("vibrance", v)}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Saturation"
              value={recipe.basic.saturation}
              min={-100}
              max={100}
              gradientClass="lr-grad-sat"
              onChange={(v) => patchBasic("saturation", v)}
              onCommit={commitRecipe}
            />
          </CollapsiblePanel>

          {/* Interactive Tone Curve */}
          <CollapsiblePanel
            title="Tone Curve"
            defaultOpen={false}
            modified={toneCurveModified}
            onReset={() =>
              void updateActiveRecipe(
                { ...getLatestRecipe(), toneCurve: defaultRecipe().toneCurve },
                true,
                "Reset Tone Curve"
              )
            }
          >
            <ToneCurveEditor
              value={recipe.toneCurve}
              onChange={(toneCurve) => void updateActiveRecipe({ ...getLatestRecipe(), toneCurve }, false)}
              onCommit={commitRecipe}
              sourceCanvas={canvasRef.current}
              histRev={histRev}
              channel={curveChannel}
              onChannelChange={setCurveChannel}
              tatActive={curveTatActive}
              onToggleTat={() => {
                setCurveTatActive((v) => {
                  const next = !v;
                  if (next) {
                    setEyedropperActive(false);
                    setPcPickerActive(false);
                    setFocusPickActive(false);
                    setLightPickActive(false);
                  } else {
                    setCurveTatHoverVal(null);
                  }
                  return next;
                });
              }}
              tatHoverValue={curveTatHoverVal}
            />
          </CollapsiblePanel>

          {/* 8-Band HSL / Color Mixer (Lightroom-Style Gradient Tracks + Per-Color Swatch Mode) */}
          <CollapsiblePanel
            title="HSL / Color Mixer"
            defaultOpen={false}
            onReset={() => void updateActiveRecipe({ ...getLatestRecipe(), hsl: defaultRecipe().hsl }, true)}
            rightSlot={
              <div className="mode-tabs">
                {(["hue", "saturation", "luminance", "color"] as const).map((t) => (
                  <button
                    key={t}
                    className={`mode-tab ${hslTab === t ? "active" : ""}`}
                    style={{ padding: "2px 6px", fontSize: 10 }}
                    onClick={() => setHslTab(t)}
                  >
                    {t === "hue" ? "H" : t === "saturation" ? "S" : t === "luminance" ? "L" : "Color"}
                  </button>
                ))}
              </div>
            }
          >
            {hslTab === "color" ? (() => {
              const activeBand = HSL_BANDS.find((b) => b.key === hslSelectedBand) ?? HSL_BANDS[1];
              const bandHasEdits = (k: keyof HSLChannels) =>
                Math.abs(recipe.hsl.hue[k]) > 1e-4 ||
                Math.abs(recipe.hsl.saturation[k]) > 1e-4 ||
                Math.abs(recipe.hsl.luminance[k]) > 1e-4;
              return (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                      {HSL_BANDS.map((band) => {
                        const sel = band.key === activeBand.key;
                        const edited = bandHasEdits(band.key);
                        return (
                          <button
                            key={band.key}
                            type="button"
                            title={band.label}
                            onClick={() => setHslSelectedBand(band.key)}
                            style={{
                              position: "relative",
                              width: 20,
                              height: 20,
                              borderRadius: "50%",
                              border: sel ? "2px solid #ffffff" : "1px solid rgba(255,255,255,0.22)",
                              background: band.color,
                              cursor: "pointer",
                              padding: 0,
                              boxShadow: sel ? `0 0 0 2px ${band.color}66` : "none",
                            }}
                          >
                            {edited && (
                              <span
                                style={{
                                  position: "absolute",
                                  bottom: -4,
                                  left: "50%",
                                  transform: "translateX(-50%)",
                                  width: 4,
                                  height: 4,
                                  borderRadius: "50%",
                                  background: "var(--accent)",
                                }}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                    {bandHasEdits(activeBand.key) && (
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: "2px 6px", fontSize: 10 }}
                        onClick={() => {
                          const latest = getLatestRecipe();
                          void updateActiveRecipe(
                            {
                              ...latest,
                              hsl: {
                                hue: { ...latest.hsl.hue, [activeBand.key]: 0 },
                                saturation: { ...latest.hsl.saturation, [activeBand.key]: 0 },
                                luminance: { ...latest.hsl.luminance, [activeBand.key]: 0 },
                              },
                            },
                            true
                          );
                        }}
                      >
                        Reset {activeBand.label}
                      </button>
                    )}
                  </div>
                  {(["hue", "saturation", "luminance"] as const).map((ch) => (
                    <SliderControl
                      key={ch}
                      label={`${activeBand.label} ${ch === "hue" ? "Hue" : ch === "saturation" ? "Saturation" : "Luminance"}`}
                      value={recipe.hsl[ch][activeBand.key]}
                      min={-100}
                      max={100}
                      trackGradient={getHslTrackGradient(activeBand, ch)}
                      onChange={(v) =>
                        void updateActiveRecipe(
                          {
                            ...recipe,
                            hsl: {
                              ...recipe.hsl,
                              [ch]: { ...recipe.hsl[ch], [activeBand.key]: v },
                            },
                          },
                          false
                        )
                      }
                      onCommit={commitRecipe}
                    />
                  ))}
                </div>
              );
            })() : (
              HSL_BANDS.map((band) => (
                <div key={band.key} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      background: band.color,
                      flexShrink: 0,
                      marginBottom: 8,
                    }}
                  />
                  <div style={{ flex: 1 }}>
                    <SliderControl
                      label={band.label}
                      value={recipe.hsl[hslTab][band.key]}
                      min={-100}
                      max={100}
                      trackGradient={getHslTrackGradient(band, hslTab)}
                      onChange={(v) =>
                        void updateActiveRecipe(
                          {
                            ...recipe,
                            hsl: {
                              ...recipe.hsl,
                              [hslTab]: { ...recipe.hsl[hslTab], [band.key]: v },
                            },
                          },
                          false
                        )
                      }
                      onCommit={commitRecipe}
                    />
                  </div>
                </div>
              ))
            )}
          </CollapsiblePanel>

          {/* Point Color (Lightroom 2024+ Targeted 3D Swatch Grading) */}
          <CollapsiblePanel
            title="Point Color"
            defaultOpen={false}
            modified={pointColors.length > 0}
            onReset={() => {
              setPcVisualize(false);
              void updateActiveRecipe({ ...getLatestRecipe(), pointColor: [] }, true, "Reset Point Color");
            }}
            rightSlot={
              <button
                className={`btn ${pcPickerActive ? "btn-primary" : ""}`}
                style={{ padding: "2px 6px", fontSize: 10 }}
                disabled={!activeItem || pointColors.length >= 4}
                onClick={(e) => {
                  e.stopPropagation();
                  setEyedropperActive(false);
                  setPcPickerActive((v) => !v);
                }}
                title="Pick a target color directly on the photo (up to 4 swatches)"
              >
                <Pipette size={11} /> {pcPickerActive ? "Click Photo..." : "Pick"}
              </button>
            }
          >
            {pointColors.length === 0 ? (
              <div style={{ fontSize: 11, color: "var(--text-2)" }}>
                Click <strong>Pick</strong> then click any skin, dress, or sky color on the photo to grade it surgically.
              </div>
            ) : (
              <div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                  {pointColors.map((sw, idx) => {
                    const active = idx === activePcIdx;
                    const bg = `hsl(${sw.srcHue}, ${Math.round(sw.srcSat * 100)}%, ${Math.round(sw.srcLum * 55 + 15)}%)`;
                    return (
                      <div
                        key={sw.id}
                        onClick={() => setActivePcIdx(idx)}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 5,
                          padding: "3px 7px",
                          borderRadius: 999,
                          cursor: "pointer",
                          border: active ? "1px solid var(--accent)" : "1px solid var(--border)",
                          background: active ? "rgba(59,130,246,0.20)" : "rgba(255,255,255,0.03)",
                          fontSize: 10.5,
                        }}
                      >
                        <span
                          style={{
                            width: 10,
                            height: 10,
                            borderRadius: "50%",
                            background: bg,
                            border: "1px solid rgba(255,255,255,0.4)",
                          }}
                        />
                        <span>#{idx + 1}</span>
                        <span
                          role="button"
                          title="Remove swatch"
                          onClick={(e) => {
                            e.stopPropagation();
                            const next = pointColors.filter((_, i) => i !== idx);
                            setActivePcIdx(Math.max(0, Math.min(activePcIdx, next.length - 1)));
                            if (next.length === 0) setPcVisualize(false);
                            void updateActiveRecipe({ ...recipe, pointColor: next }, true, "Remove Point Color");
                          }}
                          style={{ color: "var(--text-2)", fontSize: 11 }}
                        >
                          ×
                        </span>
                      </div>
                    );
                  })}
                </div>
                {pointColors[activePcIdx] && (
                  <>
                    <SliderControl
                      label="Hue Shift"
                      value={pointColors[activePcIdx].hueShift}
                      min={-100}
                      max={100}
                      onChange={(v) => patchPointColorAt(activePcIdx, { hueShift: v })}
                      onCommit={commitRecipe}
                    />
                    <SliderControl
                      label="Saturation Shift"
                      value={pointColors[activePcIdx].satShift}
                      min={-100}
                      max={100}
                      onChange={(v) => patchPointColorAt(activePcIdx, { satShift: v })}
                      onCommit={commitRecipe}
                    />
                    <SliderControl
                      label="Luminance Shift"
                      value={pointColors[activePcIdx].lumShift}
                      min={-100}
                      max={100}
                      onChange={(v) => patchPointColorAt(activePcIdx, { lumShift: v })}
                      onCommit={commitRecipe}
                    />
                    <SliderControl
                      label="Range"
                      value={pointColors[activePcIdx].range}
                      min={10}
                      max={100}
                      defaultValue={50}
                      onChange={(v) => patchPointColorAt(activePcIdx, { range: v })}
                      onCommit={commitRecipe}
                    />
                    <label
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        fontSize: 11,
                        marginTop: 4,
                        cursor: "pointer",
                        color: pcVisualize ? "var(--accent)" : "var(--text-1)",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={pcVisualize}
                        onChange={(e) => setPcVisualize(e.target.checked)}
                      />
                      Visualize Range
                    </label>
                  </>
                )}
              </div>
            )}
          </CollapsiblePanel>

          {/* 3-Way + Global Interactive Color Grading */}
          <CollapsiblePanel
            title="Color Grading"
            defaultOpen={false}
            modified={JSON.stringify(recipe.colorGrading) !== JSON.stringify(defaultRecipe().colorGrading)}
            onReset={() =>
              void updateActiveRecipe({ ...getLatestRecipe(), colorGrading: defaultRecipe().colorGrading }, true)
            }
          >
            <ColorGradingPanel
              value={recipe.colorGrading}
              onChange={(colorGrading) => void updateActiveRecipe({ ...recipe, colorGrading }, false)}
              onCommit={commitRecipe}
            />
          </CollapsiblePanel>

          {/* Lightroom Classic Camera Calibration (Linear 3x3 Primaries + Shadows Tint) */}
          <CollapsiblePanel
            title="Calibration"
            defaultOpen={false}
            modified={calibrationModified}
            onReset={() =>
              void updateActiveRecipe(
                { ...getLatestRecipe(), calibration: defaultCalibration() },
                true,
                "Reset Calibration"
              )
            }
          >
            <div style={{ fontSize: 10, fontWeight: 600, color: "var(--text-2)", letterSpacing: 0.4, marginBottom: 4 }}>
              SHADOWS
            </div>
            <SliderControl
              label="Tint"
              value={calibration.shadowsTint}
              min={-100}
              max={100}
              onChange={(v) => patchCalibration({ shadowsTint: v })}
              onCommit={commitRecipe}
            />

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 10,
                fontWeight: 600,
                color: "var(--text-2)",
                letterSpacing: 0.4,
                marginTop: 8,
                marginBottom: 4,
              }}
            >
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#ef4444" }} />
              RED PRIMARY
            </div>
            <SliderControl
              label="Hue"
              value={calibration.redHue}
              min={-100}
              max={100}
              onChange={(v) => patchCalibration({ redHue: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Saturation"
              value={calibration.redSat}
              min={-100}
              max={100}
              onChange={(v) => patchCalibration({ redSat: v })}
              onCommit={commitRecipe}
            />

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 10,
                fontWeight: 600,
                color: "var(--text-2)",
                letterSpacing: 0.4,
                marginTop: 8,
                marginBottom: 4,
              }}
            >
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#22c55e" }} />
              GREEN PRIMARY
            </div>
            <SliderControl
              label="Hue"
              value={calibration.greenHue}
              min={-100}
              max={100}
              onChange={(v) => patchCalibration({ greenHue: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Saturation"
              value={calibration.greenSat}
              min={-100}
              max={100}
              onChange={(v) => patchCalibration({ greenSat: v })}
              onCommit={commitRecipe}
            />

            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 10,
                fontWeight: 600,
                color: "var(--text-2)",
                letterSpacing: 0.4,
                marginTop: 8,
                marginBottom: 4,
              }}
            >
              <span style={{ width: 7, height: 7, borderRadius: "50%", background: "#3b82f6" }} />
              BLUE PRIMARY
            </div>
            <SliderControl
              label="Hue"
              value={calibration.blueHue}
              min={-100}
              max={100}
              onChange={(v) => patchCalibration({ blueHue: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Saturation"
              value={calibration.blueSat}
              min={-100}
              max={100}
              onChange={(v) => patchCalibration({ blueSat: v })}
              onCommit={commitRecipe}
            />
          </CollapsiblePanel>
          </div>
          )}

          {/* Meitu / Evoto-Style AI Studio Command Deck & Categorized AI Modules */}
          {showAi && (
          <div className="dev-group-ai">
          {(() => {
            const activeAiCount = [
              recipe.retouch.enabled,
              faceReshape.enabled,
              bodyReshape.enabled,
              backdropReplace.enabled,
              aiDenoise.enabled,
              lensBlur.enabled,
              makeup.enabled,
              relighting.enabled,
              skyReplace.enabled,
              colorTransfer.enabled,
            ].filter(Boolean).length;
            const meituPresets = [
              {
                id: "meitu_natural",
                label: "Natural Glow",
                sub: "Pore-safe · Soft V",
                dot: "#f9a8d4",
                retouch: {
                  skinSmooth: 0.48,
                  texturePreserve: 0.68,
                  skinWhiten: 0.22,
                  skinRosy: 0.18,
                  evenSkinTone: 0.32,
                  blemishRemoval: 0.45,
                  darkCircleRemoval: 0.30,
                  eyeBrighten: 0.25,
                  teethWhiten: 0.22,
                },
                face: { enabled: true, faceSlim: 0.22, jawline: 0.18, cheekbone: 0.10, eyeEnlarge: 0.15, noseSlim: 0.12, smile: 0.0, chinLength: 0.0 },
                makeup: null,
              },
              {
                id: "korean_glow",
                label: "Korean Glow",
                sub: "Fair · Rosy · Lip",
                dot: "#fda4af",
                retouch: {
                  skinSmooth: 0.56,
                  texturePreserve: 0.62,
                  skinWhiten: 0.38,
                  skinRosy: 0.26,
                  evenSkinTone: 0.40,
                  blemishRemoval: 0.50,
                  darkCircleRemoval: 0.34,
                  eyeBrighten: 0.30,
                  teethWhiten: 0.28,
                },
                face: { enabled: true, faceSlim: 0.28, jawline: 0.24, cheekbone: 0.14, eyeEnlarge: 0.22, noseSlim: 0.18, smile: 0.08, chinLength: 0.0 },
                makeup: { enabled: true, preset: "korean_glow", lipAmount: 0.32, lipColor: "#d86b7a", lipGloss: 0.35, blushAmount: 0.26, blushColor: "#f08e9a", eyeshadowAmount: 0.16, eyeshadowColor: "#b88272", eyebrowAmount: 0.18, contourAmount: 0.15 },
              },
              {
                id: "cosplay_glass",
                label: "Cosplay Glass",
                sub: "Porcelain · Big Eye",
                dot: "#c084fc",
                retouch: {
                  skinSmooth: 0.65,
                  texturePreserve: 0.55,
                  skinWhiten: 0.45,
                  skinRosy: 0.22,
                  evenSkinTone: 0.45,
                  blemishRemoval: 0.55,
                  darkCircleRemoval: 0.40,
                  eyeBrighten: 0.36,
                  teethWhiten: 0.32,
                },
                face: { enabled: true, faceSlim: 0.35, jawline: 0.30, cheekbone: 0.18, eyeEnlarge: 0.32, noseSlim: 0.25, smile: 0.10, chinLength: 0.05 },
                makeup: { enabled: true, preset: "cosplay_glass", lipAmount: 0.44, lipColor: "#d95b72", lipGloss: 0.55, blushAmount: 0.34, blushColor: "#f2859a", eyeshadowAmount: 0.25, eyeshadowColor: "#c8888a", eyebrowAmount: 0.22, contourAmount: 0.26 },
              },
              {
                id: "clean_men",
                label: "Clean Men",
                sub: "Texture · Jawline",
                dot: "#60a5fa",
                retouch: {
                  skinSmooth: 0.28,
                  texturePreserve: 0.80,
                  skinWhiten: 0.0,
                  skinRosy: 0.0,
                  evenSkinTone: 0.25,
                  blemishRemoval: 0.55,
                  darkCircleRemoval: 0.32,
                  eyeBrighten: 0.16,
                  teethWhiten: 0.20,
                },
                face: { enabled: true, faceSlim: 0.10, jawline: 0.16, cheekbone: 0.0, eyeEnlarge: 0.0, noseSlim: 0.08, smile: 0.0, chinLength: 0.0 },
                makeup: null,
              },
            ];
            return (
              <div className="ai-deck">
                <div className="ai-deck-top">
                  <span className="ai-deck-title">
                    <Sparkles size={13} color="#c084fc" />
                    AI Studio
                    {activeAiCount > 0 && (
                      <span className="ai-active-pill">{activeAiCount} ON</span>
                    )}
                  </span>
                  <div className="ai-deck-pills">
                    <button
                      type="button"
                      className={`ai-mini-pill${autoAi ? " on" : ""}`}
                      onClick={() => setAutoAi((v) => !v)}
                      title="Auto-Apply AI preview after 350ms"
                    >
                      Auto
                    </button>
                    <button
                      type="button"
                      className={`ai-mini-pill${showMaskOverlay ? " on" : ""}`}
                      onClick={() => {
                        const nextMask = !showMaskOverlay;
                        setShowMaskOverlay(nextMask);
                        if (recipe.retouch.enabled) {
                          void runAiRetouchPreview(recipe, nextMask);
                        }
                      }}
                      title="Overlay AI Skin / Backdrop segmentation masks"
                    >
                      Mask
                    </button>
                    <button
                      type="button"
                      className="ai-mini-pill"
                      onClick={() => {
                        const latest = getLatestRecipe();
                        const def = defaultRecipe();
                        const nextRec: EditRecipe = {
                          ...latest,
                          retouch: {
                            ...def.retouch,
                            backdropClean: latest.retouch.backdropClean ?? 0,
                            backdropWhiten: latest.retouch.backdropWhiten ?? 0,
                          },
                          faceReshape: defaultFaceReshape(),
                          makeup: defaultMakeup(),
                        };
                        void updateActiveRecipe(nextRec, true, "Reset Meitu Beauty");
                        scheduleAutoAi(nextRec);
                      }}
                      title="Reset Portrait Beauty (Skin, Face & Makeup)"
                    >
                      <RotateCcw size={10} />
                    </button>
                  </div>
                </div>

                <div className="ai-preset-grid">
                  {meituPresets.map((preset) => {
                    const isActivePreset =
                      (recipe.retouch.beautyPreset ?? "custom") === preset.id &&
                      recipe.retouch.enabled;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`ai-preset-card${isActivePreset ? " active" : ""}`}
                        onClick={() => {
                          const latest = getLatestRecipe();
                          const nextRec: EditRecipe = {
                            ...latest,
                            retouch: {
                              ...latest.retouch,
                              ...preset.retouch,
                              enabled: true,
                              masterStrength: latest.retouch.masterStrength ?? 1.0,
                              beautyPreset: preset.id,
                            },
                            faceReshape: {
                              ...(latest.faceReshape ?? defaultFaceReshape()),
                              ...preset.face,
                            },
                            makeup: preset.makeup
                              ? { ...defaultMakeup(), ...preset.makeup }
                              : { ...defaultMakeup(), enabled: false },
                          };
                          void updateActiveRecipe(nextRec, true, `Meitu Preset: ${preset.label}`);
                          if (autoAi) scheduleAutoAi(nextRec);
                        }}
                      >
                        <span className="ai-preset-name">
                          <span
                            style={{
                              width: 6,
                              height: 6,
                              borderRadius: "50%",
                              background: preset.dot,
                              flexShrink: 0,
                            }}
                          />
                          {preset.label}
                        </span>
                        <span className="ai-preset-sub">{preset.sub}</span>
                      </button>
                    );
                  })}
                </div>

                <SliderControl
                  label="Master Beauty"
                  value={recipe.retouch.masterStrength ?? 1.0}
                  min={0}
                  max={1}
                  step={0.02}
                  defaultValue={1.0}
                  onChange={(v) => patchRetouch({ masterStrength: v })}
                  onCommit={commitRetouch}
                />

                {aiEngineLabel && (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 10,
                      color: "var(--text-1)",
                      marginTop: 5,
                      padding: "4px 7px",
                      borderRadius: 5,
                      background: "rgba(255, 255, 255, 0.03)",
                      border: "1px solid rgba(192, 132, 252, 0.22)",
                      overflow: "hidden",
                    }}
                    title={
                      aiTelemetry?.stageTrace
                        ? `AI Engine: ${aiEngineLabel}\nStages: ${aiTelemetry.stageTrace}`
                        : `Active AI Engine: ${aiEngineLabel}`
                    }
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background: aiLoading ? "#fbbf24" : "#4ade80",
                        boxShadow: aiLoading
                          ? "0 0 5px rgba(251,191,36,0.7)"
                          : "0 0 5px rgba(74,222,128,0.65)",
                        flexShrink: 0,
                      }}
                    />
                    <span
                      style={{
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                        fontVariantNumeric: "tabular-nums",
                      }}
                    >
                      {aiEngineLabel === "Cached Face Mask"
                        ? "AI Mask Ready · Instant"
                        : aiEngineLabel}
                      {aiTelemetry?.timingMs !== null && aiTelemetry?.timingMs !== undefined
                        ? ` · ${aiTelemetry.timingMs}ms`
                        : ""}
                      {aiTelemetry && aiTelemetry.cacheHits > 0
                        ? ` · ${aiTelemetry.cacheHits} cached`
                        : ""}
                    </span>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="ai-cat-divider">Portrait Beauty</div>

          <CollapsiblePanel
            panelId="ai_portrait_backdrop"
            title="Skin & Portrait"
            defaultOpen={true}
            modified={recipe.retouch.enabled}
            onReset={() => {
              const latest = getLatestRecipe();
              const next = { ...latest, retouch: { ...defaultRecipe().retouch, enabled: latest.retouch.enabled } };
              void updateActiveRecipe(next, true);
              scheduleAutoAi(next);
            }}
            rightSlot={
              <AiToggleSwitch
                checked={recipe.retouch.enabled}
                title="Toggle Skin & Portrait AI"
                onChange={(enabled) => {
                  const nextRecipe = { ...recipe, retouch: { ...recipe.retouch, enabled } };
                  void updateActiveRecipe(nextRecipe, true);
                  if (enabled && autoAi) {
                    scheduleAutoAi(nextRecipe);
                  } else if (!enabled) {
                    scheduleAutoAi(nextRecipe);
                  }
                }}
              />
            }
          >
            <SliderControl
              label="Skin Smooth (Natural Glow)"
              value={recipe.retouch.skinSmooth}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.45}
              onChange={(v) => patchRetouch({ skinSmooth: v, beautyPreset: "custom" })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Texture Preserve (Pores)"
              value={recipe.retouch.texturePreserve}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.7}
              onChange={(v) => patchRetouch({ texturePreserve: v, beautyPreset: "custom" })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Skin Whiten (Translucent)"
              value={recipe.retouch.skinWhiten ?? 0}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(v) => patchRetouch({ skinWhiten: v, beautyPreset: "custom" })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Rosy Glow (Peach Tone)"
              value={recipe.retouch.skinRosy ?? 0}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(v) => patchRetouch({ skinRosy: v, beautyPreset: "custom" })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Blemish Removal"
              value={recipe.retouch.blemishRemoval}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.5}
              onChange={(v) => patchRetouch({ blemishRemoval: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Even Skin Tone"
              value={recipe.retouch.evenSkinTone}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.3}
              onChange={(v) => patchRetouch({ evenSkinTone: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Dark-Circle Reduction"
              value={recipe.retouch.darkCircleRemoval ?? 0.25}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.25}
              onChange={(v) => patchRetouch({ darkCircleRemoval: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Eye Brighten"
              value={recipe.retouch.eyeBrighten}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.2}
              onChange={(v) => patchRetouch({ eyeBrighten: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Teeth Whiten"
              value={recipe.retouch.teethWhiten}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.25}
              onChange={(v) => patchRetouch({ teethWhiten: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Eyeglass Glare Removal"
              value={recipe.retouch.eyeglassGlare ?? 0}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(v) => patchRetouch({ eyeglassGlare: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Stray Hair Cleanup"
              value={recipe.retouch.strayHairCleanup ?? 0}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(v) => patchRetouch({ strayHairCleanup: v })}
              onCommit={commitRetouch}
            />

            <div
              style={{
                borderTop: "1px solid var(--border)",
                marginTop: 8,
                paddingTop: 8,
              }}
            >
              <div className="panel-title" style={{ marginBottom: 6 }}>
                Studio Backdrop Cleaner
              </div>
              <SliderControl
                label="Backdrop Clean (Uniformity)"
                value={recipe.retouch.backdropClean ?? 0}
                min={0}
                max={1}
                step={0.02}
                defaultValue={0}
                onChange={(v) => patchRetouch({ backdropClean: v })}
                onCommit={commitRetouch}
              />
              <SliderControl
                label="Backdrop Whiten"
                value={recipe.retouch.backdropWhiten ?? 0}
                min={0}
                max={1}
                step={0.02}
                defaultValue={0}
                onChange={(v) => patchRetouch({ backdropWhiten: v })}
                onCommit={commitRetouch}
              />
              <SliderControl
                label="Clothing De-Wrinkle (Iron)"
                value={recipe.retouch.clothingDeWrinkle ?? 0}
                min={0}
                max={1}
                step={0.02}
                defaultValue={0}
                onChange={(v) => patchRetouch({ clothingDeWrinkle: v })}
                onCommit={commitRetouch}
              />
            </div>

            <button
              className="btn btn-primary"
              style={{ width: "100%", justifyContent: "center", marginTop: 4 }}
              disabled={!activeItem || aiLoading}
              onClick={() => void runAiRetouchPreview()}
            >
              <Sparkles size={14} /> {aiLoading ? "Running Local AI..." : "Apply AI Preview Now"}
            </button>
          </CollapsiblePanel>

          {/* Kumoo-Style AI Face Reshape (468-Point 3D Mesh) */}
          <CollapsiblePanel
            panelId="ai_face_reshape"
            title="Face Reshape"
            defaultOpen={false}
            modified={Boolean(faceReshape.enabled)}
            onReset={() => {
              const latest = getLatestRecipe();
              const next = {
                ...latest,
                faceReshape: { ...defaultFaceReshape(), enabled: Boolean(latest.faceReshape?.enabled) },
              };
              void updateActiveRecipe(next, true);
              scheduleAutoAi(next);
            }}
            rightSlot={
              <AiToggleSwitch
                checked={faceReshape.enabled}
                title="Toggle Face Reshape AI"
                onChange={(enabled) => {
                  const nextRecipe = {
                    ...recipe,
                    faceReshape: { ...faceReshape, enabled },
                  };
                  void updateActiveRecipe(nextRecipe, true);
                  scheduleAutoAi(nextRecipe);
                }}
              />
            }
          >
            <SliderControl
              label="Face Slim"
              value={faceReshape.faceSlim}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchFaceReshape({ faceSlim: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Jawline"
              value={faceReshape.jawline}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchFaceReshape({ jawline: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Cheekbone"
              value={faceReshape.cheekbone}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchFaceReshape({ cheekbone: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Eye Enlarge"
              value={faceReshape.eyeEnlarge}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchFaceReshape({ eyeEnlarge: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Nose Slim"
              value={faceReshape.noseSlim}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchFaceReshape({ noseSlim: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Smile Lift"
              value={faceReshape.smile}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchFaceReshape({ smile: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Chin Length"
              value={faceReshape.chinLength}
              min={-1}
              max={1}
              step={0.02}
              onChange={(v) => patchFaceReshape({ chinLength: v })}
              onCommit={commitRetouch}
            />
          </CollapsiblePanel>

          {/* Phase 22: AI Body Reshape (Evoto / Kumoo Silhouette Liquify) */}
          <CollapsiblePanel
            panelId="ai_body_reshape"
            title="Body Reshape"
            defaultOpen={false}
            modified={Boolean(bodyReshape.enabled)}
            onReset={() => {
              const latest = getLatestRecipe();
              const next = {
                ...latest,
                bodyReshape: { ...defaultBodyReshape(), enabled: Boolean(latest.bodyReshape?.enabled) },
              };
              void updateActiveRecipe(next, true, "Reset AI Body Reshape");
              scheduleAutoAi(next);
            }}
            rightSlot={
              <AiToggleSwitch
                checked={bodyReshape.enabled}
                title="Toggle Body Reshape AI"
                onChange={(enabled) => {
                  const nextRecipe = {
                    ...recipe,
                    bodyReshape: { ...bodyReshape, enabled },
                  };
                  void updateActiveRecipe(nextRecipe, true, "AI Body Reshape");
                  scheduleAutoAi(nextRecipe);
                }}
              />
            }
          >
            <SliderControl
              label="Slim Waist"
              value={bodyReshape.slimWaist}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchBodyReshape({ slimWaist: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Slim Arms / Shoulders"
              value={bodyReshape.slimArms}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchBodyReshape({ slimArms: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Slim Hips / Legs"
              value={bodyReshape.slimLegs}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchBodyReshape({ slimLegs: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Head Size"
              value={bodyReshape.headSize}
              min={-0.5}
              max={0.5}
              step={0.02}
              defaultValue={0}
              onChange={(v) => patchBodyReshape({ headSize: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Height Stretch"
              value={bodyReshape.heightStretch}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchBodyReshape({ heightStretch: v })}
              onCommit={commitRetouch}
            />
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11,
                color: "var(--text-1)",
                marginTop: 4,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={bodyReshape.protectBackground}
                onChange={(e) => {
                  const nextRecipe = {
                    ...recipe,
                    bodyReshape: { ...bodyReshape, protectBackground: e.target.checked },
                  };
                  void updateActiveRecipe(nextRecipe, true, "AI Body Reshape");
                  if (bodyReshape.enabled && autoAi) scheduleAutoAi(nextRecipe);
                }}
              />
              Protect Background Straight Lines
            </label>
            {bodyReshape.protectBackground && (
              <div
                style={{
                  marginTop: 6,
                  fontSize: 10.5,
                  color: aiEngineLabel?.includes("LaMa") ? "#4ade80" : "var(--text-2)",
                  background: "rgba(255,255,255,0.03)",
                  border: "1px solid var(--border)",
                  borderRadius: 5,
                  padding: "4px 7px",
                  lineHeight: 1.35,
                }}
              >
                {aiEngineLabel?.includes("LaMa")
                  ? "✓ Auto-Gen Fill: LaMa Neural Inpainting active"
                  : "Auto-Gen Fill: Telea Structural (install LaMa in AI Models for neural generative fill)"}
              </div>
            )}
          </CollapsiblePanel>

          <div className="ai-cat-divider">Scene &amp; Enhancement</div>

          {/* Phase 22: AI Studio Backdrop Replacement (MODNet Matte + Spill Suppression) */}
          <CollapsiblePanel
            panelId="ai_backdrop_replace"
            title="Backdrop Replace"
            defaultOpen={false}
            modified={Boolean(backdropReplace.enabled)}
            onReset={() => {
              const latest = getLatestRecipe();
              const next = {
                ...latest,
                backdropReplace: defaultBackdropReplace(),
              };
              void updateActiveRecipe(next, true, "Reset AI Backdrop Replace");
              scheduleAutoAi(next);
            }}
            rightSlot={
              <AiToggleSwitch
                checked={backdropReplace.enabled}
                title="Toggle Backdrop Replace AI"
                onChange={(enabled) => {
                  const nextRecipe = {
                    ...recipe,
                    backdropReplace: { ...backdropReplace, enabled },
                  };
                  void updateActiveRecipe(nextRecipe, true, "AI Backdrop Replace");
                  scheduleAutoAi(nextRecipe);
                }}
              />
            }
          >
            <div style={{ display: "flex", gap: 4, marginBottom: 8 }}>
              {(
                [
                  { id: "solid", label: "Solid" },
                  { id: "gradient", label: "Spotlight" },
                  { id: "image", label: "Image" },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  className={`btn ${backdropReplace.mode === m.id ? "btn-primary" : ""}`}
                  style={{ flex: 1, justifyContent: "center", fontSize: 11, padding: "4px 6px" }}
                  onClick={() => {
                    const nextRecipe = {
                      ...recipe,
                      backdropReplace: { ...backdropReplace, mode: m.id, enabled: true },
                    };
                    void updateActiveRecipe(nextRecipe, true, "AI Backdrop Replace");
                    if (autoAi) scheduleAutoAi(nextRecipe);
                  }}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {backdropReplace.mode !== "image" && (
              <>
                <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginBottom: 8 }}>
                  {[
                    { name: "Pure White", c1: "#ffffff", c2: "#e5e7eb" },
                    { name: "Warm Ivory", c1: "#f5efe6", c2: "#d8cbb8" },
                    { name: "Studio Grey", c1: "#9ca3af", c2: "#4b5563" },
                    { name: "Charcoal", c1: "#2a303c", c2: "#11141a" },
                    { name: "Seamless Navy", c1: "#26466d", c2: "#102036" },
                    { name: "Blush", c1: "#f4dce0", c2: "#cda8b0" },
                  ].map((sw) => (
                    <button
                      key={sw.name}
                      title={sw.name}
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 6,
                        border:
                          backdropReplace.colorPrimary.toLowerCase() === sw.c1
                            ? "2px solid var(--accent)"
                            : "1px solid var(--border)",
                        background:
                          backdropReplace.mode === "gradient"
                            ? `radial-gradient(circle, ${sw.c1} 0%, ${sw.c2} 100%)`
                            : sw.c1,
                        cursor: "pointer",
                      }}
                      onClick={() => {
                        const nextRecipe = {
                          ...recipe,
                          backdropReplace: {
                            ...backdropReplace,
                            enabled: true,
                            colorPrimary: sw.c1,
                            colorSecondary: sw.c2,
                          },
                        };
                        void updateActiveRecipe(nextRecipe, true, "AI Backdrop Replace");
                        if (autoAi) scheduleAutoAi(nextRecipe);
                      }}
                    />
                  ))}
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, flex: 1 }}>
                    <span>{backdropReplace.mode === "gradient" ? "Center" : "Color"}</span>
                    <input
                      type="color"
                      value={backdropReplace.colorPrimary}
                      onChange={(e) => {
                        const nextRecipe = {
                          ...recipe,
                          backdropReplace: {
                            ...backdropReplace,
                            enabled: true,
                            colorPrimary: e.target.value,
                          },
                        };
                        void updateActiveRecipe(nextRecipe, true, "AI Backdrop Replace");
                        if (autoAi) scheduleAutoAi(nextRecipe);
                      }}
                    />
                  </label>
                  {backdropReplace.mode === "gradient" && (
                    <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, flex: 1 }}>
                      <span>Edge</span>
                      <input
                        type="color"
                        value={backdropReplace.colorSecondary}
                        onChange={(e) => {
                          const nextRecipe = {
                            ...recipe,
                            backdropReplace: {
                              ...backdropReplace,
                              enabled: true,
                              colorSecondary: e.target.value,
                            },
                          };
                          void updateActiveRecipe(nextRecipe, true, "AI Backdrop Replace");
                          if (autoAi) scheduleAutoAi(nextRecipe);
                        }}
                      />
                    </label>
                  )}
                </div>
              </>
            )}

            {backdropReplace.mode === "image" && (
              <>
                <input
                  ref={backdropInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    const uploaded = await studioApi.uploadBackdropImage(file);
                    const nextRecipe = {
                      ...recipe,
                      backdropReplace: {
                        ...backdropReplace,
                        enabled: true,
                        mode: "image" as const,
                        imagePath: uploaded.path,
                      },
                    };
                    await updateActiveRecipe(nextRecipe, true, "AI Backdrop Replace");
                    if (autoAi) scheduleAutoAi(nextRecipe);
                    e.target.value = "";
                  }}
                />
                <button
                  className="btn"
                  style={{ width: "100%", justifyContent: "center", marginBottom: 6 }}
                  onClick={() => backdropInputRef.current?.click()}
                >
                  <Upload size={13} />{" "}
                  {backdropReplace.imagePath ? "Change Backdrop Image" : "Upload Studio Backdrop"}
                </button>
                {backdropReplace.imagePath && (
                  <div
                    style={{
                      fontSize: 10,
                      color: "var(--text-2)",
                      marginBottom: 6,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                    title={backdropReplace.imagePath}
                  >
                    {backdropReplace.imagePath.split(/[\\/]/).pop()}
                  </div>
                )}
                <SliderControl
                  label="Backdrop Blur (Bokeh)"
                  value={backdropReplace.backdropBlur}
                  min={0}
                  max={100}
                  step={1}
                  defaultValue={20}
                  onChange={(v) => patchBackdropReplace({ backdropBlur: v })}
                  onCommit={commitRetouch}
                />
              </>
            )}

            <SliderControl
              label="Edge Feather"
              value={backdropReplace.edgeFeather}
              min={0}
              max={8}
              step={0.2}
              defaultValue={1.5}
              onChange={(v) => patchBackdropReplace({ edgeFeather: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Edge Shift (Shrink/Expand)"
              value={backdropReplace.edgeShift}
              min={-6}
              max={6}
              step={0.5}
              defaultValue={0}
              onChange={(v) => patchBackdropReplace({ edgeShift: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Hair Spill Suppress"
              value={backdropReplace.spillSuppress}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.4}
              onChange={(v) => patchBackdropReplace({ spillSuppress: v })}
              onCommit={commitRetouch}
            />
          </CollapsiblePanel>

          {/* Phase 21: AI Denoise (Luminance + Color + Edge-Preserving Detail Recovery) */}
          <CollapsiblePanel
            panelId="ai_denoise"
            title="AI Denoise"
            defaultOpen={false}
            modified={Boolean(aiDenoise.enabled)}
            onReset={() => {
              const latest = getLatestRecipe();
              const next = { ...latest, aiDenoise: defaultAiDenoise() };
              void updateActiveRecipe(next, true, "Reset AI Denoise");
              scheduleAutoAi(next);
            }}
            rightSlot={
              <AiToggleSwitch
                checked={aiDenoise.enabled}
                title="Toggle AI Denoise"
                onChange={(enabled) => {
                  const nextRecipe = {
                    ...recipe,
                    aiDenoise: { ...aiDenoise, enabled },
                  };
                  void updateActiveRecipe(nextRecipe, true, "AI Denoise");
                  scheduleAutoAi(nextRecipe);
                }}
              />
            }
          >
            <SliderControl
              label="Luminance Denoise"
              value={aiDenoise.luminance}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.45}
              onChange={(v) => patchAiDenoise({ luminance: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Color Denoise"
              value={aiDenoise.color}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.5}
              onChange={(v) => patchAiDenoise({ color: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Detail Recovery"
              value={aiDenoise.detailRecovery}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.35}
              onChange={(v) => patchAiDenoise({ detailRecovery: v })}
              onCommit={commitRetouch}
            />
          </CollapsiblePanel>

          {/* Phase 21: AI Lens Blur / Creamy Bokeh (Hybrid Depth Map + Click-to-Focus) */}
          <CollapsiblePanel
            panelId="ai_lens_blur"
            title="Lens Blur (Bokeh)"
            defaultOpen={false}
            modified={Boolean(lensBlur.enabled)}
            onReset={() => {
              const latest = getLatestRecipe();
              const next = { ...latest, lensBlur: defaultLensBlur() };
              setFocusPickActive(false);
              void updateActiveRecipe(next, true, "Reset AI Lens Blur");
              scheduleAutoAi(next);
            }}
            rightSlot={
              <AiToggleSwitch
                checked={lensBlur.enabled}
                title="Toggle AI Lens Blur"
                onChange={(enabled) => {
                  const nextRecipe = {
                    ...recipe,
                    lensBlur: { ...lensBlur, enabled },
                  };
                  void updateActiveRecipe(nextRecipe, true, "AI Lens Blur");
                  scheduleAutoAi(nextRecipe);
                }}
              />
            }
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <button
                className={`btn ${focusPickActive ? "btn-primary" : ""}`}
                style={{ flex: 1, justifyContent: "center", fontSize: 11 }}
                onClick={() => {
                  setEyedropperActive(false);
                  setPcPickerActive(false);
                  setFocusPickActive((v) => !v);
                }}
                title="Click anywhere on the photo to set the AI Lens Blur focal plane"
              >
                <Pipette size={12} />{" "}
                {focusPickActive ? "Click Photo to Focus..." : "Pick Focus Point"}
              </button>
              <span style={{ fontSize: 10, color: "var(--text-2)", fontFamily: "monospace" }}>
                {Math.round(lensBlur.focusX * 100)}%,{Math.round(lensBlur.focusY * 100)}%
              </span>
            </div>
            <SliderControl
              label={`Blur Amount (f/${(8.0 - lensBlur.blurAmount * 6.8).toFixed(1)})`}
              value={lensBlur.blurAmount}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.45}
              onChange={(v) => patchLensBlur({ blurAmount: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Focal Range"
              value={lensBlur.focalRange}
              min={0.05}
              max={1}
              step={0.02}
              defaultValue={0.25}
              onChange={(v) => patchLensBlur({ focalRange: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Bokeh Boost (Highlights)"
              value={lensBlur.bokehBoost}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.35}
              onChange={(v) => patchLensBlur({ bokehBoost: v })}
              onCommit={commitRetouch}
            />
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11,
                color: "var(--text-1)",
                marginTop: 4,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={lensBlur.visualizeDepth}
                onChange={(e) => {
                  const nextRecipe = {
                    ...recipe,
                    lensBlur: { ...lensBlur, enabled: true, visualizeDepth: e.target.checked },
                  };
                  void updateActiveRecipe(nextRecipe, true, "AI Lens Blur");
                  if (autoAi) scheduleAutoAi(nextRecipe);
                }}
              />
              Visualize Depth Map
            </label>
          </CollapsiblePanel>

          <div className="ai-cat-divider">Makeup, Light &amp; Sky</div>

          {/* Phase 22B: AI Virtual Makeup (6 Presets + Per-Part Controls) */}
          <CollapsiblePanel
            panelId="ai_virtual_makeup"
            title="Virtual Makeup"
            defaultOpen={false}
            modified={Boolean(makeup.enabled)}
            onReset={() => {
              const latest = getLatestRecipe();
              const next = { ...latest, makeup: defaultMakeup() };
              void updateActiveRecipe(next, true, "Reset AI Virtual Makeup");
              scheduleAutoAi(next);
            }}
            rightSlot={
              <AiToggleSwitch
                checked={makeup.enabled}
                title="Toggle Virtual Makeup AI"
                onChange={(enabled) => {
                  const nextRecipe = {
                    ...recipe,
                    makeup: { ...makeup, enabled },
                  };
                  void updateActiveRecipe(nextRecipe, true, "AI Virtual Makeup");
                  scheduleAutoAi(nextRecipe);
                }}
              />
            }
          >
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
              {(
                [
                  {
                    id: "natural",
                    label: "Natural",
                    p: { lipAmount: 0.35, lipColor: "#c96b70", lipGloss: 0.2, blushAmount: 0.28, blushColor: "#e68e8a", eyeshadowAmount: 0.2, eyeshadowColor: "#9a7460", eyebrowAmount: 0.25, contourAmount: 0.2 },
                  },
                  {
                    id: "peach",
                    label: "Soft Peach",
                    p: { lipAmount: 0.5, lipColor: "#d96b59", lipGloss: 0.35, blushAmount: 0.45, blushColor: "#f08c75", eyeshadowAmount: 0.35, eyeshadowColor: "#c47c60", eyebrowAmount: 0.25, contourAmount: 0.25 },
                  },
                  {
                    id: "korean",
                    label: "Korean Glass",
                    p: { lipAmount: 0.55, lipColor: "#d84c6c", lipGloss: 0.72, blushAmount: 0.4, blushColor: "#f2859a", eyeshadowAmount: 0.28, eyeshadowColor: "#c8888a", eyebrowAmount: 0.22, contourAmount: 0.3 },
                  },
                  {
                    id: "bridal",
                    label: "Bridal Rose",
                    p: { lipAmount: 0.62, lipColor: "#bf4b61", lipGloss: 0.4, blushAmount: 0.48, blushColor: "#e47b8c", eyeshadowAmount: 0.42, eyeshadowColor: "#9c6b6e", eyebrowAmount: 0.38, contourAmount: 0.42 },
                  },
                  {
                    id: "editorial",
                    label: "Editorial",
                    p: { lipAmount: 0.75, lipColor: "#963440", lipGloss: 0.15, blushAmount: 0.38, blushColor: "#cc6666", eyeshadowAmount: 0.62, eyeshadowColor: "#5e3d34", eyebrowAmount: 0.5, contourAmount: 0.6 },
                  },
                  {
                    id: "classic_red",
                    label: "Classic Red",
                    p: { lipAmount: 0.85, lipColor: "#c61d32", lipGloss: 0.35, blushAmount: 0.3, blushColor: "#e07278", eyeshadowAmount: 0.35, eyeshadowColor: "#785546", eyebrowAmount: 0.42, contourAmount: 0.45 },
                  },
                ] as const
              ).map((mp) => (
                <button
                  key={mp.id}
                  className={`btn ${makeup.enabled && makeup.preset === mp.id ? "btn-primary" : ""}`}
                  style={{ fontSize: 10.5, padding: "3px 6px" }}
                  onClick={() => {
                    const nextRecipe: EditRecipe = {
                      ...recipe,
                      makeup: { ...makeup, ...mp.p, enabled: true, preset: mp.id },
                    };
                    void updateActiveRecipe(nextRecipe, true, `Makeup: ${mp.label}`);
                    if (autoAi) scheduleAutoAi(nextRecipe);
                  }}
                >
                  {mp.label}
                </button>
              ))}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 4 }}>
              <span style={{ fontSize: 11, color: "var(--text-1)", flex: 1 }}>Lip Color</span>
              {["#c96b70", "#d96b59", "#d84c6c", "#963440", "#c61d32"].map((c) => (
                <button
                  key={c}
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: "50%",
                    background: c,
                    border: makeup.lipColor.toLowerCase() === c ? "2px solid var(--accent)" : "1px solid var(--border)",
                    cursor: "pointer",
                  }}
                  onClick={() => {
                    const nextRecipe: EditRecipe = {
                      ...recipe,
                      makeup: { ...makeup, enabled: true, preset: "custom", lipColor: c, lipAmount: Math.max(0.45, makeup.lipAmount) },
                    };
                    void updateActiveRecipe(nextRecipe, true, "AI Virtual Makeup");
                    if (autoAi) scheduleAutoAi(nextRecipe);
                  }}
                />
              ))}
              <input
                type="color"
                value={makeup.lipColor}
                onChange={(e) => {
                  const nextRecipe: EditRecipe = {
                    ...recipe,
                    makeup: { ...makeup, enabled: true, preset: "custom", lipColor: e.target.value },
                  };
                  void updateActiveRecipe(nextRecipe, true, "AI Virtual Makeup");
                  if (autoAi) scheduleAutoAi(nextRecipe);
                }}
              />
            </div>
            <SliderControl
              label="Lipstick"
              value={makeup.lipAmount}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchMakeup({ lipAmount: v, preset: "custom" })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Lip Gloss (Sheen)"
              value={makeup.lipGloss}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchMakeup({ lipGloss: v, preset: "custom" })}
              onCommit={commitRetouch}
            />

            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 4 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, flex: 1 }}>
                <span>Blush</span>
                <input
                  type="color"
                  value={makeup.blushColor}
                  onChange={(e) => {
                    const nextRecipe: EditRecipe = {
                      ...recipe,
                      makeup: { ...makeup, enabled: true, preset: "custom", blushColor: e.target.value },
                    };
                    void updateActiveRecipe(nextRecipe, true, "AI Virtual Makeup");
                    if (autoAi) scheduleAutoAi(nextRecipe);
                  }}
                />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, flex: 1 }}>
                <span>Eyeshadow</span>
                <input
                  type="color"
                  value={makeup.eyeshadowColor}
                  onChange={(e) => {
                    const nextRecipe: EditRecipe = {
                      ...recipe,
                      makeup: { ...makeup, enabled: true, preset: "custom", eyeshadowColor: e.target.value },
                    };
                    void updateActiveRecipe(nextRecipe, true, "AI Virtual Makeup");
                    if (autoAi) scheduleAutoAi(nextRecipe);
                  }}
                />
              </label>
            </div>
            <SliderControl
              label="Blush"
              value={makeup.blushAmount}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchMakeup({ blushAmount: v, preset: "custom" })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Eyeshadow"
              value={makeup.eyeshadowAmount}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchMakeup({ eyeshadowAmount: v, preset: "custom" })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Eyebrow Define"
              value={makeup.eyebrowAmount}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchMakeup({ eyebrowAmount: v, preset: "custom" })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="3D Contour & Highlight"
              value={makeup.contourAmount}
              min={0}
              max={1}
              step={0.02}
              onChange={(v) => patchMakeup({ contourAmount: v, preset: "custom" })}
              onCommit={commitRetouch}
            />
          </CollapsiblePanel>

          {/* Phase 22B: 3D Studio Relighting (5 Lighting Presets + Click-to-Place Key Light) */}
          <CollapsiblePanel
            panelId="ai_studio_relighting"
            title="3D Relighting"
            defaultOpen={false}
            modified={Boolean(relighting.enabled)}
            onReset={() => {
              const latest = getLatestRecipe();
              const next = { ...latest, relighting: defaultRelighting() };
              setLightPickActive(false);
              void updateActiveRecipe(next, true, "Reset 3D Studio Relighting");
              scheduleAutoAi(next);
            }}
            rightSlot={
              <AiToggleSwitch
                checked={relighting.enabled}
                title="Toggle 3D Relighting"
                onChange={(enabled) => {
                  const nextRecipe = {
                    ...recipe,
                    relighting: { ...relighting, enabled },
                  };
                  void updateActiveRecipe(nextRecipe, true, "3D Studio Relighting");
                  scheduleAutoAi(nextRecipe);
                }}
              />
            }
          >
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
              {(
                [
                  {
                    id: "rembrandt",
                    label: "Rembrandt",
                    p: { lightX: 0.22, lightY: 0.22, keyIntensity: 0.62, keyColor: "#fff2e2", softness: 0.48, rimIntensity: 0.25, rimColor: "#ffe2bd", fillIntensity: -0.15 },
                  },
                  {
                    id: "butterfly",
                    label: "Butterfly",
                    p: { lightX: 0.5, lightY: 0.12, keyIntensity: 0.55, keyColor: "#ffffff", softness: 0.72, rimIntensity: 0.15, rimColor: "#ffffff", fillIntensity: 0.15 },
                  },
                  {
                    id: "split",
                    label: "Split Drama",
                    p: { lightX: 0.06, lightY: 0.45, keyIntensity: 0.78, keyColor: "#fff5ea", softness: 0.25, rimIntensity: 0.35, rimColor: "#b8d8ff", fillIntensity: -0.3 },
                  },
                  {
                    id: "rim_glow",
                    label: "Rim Glow",
                    p: { lightX: 0.85, lightY: 0.25, keyIntensity: 0.32, keyColor: "#ffe8cc", softness: 0.65, rimIntensity: 0.82, rimColor: "#ffd28a", fillIntensity: 0.05 },
                  },
                  {
                    id: "golden",
                    label: "Golden Sun",
                    p: { lightX: 0.82, lightY: 0.18, keyIntensity: 0.68, keyColor: "#ffd99a", softness: 0.62, rimIntensity: 0.65, rimColor: "#ffbe6b", fillIntensity: 0.1 },
                  },
                ] as const
              ).map((lp) => (
                <button
                  key={lp.id}
                  className={`btn ${relighting.enabled && relighting.preset === lp.id ? "btn-primary" : ""}`}
                  style={{ fontSize: 10.5, padding: "3px 6px" }}
                  onClick={() => {
                    const nextRecipe: EditRecipe = {
                      ...recipe,
                      relighting: { ...relighting, ...lp.p, enabled: true, preset: lp.id },
                    };
                    void updateActiveRecipe(nextRecipe, true, `Relighting: ${lp.label}`);
                    if (autoAi) scheduleAutoAi(nextRecipe);
                  }}
                >
                  {lp.label}
                </button>
              ))}
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 8 }}>
              <button
                className={`btn ${lightPickActive ? "btn-primary" : ""}`}
                style={{ flex: 1, justifyContent: "center", fontSize: 11 }}
                onClick={() => {
                  setEyedropperActive(false);
                  setPcPickerActive(false);
                  setFocusPickActive(false);
                  setLightPickActive((v) => !v);
                }}
                title="Click anywhere on the photo to place the 3D Key Light"
              >
                <Sparkles size={12} />{" "}
                {lightPickActive ? "Click Photo to Place Light..." : "Pick Light Position"}
              </button>
              <span style={{ fontSize: 10, color: "var(--text-2)", fontFamily: "monospace" }}>
                {Math.round(relighting.lightX * 100)}%,{Math.round(relighting.lightY * 100)}%
              </span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, flex: 1 }}>
                <span>Key Color</span>
                <input
                  type="color"
                  value={relighting.keyColor}
                  onChange={(e) => {
                    const nextRecipe: EditRecipe = {
                      ...recipe,
                      relighting: { ...relighting, enabled: true, preset: "custom", keyColor: e.target.value },
                    };
                    void updateActiveRecipe(nextRecipe, true, "3D Studio Relighting");
                    if (autoAi) scheduleAutoAi(nextRecipe);
                  }}
                />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, flex: 1 }}>
                <span>Rim Color</span>
                <input
                  type="color"
                  value={relighting.rimColor}
                  onChange={(e) => {
                    const nextRecipe: EditRecipe = {
                      ...recipe,
                      relighting: { ...relighting, enabled: true, preset: "custom", rimColor: e.target.value },
                    };
                    void updateActiveRecipe(nextRecipe, true, "3D Studio Relighting");
                    if (autoAi) scheduleAutoAi(nextRecipe);
                  }}
                />
              </label>
            </div>

            <SliderControl
              label="Key Light Intensity"
              value={relighting.keyIntensity}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.45}
              onChange={(v) => patchRelighting({ keyIntensity: v, preset: "custom" })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Key Softness (Wrap)"
              value={relighting.softness}
              min={0.1}
              max={1}
              step={0.02}
              defaultValue={0.55}
              onChange={(v) => patchRelighting({ softness: v, preset: "custom" })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Rim Edge Light"
              value={relighting.rimIntensity}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(v) => patchRelighting({ rimIntensity: v, preset: "custom" })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Ambient Fill (Shadows)"
              value={relighting.fillIntensity}
              min={-0.5}
              max={0.5}
              step={0.02}
              defaultValue={0}
              onChange={(v) => patchRelighting({ fillIntensity: v, preset: "custom" })}
              onCommit={commitRetouch}
            />
          </CollapsiblePanel>

          {/* Phase 22C-V2: Pro AI Sky Replacement (U-2-Net ONNX + Guided Matting + Sky Library) */}
          <CollapsiblePanel
            panelId="ai_sky_replacement"
            title="Sky Replacement"
            defaultOpen={false}
            modified={Boolean(skyReplace.enabled)}
            onReset={() => {
              const latest = getLatestRecipe();
              const next = { ...latest, skyReplace: defaultSkyReplace() };
              void updateActiveRecipe(next, true, "Reset AI Sky Replacement");
              scheduleAutoAi(next);
            }}
            rightSlot={
              <AiToggleSwitch
                checked={skyReplace.enabled}
                title="Toggle Sky Replacement AI"
                onChange={(enabled) => {
                  const nextRecipe = {
                    ...recipe,
                    skyReplace: { ...skyReplace, enabled },
                  };
                  void updateActiveRecipe(nextRecipe, true, "AI Sky Replacement");
                  scheduleAutoAi(nextRecipe);
                }}
              />
            }
          >
            {/* Neural Sky Model 1-Click Status / Download Banner */}
            {modelDownloadErr && (
              <div style={{ fontSize: 10.5, color: "#f87171", marginBottom: 6 }}>
                {modelDownloadErr}
              </div>
            )}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
                padding: "5px 8px",
                marginBottom: 8,
                borderRadius: 6,
                background: skyModelInstalled ? "rgba(16,185,129,0.12)" : "rgba(59,130,246,0.12)",
                border: skyModelInstalled
                  ? "1px solid rgba(16,185,129,0.35)"
                  : "1px solid rgba(59,130,246,0.35)",
                fontSize: 10.5,
              }}
            >
              <span style={{ color: skyModelInstalled ? "#34d399" : "var(--text-1)", fontWeight: 500 }}>
                {skyModelInstalled ? "Neural Sky AI Ready (DirectML)" : "Guided Sky V2 (Instant)"}
              </span>
              {!skyModelInstalled && (
                <button
                  className="btn btn-primary"
                  style={{ fontSize: 10, padding: "2px 7px" }}
                  disabled={skyModelDownloading}
                  onClick={async () => {
                    setSkyModelDownloading(true);
                    setModelDownloadErr(null);
                    try {
                      await studioApi.downloadModel("skyseg_u2net");
                      setSkyModelInstalled(true);
                      if (skyReplace.enabled) scheduleAutoAi(getLatestRecipe());
                    } catch (err) {
                      setModelDownloadErr(`Sky AI download failed: ${String(err)}`);
                    } finally {
                      setSkyModelDownloading(false);
                    }
                  }}
                >
                  {skyModelDownloading ? "Downloading..." : "Download AI Sky (168MB)"}
                </button>
              )}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 5, marginBottom: 8 }}>
              {(
                [
                  { id: "clear_blue", label: "Clear Blue", bg: "linear-gradient(180deg, #296bd1 0%, #c7e0f5 100%)" },
                  { id: "golden_hour", label: "Golden Hour", bg: "linear-gradient(180deg, #3d619e 0%, #db9961 55%, #ffd185 100%)" },
                  { id: "dramatic_sunset", label: "Sunset", bg: "linear-gradient(180deg, #2e295c 0%, #bd4d61 55%, #fa9447 100%)" },
                  { id: "soft_clouds", label: "Soft Clouds", bg: "linear-gradient(180deg, #528fdb 0%, #e8eff7 100%)" },
                  { id: "pink_dusk", label: "Pink Dusk", bg: "linear-gradient(180deg, #4757a3 0%, #c28ab3 55%, #fac2bd 100%)" },
                  { id: "starry_night", label: "Starry Night", bg: "linear-gradient(180deg, #080d24 0%, #1c2e57 100%)" },
                ] as const
              ).map((sk) => (
                <button
                  key={sk.id}
                  style={{
                    height: 34,
                    borderRadius: 6,
                    background: sk.bg,
                    border:
                      skyReplace.enabled && skyReplace.preset === sk.id
                        ? "2px solid var(--accent)"
                        : "1px solid var(--border)",
                    color: "#fff",
                    fontSize: 10,
                    fontWeight: 600,
                    textShadow: "0 1px 3px rgba(0,0,0,0.8)",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "flex-end",
                    justifyContent: "center",
                    paddingBottom: 3,
                  }}
                  onClick={() => {
                    const nextRecipe: EditRecipe = {
                      ...recipe,
                      skyReplace: { ...skyReplace, enabled: true, preset: sk.id },
                    };
                    void updateActiveRecipe(nextRecipe, true, `Sky: ${sk.label}`);
                    if (autoAi) scheduleAutoAi(nextRecipe);
                  }}
                >
                  {sk.label}
                </button>
              ))}
            </div>

            {/* Managed Custom Sky Photo Library */}
            {skyLibrary.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 10, color: "var(--text-2)", marginBottom: 4 }}>
                  My Custom Skies ({skyLibrary.length})
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 5 }}>
                  {skyLibrary.map((item) => {
                    const isActive =
                      skyReplace.enabled &&
                      skyReplace.preset === "custom" &&
                      skyReplace.imagePath === item.path;
                    return (
                      <div
                        key={item.filename}
                        style={{
                          position: "relative",
                          height: 36,
                          borderRadius: 6,
                          overflow: "hidden",
                          border: isActive ? "2px solid var(--accent)" : "1px solid var(--border)",
                          cursor: "pointer",
                        }}
                        title={item.name}
                        onClick={() => {
                          const nextRecipe: EditRecipe = {
                            ...recipe,
                            skyReplace: {
                              ...skyReplace,
                              enabled: true,
                              preset: "custom",
                              imagePath: item.path,
                            },
                          };
                          void updateActiveRecipe(nextRecipe, true, `Sky: ${item.name}`);
                          if (autoAi) scheduleAutoAi(nextRecipe);
                        }}
                      >
                        <img
                          src={studioApi.skyImageUrl(item.filename)}
                          alt={item.name}
                          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                        />
                        <button
                          title="Delete saved sky"
                          style={{
                            position: "absolute",
                            top: 2,
                            right: 2,
                            width: 15,
                            height: 15,
                            borderRadius: "50%",
                            border: "none",
                            background: "rgba(0,0,0,0.7)",
                            color: "#fff",
                            fontSize: 10,
                            lineHeight: "15px",
                            cursor: "pointer",
                            padding: 0,
                          }}
                          onClick={async (e) => {
                            e.stopPropagation();
                            await studioApi.deleteSky(item.filename);
                            setSkyLibrary((prev) => prev.filter((x) => x.filename !== item.filename));
                          }}
                        >
                          ×
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <input
              ref={skyInputRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const uploaded = await studioApi.uploadSkyImage(file);
                studioApi
                  .listSkies()
                  .then((res) => setSkyLibrary(res.skies))
                  .catch(() => {});
                const nextRecipe: EditRecipe = {
                  ...recipe,
                  skyReplace: {
                    ...skyReplace,
                    enabled: true,
                    preset: "custom",
                    imagePath: uploaded.path,
                  },
                };
                await updateActiveRecipe(nextRecipe, true, "AI Sky Replacement");
                if (autoAi) scheduleAutoAi(nextRecipe);
                e.target.value = "";
              }}
            />
            <button
              className="btn"
              style={{ width: "100%", justifyContent: "center", marginBottom: 6 }}
              onClick={() => skyInputRef.current?.click()}
            >
              <Upload size={13} /> Upload Custom Sky Photo
            </button>

            <div style={{ display: "flex", gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontSize: 11,
                  color: "var(--text-1)",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={skyReplace.flipHorizontal}
                  onChange={(e) => {
                    const nextRecipe: EditRecipe = {
                      ...recipe,
                      skyReplace: { ...skyReplace, flipHorizontal: e.target.checked },
                    };
                    void updateActiveRecipe(nextRecipe, true, "AI Sky Replacement");
                    if (skyReplace.enabled && autoAi) scheduleAutoAi(nextRecipe);
                  }}
                />
                Flip Sky
              </label>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 5,
                  fontSize: 11,
                  color: skyReplace.visualizeMask ? "#38bdf8" : "var(--text-1)",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={Boolean(skyReplace.visualizeMask)}
                  onChange={(e) => {
                    const nextRecipe: EditRecipe = {
                      ...recipe,
                      skyReplace: { ...skyReplace, enabled: true, visualizeMask: e.target.checked },
                    };
                    void updateActiveRecipe(nextRecipe, true, "AI Sky Replacement");
                    if (autoAi) scheduleAutoAi(nextRecipe);
                  }}
                />
                Visualize Sky Mask
              </label>
            </div>

            <SliderControl
              label="Sky Opacity"
              value={skyReplace.opacity ?? 1.0}
              min={0}
              max={1}
              step={0.02}
              defaultValue={1}
              onChange={(v) => patchSkyReplace({ opacity: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Sky Sensitivity (Threshold)"
              value={skyReplace.skyThreshold ?? 0.5}
              min={0.1}
              max={0.9}
              step={0.02}
              defaultValue={0.5}
              onChange={(v) => patchSkyReplace({ skyThreshold: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Sky Scale (Zoom)"
              value={skyReplace.skyScale ?? 1.0}
              min={1.0}
              max={2.5}
              step={0.05}
              defaultValue={1.0}
              onChange={(v) => patchSkyReplace({ skyScale: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Horizon Shift"
              value={skyReplace.horizonShift}
              min={-0.5}
              max={0.5}
              step={0.02}
              defaultValue={0}
              onChange={(v) => patchSkyReplace({ horizonShift: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Horizon Blend (Haze)"
              value={skyReplace.horizonBlend ?? 0.3}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.3}
              onChange={(v) => patchSkyReplace({ horizonBlend: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Sky Defocus (Bokeh)"
              value={skyReplace.skyDefocus}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.15}
              onChange={(v) => patchSkyReplace({ skyDefocus: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Sky Brightness"
              value={skyReplace.skyBrightness}
              min={-1}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(v) => patchSkyReplace({ skyBrightness: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Sky Temperature"
              value={skyReplace.skyTemp}
              min={-1}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(v) => patchSkyReplace({ skyTemp: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Relight Color Match"
              value={skyReplace.relightColor ?? 0.35}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.35}
              onChange={(v) => patchSkyReplace({ relightColor: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Relight Exposure Match"
              value={skyReplace.relightExposure ?? 0.25}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.25}
              onChange={(v) => patchSkyReplace({ relightExposure: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Edge Spill Fix"
              value={skyReplace.edgeSpillFix ?? 0.45}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.45}
              onChange={(v) => patchSkyReplace({ edgeSpillFix: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Edge Feather"
              value={skyReplace.edgeFeather}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.3}
              onChange={(v) => patchSkyReplace({ edgeFeather: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Edge Shift"
              value={skyReplace.edgeShift}
              min={-1}
              max={1}
              step={0.02}
              defaultValue={0}
              onChange={(v) => patchSkyReplace({ edgeShift: v })}
              onCommit={commitRetouch}
            />
          </CollapsiblePanel>

          {/* AI Color Transfer (Skin-Protected CIE LAB) */}
          <CollapsiblePanel
            panelId="ai_color_transfer"
            title="Color Transfer"
            defaultOpen={false}
            modified={Boolean(colorTransfer.enabled)}
            onReset={() => {
              const latest = getLatestRecipe();
              const next = { ...latest, colorTransfer: defaultColorTransfer() };
              void updateActiveRecipe(next, true);
              scheduleAutoAi(next);
            }}
            rightSlot={
              <AiToggleSwitch
                checked={colorTransfer.enabled}
                title="Toggle Color Transfer AI"
                onChange={(enabled) => {
                  const nextRecipe = {
                    ...recipe,
                    colorTransfer: { ...colorTransfer, enabled },
                  };
                  void updateActiveRecipe(nextRecipe, true);
                  scheduleAutoAi(nextRecipe);
                }}
              />
            }
          >
            <input
              ref={refInputRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: "none" }}
              onChange={async (e) => {
                const files = e.target.files ? Array.from(e.target.files) : [];
                if (files.length === 0) return;
                await handleUploadColorRefs(files, "custom", true);
                e.target.value = "";
              }}
            />
            <div style={{ display: "flex", gap: 4, marginBottom: 8 }}>
              <button
                type="button"
                className="btn"
                style={{ flex: 1, justifyContent: "center", fontSize: 10.5, padding: "4px 6px" }}
                onClick={() => refInputRef.current?.click()}
                title="Upload one or more Reference Photos"
              >
                <Upload size={11} /> Upload
              </button>
              <button
                type="button"
                className="btn"
                disabled={!activeItem || savingCurrentRef}
                style={{ flex: 1, justifyContent: "center", fontSize: 10.5, padding: "4px 6px" }}
                onClick={() => void handleSaveCurrentAsRef("custom")}
                title="Save current edited photo into Ref Library"
              >
                <Camera size={11} /> {savingCurrentRef ? "Saving..." : "Save Ref"}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1, justifyContent: "center", fontSize: 10.5, padding: "4px 6px" }}
                onClick={() => setRefLibraryOpen(true)}
                title="Open Full Color Reference Library"
              >
                <Palette size={11} /> Library ({colorReferences.length})
              </button>
            </div>

            {colorReferences.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(3, 1fr)",
                    gap: 5,
                  }}
                >
                  {colorReferences.slice(0, 9).map((refItem) => {
                    const isActiveRef =
                      colorTransfer.enabled &&
                      Boolean(colorTransfer.referencePath) &&
                      colorTransfer.referencePath?.toLowerCase() === refItem.path.toLowerCase();
                    return (
                      <div
                        key={refItem.filename}
                        style={{
                          position: "relative",
                          borderRadius: 5,
                          overflow: "hidden",
                          border: isActiveRef
                            ? "2px solid #c084fc"
                            : "1px solid var(--border)",
                          background: "#0b0d12",
                          cursor: "pointer",
                        }}
                        title={`${refItem.name} (${refItem.category}) — Click to apply Color Transfer`}
                        onClick={() => void applyColorReferenceItem(refItem)}
                      >
                        <div style={{ aspectRatio: "4 / 3", position: "relative" }}>
                          <img
                            src={studioApi.colorReferenceImageUrl(refItem.filename)}
                            alt={refItem.name}
                            loading="lazy"
                            style={{
                              width: "100%",
                              height: "100%",
                              objectFit: "cover",
                              display: "block",
                            }}
                          />
                          {refItem.favorite && (
                            <Star
                              size={9}
                              fill="#fbbf24"
                              color="#fbbf24"
                              style={{ position: "absolute", top: 3, left: 3 }}
                            />
                          )}
                          <button
                            type="button"
                            title={`Compare "${refItem.name}" in Ref Split View`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openColorReferenceCompare(refItem);
                            }}
                            style={{
                              position: "absolute",
                              top: 2,
                              right: 2,
                              width: 17,
                              height: 17,
                              borderRadius: 3,
                              border: "none",
                              background: "rgba(0,0,0,0.68)",
                              color: "#93c5fd",
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              cursor: "pointer",
                              padding: 0,
                            }}
                          >
                            <Columns2 size={10} />
                          </button>
                        </div>
                        <div style={{ display: "flex", height: 4, width: "100%" }}>
                          {(refItem.palette.length > 0 ? refItem.palette : ["#475569"]).map(
                            (hex, idx) => (
                              <span key={`${hex}-${idx}`} style={{ flex: 1, background: hex }} />
                            )
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                {colorReferences.length > 9 && (
                  <button
                    type="button"
                    className="btn"
                    style={{ width: "100%", justifyContent: "center", marginTop: 5, fontSize: 10 }}
                    onClick={() => setRefLibraryOpen(true)}
                  >
                    View all {colorReferences.length} references in Library →
                  </button>
                )}
              </div>
            )}

            {colorTransfer.referencePath && (
              <div
                style={{
                  fontSize: 10,
                  color: "var(--text-2)",
                  marginBottom: 8,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
                title={colorTransfer.referencePath}
              >
                Active Ref: {colorTransfer.referencePath.split(/[\\/]/).pop()}
              </div>
            )}
            <SliderControl
              label="Color Strength"
              value={colorTransfer.strength}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.65}
              onChange={(v) => patchColorTransfer({ strength: v })}
              onCommit={commitRetouch}
            />
            <SliderControl
              label="Luminance Match"
              value={colorTransfer.lumaMatch}
              min={0}
              max={1}
              step={0.02}
              defaultValue={0.45}
              onChange={(v) => patchColorTransfer({ lumaMatch: v })}
              onCommit={commitRetouch}
            />
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 11,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={colorTransfer.protectSkin}
                onChange={(e) => {
                  const nextRecipe = {
                    ...recipe,
                    colorTransfer: { ...colorTransfer, protectSkin: e.target.checked },
                  };
                  void updateActiveRecipe(nextRecipe, true);
                  if (autoAi) scheduleAutoAi(nextRecipe);
                }}
              />
              Protect Skin Tones
            </label>
          </CollapsiblePanel>

          {/* Detail & Crop */}
          </div>
          )}

          {showFx && (
          <div className="dev-group-fx">
          <CollapsiblePanel
            title="Effects & Optical Lab"
            defaultOpen={false}
            modified={
              Math.abs(effects.vignetteAmount) > 1e-4 ||
              effects.grainAmount > 1e-4 ||
              effects.glowAmount > 1e-4 ||
              effects.halationAmount > 1e-4 ||
              effects.flareAmount > 1e-4
            }
            onReset={() =>
              void updateActiveRecipe({ ...getLatestRecipe(), effects: defaultEffects() }, true, "Reset Effects")
            }
          >
            {/* 1. Glow (Black Pro-Mist Diffusion / Bloom) */}
            <div style={{ fontSize: 10, color: "var(--accent)", marginBottom: 6, textTransform: "uppercase", letterSpacing: 0.6, fontWeight: 600 }}>
              Glow (Black Pro-Mist Bloom)
            </div>
            <SliderControl
              label="Amount"
              value={effects.glowAmount}
              min={0}
              max={100}
              onChange={(v) => patchEffects({ glowAmount: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Radius"
              value={effects.glowRadius}
              min={5}
              max={100}
              defaultValue={50}
              onChange={(v) => patchEffects({ glowRadius: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Threshold"
              value={effects.glowThreshold}
              min={10}
              max={98}
              defaultValue={65}
              onChange={(v) => patchEffects({ glowThreshold: v })}
              onCommit={commitRecipe}
            />

            {/* Phase 30: Lightroom 2027 Creative Glow Styles, Tint & Direction */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 3, margin: "6px 0" }}>
              {(
                [
                  ["bloom", "Bloom"],
                  ["diffusion", "Mist"],
                  ["gentle_aura", "Aura"],
                  ["cinematic_glow", "Cine"],
                  ["directional", "Streak"],
                ] as const
              ).map(([stKey, lbl]) => (
                <button
                  key={stKey}
                  className={`btn ${(effects.glowStyle ?? "bloom") === stKey ? "btn-primary" : ""}`}
                  style={{ fontSize: 10, padding: "3px 2px", justifyContent: "center" }}
                  onClick={() => {
                    const nextAmt = effects.glowAmount < 1 ? 35 : effects.glowAmount;
                    patchEffects({ glowStyle: stKey, glowAmount: nextAmt });
                    commitRecipe();
                  }}
                >
                  {lbl}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 6 }}>
              {(
                [
                  {
                    label: "Golden Mist",
                    patch: { glowStyle: "diffusion" as const, glowAmount: 42, glowRadius: 60, glowThreshold: 58, glowHue: 36, glowSat: 35 },
                  },
                  {
                    label: "Dreamy Orton",
                    patch: { glowStyle: "gentle_aura" as const, glowAmount: 38, glowRadius: 55, glowThreshold: 52, glowHue: 42, glowSat: 15 },
                  },
                  {
                    label: "Cyber Streak",
                    patch: { glowStyle: "directional" as const, glowAmount: 55, glowRadius: 72, glowThreshold: 72, glowHue: 195, glowSat: 55, glowDirection: 0 },
                  },
                ]
              ).map((preset) => (
                <button
                  key={preset.label}
                  className="btn"
                  style={{ fontSize: 9.5, padding: "2px 6px" }}
                  onClick={() => {
                    patchEffects(preset.patch);
                    commitRecipe();
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <SliderControl
              label="Glow Tint Hue (°)"
              value={effects.glowHue ?? 38}
              min={0}
              max={360}
              defaultValue={38}
              onChange={(v) => patchEffects({ glowHue: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Glow Tint Saturation"
              value={effects.glowSat ?? 0}
              min={0}
              max={100}
              defaultValue={0}
              onChange={(v) => patchEffects({ glowSat: v })}
              onCommit={commitRecipe}
            />
            {(effects.glowStyle ?? "bloom") === "directional" && (
              <SliderControl
                label="Streak Direction (°)"
                value={effects.glowDirection ?? 0}
                min={0}
                max={180}
                defaultValue={0}
                onChange={(v) => patchEffects({ glowDirection: v })}
                onCommit={commitRecipe}
              />
            )}

            {/* 2. Halation (35mm Film Red-Orange Edge Halo) */}
            <div style={{ fontSize: 10, color: "#f87171", margin: "12px 0 6px", textTransform: "uppercase", letterSpacing: 0.6, fontWeight: 600 }}>
              Halation (35mm Film Halo)
            </div>
            <SliderControl
              label="Amount"
              value={effects.halationAmount}
              min={0}
              max={100}
              onChange={(v) => patchEffects({ halationAmount: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Spread"
              value={effects.halationSpread}
              min={5}
              max={100}
              defaultValue={45}
              onChange={(v) => patchEffects({ halationSpread: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Threshold"
              value={effects.halationThreshold}
              min={25}
              max={99}
              defaultValue={78}
              onChange={(v) => patchEffects({ halationThreshold: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Hue Shift"
              value={effects.halationHue}
              min={-30}
              max={30}
              onChange={(v) => patchEffects({ halationHue: v })}
              onCommit={commitRecipe}
            />

            {/* 3. Optical Lens Flare (Movable Light Source Pin) */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "12px 0 6px" }}>
              <span style={{ fontSize: 10, color: "#fbbf24", textTransform: "uppercase", letterSpacing: 0.6, fontWeight: 600 }}>
                Optical Lens Flare
              </span>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, color: "var(--text-2)", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={showFlarePin}
                  onChange={(e) => setShowFlarePin(e.target.checked)}
                />
                Show Pin
              </label>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4, marginBottom: 8 }}>
              {(
                [
                  ["sunburst", "Sunburst"],
                  ["anamorphic", "Anamorphic"],
                  ["backlight", "Backlight"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  className={`btn ${effects.flareStyle === id ? "btn-primary" : ""}`}
                  style={{ padding: "3px 4px", fontSize: 10, justifyContent: "center" }}
                  onClick={() => {
                    const latest = getLatestRecipe();
                    const nextFx: EffectsSettings = {
                      ...defaultEffects(),
                      ...(latest.effects ?? {}),
                      flareStyle: id,
                    };
                    void updateActiveRecipe({ ...latest, effects: nextFx }, true, `Flare: ${label}`);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <SliderControl
              label="Amount"
              value={effects.flareAmount}
              min={0}
              max={100}
              onChange={(v) => patchEffects({ flareAmount: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Size"
              value={effects.flareSize}
              min={10}
              max={100}
              defaultValue={55}
              onChange={(v) => patchEffects({ flareSize: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Angle"
              value={effects.flareAngle}
              min={-180}
              max={180}
              onChange={(v) => patchEffects({ flareAngle: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Warmth"
              value={effects.flareWarmth}
              min={-100}
              max={100}
              defaultValue={25}
              onChange={(v) => patchEffects({ flareWarmth: v })}
              onCommit={commitRecipe}
            />

            {/* 4. Post-Crop Vignette */}
            <div style={{ fontSize: 10, color: "var(--text-2)", margin: "12px 0 6px", textTransform: "uppercase", letterSpacing: 0.6 }}>
              Post-Crop Vignette (Highlight Priority)
            </div>
            <SliderControl
              label="Amount"
              value={effects.vignetteAmount}
              min={-100}
              max={100}
              onChange={(v) => patchEffects({ vignetteAmount: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Midpoint"
              value={effects.vignetteMidpoint}
              min={0}
              max={100}
              defaultValue={50}
              onChange={(v) => patchEffects({ vignetteMidpoint: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Roundness"
              value={effects.vignetteRoundness}
              min={-100}
              max={100}
              onChange={(v) => patchEffects({ vignetteRoundness: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Feather"
              value={effects.vignetteFeather}
              min={0}
              max={100}
              defaultValue={50}
              onChange={(v) => patchEffects({ vignetteFeather: v })}
              onCommit={commitRecipe}
            />

            <div style={{ fontSize: 10, color: "var(--text-2)", margin: "10px 0 6px", textTransform: "uppercase", letterSpacing: 0.6 }}>
              Film Grain (Capture One Pro & Color Negative)
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4, marginBottom: 8 }}>
              {(
                [
                  { id: "fine", label: "Fine" },
                  { id: "silver_rich", label: "Silver Rich" },
                  { id: "soft", label: "Soft" },
                  { id: "cubic", label: "Cubic 35mm" },
                  { id: "harsh", label: "Harsh" },
                  { id: "color_negative", label: "Color Neg" },
                ] as const
              ).map((gs) => {
                const active = (effects.grainStyle ?? "cubic") === gs.id;
                return (
                  <button
                    key={gs.id}
                    type="button"
                    className="btn"
                    style={{
                      fontSize: 10.5,
                      padding: "4px 4px",
                      justifyContent: "center",
                      fontWeight: active ? 700 : 500,
                      background: active ? "rgba(56,189,248,0.18)" : undefined,
                      borderColor: active ? "rgba(56,189,248,0.5)" : undefined,
                      color: active ? "#fff" : "var(--text-2)",
                    }}
                    onClick={() => {
                      const nextPatch: Partial<EffectsSettings> = {
                        grainStyle: gs.id,
                        grainColor: gs.id === "color_negative" ? Math.max(effects.grainColor ?? 0, 55) : 0,
                      };
                      if (effects.grainAmount <= 0.001) {
                        nextPatch.grainAmount = 32;
                      }
                      patchEffects(nextPatch);
                      commitRecipe();
                    }}
                  >
                    {gs.label}
                  </button>
                );
              })}
            </div>
            <SliderControl
              label="Amount"
              value={effects.grainAmount}
              min={0}
              max={100}
              onChange={(v) => patchEffects({ grainAmount: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Size"
              value={effects.grainSize}
              min={1}
              max={100}
              defaultValue={25}
              onChange={(v) => patchEffects({ grainSize: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Roughness"
              value={effects.grainRoughness}
              min={0}
              max={100}
              defaultValue={50}
              onChange={(v) => patchEffects({ grainRoughness: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Grain Color (Chroma)"
              value={effects.grainColor ?? 0}
              min={0}
              max={100}
              defaultValue={0}
              onChange={(v) => patchEffects({ grainColor: v })}
              onCommit={commitRecipe}
            />
          </CollapsiblePanel>

          {/* Lens Corrections & Upright Perspective Transform */}
          <CollapsiblePanel
            title="Lens & Transform"
            defaultOpen={false}
            modified={
              Boolean(lensTransform.profileEnabled) ||
              Math.abs(lensTransform.distortion) > 1e-4 ||
              Math.abs(lensTransform.vertical) > 1e-4 ||
              Math.abs(lensTransform.horizontal) > 1e-4 ||
              Math.abs(lensTransform.aspect) > 1e-4 ||
              Math.abs(lensTransform.scale - 100) > 1e-4 ||
              Math.abs(lensTransform.vignetteFix) > 1e-4
            }
            onReset={() =>
              void updateActiveRecipe(
                { ...getLatestRecipe(), lensTransform: defaultLensTransform() },
                true,
                "Reset Lens & Transform"
              )
            }
            rightSlot={
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <button
                  className="btn"
                  style={{ padding: "2px 6px", fontSize: 10 }}
                  disabled={syncingLensfun}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (!activeItem) return;
                    setSyncingLensfun(true);
                    void studioApi
                      .syncLensfunDatabase()
                      .then(async (syncRes) => {
                        const res = await studioApi.listLensProfiles(activeItem.id);
                        setLensProfiles(res.profiles);
                        setDetectedLens(res.detectedLens);
                        setAutoLensMatchId(res.autoMatchId);
                        setSyncNotice(
                          `Synced Lensfun DB: ${syncRes.totalLensfunProfiles} lenses (${syncRes.filesDownloaded} packs)`
                        );
                        setTimeout(() => setSyncNotice(null), 3500);
                      })
                      .catch((err) => {
                        setSyncNotice(
                          `Lensfun sync failed: ${err instanceof Error ? err.message : String(err)}`
                        );
                        setTimeout(() => setSyncNotice(null), 3500);
                      })
                      .finally(() => setSyncingLensfun(false));
                  }}
                  title="Download official open-source Lensfun XML database (1,500+ calibrated lenses offline)"
                >
                  {syncingLensfun ? "Syncing..." : "Sync Lensfun"}
                </button>
                <button
                  className="btn"
                  style={{ padding: "2px 6px", fontSize: 10 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    lcpInputRef.current?.click();
                  }}
                  title="Import one or more Adobe .lcp or Lensfun .xml Lens Correction Profiles"
                >
                  + .lcp/.xml
                </button>
              </div>
            }
          >
            <input
              ref={lcpInputRef}
              type="file"
              accept=".lcp,.xml"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                const fileList = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = "";
                if (fileList.length === 0 || !activeItem) return;
                void studioApi
                  .importLensProfileFiles(fileList)
                  .then(async (imp) => {
                    const res = await studioApi.listLensProfiles(activeItem.id);
                    setLensProfiles(res.profiles);
                    setDetectedLens(res.detectedLens);
                    setAutoLensMatchId(res.autoMatchId);
                    const first = imp.imported[0];
                    if (first) {
                      void updateActiveRecipe(
                        {
                          ...getLatestRecipe(),
                          lensTransform: {
                            ...lensTransform,
                            profileEnabled: true,
                            profileId: first.id,
                          },
                        },
                        true,
                        `Lens Profile: ${first.name}`
                      );
                    }
                    setSyncNotice(
                      `Imported ${imp.count} lens profile${imp.count === 1 ? "" : "s"}${
                        imp.skipped.length > 0 ? ` (${imp.skipped.length} skipped)` : ""
                      }`
                    );
                    setTimeout(() => setSyncNotice(null), 3500);
                  })
                  .catch((err) => {
                    setSyncNotice(`Lens import error: ${err instanceof Error ? err.message : String(err)}`);
                    setTimeout(() => setSyncNotice(null), 3500);
                  });
              }}
            />

            {/* 1-Click Enable Profile Corrections */}
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                fontSize: 11.5,
                fontWeight: 600,
                marginBottom: 8,
                cursor: "pointer",
                color: lensTransform.profileEnabled ? "var(--accent)" : "var(--text-1)",
              }}
            >
              <input
                type="checkbox"
                checked={Boolean(lensTransform.profileEnabled)}
                onChange={(e) =>
                  void updateActiveRecipe(
                    {
                      ...recipe,
                      lensTransform: { ...lensTransform, profileEnabled: e.target.checked },
                    },
                    true,
                    e.target.checked ? "Enable Lens Profile" : "Disable Lens Profile"
                  )
                }
              />
              Enable Profile Corrections
              <span style={{ marginLeft: "auto", fontSize: 10, color: "var(--text-2)", fontWeight: 500 }}>
                {lensProfiles.length} profiles
              </span>
            </label>

            {lensTransform.profileEnabled && (() => {
              const makeCounts = new Map<string, number>();
              for (const p of lensProfiles) {
                makeCounts.set(p.make, (makeCounts.get(p.make) ?? 0) + 1);
              }
              const sortedMakes = Array.from(makeCounts.keys()).sort((a, b) => a.localeCompare(b));
              const q = lensSearch.trim().toLowerCase();
              const filteredProfiles = lensProfiles.filter((p) => {
                if (lensMakeFilter !== "all" && p.make !== lensMakeFilter) return false;
                if (q && !`${p.make} ${p.name}`.toLowerCase().includes(q)) return false;
                return true;
              });
              const activeIdVal = lensTransform.profileId ?? "auto";
              const activeNotInFiltered =
                activeIdVal !== "auto" && !filteredProfiles.some((p) => p.id === activeIdVal);
              const activeProfileObj = activeNotInFiltered
                ? lensProfiles.find((p) => p.id === activeIdVal)
                : null;

              return (
                <div
                  style={{
                    marginBottom: 10,
                    padding: "8px 9px",
                    borderRadius: 6,
                    border: "1px solid var(--border)",
                    background: "rgba(255,255,255,0.02)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  {detectedLens && (
                    <div
                      style={{
                        fontSize: 10,
                        color: "var(--text-2)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                      title={`EXIF Lens: ${detectedLens}`}
                    >
                      EXIF: <span style={{ color: "var(--text-1)" }}>{detectedLens}</span>
                    </div>
                  )}

                  {/* Quick Search */}
                  <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                    <input
                      className="input"
                      style={{ width: "100%", fontSize: 11, padding: "4px 22px 4px 7px" }}
                      placeholder="Search lens make or model..."
                      value={lensSearch}
                      onChange={(e) => setLensSearch(e.target.value)}
                    />
                    {lensSearch && (
                      <button
                        type="button"
                        onClick={() => setLensSearch("")}
                        style={{
                          position: "absolute",
                          right: 4,
                          background: "none",
                          border: "none",
                          color: "var(--text-2)",
                          cursor: "pointer",
                          fontSize: 12,
                          lineHeight: 1,
                          padding: 2,
                        }}
                        title="Clear search"
                      >
                        ×
                      </button>
                    )}
                  </div>

                  {/* Lightroom-style Make + Model Dropdowns */}
                  <div style={{ display: "grid", gridTemplateColumns: "0.95fr 1.55fr", gap: 6 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                      <span className="label-sm" style={{ marginBottom: 0 }}>
                        Make
                      </span>
                      <select
                        className="select"
                        style={{ fontSize: 11, padding: "4px 6px" }}
                        value={lensMakeFilter}
                        onChange={(e) => setLensMakeFilter(e.target.value)}
                      >
                        <option value="all">All ({lensProfiles.length})</option>
                        {sortedMakes.map((mk) => (
                          <option key={mk} value={mk}>
                            {mk} ({makeCounts.get(mk)})
                          </option>
                        ))}
                      </select>
                    </label>

                    <label style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                      <span className="label-sm" style={{ marginBottom: 0 }}>
                        Model ({filteredProfiles.length})
                      </span>
                      <select
                        className="select"
                        style={{ fontSize: 11, padding: "4px 6px" }}
                        value={activeIdVal}
                        onChange={(e) =>
                          void updateActiveRecipe(
                            {
                              ...recipe,
                              lensTransform: { ...lensTransform, profileId: e.target.value },
                            },
                            true,
                            "Change Lens Profile"
                          )
                        }
                      >
                        <option value="auto">
                          Auto Match {autoLensMatchId ? "✓" : "(None)"}
                        </option>
                        {activeProfileObj && (
                          <option value={activeProfileObj.id}>
                            {activeProfileObj.name}{" "}
                            {activeProfileObj.source === "lcp"
                              ? "[LCP]"
                              : activeProfileObj.source === "lensfun"
                              ? "[Lensfun]"
                              : ""}
                          </option>
                        )}
                        {filteredProfiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}{" "}
                            {p.source === "lcp" ? "[LCP]" : p.source === "lensfun" ? "[Lensfun]" : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Active Profile & Live Optical Readout */}
                  {resolvedLensName && (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 6,
                        padding: "4px 7px",
                        borderRadius: 4,
                        background: "rgba(56, 189, 248, 0.08)",
                        border: "1px solid rgba(56, 189, 248, 0.22)",
                        fontSize: 10,
                      }}
                    >
                      <span
                        style={{
                          color: "var(--accent)",
                          fontWeight: 600,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={resolvedLensName}
                      >
                        {resolvedLensName}
                      </span>
                      {resolvedLensOptical && resolvedLensOptical.source !== "none" && (
                        <span
                          style={{
                            color: "var(--text-2)",
                            fontFamily: "monospace",
                            fontSize: 9.5,
                            whiteSpace: "nowrap",
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          k1 {resolvedLensOptical.k1 >= 0 ? "+" : ""}
                          {resolvedLensOptical.k1.toFixed(3)} · v1 {resolvedLensOptical.v1.toFixed(2)}
                        </span>
                      )}
                    </div>
                  )}

                  <SliderControl
                    label="Profile Distortion"
                    value={lensTransform.profileDistortion ?? 100}
                    min={0}
                    max={200}
                    defaultValue={100}
                    onChange={(v) => patchLensTransform({ profileDistortion: v })}
                    onCommit={commitRecipe}
                  />
                  <SliderControl
                    label="Profile Vignetting"
                    value={lensTransform.profileVignette ?? 100}
                    min={0}
                    max={200}
                    defaultValue={100}
                    onChange={(v) => patchLensTransform({ profileVignette: v })}
                    onCommit={commitRecipe}
                  />
                </div>
              );
            })()}

            <div style={{ fontSize: 10, fontWeight: 600, color: "var(--text-2)", letterSpacing: 0.4, marginBottom: 4 }}>
              MANUAL TRANSFORM &amp; OPTICS
            </div>
            <SliderControl
              label="Distortion"
              value={lensTransform.distortion}
              min={-100}
              max={100}
              onChange={(v) => patchLensTransform({ distortion: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Vertical Perspective"
              value={lensTransform.vertical}
              min={-100}
              max={100}
              onChange={(v) => patchLensTransform({ vertical: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Horizontal Perspective"
              value={lensTransform.horizontal}
              min={-100}
              max={100}
              onChange={(v) => patchLensTransform({ horizontal: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Aspect"
              value={lensTransform.aspect}
              min={-100}
              max={100}
              onChange={(v) => patchLensTransform({ aspect: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Scale"
              value={lensTransform.scale}
              min={50}
              max={150}
              defaultValue={100}
              onChange={(v) => patchLensTransform({ scale: v })}
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Lens Vignette Fix"
              value={lensTransform.vignetteFix}
              min={-100}
              max={100}
              onChange={(v) => patchLensTransform({ vignetteFix: v })}
              onCommit={commitRecipe}
            />
          </CollapsiblePanel>

          <CollapsiblePanel
            title="Detail & Sharpening (Capture One Pro)"
            defaultOpen={false}
            onReset={() => {
              const latest = getLatestRecipe();
              void updateActiveRecipe(
                { ...latest, detail: defaultRecipe().detail, crop: defaultRecipe().crop },
                true
              );
            }}
          >
            <SliderControl
              label="Sharpening (Amount)"
              value={recipe.detail.sharpening}
              min={0}
              max={100}
              onChange={(v) =>
                void updateActiveRecipe({ ...recipe, detail: { ...recipe.detail, sharpening: v } }, false)
              }
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Radius (px)"
              value={recipe.detail.sharpeningRadius ?? 1.0}
              min={0.5}
              max={3.0}
              step={0.1}
              onChange={(v) =>
                void updateActiveRecipe(
                  { ...recipe, detail: { ...recipe.detail, sharpeningRadius: v } },
                  false
                )
              }
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Threshold (Noise Guard)"
              value={recipe.detail.sharpeningThreshold ?? 12}
              min={0}
              max={100}
              onChange={(v) =>
                void updateActiveRecipe(
                  { ...recipe, detail: { ...recipe.detail, sharpeningThreshold: v } },
                  false
                )
              }
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Halo Suppression"
              value={recipe.detail.haloSuppression ?? 35}
              min={0}
              max={100}
              onChange={(v) =>
                void updateActiveRecipe(
                  { ...recipe, detail: { ...recipe.detail, haloSuppression: v } },
                  false
                )
              }
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Luminance NR"
              value={recipe.detail.noiseReduction}
              min={0}
              max={100}
              onChange={(v) =>
                void updateActiveRecipe(
                  { ...recipe, detail: { ...recipe.detail, noiseReduction: v } },
                  false
                )
              }
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Luminance Detail"
              value={recipe.detail.noiseReductionDetail ?? 50}
              min={0}
              max={100}
              onChange={(v) =>
                void updateActiveRecipe(
                  { ...recipe, detail: { ...recipe.detail, noiseReductionDetail: v } },
                  false
                )
              }
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Color NR"
              value={recipe.detail.colorNoiseReduction ?? 0}
              min={0}
              max={100}
              onChange={(v) =>
                void updateActiveRecipe(
                  { ...recipe, detail: { ...recipe.detail, colorNoiseReduction: v } },
                  false
                )
              }
              onCommit={commitRecipe}
            />
            <SliderControl
              label="Straighten Angle (°)"
              value={recipe.crop.angleDeg}
              min={-45}
              max={45}
              step={0.5}
              onChange={(v) =>
                void updateActiveRecipe({ ...recipe, crop: { ...recipe.crop, angleDeg: v } }, false)
              }
              onCommit={commitRecipe}
            />
          </CollapsiblePanel>
          </div>
          )}
          </div>

          {/* Phase 58: Lightroom Classic Bottom Right-Panel Fixed Footer (Reset | Auto Sync Switch + Sync...) */}
          <div
            style={{
              flexShrink: 0,
              zIndex: 20,
              padding: "8px 10px",
              borderTop: "1px solid var(--border)",
              background: "var(--bg-1)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <button
              className="btn"
              style={{ padding: "5px 10px", fontSize: 11, flexShrink: 0 }}
              disabled={!activeItem}
              onClick={handleResetAll}
              title={
                autoSyncEnabled && selectedIds.length > 1
                  ? `Reset all ${selectedIds.length} selected photos (Auto Sync ON)`
                  : "Reset active photo (Ctrl+Shift+R)"
              }
            >
              Reset
            </button>

            <div
              style={{
                display: "flex",
                alignItems: "center",
                flex: 1,
                borderRadius: 5,
                border: autoSyncEnabled
                  ? "1px solid rgba(251, 191, 36, 0.75)"
                  : "1px solid var(--border)",
                background: autoSyncEnabled
                  ? "rgba(251, 191, 36, 0.16)"
                  : "rgba(255, 255, 255, 0.03)",
                overflow: "hidden",
              }}
            >
              <button
                type="button"
                onClick={() => toggleAutoSync()}
                title="Toggle Auto Sync ON / OFF (Ctrl+Alt+Shift+A)"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: "5px 7px",
                  border: "none",
                  borderRight: "1px solid rgba(255,255,255,0.12)",
                  background: "transparent",
                  cursor: "pointer",
                }}
              >
                <span
                  style={{
                    width: 24,
                    height: 13,
                    borderRadius: 999,
                    background: autoSyncEnabled ? "#f59e0b" : "rgba(255,255,255,0.2)",
                    position: "relative",
                    display: "inline-block",
                    transition: "background 0.15s",
                  }}
                >
                  <span
                    style={{
                      position: "absolute",
                      top: 2,
                      left: autoSyncEnabled ? 13 : 2,
                      width: 9,
                      height: 9,
                      borderRadius: "50%",
                      background: "#fff",
                      transition: "left 0.15s",
                    }}
                  />
                </span>
              </button>
              <button
                className="btn"
                style={{
                  flex: 1,
                  justifyContent: "center",
                  padding: "5px 8px",
                  fontSize: 11,
                  border: "none",
                  borderRadius: 0,
                  background: "transparent",
                  color: autoSyncEnabled ? "#fde68a" : "var(--text-0)",
                  fontWeight: autoSyncEnabled ? 700 : 600,
                }}
                disabled={!activeItem}
                onClick={(e) => {
                  if (autoSyncEnabled && !e.altKey) {
                    toggleAutoSync();
                  } else {
                    handleSync();
                  }
                }}
                title={
                  autoSyncEnabled
                    ? "Auto Sync is ON (Click to turn OFF · Alt+Click or Ctrl+Shift+S for Sync Dialog)"
                    : "Synchronize Settings... (Ctrl+Shift+S)"
                }
              >
                {autoSyncEnabled
                  ? `Auto Sync (${selectedIds.length})`
                  : selectedIds.length > 1
                    ? `Sync... (${selectedIds.length})`
                    : "Sync..."}
              </button>
            </div>
          </div>
        </aside>
        )}
      </div>

      <ResizeHandle
        direction="horizontal"
        side="bottom"
        isOpen={filmstripOpen}
        onResize={(dy) => setFilmstripHeight(filmstripHeight - dy)}
        onToggleOpen={toggleFilmstrip}
        onResetSize={() => setFilmstripHeight(112)}
      />

      {/* Pro Bottom Filmstrip + Lightroom Classic Filter Bar */}
      {filmstripOpen && (
        <>
          <FilmstripFilterBar />
          <Filmstrip
          items={items}
          activeId={activeId}
          selectedIds={selectedIds}
          height={filmstripHeight}
          onSelect={toggleSelectId}
          onContextMenu={(e, item) => {
            if (!selectedIds.includes(item.id)) {
              toggleSelectId(item.id, false);
            }
            setCtxMenu({ x: e.clientX, y: e.clientY, item, surface: "filmstrip" });
          }}
        />
        </>
      )}

      <PhotoContextMenu
        menu={ctxMenu}
        surface={ctxMenu?.surface ?? "develop"}
        onClose={() => setCtxMenu(null)}
        onResetActive={handleResetAll}
      />

      <AiBatchMatchModal
        open={aiMatchModalOpen}
        onClose={() => setAiMatchModalOpen(false)}
        anchorItem={activeItem}
        targetItems={(() => {
          if (!activeItem) return [];
          const selectedTargets = items.filter(
            (it) => it.id !== activeItem.id && selectedIds.includes(it.id)
          );
          return selectedTargets.length > 0
            ? selectedTargets
            : items.filter((it) => it.id !== activeItem.id);
        })()}
      />

      <ColorReferenceLibraryModal
        open={refLibraryOpen}
        references={colorReferences}
        activeReferencePath={colorTransfer.enabled ? colorTransfer.referencePath : null}
        canSaveCurrent={Boolean(activeItem)}
        savingCurrent={savingCurrentRef}
        onClose={() => setRefLibraryOpen(false)}
        onApplyReference={(refItem) => {
          void applyColorReferenceItem(refItem);
        }}
        onCompareReference={(refItem) => {
          openColorReferenceCompare(refItem);
          setRefLibraryOpen(false);
        }}
        onUploadFiles={async (files, category) => {
          await handleUploadColorRefs(files, category, false);
        }}
        onSaveCurrentPhoto={async (category) => {
          await handleSaveCurrentAsRef(category);
        }}
        onUpdateReference={async (filename, patch) => {
          await studioApi.updateColorReference(filename, patch);
          await refreshColorReferences();
        }}
        onDeleteReference={async (filename) => {
          await studioApi.deleteColorReference(filename);
          await refreshColorReferences();
        }}
      />
    </div>
  );
};
