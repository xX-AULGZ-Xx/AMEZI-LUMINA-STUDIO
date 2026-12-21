import React, { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import AddRoundedIcon from "@mui/icons-material/AddRounded";
import ArrowDownwardRoundedIcon from "@mui/icons-material/ArrowDownwardRounded";
import ArrowUpwardRoundedIcon from "@mui/icons-material/ArrowUpwardRounded";
import AutoAwesomeRoundedIcon from "@mui/icons-material/AutoAwesomeRounded";
import AutoFixHighRoundedIcon from "@mui/icons-material/AutoFixHighRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import CloudUploadRoundedIcon from "@mui/icons-material/CloudUploadRounded";
import ColorizeRoundedIcon from "@mui/icons-material/ColorizeRounded";
import CompareRoundedIcon from "@mui/icons-material/CompareRounded";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import ContentPasteRoundedIcon from "@mui/icons-material/ContentPasteRounded";
import CropRoundedIcon from "@mui/icons-material/CropRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import DnsRoundedIcon from "@mui/icons-material/DnsRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import ExpandLessRoundedIcon from "@mui/icons-material/ExpandLessRounded";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import FilterFramesRoundedIcon from "@mui/icons-material/FilterFramesRounded";
import CameraRoundedIcon from "@mui/icons-material/CameraRounded";
import FlipRoundedIcon from "@mui/icons-material/FlipRounded";
import GridOnRoundedIcon from "@mui/icons-material/GridOnRounded";
import HistoryRoundedIcon from "@mui/icons-material/HistoryRounded";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import LensBlurRoundedIcon from "@mui/icons-material/LensBlurRounded";
import MemoryRoundedIcon from "@mui/icons-material/MemoryRounded";
import MovieFilterRoundedIcon from "@mui/icons-material/MovieFilterRounded";
import PaletteRoundedIcon from "@mui/icons-material/PaletteRounded";
import RedoRoundedIcon from "@mui/icons-material/RedoRounded";
import RestartAltRoundedIcon from "@mui/icons-material/RestartAltRounded";
import Rotate90DegreesCcwRoundedIcon from "@mui/icons-material/Rotate90DegreesCcwRounded";
import Rotate90DegreesCwRoundedIcon from "@mui/icons-material/Rotate90DegreesCwRounded";
import SettingsRoundedIcon from "@mui/icons-material/SettingsRounded";
import ShowChartRoundedIcon from "@mui/icons-material/ShowChartRounded";
import SwapHorizRoundedIcon from "@mui/icons-material/SwapHorizRounded";
import TuneRoundedIcon from "@mui/icons-material/TuneRounded";
import UndoRoundedIcon from "@mui/icons-material/UndoRounded";
import UploadFileRoundedIcon from "@mui/icons-material/UploadFileRounded";
import VisibilityRoundedIcon from "@mui/icons-material/VisibilityRounded";
import WbSunnyRoundedIcon from "@mui/icons-material/WbSunnyRounded";
import {
  AppBar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Drawer,
  IconButton,
  Rating,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  Toolbar,
  Typography,
} from "@mui/material";
import {
  defaultMaskAdjustments,
  type BasicSettings,
  type HSLChannels,
  type LocalMaskAdjustments,
  type LocalMaskLayer,
} from "@studio-types/studio";
import { CopySettingsSheet, VersionsSheet } from "../components/CopySettingsSheet";
import { ExportModal } from "../components/ExportModal";
import { MobileColorWheel } from "../components/MobileColorWheel";
import { MobileCropOverlay, type CropGuideMode } from "../components/MobileCropOverlay";
import { MobileHistogramHud, type HudMode } from "../components/MobileHistogramHud";
import { MobileMaskOverlay } from "../components/MobileMaskOverlay";
import { MobileToneCurve } from "../components/MobileToneCurve";
import { StudioSlider } from "../components/StudioSlider";
import { decodeBase64Bytes, OnnxAi } from "../plugins/onnxAi";
import { analyzeImageAutoTone } from "../services/autoToneService";
import { loadHtmlImage, saveXmpPresetFile } from "../services/exportService";
import { loadRaw16Buffer } from "../services/libraryDb";
import {
  deleteCubeLut,
  listStoredCubeLuts,
  loadCubeLutById,
  parseCubeText,
  saveCubeLut,
  type StoredCubeLutMeta,
} from "../services/cubeLutService";
import {
  MobileDevelopRenderer,
  rasterizeManualMask,
  solveWbFromNeutralRgb,
  type RendererTier,
} from "../services/mobileDevelopRenderer";
import { offloadHeavyAiToPc, type PcAiOffloadMode } from "../services/pcHybridClient";
import {
  clampDeckHeightVh,
  loadToolDeckPrefs,
  resetToolDeckPrefs,
  saveToolDeckPrefs,
  type DevelopToolGroup,
  type ToolDeckPrefs,
} from "../services/toolDeckPrefs";
import { serializeRecipeToXmp } from "../services/xmpParser";
import { useMobileStore } from "../stores/mobileStore";
import type { MobilePreset } from "../types/mobile";

type ToolGroup = DevelopToolGroup;

const QUICK_LENS_PRESETS: Array<{ label: string; distortion: number; vignette: number }> = [
  { label: "None", distortion: 0, vignette: 0 },
  { label: "Canon RF 24-70", distortion: -14, vignette: 24 },
  { label: "Sony FE 24-70 GM", distortion: -12, vignette: 22 },
  { label: "Tamron 28-75 G2", distortion: -16, vignette: 26 },
  { label: "Wide 16-35", distortion: -26, vignette: 35 },
  { label: "Portrait 85mm", distortion: 6, vignette: 18 },
];

const WB_PRESETS: Array<{ label: string; temp: number; tint: number }> = [
  { label: "As Shot", temp: 0, tint: 0 },
  { label: "Daylight", temp: 6, tint: 2 },
  { label: "Cloudy", temp: 18, tint: 5 },
  { label: "Shade", temp: 28, tint: 7 },
  { label: "Tungsten", temp: -28, tint: 4 },
  { label: "Flash", temp: 10, tint: 4 },
];

const LIGHT_SLIDERS: Array<{ key: keyof BasicSettings; label: string; min: number; max: number; step: number }> = [
  { key: "exposure", label: "Exposure", min: -3, max: 3, step: 0.05 },
  { key: "contrast", label: "Contrast", min: -100, max: 100, step: 1 },
  { key: "highlights", label: "Highlights", min: -100, max: 100, step: 1 },
  { key: "shadows", label: "Shadows", min: -100, max: 100, step: 1 },
  { key: "whites", label: "Whites", min: -100, max: 100, step: 1 },
  { key: "blacks", label: "Blacks", min: -100, max: 100, step: 1 },
];

const COLOR_SLIDERS: Array<{ key: keyof BasicSettings; label: string; min: number; max: number; step: number }> = [
  { key: "temperature", label: "Temperature (Bradford)", min: -100, max: 100, step: 1 },
  { key: "tint", label: "Tint", min: -100, max: 100, step: 1 },
  { key: "vibrance", label: "Vibrance", min: -100, max: 100, step: 1 },
  { key: "saturation", label: "Saturation", min: -100, max: 100, step: 1 },
];

const DETAIL_SLIDERS: Array<{ key: keyof BasicSettings; label: string; min: number; max: number; step: number }> = [
  { key: "texture", label: "Texture", min: -100, max: 100, step: 1 },
  { key: "clarity", label: "Clarity", min: -100, max: 100, step: 1 },
  { key: "dehaze", label: "Dehaze", min: -100, max: 100, step: 1 },
];

const HSL_BANDS: Array<{ key: keyof HSLChannels; label: string; hex: string }> = [
  { key: "red", label: "Red", hex: "#ef4444" },
  { key: "orange", label: "Orange", hex: "#f97316" },
  { key: "yellow", label: "Yellow", hex: "#eab308" },
  { key: "green", label: "Green", hex: "#22c55e" },
  { key: "aqua", label: "Aqua", hex: "#06b6d4" },
  { key: "blue", label: "Blue", hex: "#3b82f6" },
  { key: "purple", label: "Purple", hex: "#a855f7" },
  { key: "magenta", label: "Magenta", hex: "#ec4899" },
];

const ASPECT_RATIOS: Array<{ id: string; label: string; ratio: number | null }> = [
  { id: "free", label: "Free", ratio: null },
  { id: "original", label: "Original", ratio: null },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
  { id: "3:2", label: "3:2", ratio: 3 / 2 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
];

const CROP_GUIDES: Array<{ id: CropGuideMode; label: string }> = [
  { id: "thirds", label: "Thirds" },
  { id: "golden", label: "Golden" },
  { id: "diagonal", label: "Diagonal" },
  { id: "none", label: "Off" },
];

function resolveLockedCropRatio(aspectId: string | undefined, srcAspect: number): number | null {
  if (!aspectId || aspectId === "free") return null;
  if (aspectId === "original") return srcAspect > 0 ? srcAspect : null;
  const parts = aspectId.split(":");
  if (parts.length === 2) {
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0) return a / b;
  }
  return null;
}

export const DevelopPage: React.FC = () => {
  const {
    photos,
    activePhotoId,
    copiedRecipe,
    copiedMask,
    historyPast,
    historyFuture,
    presets,
    pcHybrid,
    exportSettings,
    setActivePhotoId,
    updatePhotoRecipe,
    undoActiveRecipe,
    redoActiveRecipe,
    applyPresetToActive,
    saveCurrentAsPreset,
    deleteUserPreset,
    resetActiveRecipe,
    copyActiveRecipeWithMask,
    pasteRecipeToPhotos,
    savePhotoVersion,
    applyPhotoVersion,
    deletePhotoVersion,
    importXmpPresets,
    setPhotoRating,
    setPhotoFlag,
    uploadPhotoToImmich,
    decodeRawViaPc,
    sendPhotoToPc,
    showToast,
    setActiveTab,
    setPhotoEditedThumb,
    openSocialStudio,
  } = useMobileStore();

  const photo = photos.find((p) => p.id === activePhotoId) ?? photos[0] ?? null;
  const activeIndex = photo ? photos.findIndex((p) => p.id === photo.id) : -1;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const filmstripRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<MobileDevelopRenderer | null>(null);
  const loadedImgRef = useRef<HTMLImageElement | null>(null);
  const baseDimsRef = useRef<{ w: number; h: number }>({ w: 1200, h: 800 });
  const imgAspectRef = useRef<number>(1.5);
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({ w: 1200, h: 800 });
  const xmpInputRef = useRef<HTMLInputElement | null>(null);

  const [deckPrefs, setDeckPrefs] = useState<ToolDeckPrefs>(() => loadToolDeckPrefs());
  const [customizeDeckOpen, setCustomizeDeckOpen] = useState(false);
  const [cropGuide, setCropGuide] = useState<CropGuideMode>("thirds");
  const [toolGroup, setToolGroup] = useState<ToolGroup>(() => {
    const prefs = loadToolDeckPrefs();
    const visible = prefs.tabOrder.filter((t) => !prefs.hiddenTabs.includes(t));
    return visible.includes("light") ? "light" : visible[0] ?? "light";
  });
  const lastNonCropTabRef = useRef<ToolGroup>("light");
  const deckDragRef = useRef<{ startY: number; startVh: number; active: boolean }>({
    startY: 0,
    startVh: 38,
    active: false,
  });
  const rotAspectRef = useRef<number>(1.5);
  const [rendererTier, setRendererTier] = useState<RendererTier>("webgl2-mobile");
  const [isTrue16Bit, setIsTrue16Bit] = useState(false);
  const autoPcDecodeTriedRef = useRef<Set<string>>(new Set());
  const [hslBand, setHslBand] = useState<keyof HSLChannels>("orange");
  const [showBefore, setShowBefore] = useState(false);
  const [splitMode, setSplitMode] = useState(false);
  const [splitX, setSplitX] = useState(0.5);
  const [hudMode, setHudMode] = useState<HudMode>("histogram");
  const [showClipping, setShowClipping] = useState(false);
  const [showMaskOverlay, setShowMaskOverlay] = useState(true);
  const [wbPickerMode, setWbPickerMode] = useState(false);
  const [copySheetOpen, setCopySheetOpen] = useState(false);
  const [versionsSheetOpen, setVersionsSheetOpen] = useState(false);
  const [presetAmount, setPresetAmount] = useState(1);
  const [activePresetObj, setActivePresetObj] = useState<MobilePreset | null>(null);
  const [renderTick, setRenderTick] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [savingPresetMode, setSavingPresetMode] = useState(false);
  const [newPresetName, setNewPresetName] = useState("");
  const [newPresetCat, setNewPresetCat] = useState("My Presets");
  const [storedLuts, setStoredLuts] = useState<StoredCubeLutMeta[]>([]);
  const [lutRev, setLutRev] = useState(0);
  const lutInputRef = useRef<HTMLInputElement | null>(null);
  const thumbCaptureTimerRef = useRef<number | null>(null);
  const thumbOffscreenRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    void listStoredCubeLuts().then(setStoredLuts).catch(() => {});
  }, []);

  // Load & bind active 3D .cube LUT into WebGL2 TEXTURE_3D whenever recipe.lut changes
  useEffect(() => {
    const lutId = photo?.recipe.lut?.path;
    if (!engineRef.current) return;
    if (!lutId) {
      engineRef.current.setLut3D(null);
      setLutRev((r) => r + 1);
      return;
    }
    let cancelled = false;
    void loadCubeLutById(lutId).then((parsed) => {
      if (cancelled || !engineRef.current) return;
      engineRef.current.setLut3D(parsed);
      setLutRev((r) => r + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [photo?.id, photo?.recipe.lut?.path, rendererTier]);
  const [aiBusy, setAiBusy] = useState(false);
  const [pcRawBusy, setPcRawBusy] = useState(false);
  const [activeAiMaskLabel, setActiveAiMaskLabel] = useState<string>("");

  // 2-Finger Pinch-to-Zoom, 1-Finger Pan, Horizontal Swipe, and Long-Press Before/After
  const gestureRef = useRef<{
    pinchDist: number;
    startZoom: number;
    panStartX: number;
    panStartY: number;
    origPanX: number;
    origPanY: number;
    dragging: boolean;
    swipeStartX: number;
    swipeStartY: number;
    swipeLastX: number;
    swipeLastY: number;
    swiping: boolean;
    holdTimer: ReturnType<typeof setTimeout> | null;
    holdingBefore: boolean;
  }>({
    pinchDist: 0,
    startZoom: 1,
    panStartX: 0,
    panStartY: 0,
    origPanX: 0,
    origPanY: 0,
    dragging: false,
    swipeStartX: 0,
    swipeStartY: 0,
    swipeLastX: 0,
    swipeLastY: 0,
    swiping: false,
    holdTimer: null,
    holdingBefore: false,
  });

  const triggerLightHaptic = () => {
    if (Capacitor.isNativePlatform()) {
      void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    }
  };

  useEffect(() => {
    if (!photo || !filmstripRef.current) return;
    const activeEl = filmstripRef.current.querySelector<HTMLElement>(
      `[data-filmstrip-id="${photo.id}"]`
    );
    activeEl?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [photo?.id]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new MobileDevelopRenderer(canvas);
    engineRef.current = engine;
    setRendererTier(engine.tier);
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [Boolean(photo)]);

  useEffect(() => {
    if (!photo || !engineRef.current || !canvasRef.current) return;
    let cancelled = false;
    setActiveAiMaskLabel("");
    setZoom(1);
    setPan({ x: 0, y: 0 });
    void Promise.all([
      loadHtmlImage(photo.previewUrl),
      photo.isRaw ? loadRaw16Buffer(photo.id).catch(() => null) : Promise.resolve(null),
    ])
      .then(([img, raw16]) => {
        if (cancelled || !engineRef.current || !canvasRef.current) return;
        loadedImgRef.current = img;
        const srcW = raw16 ? raw16.width : img.naturalWidth;
        const srcH = raw16 ? raw16.height : img.naturalHeight;
        const maxEdge = 1600;
        const scale = Math.min(1, maxEdge / Math.max(srcW, srcH, 1));
        const baseW = Math.max(1, Math.round(srcW * scale));
        const baseH = Math.max(1, Math.round(srcH * scale));
        baseDimsRef.current = { w: baseW, h: baseH };
        const rot90 = ((photo.recipe.crop.rotate90 ?? 0) % 360 + 360) % 360;
        const swap = rot90 === 90 || rot90 === 270;
        const rotW = swap ? baseH : baseW;
        const rotH = swap ? baseW : baseH;
        rotAspectRef.current = rotW / Math.max(1, rotH);
        const isCropping = toolGroup === "crop";
        const cw = Math.max(0.05, Math.min(1, photo.recipe.crop.w ?? 1));
        const ch = Math.max(0.05, Math.min(1, photo.recipe.crop.h ?? 1));
        const w = isCropping ? rotW : Math.max(16, Math.round(rotW * cw));
        const h = isCropping ? rotH : Math.max(16, Math.round(rotH * ch));
        canvasRef.current.width = w;
        canvasRef.current.height = h;
        imgAspectRef.current = w / h;
        setCanvasDims({ w, h });
        engineRef.current.clearMaskTextures();
        let uploaded16 = false;
        if (raw16) {
          uploaded16 = engineRef.current.uploadFloat16Buffer(
            raw16.data,
            raw16.width,
            raw16.height,
            raw16.isLinear,
            raw16.channels
          );
        }
        if (!uploaded16) {
          engineRef.current.uploadImage(img, true);
        }
        setIsTrue16Bit(uploaded16);
        // Re-rasterize persisted Linear/Radial manual mask if present
        const m0 = photo.recipe.masks?.[0];
        if (m0 && (m0.type === "linear" || m0.type === "radial")) {
          const pack0 = rasterizeManualMask(m0, 256);
          engineRef.current.uploadMaskPacks(pack0, new Uint8Array(256 * 256 * 4), 256, 256);
          setActiveAiMaskLabel(m0.name || (m0.type === "linear" ? "Linear Gradient" : "Radial Gradient"));
        }
        engineRef.current.render(
          photo.recipe,
          showBefore ? "before" : splitMode ? "split" : "off",
          w / h,
          { splitX, showClipping, showMaskOverlay: toolGroup === "ai" && showMaskOverlay, ignoreCrop: isCropping }
        );
        setRenderTick((t) => t + 1);
      })
      .catch(() => {
        if (!cancelled) showToast("Failed to decode image preview", "error");
      });
    return () => {
      cancelled = true;
    };
  }, [photo?.id, photo?.previewUrl, photo?.hasRaw16Buffer, rendererTier]);

  // Phase 145: Auto 16-bit PC RAW Decode when connected over LAN/Tailscale & toggle enabled
  useEffect(() => {
    if (!photo || !photo.isRaw || photo.hasRaw16Buffer) return;
    if (!pcHybrid.connected || !pcHybrid.autoDecodeRawViaPc || !pcHybrid.serverUrl) return;
    if (autoPcDecodeTriedRef.current.has(photo.id)) return;
    autoPcDecodeTriedRef.current.add(photo.id);
    const timer = window.setTimeout(() => {
      void decodeRawViaPc(photo.id);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [photo?.id, photo?.isRaw, photo?.hasRaw16Buffer, pcHybrid.connected, pcHybrid.autoDecodeRawViaPc, pcHybrid.serverUrl]);

  useEffect(() => {
    if (!photo || !engineRef.current || !canvasRef.current) return;
    const rafId = window.requestAnimationFrame(() => {
      if (!engineRef.current || !canvasRef.current) return;
      const rot90 = ((photo.recipe.crop.rotate90 ?? 0) % 360 + 360) % 360;
      const swap = rot90 === 90 || rot90 === 270;
      const rotW = swap ? baseDimsRef.current.h : baseDimsRef.current.w;
      const rotH = swap ? baseDimsRef.current.w : baseDimsRef.current.h;
      rotAspectRef.current = rotW / Math.max(1, rotH);
      const isCropping = toolGroup === "crop";
      const cw = Math.max(0.05, Math.min(1, photo.recipe.crop.w ?? 1));
      const ch = Math.max(0.05, Math.min(1, photo.recipe.crop.h ?? 1));
      const targetW = isCropping ? rotW : Math.max(16, Math.round(rotW * cw));
      const targetH = isCropping ? rotH : Math.max(16, Math.round(rotH * ch));
      if (canvasRef.current.width !== targetW || canvasRef.current.height !== targetH) {
        canvasRef.current.width = targetW;
        canvasRef.current.height = targetH;
        imgAspectRef.current = targetW / targetH;
        setCanvasDims({ w: targetW, h: targetH });
      }
      engineRef.current.render(
        photo.recipe,
        showBefore ? "before" : splitMode ? "split" : "off",
        imgAspectRef.current,
        { splitX, showClipping, showMaskOverlay: toolGroup === "ai" && showMaskOverlay, ignoreCrop: isCropping }
      );
      setRenderTick((t) => t + 1);

      // Phase 106: Debounced 240px Live WYSIWYG Edited Thumbnail capture for Library & Filmstrip
      if (!showBefore && !splitMode && toolGroup !== "crop" && !showClipping) {
        const curPhotoId = photo.id;
        if (thumbCaptureTimerRef.current !== null) {
          window.clearTimeout(thumbCaptureTimerRef.current);
        }
        thumbCaptureTimerRef.current = window.setTimeout(() => {
          thumbCaptureTimerRef.current = null;
          const srcCanvas = canvasRef.current;
          if (!srcCanvas || srcCanvas.width < 16 || srcCanvas.height < 16) return;
          if (useMobileStore.getState().activePhotoId !== curPhotoId) return;
          try {
            if (!thumbOffscreenRef.current) {
              thumbOffscreenRef.current = document.createElement("canvas");
            }
            const tc = thumbOffscreenRef.current;
            const sc = Math.min(1, 240 / Math.max(srcCanvas.width, srcCanvas.height));
            tc.width = Math.max(1, Math.round(srcCanvas.width * sc));
            tc.height = Math.max(1, Math.round(srcCanvas.height * sc));
            const ctx = tc.getContext("2d");
            if (!ctx) return;
            ctx.drawImage(srcCanvas, 0, 0, tc.width, tc.height);
            const dataUrl = tc.toDataURL("image/jpeg", 0.8);
            setPhotoEditedThumb(curPhotoId, dataUrl);
          } catch {
            // ignore transient WebGL readback errors
          }
        }, 260);
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [photo?.recipe, showBefore, splitMode, splitX, showClipping, showMaskOverlay, toolGroup, lutRev]);

  if (!photo) {
    return (
      <Box className="scroll-body" sx={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Card sx={{ maxWidth: 280, width: "100%" }}>
          <CardContent sx={{ textAlign: "center", py: 3 }}>
            <TuneRoundedIcon sx={{ fontSize: 36, color: "primary.main", mb: 1 }} />
            <Typography variant="h6" sx={{ mb: 1.5 }}>
              No Photo Selected
            </Typography>
            <Button variant="contained" onClick={() => setActiveTab("library")}>
              Go to Library
            </Button>
          </CardContent>
        </Card>
      </Box>
    );
  }

  const clearHoldTimer = () => {
    if (gestureRef.current.holdTimer) {
      clearTimeout(gestureRef.current.holdTimer);
      gestureRef.current.holdTimer = null;
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    clearHoldTimer();
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      gestureRef.current.pinchDist = Math.hypot(dx, dy);
      gestureRef.current.startZoom = zoom;
      gestureRef.current.dragging = false;
      gestureRef.current.swiping = false;
      if (gestureRef.current.holdingBefore) {
        gestureRef.current.holdingBefore = false;
        setShowBefore(false);
      }
    } else if (e.touches.length === 1 && zoom > 1.02) {
      gestureRef.current.dragging = true;
      gestureRef.current.swiping = false;
      gestureRef.current.panStartX = e.touches[0].clientX;
      gestureRef.current.panStartY = e.touches[0].clientY;
      gestureRef.current.origPanX = pan.x;
      gestureRef.current.origPanY = pan.y;
    } else if (e.touches.length === 1) {
      gestureRef.current.swiping = true;
      gestureRef.current.swipeStartX = e.touches[0].clientX;
      gestureRef.current.swipeStartY = e.touches[0].clientY;
      gestureRef.current.swipeLastX = e.touches[0].clientX;
      gestureRef.current.swipeLastY = e.touches[0].clientY;
      gestureRef.current.holdTimer = setTimeout(() => {
        gestureRef.current.holdingBefore = true;
        gestureRef.current.swiping = false;
        setShowBefore(true);
        triggerLightHaptic();
      }, 220);
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && gestureRef.current.pinchDist > 0) {
      clearHoldTimer();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const nextZoom = Math.max(1, Math.min(4, gestureRef.current.startZoom * (dist / gestureRef.current.pinchDist)));
      setZoom(nextZoom);
      if (nextZoom <= 1.02) setPan({ x: 0, y: 0 });
    } else if (e.touches.length === 1 && gestureRef.current.dragging && zoom > 1.02) {
      const dx = e.touches[0].clientX - gestureRef.current.panStartX;
      const dy = e.touches[0].clientY - gestureRef.current.panStartY;
      setPan({ x: gestureRef.current.origPanX + dx, y: gestureRef.current.origPanY + dy });
    } else if (e.touches.length === 1 && gestureRef.current.swiping) {
      const cx = e.touches[0].clientX;
      const cy = e.touches[0].clientY;
      gestureRef.current.swipeLastX = cx;
      gestureRef.current.swipeLastY = cy;
      if (Math.hypot(cx - gestureRef.current.swipeStartX, cy - gestureRef.current.swipeStartY) > 12) {
        clearHoldTimer();
      }
    }
  };

  const handleTouchEnd = () => {
    clearHoldTimer();
    if (gestureRef.current.holdingBefore) {
      gestureRef.current.holdingBefore = false;
      setShowBefore(false);
    } else if (gestureRef.current.swiping && photos.length > 1 && activeIndex >= 0) {
      const dx = gestureRef.current.swipeLastX - gestureRef.current.swipeStartX;
      const dy = gestureRef.current.swipeLastY - gestureRef.current.swipeStartY;
      if (Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        const nextIdx = dx < 0 ? activeIndex + 1 : activeIndex - 1;
        if (nextIdx >= 0 && nextIdx < photos.length) {
          setActivePhotoId(photos[nextIdx].id);
          triggerLightHaptic();
        }
      }
    }
    gestureRef.current.pinchDist = 0;
    gestureRef.current.dragging = false;
    gestureRef.current.swiping = false;
  };

  const handleBasicChange = (key: keyof BasicSettings, value: number) => {
    const prevVal = photo.recipe.basic[key];
    if (value === 0 && prevVal !== 0) triggerLightHaptic();
    updatePhotoRecipe(photo.id, (prev) => ({
      ...prev,
      basic: { ...prev.basic, [key]: value },
    }));
  };

  const handleDetailChange = (
    key: "noiseReduction" | "noiseReductionDetail" | "colorNoiseReduction",
    value: number
  ) => {
    const defaultVal = key === "noiseReductionDetail" ? 50 : 0;
    const prevVal = photo.recipe.detail?.[key] ?? defaultVal;
    if (value === defaultVal && prevVal !== defaultVal) triggerLightHaptic();
    updatePhotoRecipe(photo.id, (prev) => ({
      ...prev,
      detail: { ...prev.detail, [key]: value },
    }));
  };

  const handleHslChange = (channel: "hue" | "saturation" | "luminance", value: number) => {
    const prevVal = photo.recipe.hsl[channel][hslBand];
    if (value === 0 && prevVal !== 0) triggerLightHaptic();
    updatePhotoRecipe(photo.id, (prev) => ({
      ...prev,
      hsl: {
        ...prev.hsl,
        [channel]: { ...prev.hsl[channel], [hslBand]: value },
      },
    }));
  };

  const handleAspectCrop = (id: string, targetRatio: number | null) => {
    const srcAspect = rotAspectRef.current || 1.5;
    if (id === "free") {
      updatePhotoRecipe(photo.id, (prev) => ({
        ...prev,
        crop: { ...prev.crop, aspectRatio: "free" },
      }));
      return;
    }
    if (id === "original" || !targetRatio) {
      updatePhotoRecipe(photo.id, (prev) => ({
        ...prev,
        crop: { ...prev.crop, x: 0, y: 0, w: 1, h: 1, aspectRatio: "original" },
      }));
      return;
    }
    let w = 1;
    let h = 1;
    if (srcAspect > targetRatio) {
      w = targetRatio / srcAspect;
    } else {
      h = srcAspect / targetRatio;
    }
    updatePhotoRecipe(photo.id, (prev) => ({
      ...prev,
      crop: {
        ...prev.crop,
        x: Number(((1 - w) / 2).toFixed(4)),
        y: Number(((1 - h) / 2).toFixed(4)),
        w: Number(w.toFixed(4)),
        h: Number(h.toFixed(4)),
        aspectRatio: id,
      },
    }));
    triggerLightHaptic();
  };

  const handleSwapCropOrientation = () => {
    const srcAspect = rotAspectRef.current || 1.5;
    const curId = photo.recipe.crop.aspectRatio;
    let nextId = "free";
    let nextRatio: number;
    if (curId && curId.includes(":")) {
      const [a, b] = curId.split(":").map(Number);
      if (a > 0 && b > 0 && a !== b) {
        nextId = `${b}:${a}`;
        nextRatio = b / a;
      } else {
        return;
      }
    } else {
      const curW = (photo.recipe.crop.w ?? 1) * srcAspect;
      const curH = photo.recipe.crop.h ?? 1;
      const curRatio = curW / Math.max(0.01, curH);
      nextRatio = 1 / curRatio;
      nextId = curId === "original" ? "free" : (curId || "free");
    }
    let w = 1;
    let h = 1;
    if (srcAspect > nextRatio) {
      w = nextRatio / srcAspect;
    } else {
      h = srcAspect / nextRatio;
    }
    updatePhotoRecipe(photo.id, (prev) => ({
      ...prev,
      crop: {
        ...prev.crop,
        x: Number(((1 - w) / 2).toFixed(4)),
        y: Number(((1 - h) / 2).toFixed(4)),
        w: Number(w.toFixed(4)),
        h: Number(h.toFixed(4)),
        aspectRatio: nextId,
      },
    }));
    triggerLightHaptic();
  };

  const handleResetCrop = () => {
    updatePhotoRecipe(photo.id, (prev) => ({
      ...prev,
      crop: { x: 0, y: 0, w: 1, h: 1, angleDeg: 0, rotate90: 0, flipH: false, flipV: false, aspectRatio: "original" },
    }));
    triggerLightHaptic();
  };

  const handleAutoTone = () => {
    const img = loadedImgRef.current;
    if (!img) return;
    const patch = analyzeImageAutoTone(img);
    updatePhotoRecipe(photo.id, (prev) => ({
      ...prev,
      basic: { ...prev.basic, ...patch },
    }));
    showToast("Applied On-Device Auto Tone & Bradford WB", "success");
  };

  const handleOnDeviceAiMask = async (modelId: string, label: string, invert = false) => {
    const img = loadedImgRef.current;
    if (!img || !engineRef.current) return;
    setAiBusy(true);
    try {
      const tmp = document.createElement("canvas");
      const maxE = 512;
      const sc = Math.min(1, maxE / Math.max(img.naturalWidth, img.naturalHeight, 1));
      tmp.width = Math.max(1, Math.round(img.naturalWidth * sc));
      tmp.height = Math.max(1, Math.round(img.naturalHeight * sc));
      tmp.getContext("2d")!.drawImage(img, 0, 0, tmp.width, tmp.height);
      const b64 = tmp.toDataURL("image/jpeg", 0.9);

      const res = await OnnxAi.generateMask(modelId, b64, invert);
      const alpha = decodeBase64Bytes(res.maskBase64);
      const pack0 = new Uint8Array(res.width * res.height * 4);
      const pack1 = new Uint8Array(res.width * res.height * 4);
      for (let i = 0; i < alpha.length; i++) {
        pack0[i * 4] = alpha[i];
      }
      engineRef.current.uploadMaskPacks(pack0, pack1, res.width, res.height);

      const layer: LocalMaskLayer = {
        id: `ai_${modelId}_${invert ? "inv" : "fg"}`,
        name: label,
        type: "ai_subject",
        enabled: true,
        invert: false,
        opacity: 1,
        feather: 0.2,
        radial: { cx: 0.5, cy: 0.5, rx: 0.3, ry: 0.3, angleDeg: 0 },
        linear: { x0: 0.5, y0: 0.2, x1: 0.5, y1: 0.8 },
        strokes: [],
        adjustments: {
          ...defaultMaskAdjustments(),
          exposure: invert ? -0.35 : 0.25,
          contrast: 8,
          shadows: invert ? 0 : 18,
          clarity: invert ? -8 : 10,
        },
      };
      updatePhotoRecipe(photo.id, (prev) => ({ ...prev, masks: [layer] }));
      setActiveAiMaskLabel(label);
      showToast(`AI Mask ready: ${label}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Download model in Immich & AI tab first", "error");
    } finally {
      setAiBusy(false);
    }
  };

  const handlePcAiOffload = async (mode: PcAiOffloadMode, label: string) => {
    if (!pcHybrid.connected || !pcHybrid.serverUrl) {
      showToast("Connect Hybrid PC Server in Immich & AI tab first", "error");
      return;
    }
    setAiBusy(true);
    try {
      const res = await fetch(photo.previewUrl);
      const srcBlob = await res.blob();
      const aiBlob = await offloadHeavyAiToPc({
        serverUrl: pcHybrid.serverUrl,
        pin: pcHybrid.pin,
        blob: srcBlob,
        fileName: photo.fileName,
        mode,
        strength: 0.65,
      });
      const aiUrl = URL.createObjectURL(aiBlob);
      const aiImg = await loadHtmlImage(aiUrl);
      engineRef.current?.uploadImage(aiImg, false);
      engineRef.current?.render(photo.recipe, showBefore ? "before" : "off", imgAspectRef.current);
      showToast(`PC Hybrid AI applied: ${label}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "PC AI Offload failed", "error");
    } finally {
      setAiBusy(false);
    }
  };

  const handleSaveNewPreset = () => {
    const created = saveCurrentAsPreset(newPresetName, newPresetCat);
    if (created) {
      setNewPresetName("");
      setSavingPresetMode(false);
    }
  };

  const activeMask = photo.recipe.masks?.[0];
  const canUndo = (historyPast[photo.id]?.length ?? 0) > 0;
  const canRedo = (historyFuture[photo.id]?.length ?? 0) > 0;

  const updateActiveMaskAdj = (patch: Partial<LocalMaskAdjustments>) => {
    if (!activeMask) return;
    updatePhotoRecipe(photo.id, (prev) => ({
      ...prev,
      masks: [{ ...activeMask, adjustments: { ...activeMask.adjustments, ...patch } }],
    }));
  };

  const applyManualMaskLayer = (layer: LocalMaskLayer) => {
    const pack0 = rasterizeManualMask(layer, 256);
    engineRef.current?.uploadMaskPacks(pack0, new Uint8Array(256 * 256 * 4), 256, 256);
    setActiveAiMaskLabel(layer.name);
    updatePhotoRecipe(photo.id, (prev) => ({ ...prev, masks: [layer] }));
  };

  const createManualMask = (kind: "linear" | "radial") => {
    const layer: LocalMaskLayer =
      kind === "linear"
        ? {
            id: `linear_${Date.now()}`,
            name: "Linear Gradient",
            type: "linear",
            enabled: true,
            invert: false,
            opacity: 1,
            feather: 50,
            radial: { cx: 0.5, cy: 0.5, rx: 0.3, ry: 0.3, angleDeg: 0 },
            linear: { x0: 0.5, y0: 0.08, x1: 0.5, y1: 0.52 },
            strokes: [],
            adjustments: { ...defaultMaskAdjustments(), exposure: -0.45 },
          }
        : {
            id: `radial_${Date.now()}`,
            name: "Radial Gradient",
            type: "radial",
            enabled: true,
            invert: false,
            opacity: 1,
            feather: 55,
            radial: { cx: 0.5, cy: 0.45, rx: 0.3, ry: 0.32, angleDeg: 0 },
            linear: { x0: 0.5, y0: 0.08, x1: 0.5, y1: 0.52 },
            strokes: [],
            adjustments: { ...defaultMaskAdjustments(), exposure: 0.35 },
          };
    applyManualMaskLayer(layer);
    setShowMaskOverlay(true);
    triggerLightHaptic();
  };

  const cycleHudMode = () => {
    setHudMode((m) => (m === "histogram" ? "exif" : m === "exif" ? "hidden" : "histogram"));
  };

  const activeSliders =
    toolGroup === "light" ? LIGHT_SLIDERS : toolGroup === "color" ? COLOR_SLIDERS : DETAIL_SLIDERS;

  const allToolTabs: Array<[ToolGroup, string, React.ReactElement]> = [
    ["presets", "Presets", <AutoAwesomeRoundedIcon sx={{ fontSize: 15 }} />],
    ["light", "Light", <WbSunnyRoundedIcon sx={{ fontSize: 15 }} />],
    ["curve", "Curve", <ShowChartRoundedIcon sx={{ fontSize: 15 }} />],
    ["color", "Color", <PaletteRoundedIcon sx={{ fontSize: 15 }} />],
    ["hsl", "HSL", <TuneRoundedIcon sx={{ fontSize: 15 }} />],
    ["grading", "Grading", <LensBlurRoundedIcon sx={{ fontSize: 15 }} />],
    ["detail", "Detail", <TuneRoundedIcon sx={{ fontSize: 15 }} />],
    ["crop", "Crop", <CropRoundedIcon sx={{ fontSize: 15 }} />],
    ["lens", "Lens", <CameraRoundedIcon sx={{ fontSize: 15 }} />],
    ["fx", "FX", <MovieFilterRoundedIcon sx={{ fontSize: 15 }} />],
    ["ai", "Mask/AI", <AutoFixHighRoundedIcon sx={{ fontSize: 15 }} />],
  ];

  const tabMetaMap = new Map<ToolGroup, [ToolGroup, string, React.ReactElement]>(
    allToolTabs.map((t) => [t[0], t])
  );
  const orderedTabs = deckPrefs.tabOrder
    .map((id) => tabMetaMap.get(id))
    .filter((x): x is [ToolGroup, string, React.ReactElement] => Boolean(x));
  const visibleTabs = orderedTabs.filter(([id]) => !deckPrefs.hiddenTabs.includes(id));
  const effectiveToolGroup: ToolGroup = visibleTabs.some(([id]) => id === toolGroup)
    ? toolGroup
    : (visibleTabs[0]?.[0] ?? "light");

  const updateDeckPrefs = (updater: (prev: ToolDeckPrefs) => ToolDeckPrefs) => {
    setDeckPrefs((prev) => {
      const saved = saveToolDeckPrefs(updater(prev));
      const vis = saved.tabOrder.filter((id) => !saved.hiddenTabs.includes(id));
      if (!vis.includes(toolGroup) && vis.length > 0) {
        setToolGroup(vis[0]);
      }
      return saved;
    });
  };

  const handleSelectToolGroup = (next: ToolGroup) => {
    if (next !== "crop") {
      lastNonCropTabRef.current = next;
    }
    setToolGroup(next);
    if (deckPrefs.deckCollapsed) {
      updateDeckPrefs((prev) => ({ ...prev, deckCollapsed: false }));
    }
  };

  const lockedCropRatio = resolveLockedCropRatio(photo.recipe.crop.aspectRatio, rotAspectRef.current);
  const srcRot90 = ((photo.recipe.crop.rotate90 ?? 0) % 360 + 360) % 360;
  const srcSwap = srcRot90 === 90 || srcRot90 === 270;
  const origRotW = srcSwap ? (photo.height || baseDimsRef.current.h) : (photo.width || baseDimsRef.current.w);
  const origRotH = srcSwap ? (photo.width || baseDimsRef.current.w) : (photo.height || baseDimsRef.current.h);
  const cropOutW = Math.max(1, Math.round(origRotW * Math.max(0.05, Math.min(1, photo.recipe.crop.w ?? 1))));
  const cropOutH = Math.max(1, Math.round(origRotH * Math.max(0.05, Math.min(1, photo.recipe.crop.h ?? 1))));

  return (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <AppBar position="static">
        <Toolbar variant="dense" sx={{ gap: 0.75, px: 1 }}>
          <Box sx={{ minWidth: 0, flex: 1 }}>
            <Stack direction="row" spacing={0.5} alignItems="center">
              <Typography variant="subtitle2" noWrap sx={{ fontSize: 12.5, lineHeight: 1.2 }}>
                {photo.fileName}
              </Typography>
              {isTrue16Bit && (
                <Chip
                  label="RAW 16-BIT PC"
                  size="small"
                  sx={{
                    height: 16,
                    fontSize: 8.5,
                    fontWeight: 700,
                    bgcolor: "rgba(56, 189, 248, 0.18)",
                    color: "#38bdf8",
                    border: "1px solid rgba(56, 189, 248, 0.45)",
                    "& .MuiChip-label": { px: 0.6 },
                  }}
                />
              )}
            </Stack>
            <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block", fontSize: 9.5 }}>
              {photo.exifSummary
                ? `${photo.isRaw ? `RAW${photo.rawSource === "pc_demosaic" ? " · 16-bit PC" : photo.rawSource === "image_decoder" ? " · Decoded" : ""} · ` : ""}${photo.exifSummary}`
                : `${photo.isRaw ? `RAW${photo.rawSource === "pc_demosaic" ? " · 16-bit PC" : photo.rawSource === "image_decoder" ? " · Decoded" : ""} · ` : ""}${rendererTier === "webgl2-pro" ? "WebGL2 16-bit" : rendererTier === "webgl2-mobile" ? "WebGL2 Mobile" : "Canvas 2D"} · ${photo.width}×${photo.height}`}
            </Typography>
          </Box>

          <Stack direction="row" spacing={0.35} alignItems="center" sx={{ flexShrink: 0 }}>
            <IconButton
              disabled={!canUndo}
              onClick={() => {
                undoActiveRecipe();
                triggerLightHaptic();
              }}
              title="Undo"
              sx={{ p: 0.5 }}
            >
              <UndoRoundedIcon sx={{ fontSize: 17 }} />
            </IconButton>
            <IconButton
              disabled={!canRedo}
              onClick={() => {
                redoActiveRecipe();
                triggerLightHaptic();
              }}
              title="Redo"
              sx={{ p: 0.5 }}
            >
              <RedoRoundedIcon sx={{ fontSize: 17 }} />
            </IconButton>
            <IconButton
              color={splitMode ? "primary" : "default"}
              onClick={() => setSplitMode((v) => !v)}
              title="Split Before/After"
              sx={{ p: 0.5, bgcolor: splitMode ? "rgba(56,189,248,0.16)" : undefined }}
            >
              <CompareRoundedIcon sx={{ fontSize: 17 }} />
            </IconButton>
            <IconButton
              onClick={() => setVersionsSheetOpen(true)}
              title="Photo Versions"
              sx={{ p: 0.5 }}
            >
              <HistoryRoundedIcon sx={{ fontSize: 17 }} />
            </IconButton>
            <IconButton
              color={hudMode !== "hidden" ? "primary" : "default"}
              onClick={cycleHudMode}
              title="Cycle Histogram / EXIF / Hide"
              sx={{ p: 0.5, bgcolor: hudMode !== "hidden" ? "rgba(56,189,248,0.16)" : undefined }}
            >
              <InfoOutlinedIcon sx={{ fontSize: 17 }} />
            </IconButton>
            <IconButton
              color={showBefore ? "primary" : "default"}
              onPointerDown={() => setShowBefore(true)}
              onPointerUp={() => setShowBefore(false)}
              onPointerLeave={() => setShowBefore(false)}
              title="Hold to view Before"
              sx={{ p: 0.5, bgcolor: showBefore ? "rgba(56,189,248,0.16)" : undefined }}
            >
              <VisibilityRoundedIcon sx={{ fontSize: 17 }} />
            </IconButton>
            <IconButton onClick={resetActiveRecipe} title="Reset" sx={{ p: 0.5 }}>
              <RestartAltRoundedIcon sx={{ fontSize: 17 }} />
            </IconButton>
            {pcHybrid.serverUrl && (
              <IconButton
                color={photo.pcSyncStatus === "synced" ? "success" : "default"}
                disabled={photo.pcSyncStatus === "uploading"}
                onClick={() => void sendPhotoToPc(photo.id)}
                title="Send Photo + EditRecipe to PC Studio"
                sx={{ p: 0.5 }}
              >
                <DnsRoundedIcon sx={{ fontSize: 17 }} />
              </IconButton>
            )}
            <IconButton
              disabled={photo.immichStatus === "uploading"}
              onClick={() => void uploadPhotoToImmich(photo.id)}
              title="Upload Edited to Immich"
              sx={{ p: 0.5 }}
            >
              <CloudUploadRoundedIcon sx={{ fontSize: 17 }} />
            </IconButton>
            <IconButton
              onClick={() => openSocialStudio([photo], "frames")}
              title="Print & Social Studio (Frames / Collage)"
              sx={{
                p: 0.6,
                border: "1px solid",
                borderColor: "divider",
                bgcolor: "background.paper",
                color: "text.primary",
              }}
            >
              <FilterFramesRoundedIcon sx={{ fontSize: 16 }} />
            </IconButton>
            <IconButton
              onClick={() => setExportModalOpen(true)}
              title="Export"
              sx={{
                p: 0.6,
                bgcolor: "primary.dark",
                color: "#fff",
                "&:hover": { bgcolor: "primary.main" },
              }}
            >
              <DownloadRoundedIcon sx={{ fontSize: 16 }} />
            </IconButton>
          </Stack>
        </Toolbar>
      </AppBar>

      {/* Quick Culling + Star Rating + Selective Copy/Paste Bar */}
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          px: 1.25,
          py: 0.5,
          bgcolor: "background.default",
          borderBottom: "1px solid",
          borderColor: "divider",
          gap: 0.75,
          overflowX: "auto",
          flexShrink: 0,
        }}
      >
        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ flexShrink: 0 }}>
          <IconButton
            size="small"
            onClick={() => setPhotoFlag(photo.id, photo.pickFlag === "pick" ? "none" : "pick")}
            sx={{
              p: 0.45,
              border: "1px solid",
              borderColor: photo.pickFlag === "pick" ? "primary.main" : "divider",
              bgcolor: photo.pickFlag === "pick" ? "rgba(56,189,248,0.18)" : "background.paper",
              color: photo.pickFlag === "pick" ? "primary.main" : "text.secondary",
            }}
            title="Pick"
          >
            <CheckRoundedIcon sx={{ fontSize: 14 }} />
          </IconButton>
          <IconButton
            size="small"
            onClick={() => setPhotoFlag(photo.id, photo.pickFlag === "reject" ? "none" : "reject")}
            sx={{
              p: 0.45,
              border: "1px solid",
              borderColor: photo.pickFlag === "reject" ? "error.main" : "divider",
              bgcolor: photo.pickFlag === "reject" ? "rgba(239,68,68,0.16)" : "background.paper",
              color: photo.pickFlag === "reject" ? "error.main" : "text.secondary",
            }}
            title="Reject"
          >
            <CloseRoundedIcon sx={{ fontSize: 14 }} />
          </IconButton>
          <Rating
            size="small"
            value={photo.rating ?? 0}
            onChange={(_, val) => {
              setPhotoRating(photo.id, val ?? 0);
              triggerLightHaptic();
            }}
            sx={{ ml: 0.5, "& .MuiRating-iconFilled": { color: "#f59e0b" } }}
          />
        </Stack>

        <Stack direction="row" spacing={0.5} alignItems="center" sx={{ flexShrink: 0 }}>
          {photo.isRaw && pcHybrid.serverUrl && (
            <Chip
              icon={<DnsRoundedIcon sx={{ fontSize: 12 }} />}
              label={pcRawBusy ? "..." : photo.rawSource === "pc_demosaic" ? "16b ✓" : "16b PC"}
              clickable
              disabled={pcRawBusy}
              color={photo.rawSource === "pc_demosaic" ? "primary" : "default"}
              variant={photo.rawSource === "pc_demosaic" ? "filled" : "outlined"}
              onClick={async () => {
                setPcRawBusy(true);
                try {
                  await decodeRawViaPc(photo.id);
                } finally {
                  setPcRawBusy(false);
                }
              }}
              sx={{ height: 24, fontSize: 10.5 }}
            />
          )}
          <Button
            variant="outlined"
            startIcon={<ContentCopyRoundedIcon sx={{ fontSize: 12 }} />}
            onClick={() => setCopySheetOpen(true)}
            sx={{ py: 0.25, px: 0.85, fontSize: 11 }}
          >
            Copy
          </Button>
          <Button
            variant="outlined"
            startIcon={<ContentPasteRoundedIcon sx={{ fontSize: 12 }} />}
            disabled={!copiedRecipe}
            onClick={() => pasteRecipeToPhotos([photo.id])}
            sx={{ py: 0.25, px: 0.85, fontSize: 11 }}
          >
            Paste
          </Button>
        </Stack>
      </Box>

      {/* Split-Screen Responsive Workspace (Stacked in Portrait, Side-by-Side in Landscape) */}
      <div className="develop-workspace">
        <div className="develop-stage-col">
          {/* Viewport with 2-Finger Pinch-to-Zoom, 1-Finger Pan, Swipe & Long-Press Before/After */}
          <div
            className="develop-viewport"
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={handleTouchEnd}
            onDoubleClick={() => {
              if (zoom > 1.05) {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              } else {
                setZoom(2.2);
              }
            }}
          >
            <div
              style={{
                position: "relative",
                maxWidth: "100%",
                maxHeight: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transition: gestureRef.current.dragging || gestureRef.current.pinchDist > 0 ? "none" : "transform 140ms ease-out",
              }}
              onClick={(e) => {
                if (!wbPickerMode || !canvasRef.current || !engineRef.current) return;
                const r = canvasRef.current.getBoundingClientRect();
                if (r.width <= 1 || r.height <= 1) return;
                const nx = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                const ny = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
                const rgb = engineRef.current.samplePatchRgb(nx, ny);
                if (rgb) {
                  const wb = solveWbFromNeutralRgb(rgb[0], rgb[1], rgb[2]);
                  updatePhotoRecipe(photo.id, (prev) => ({
                    ...prev,
                    basic: { ...prev.basic, temperature: wb.temperature, tint: wb.tint },
                  }));
                  triggerLightHaptic();
                  showToast(`WB Sampled: Temp ${wb.temperature}, Tint ${wb.tint}`, "success");
                }
                setWbPickerMode(false);
              }}
            >
              <canvas
                ref={canvasRef}
                style={{
                  width: "auto",
                  height: "auto",
                  maxWidth: "100%",
                  maxHeight: "100%",
                  aspectRatio: `${canvasDims.w} / ${canvasDims.h}`,
                  objectFit: "contain",
                  display: "block",
                  cursor: wbPickerMode ? "crosshair" : undefined,
                }}
              />
              {toolGroup === "crop" && (
                <MobileCropOverlay
                  crop={photo.recipe.crop}
                  aspectRatio={lockedCropRatio}
                  imageAspect={rotAspectRef.current}
                  guide={cropGuide}
                  onChange={(nextCrop) =>
                    updatePhotoRecipe(photo.id, (prev) => ({ ...prev, crop: nextCrop }))
                  }
                />
              )}
              {toolGroup === "ai" && activeMask && (activeMask.type === "linear" || activeMask.type === "radial") && (
                <MobileMaskOverlay
                  layer={activeMask}
                  onChange={(nextLayer) => applyManualMaskLayer(nextLayer)}
                />
              )}
              {splitMode && (
                <div
                  style={{
                    position: "absolute",
                    top: 0,
                    bottom: 0,
                    left: `${splitX * 100}%`,
                    width: 28,
                    marginLeft: -14,
                    zIndex: 12,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    touchAction: "none",
                    cursor: "ew-resize",
                  }}
                  onTouchStart={(e) => e.stopPropagation()}
                  onTouchMove={(e) => {
                    e.stopPropagation();
                    const r = canvasRef.current?.getBoundingClientRect();
                    if (!r || r.width <= 1) return;
                    const t = e.touches[0];
                    if (t) setSplitX(Math.max(0.05, Math.min(0.95, (t.clientX - r.left) / r.width)));
                  }}
                  onTouchEnd={(e) => e.stopPropagation()}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (e.buttons === 0) return;
                    e.stopPropagation();
                    const r = canvasRef.current?.getBoundingClientRect();
                    if (!r || r.width <= 1) return;
                    setSplitX(Math.max(0.05, Math.min(0.95, (e.clientX - r.left) / r.width)));
                  }}
                >
                  <div style={{ width: 2, height: "100%", background: "#ffffff", boxShadow: "0 0 6px rgba(0,0,0,0.8)" }} />
                  <div
                    style={{
                      position: "absolute",
                      width: 24,
                      height: 24,
                      borderRadius: "50%",
                      background: "rgba(22, 23, 26, 0.9)",
                      border: "2px solid #ffffff",
                      color: "#ffffff",
                      fontSize: 10,
                      fontWeight: 700,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    ⇆
                  </div>
                </div>
              )}
            </div>

            <MobileHistogramHud
              mode={hudMode}
              onCycleMode={cycleHudMode}
              sourceCanvas={canvasRef.current}
              renderTick={renderTick}
              photo={photo}
              showClipping={showClipping}
              onToggleClipping={() => setShowClipping((v) => !v)}
            />

            {wbPickerMode && (
              <div
                className="badge accent"
                style={{
                  position: "absolute",
                  bottom: 8,
                  left: "50%",
                  transform: "translateX(-50%)",
                  background: "rgba(0,0,0,0.85)",
                  zIndex: 14,
                }}
              >
                Tap a neutral grey/white area on photo to set WB
              </div>
            )}
            {showBefore && (
              <div className="badge accent" style={{ position: "absolute", top: 10, right: 10, background: "rgba(0,0,0,0.82)", zIndex: 9 }}>
                BEFORE (ORIGINAL)
              </div>
            )}
            {zoom > 1.05 && (
              <div className="badge" style={{ position: "absolute", top: 10, right: 10, background: "rgba(0,0,0,0.75)" }}>
                {zoom.toFixed(1)}×
              </div>
            )}
            {photos.length > 1 && activeIndex >= 0 && (
              <div
                className="badge"
                style={{
                  position: "absolute",
                  bottom: 8,
                  right: 8,
                  background: "rgba(0,0,0,0.68)",
                  color: "var(--text-1)",
                  pointerEvents: "none",
                }}
              >
                {activeIndex + 1} / {photos.length}
              </div>
            )}
          </div>

          {/* Always-Visible Compact Filmstrip (Portrait & Landscape, Lightroom Mobile style) */}
          {photos.length > 1 && (
            <div ref={filmstripRef} className="develop-filmstrip">
              {photos.map((p) => {
                const isActive = p.id === photo.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-filmstrip-id={p.id}
                    className={`develop-filmstrip-item ${isActive ? "active" : ""}`}
                    onClick={() => {
                      if (!isActive) {
                        setActivePhotoId(p.id);
                        triggerLightHaptic();
                      }
                    }}
                  >
                    <img
                      src={p.editedThumbUrl || p.thumbUrl || p.previewUrl}
                      alt={p.fileName}
                      loading="lazy"
                      decoding="async"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (p.previewUrl && img.src !== p.previewUrl) {
                          img.src = p.previewUrl;
                        }
                      }}
                    />
                    {p.pickFlag === "pick" && (
                      <span
                        style={{
                          position: "absolute",
                          top: 2,
                          left: 2,
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background: "var(--ok)",
                          boxShadow: "0 0 0 1px rgba(0,0,0,0.7)",
                        }}
                      />
                    )}
                    {p.pickFlag === "reject" && (
                      <span
                        style={{
                          position: "absolute",
                          top: 2,
                          left: 2,
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          background: "var(--danger)",
                          boxShadow: "0 0 0 1px rgba(0,0,0,0.7)",
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Horizontally Scrollable, Resizable & Customizable Pro Touch Control Deck */}
        <div
          className="develop-deck"
          style={
            deckPrefs.deckCollapsed
              ? { height: "auto", maxHeight: "none" }
              : { height: `${deckPrefs.deckHeightVh}vh`, maxHeight: `${deckPrefs.deckHeightVh}vh` }
          }
        >
          {/* Portrait Draggable Resize Handle + Collapse Toggle */}
          <div
            className="develop-deck-handle"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              deckDragRef.current = {
                startY: e.clientY,
                startVh: deckPrefs.deckHeightVh,
                active: true,
              };
            }}
            onPointerMove={(e) => {
              if (!deckDragRef.current.active) return;
              const dy = deckDragRef.current.startY - e.clientY;
              const vhDelta = (dy / Math.max(320, window.innerHeight)) * 100;
              const nextVh = clampDeckHeightVh(deckDragRef.current.startVh + vhDelta);
              setDeckPrefs((prev) =>
                prev.deckHeightVh === nextVh && !prev.deckCollapsed
                  ? prev
                  : { ...prev, deckHeightVh: nextVh, deckCollapsed: false }
              );
            }}
            onPointerUp={(e) => {
              if (!deckDragRef.current.active) return;
              deckDragRef.current.active = false;
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              setDeckPrefs((prev) => saveToolDeckPrefs(prev));
            }}
            onPointerCancel={() => {
              deckDragRef.current.active = false;
            }}
          >
            <div className="develop-deck-pill" />
            <IconButton
              size="small"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                updateDeckPrefs((prev) => ({ ...prev, deckCollapsed: !prev.deckCollapsed }));
                triggerLightHaptic();
              }}
              title={deckPrefs.deckCollapsed ? "Expand Tool Deck" : "Collapse Tool Deck"}
              sx={{
                position: "absolute",
                right: 6,
                p: 0.15,
                color: "text.secondary",
              }}
            >
              {deckPrefs.deckCollapsed ? (
                <ExpandLessRoundedIcon sx={{ fontSize: 16 }} />
              ) : (
                <ExpandMoreRoundedIcon sx={{ fontSize: 16 }} />
              )}
            </IconButton>
          </div>

          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              borderBottom: deckPrefs.deckCollapsed ? "none" : "1px solid",
              borderColor: "divider",
              flexShrink: 0,
            }}
          >
            <Tabs
              value={effectiveToolGroup}
              onChange={(_, val: ToolGroup) => handleSelectToolGroup(val)}
              variant="scrollable"
              scrollButtons={false}
              sx={{
                flex: 1,
                minWidth: 0,
                minHeight: 34,
                "& .MuiTab-root": { minHeight: 34, py: 0.4, px: 1, fontSize: 11, gap: 0.5 },
              }}
            >
              {visibleTabs.map(([id, label, icon]) => (
                <Tab key={id} value={id} label={label} icon={icon} iconPosition="start" />
              ))}
            </Tabs>
            <IconButton
              size="small"
              onClick={() => setCustomizeDeckOpen(true)}
              title="Customize Tool Tabs"
              sx={{ p: 0.5, ml: 0.25, color: "text.secondary", flexShrink: 0 }}
            >
              <SettingsRoundedIcon sx={{ fontSize: 15 }} />
            </IconButton>
          </Box>

          {!deckPrefs.deckCollapsed && (
          <Box sx={{ overflowY: "auto", pr: 0.5, pt: 0.25, flex: 1, minHeight: 0 }}>
            {toolGroup === "presets" ? (
              <Stack spacing={1}>
                {savingPresetMode && (
                  <Card variant="outlined">
                    <CardContent sx={{ p: 1, "&:last-child": { pb: 1 } }}>
                      <Stack spacing={0.75}>
                        <Stack direction="row" spacing={0.75}>
                          <TextField
                            fullWidth
                            placeholder="Preset name (e.g. Warm Wedding)"
                            value={newPresetName}
                            onChange={(e) => setNewPresetName(e.target.value)}
                          />
                          <TextField
                            sx={{ width: 100 }}
                            placeholder="Category"
                            value={newPresetCat}
                            onChange={(e) => setNewPresetCat(e.target.value)}
                          />
                        </Stack>
                        <Stack direction="row" spacing={0.75}>
                          <Button
                            fullWidth
                            variant="contained"
                            disabled={!newPresetName.trim()}
                            onClick={handleSaveNewPreset}
                          >
                            Save Current Adjustments
                          </Button>
                          <Button variant="outlined" onClick={() => setSavingPresetMode(false)}>
                            Cancel
                          </Button>
                        </Stack>
                      </Stack>
                    </CardContent>
                  </Card>
                )}

                {activePresetObj && activePresetObj.id !== "as_shot" && (
                  <StudioSlider
                    label={`Amount — ${activePresetObj.name}`}
                    value={presetAmount}
                    min={0}
                    max={1.5}
                    step={0.05}
                    defaultValue={1}
                    compact
                    formatValue={(v) => `${Math.round(v * 100)}%`}
                    onChange={(amt) => {
                      setPresetAmount(amt);
                      applyPresetToActive(activePresetObj, amt);
                    }}
                  />
                )}

                <Box sx={{ display: "flex", gap: 1, overflowX: "auto", pb: 0.5 }}>
                  <Button
                    variant="contained"
                    sx={{ flexShrink: 0, flexDirection: "column", minWidth: 88, py: 0.9, gap: 0.25 }}
                    onClick={() => setSavingPresetMode((v) => !v)}
                  >
                    <AddRoundedIcon sx={{ fontSize: 16 }} />
                    <Typography variant="caption" sx={{ fontSize: 10.5, fontWeight: 600 }}>
                      Save Preset
                    </Typography>
                  </Button>
                  <Button
                    variant="outlined"
                    sx={{ flexShrink: 0, flexDirection: "column", minWidth: 88, py: 0.9, gap: 0.25 }}
                    onClick={() => xmpInputRef.current?.click()}
                  >
                    <UploadFileRoundedIcon sx={{ fontSize: 16 }} />
                    <Typography variant="caption" sx={{ fontSize: 10.5, fontWeight: 600 }}>
                      Import .xmp
                    </Typography>
                  </Button>
                  <input
                    ref={xmpInputRef}
                    type="file"
                    accept=".xmp,application/rdf+xml,text/xml"
                    multiple
                    style={{ display: "none" }}
                    onChange={(e) => {
                      if (e.target.files?.length) {
                        void importXmpPresets(Array.from(e.target.files));
                        e.target.value = "";
                      }
                    }}
                  />
                  {presets.map((preset) => (
                    <Card
                      key={preset.id}
                      onClick={() => {
                        setActivePresetObj(preset);
                        setPresetAmount(1);
                        applyPresetToActive(preset, 1);
                      }}
                      sx={{
                        flexShrink: 0,
                        minWidth: 118,
                        px: 1.25,
                        py: 0.85,
                        cursor: "pointer",
                        bgcolor: activePresetObj?.id === preset.id ? "rgba(56,189,248,0.14)" : "#272a30",
                        borderColor: activePresetObj?.id === preset.id ? "primary.main" : "divider",
                      }}
                    >
                      <Typography variant="subtitle2" sx={{ fontSize: 12, lineHeight: 1.3 }}>
                        {preset.name}
                      </Typography>
                      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 0.5, mt: 0.35 }}>
                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10 }}>
                          {preset.category}
                        </Typography>
                        {preset.source === "user" && (
                          <Stack direction="row" spacing={0.25} alignItems="center">
                            <Button
                              size="small"
                              variant="text"
                              sx={{ p: "1px 4px", minWidth: 0, fontSize: 9.5 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                const xml = serializeRecipeToXmp(preset.name, preset.recipePatch);
                                void saveXmpPresetFile(xml, preset.name, exportSettings).then((out) =>
                                  showToast(`Exported ${out}`, "success")
                                );
                              }}
                              title="Export .xmp"
                            >
                              .xmp
                            </Button>
                            <IconButton
                              size="small"
                              color="error"
                              sx={{ p: 0.25 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteUserPreset(preset.id);
                                showToast(`Deleted preset: ${preset.name}`, "info");
                              }}
                              title="Delete preset"
                            >
                              <DeleteOutlineRoundedIcon sx={{ fontSize: 13 }} />
                            </IconButton>
                          </Stack>
                        )}
                      </Box>
                    </Card>
                  ))}
                </Box>

                {/* Phase 106: 3D .cube LUT Grading (Hardware TEXTURE_3D) */}
                <Card variant="outlined" sx={{ mt: 0.5 }}>
                  <CardContent sx={{ p: 1, "&:last-child": { pb: 1 } }}>
                    <Stack spacing={0.75}>
                      <Stack direction="row" alignItems="center" justifyContent="space-between">
                        <Typography variant="overline" color="text.secondary" sx={{ lineHeight: 1.2 }}>
                          3D .cube LUTs ({storedLuts.length})
                        </Typography>
                        <input
                          ref={lutInputRef}
                          type="file"
                          accept=".cube,text/plain"
                          hidden
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = "";
                            if (!f) return;
                            void f
                              .text()
                              .then((txt) => parseCubeText(txt, f.name))
                              .then(async (parsed) => {
                                const meta = await saveCubeLut(parsed);
                                setStoredLuts((prev) => [meta, ...prev.filter((x) => x.id !== meta.id)]);
                                updatePhotoRecipe(photo.id, (prev) => ({
                                  ...prev,
                                  lut: { path: parsed.id, intensity: prev.lut?.intensity ?? 1.0 },
                                }));
                                showToast(`Imported LUT: ${parsed.name} (${parsed.size}³)`, "success");
                              })
                              .catch((err) =>
                                showToast(err instanceof Error ? err.message : "Invalid .cube file", "error")
                              );
                          }}
                        />
                        <Button
                          size="small"
                          variant="outlined"
                          onClick={() => lutInputRef.current?.click()}
                          sx={{ py: 0.2, px: 0.85, fontSize: 10.5, textTransform: "none" }}
                        >
                          + Import .cube
                        </Button>
                      </Stack>

                      <Stack direction="row" spacing={0.6} sx={{ overflowX: "auto", pb: 0.25 }}>
                        <Chip
                          size="small"
                          label="None (Off)"
                          color={!photo.recipe.lut?.path ? "primary" : "default"}
                          variant={!photo.recipe.lut?.path ? "filled" : "outlined"}
                          onClick={() =>
                            updatePhotoRecipe(photo.id, (prev) => ({
                              ...prev,
                              lut: { path: null, intensity: prev.lut?.intensity ?? 1.0 },
                            }))
                          }
                        />
                        {storedLuts.map((l) => {
                          const active = photo.recipe.lut?.path === l.id;
                          return (
                            <Chip
                              key={l.id}
                              size="small"
                              label={`${l.name} (${l.size}³)`}
                              color={active ? "primary" : "default"}
                              variant={active ? "filled" : "outlined"}
                              onClick={() =>
                                updatePhotoRecipe(photo.id, (prev) => ({
                                  ...prev,
                                  lut: { path: l.id, intensity: prev.lut?.intensity ?? 1.0 },
                                }))
                              }
                              onDelete={() => {
                                void deleteCubeLut(l.id);
                                setStoredLuts((prev) => prev.filter((x) => x.id !== l.id));
                                if (active) {
                                  updatePhotoRecipe(photo.id, (prev) => ({
                                    ...prev,
                                    lut: { path: null, intensity: 1.0 },
                                  }));
                                }
                              }}
                            />
                          );
                        })}
                      </Stack>

                      {photo.recipe.lut?.path && (
                        <StudioSlider
                          label="LUT Intensity"
                          value={Math.round((photo.recipe.lut.intensity ?? 1.0) * 100)}
                          min={0}
                          max={100}
                          step={1}
                          defaultValue={100}
                          unit="%"
                          compact
                          onChange={(v) =>
                            updatePhotoRecipe(photo.id, (prev) => ({
                              ...prev,
                              lut: { path: prev.lut?.path ?? null, intensity: v / 100 },
                            }))
                          }
                        />
                      )}
                    </Stack>
                  </CardContent>
                </Card>
              </Stack>
            ) : toolGroup === "curve" ? (
              <MobileToneCurve
                curve={photo.recipe.toneCurve}
                onChange={(nextCurve) =>
                  updatePhotoRecipe(photo.id, (prev) => ({ ...prev, toneCurve: nextCurve }))
                }
              />
            ) : toolGroup === "grading" ? (
              <MobileColorWheel
                grading={photo.recipe.colorGrading}
                onChange={(nextGrading) =>
                  updatePhotoRecipe(photo.id, (prev) => ({ ...prev, colorGrading: nextGrading }))
                }
              />
            ) : toolGroup === "hsl" ? (
              <Stack spacing={0.75}>
                <Box sx={{ display: "flex", gap: 0.6, overflowX: "auto", pb: 0.25 }}>
                  {HSL_BANDS.map((b) => (
                    <Chip
                      key={b.key}
                      label={b.label}
                      clickable
                      variant="outlined"
                      onClick={() => setHslBand(b.key)}
                      icon={
                        <Box
                          component="span"
                          sx={{ width: 9, height: 9, borderRadius: "50%", bgcolor: b.hex, ml: 0.75 }}
                        />
                      }
                      sx={{
                        flexShrink: 0,
                        height: 26,
                        borderColor: hslBand === b.key ? b.hex : "divider",
                        bgcolor: hslBand === b.key ? "rgba(255,255,255,0.08)" : "background.default",
                      }}
                    />
                  ))}
                </Box>
                {(["hue", "saturation", "luminance"] as const).map((ch) => (
                  <StudioSlider
                    key={ch}
                    label={`${hslBand.charAt(0).toUpperCase() + hslBand.slice(1)} ${ch.charAt(0).toUpperCase() + ch.slice(1)}`}
                    value={photo.recipe.hsl[ch][hslBand]}
                    min={-100}
                    max={100}
                    step={1}
                    defaultValue={0}
                    compact
                    accentColor={HSL_BANDS.find((b) => b.key === hslBand)?.hex}
                    onChange={(v) => handleHslChange(ch, v)}
                  />
                ))}
              </Stack>
            ) : toolGroup === "crop" ? (
              <Stack spacing={0.85}>
                {/* Live Cropped Pixel Readout + Reset / Done */}
                <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={0.75}>
                  <Typography
                    variant="caption"
                    sx={{
                      fontFamily: "monospace",
                      fontSize: 11,
                      color: "primary.main",
                      fontWeight: 600,
                    }}
                  >
                    {cropOutW} × {cropOutH} px
                    {photo.recipe.crop.aspectRatio && photo.recipe.crop.aspectRatio !== "free"
                      ? ` · ${photo.recipe.crop.aspectRatio}`
                      : " · Free"}
                  </Typography>
                  <Stack direction="row" spacing={0.5}>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={handleResetCrop}
                      sx={{ py: 0.2, px: 0.85, minWidth: 0, fontSize: 11 }}
                    >
                      Reset
                    </Button>
                    <Button
                      size="small"
                      variant="contained"
                      startIcon={<CheckRoundedIcon sx={{ fontSize: 14 }} />}
                      onClick={() => {
                        const fallback = visibleTabs.find(([id]) => id !== "crop")?.[0] ?? "light";
                        setToolGroup(
                          visibleTabs.some(([id]) => id === lastNonCropTabRef.current)
                            ? lastNonCropTabRef.current
                            : fallback
                        );
                        triggerLightHaptic();
                      }}
                      sx={{ py: 0.2, px: 1, minWidth: 0, fontSize: 11 }}
                    >
                      Done
                    </Button>
                  </Stack>
                </Stack>

                {/* Aspect Ratio Lock Chips + Portrait/Landscape Swap */}
                <Box sx={{ display: "flex", gap: 0.6, overflowX: "auto", alignItems: "center", pb: 0.25 }}>
                  <Chip
                    icon={<SwapHorizRoundedIcon sx={{ fontSize: 14 }} />}
                    label="Swap"
                    clickable
                    variant="outlined"
                    onClick={handleSwapCropOrientation}
                    sx={{ flexShrink: 0, height: 26 }}
                  />
                  {ASPECT_RATIOS.map((ar) => {
                    const isSelected =
                      (photo.recipe.crop.aspectRatio ?? "original") === ar.id ||
                      (ar.id === "free" && !photo.recipe.crop.aspectRatio);
                    return (
                      <Chip
                        key={ar.id}
                        label={ar.label}
                        clickable
                        color={isSelected ? "primary" : "default"}
                        variant={isSelected ? "filled" : "outlined"}
                        onClick={() => handleAspectCrop(ar.id, ar.ratio)}
                        sx={{ flexShrink: 0, height: 26 }}
                      />
                    );
                  })}
                </Box>

                {/* Straighten Slider */}
                <StudioSlider
                  label="Straighten"
                  value={photo.recipe.crop.angleDeg || 0}
                  min={-45}
                  max={45}
                  step={0.5}
                  defaultValue={0}
                  compact
                  formatValue={(v) => `${v.toFixed(1)}°`}
                  onChange={(v) =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      crop: { ...prev.crop, angleDeg: v },
                    }))
                  }
                />

                {/* Rotate -90 / +90 / Flip H */}
                <Stack direction="row" spacing={0.6}>
                  <Button
                    fullWidth
                    size="small"
                    variant="outlined"
                    startIcon={<Rotate90DegreesCcwRoundedIcon sx={{ fontSize: 15 }} />}
                    onClick={() => {
                      updatePhotoRecipe(photo.id, (prev) => ({
                        ...prev,
                        crop: { ...prev.crop, rotate90: ((((prev.crop.rotate90 || 0) - 90) % 360 + 360) % 360) as 0 | 90 | 180 | 270 },
                      }));
                      triggerLightHaptic();
                    }}
                  >
                    -90°
                  </Button>
                  <Button
                    fullWidth
                    size="small"
                    variant="outlined"
                    startIcon={<Rotate90DegreesCwRoundedIcon sx={{ fontSize: 15 }} />}
                    onClick={() => {
                      updatePhotoRecipe(photo.id, (prev) => ({
                        ...prev,
                        crop: { ...prev.crop, rotate90: (((prev.crop.rotate90 || 0) + 90) % 360) as 0 | 90 | 180 | 270 },
                      }));
                      triggerLightHaptic();
                    }}
                  >
                    +90°
                  </Button>
                  <Button
                    fullWidth
                    size="small"
                    variant={photo.recipe.crop.flipH ? "contained" : "outlined"}
                    startIcon={<FlipRoundedIcon sx={{ fontSize: 15 }} />}
                    onClick={() => {
                      updatePhotoRecipe(photo.id, (prev) => ({
                        ...prev,
                        crop: { ...prev.crop, flipH: !prev.crop.flipH },
                      }));
                      triggerLightHaptic();
                    }}
                  >
                    Flip H
                  </Button>
                </Stack>

                {/* Composition Guide Selector */}
                <Stack direction="row" spacing={0.5} alignItems="center" sx={{ overflowX: "auto" }}>
                  <GridOnRoundedIcon sx={{ fontSize: 14, color: "text.secondary", flexShrink: 0 }} />
                  {CROP_GUIDES.map((g) => (
                    <Chip
                      key={g.id}
                      label={g.label}
                      size="small"
                      clickable
                      color={cropGuide === g.id ? "primary" : "default"}
                      variant={cropGuide === g.id ? "filled" : "outlined"}
                      onClick={() => setCropGuide(g.id)}
                      sx={{ height: 22, fontSize: 10.5, flexShrink: 0 }}
                    />
                  ))}
                </Stack>
              </Stack>
            ) : toolGroup === "fx" ? (
              <Stack spacing={0.25}>
                <StudioSlider
                  label="Vignette"
                  value={photo.recipe.effects?.vignetteAmount ?? 0}
                  min={-100}
                  max={100}
                  step={1}
                  defaultValue={0}
                  compact
                  onChange={(v) =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      effects: { ...prev.effects!, vignetteAmount: v },
                    }))
                  }
                />
                <StudioSlider
                  label="Film Grain"
                  value={photo.recipe.effects?.grainAmount ?? 0}
                  min={0}
                  max={100}
                  step={1}
                  defaultValue={0}
                  compact
                  onChange={(v) =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      effects: { ...prev.effects!, grainAmount: v },
                    }))
                  }
                />
                <StudioSlider
                  label="Optical Glow"
                  value={photo.recipe.effects?.glowAmount ?? 0}
                  min={0}
                  max={100}
                  step={1}
                  defaultValue={0}
                  compact
                  onChange={(v) =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      effects: { ...prev.effects!, glowAmount: v },
                    }))
                  }
                />
              </Stack>
            ) : toolGroup === "ai" ? (
              <Stack spacing={1}>
                <Button
                  variant="contained"
                  startIcon={<AutoFixHighRoundedIcon fontSize="small" />}
                  disabled={aiBusy}
                  onClick={handleAutoTone}
                >
                  Instant Auto Tone &amp; Bradford WB (Offline)
                </Button>

                <Typography variant="overline" color="text.secondary">
                  Manual Touch Masks (Drag Pins on Photo)
                </Typography>
                <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 0.75 }}>
                  <Button variant="outlined" onClick={() => createManualMask("linear")}>
                    + Linear Gradient
                  </Button>
                  <Button variant="outlined" onClick={() => createManualMask("radial")}>
                    + Radial Gradient
                  </Button>
                </Box>

                <Stack direction="row" spacing={0.5} alignItems="center">
                  <MemoryRoundedIcon sx={{ fontSize: 13, color: "text.secondary" }} />
                  <Typography variant="overline" color="text.secondary">
                    On-Device ONNX AI Masks
                  </Typography>
                </Stack>
                <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 0.75 }}>
                  <Button variant="outlined" disabled={aiBusy} onClick={() => void handleOnDeviceAiMask("modnet_portrait_matting", "AI Subject", false)}>
                    Subject Mask
                  </Button>
                  <Button variant="outlined" disabled={aiBusy} onClick={() => void handleOnDeviceAiMask("modnet_portrait_matting", "AI Background", true)}>
                    Background Mask
                  </Button>
                  <Button variant="outlined" disabled={aiBusy} onClick={() => void handleOnDeviceAiMask("skyseg_u2net", "AI Sky", false)}>
                    Sky Mask
                  </Button>
                  <Button variant="outlined" disabled={aiBusy} onClick={() => void handleOnDeviceAiMask("bisenet_face_parse", "AI Face/Skin", false)}>
                    Face / Skin Mask
                  </Button>
                </Box>

                {activeMask && activeAiMaskLabel && (
                  <Card variant="outlined">
                    <CardContent sx={{ p: 1, "&:last-child": { pb: 1 } }}>
                      <Stack spacing={0.5}>
                        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 0.5 }}>
                          <Typography variant="caption" color="primary.main" fontWeight={700}>
                            Active: {activeAiMaskLabel}
                          </Typography>
                          <Stack direction="row" spacing={0.5}>
                            <Chip
                              label="Overlay"
                              clickable
                              size="small"
                              color={showMaskOverlay ? "primary" : "default"}
                              variant={showMaskOverlay ? "filled" : "outlined"}
                              onClick={() => setShowMaskOverlay((v) => !v)}
                              sx={{ height: 22, fontSize: 10 }}
                            />
                            {(activeMask.type === "linear" || activeMask.type === "radial") && (
                              <Chip
                                label="Invert"
                                clickable
                                size="small"
                                color={activeMask.invert ? "primary" : "default"}
                                variant={activeMask.invert ? "filled" : "outlined"}
                                onClick={() => applyManualMaskLayer({ ...activeMask, invert: !activeMask.invert })}
                                sx={{ height: 22, fontSize: 10 }}
                              />
                            )}
                            <Button
                              size="small"
                              color="error"
                              sx={{ p: "1px 6px", fontSize: 10.5 }}
                              onClick={() => {
                                engineRef.current?.clearMaskTextures();
                                updatePhotoRecipe(photo.id, (prev) => ({ ...prev, masks: [] }));
                                setActiveAiMaskLabel("");
                              }}
                            >
                              Clear
                            </Button>
                          </Stack>
                        </Box>
                        <StudioSlider
                          label="Mask Exposure"
                          value={activeMask.adjustments.exposure}
                          min={-2}
                          max={2}
                          step={0.05}
                          defaultValue={0}
                          compact
                          onChange={(v) => updateActiveMaskAdj({ exposure: v })}
                        />
                        <StudioSlider
                          label="Mask Warmth"
                          value={activeMask.adjustments.temperature}
                          min={-100}
                          max={100}
                          step={1}
                          defaultValue={0}
                          compact
                          onChange={(v) => updateActiveMaskAdj({ temperature: v })}
                        />
                        <StudioSlider
                          label="Mask Clarity"
                          value={activeMask.adjustments.clarity ?? 0}
                          min={-100}
                          max={100}
                          step={1}
                          defaultValue={0}
                          compact
                          onChange={(v) => updateActiveMaskAdj({ clarity: v })}
                        />
                        <StudioSlider
                          label="Mask Highlights"
                          value={activeMask.adjustments.highlights ?? 0}
                          min={-100}
                          max={100}
                          step={1}
                          defaultValue={0}
                          compact
                          onChange={(v) => updateActiveMaskAdj({ highlights: v })}
                        />
                        <StudioSlider
                          label="Mask Shadows"
                          value={activeMask.adjustments.shadows ?? 0}
                          min={-100}
                          max={100}
                          step={1}
                          defaultValue={0}
                          compact
                          onChange={(v) => updateActiveMaskAdj({ shadows: v })}
                        />
                      </Stack>
                    </CardContent>
                  </Card>
                )}

                <Stack direction="row" spacing={0.5} alignItems="center">
                  <DnsRoundedIcon sx={{ fontSize: 13, color: "text.secondary" }} />
                  <Typography variant="overline" color="text.secondary">
                    Hybrid PC Heavy AI Offload {pcHybrid.connected ? "(Connected)" : "(Offline)"}
                  </Typography>
                </Stack>
                <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 0.75 }}>
                  <Button
                    variant="outlined"
                    sx={{ fontSize: 11, px: 0.5 }}
                    disabled={aiBusy || !pcHybrid.connected}
                    onClick={() => void handlePcAiOffload("portrait_retouch", "Portrait Retouch")}
                  >
                    Portrait AI
                  </Button>
                  <Button
                    variant="outlined"
                    sx={{ fontSize: 11, px: 0.5 }}
                    disabled={aiBusy || !pcHybrid.connected}
                    onClick={() => void handlePcAiOffload("ai_denoise", "AI Denoise")}
                  >
                    AI Denoise
                  </Button>
                  <Button
                    variant="outlined"
                    sx={{ fontSize: 11, px: 0.5 }}
                    disabled={aiBusy || !pcHybrid.connected}
                    onClick={() => void handlePcAiOffload("relight", "3D Relight")}
                  >
                    3D Relight
                  </Button>
                </Box>
              </Stack>
            ) : toolGroup === "lens" ? (
              <Stack spacing={1}>
                <Stack direction="row" alignItems="center" justifyContent="space-between">
                  <Typography variant="overline" color="text.secondary" sx={{ lineHeight: 1.2 }}>
                    Pro Lens &amp; Auto-Crop
                  </Typography>
                  <Button
                    size="small"
                    variant="text"
                    onClick={() =>
                      updatePhotoRecipe(photo.id, (prev) => ({
                        ...prev,
                        lensTransform: {
                          distortion: 0,
                          vignetteFix: 0,
                          vertical: 0,
                          horizontal: 0,
                          aspect: prev.lensTransform?.aspect ?? 0,
                          scale: prev.lensTransform?.scale ?? 100,
                          profileEnabled: false,
                          profileDistortion: 0,
                          profileVignette: 0,
                        },
                      }))
                    }
                    sx={{ fontSize: 10.5, py: 0.15, px: 0.75, minWidth: 0 }}
                  >
                    Reset Lens
                  </Button>
                </Stack>

                <Stack direction="row" spacing={0.6} sx={{ overflowX: "auto", pb: 0.25 }}>
                  {QUICK_LENS_PRESETS.map((lp) => (
                    <Chip
                      key={lp.label}
                      size="small"
                      label={lp.label}
                      variant="outlined"
                      onClick={() =>
                        updatePhotoRecipe(photo.id, (prev) => ({
                          ...prev,
                          lensTransform: {
                            vertical: prev.lensTransform?.vertical ?? 0,
                            horizontal: prev.lensTransform?.horizontal ?? 0,
                            aspect: prev.lensTransform?.aspect ?? 0,
                            scale: prev.lensTransform?.scale ?? 100,
                            distortion: lp.distortion,
                            vignetteFix: lp.vignette,
                          },
                        }))
                      }
                    />
                  ))}
                </Stack>

                <StudioSlider
                  label="Distortion (Auto-Crop)"
                  value={photo.recipe.lensTransform?.distortion ?? 0}
                  min={-100}
                  max={100}
                  step={1}
                  defaultValue={0}
                  compact
                  onChange={(v) =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      lensTransform: {
                        vertical: prev.lensTransform?.vertical ?? 0,
                        horizontal: prev.lensTransform?.horizontal ?? 0,
                        aspect: prev.lensTransform?.aspect ?? 0,
                        scale: prev.lensTransform?.scale ?? 100,
                        vignetteFix: prev.lensTransform?.vignetteFix ?? 0,
                        distortion: v,
                      },
                    }))
                  }
                />
                <StudioSlider
                  label="Lens Vignetting"
                  value={photo.recipe.lensTransform?.vignetteFix ?? 0}
                  min={-100}
                  max={100}
                  step={1}
                  defaultValue={0}
                  compact
                  onChange={(v) =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      lensTransform: {
                        vertical: prev.lensTransform?.vertical ?? 0,
                        horizontal: prev.lensTransform?.horizontal ?? 0,
                        aspect: prev.lensTransform?.aspect ?? 0,
                        scale: prev.lensTransform?.scale ?? 100,
                        distortion: prev.lensTransform?.distortion ?? 0,
                        vignetteFix: v,
                      },
                    }))
                  }
                />
                <StudioSlider
                  label="Upright Vertical"
                  value={photo.recipe.lensTransform?.vertical ?? 0}
                  min={-45}
                  max={45}
                  step={1}
                  defaultValue={0}
                  compact
                  onChange={(v) =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      lensTransform: {
                        horizontal: prev.lensTransform?.horizontal ?? 0,
                        aspect: prev.lensTransform?.aspect ?? 0,
                        scale: prev.lensTransform?.scale ?? 100,
                        distortion: prev.lensTransform?.distortion ?? 0,
                        vignetteFix: prev.lensTransform?.vignetteFix ?? 0,
                        vertical: v,
                      },
                    }))
                  }
                />
                <StudioSlider
                  label="Upright Horizontal"
                  value={photo.recipe.lensTransform?.horizontal ?? 0}
                  min={-45}
                  max={45}
                  step={1}
                  defaultValue={0}
                  compact
                  onChange={(v) =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      lensTransform: {
                        vertical: prev.lensTransform?.vertical ?? 0,
                        aspect: prev.lensTransform?.aspect ?? 0,
                        scale: prev.lensTransform?.scale ?? 100,
                        distortion: prev.lensTransform?.distortion ?? 0,
                        vignetteFix: prev.lensTransform?.vignetteFix ?? 0,
                        horizontal: v,
                      },
                    }))
                  }
                />
              </Stack>
            ) : (
              <Stack spacing={0.25}>
                {toolGroup === "color" && (
                  <Box sx={{ display: "flex", gap: 0.6, overflowX: "auto", pb: 0.5 }}>
                    <Chip
                      icon={<ColorizeRoundedIcon sx={{ fontSize: 13 }} />}
                      label="WB Dropper"
                      clickable
                      color={wbPickerMode ? "primary" : "default"}
                      variant={wbPickerMode ? "filled" : "outlined"}
                      onClick={() => setWbPickerMode((v) => !v)}
                      sx={{ flexShrink: 0, height: 26 }}
                    />
                    {WB_PRESETS.map((wb) => (
                      <Chip
                        key={wb.label}
                        label={wb.label}
                        clickable
                        variant="outlined"
                        onClick={() => {
                          updatePhotoRecipe(photo.id, (prev) => ({
                            ...prev,
                            basic: { ...prev.basic, temperature: wb.temp, tint: wb.tint },
                          }));
                          triggerLightHaptic();
                        }}
                        sx={{ flexShrink: 0, height: 26 }}
                      />
                    ))}
                  </Box>
                )}
                {activeSliders.map((s) => {
                  const rawVal = Number(photo.recipe.basic[s.key] ?? 0);
                  return (
                    <StudioSlider
                      key={s.key}
                      label={s.label}
                      value={rawVal}
                      min={s.min}
                      max={s.max}
                      step={s.step}
                      defaultValue={0}
                      compact
                      onChange={(v) => handleBasicChange(s.key, v)}
                    />
                  );
                })}
                {toolGroup === "detail" && (
                  <>
                    <StudioSlider
                      label="Luminance NR"
                      value={Number(photo.recipe.detail?.noiseReduction ?? 0)}
                      min={0}
                      max={100}
                      step={1}
                      defaultValue={0}
                      compact
                      onChange={(v) => handleDetailChange("noiseReduction", v)}
                    />
                    <StudioSlider
                      label="Luminance Detail"
                      value={Number(photo.recipe.detail?.noiseReductionDetail ?? 50)}
                      min={0}
                      max={100}
                      step={1}
                      defaultValue={50}
                      compact
                      onChange={(v) => handleDetailChange("noiseReductionDetail", v)}
                    />
                    <StudioSlider
                      label="Color NR"
                      value={Number(photo.recipe.detail?.colorNoiseReduction ?? 0)}
                      min={0}
                      max={100}
                      step={1}
                      defaultValue={0}
                      compact
                      onChange={(v) => handleDetailChange("colorNoiseReduction", v)}
                    />
                  </>
                )}
              </Stack>
            )}
          </Box>
          )}
        </div>
      </div>
      <ExportModal open={exportModalOpen} photos={[photo]} onClose={() => setExportModalOpen(false)} />
      <CopySettingsSheet
        open={copySheetOpen}
        initialMask={copiedMask}
        onConfirm={(mask) => copyActiveRecipeWithMask(mask)}
        onClose={() => setCopySheetOpen(false)}
      />
      <VersionsSheet
        open={versionsSheetOpen}
        versions={photo.versions ?? []}
        onSaveVersion={(name) => savePhotoVersion(photo.id, name)}
        onApplyVersion={(verId) => applyPhotoVersion(photo.id, verId)}
        onDeleteVersion={(verId) => deletePhotoVersion(photo.id, verId)}
        onClose={() => setVersionsSheetOpen(false)}
      />

      {/* Customize Bottom Tool Tabs Drawer */}
      <Drawer
        anchor="bottom"
        open={customizeDeckOpen}
        onClose={() => setCustomizeDeckOpen(false)}
        PaperProps={{
          sx: {
            bgcolor: "background.paper",
            borderTopLeftRadius: 14,
            borderTopRightRadius: 14,
            maxHeight: "72vh",
            px: 2,
            py: 1.5,
          },
        }}
      >
        <Stack spacing={1.25}>
          <Stack direction="row" alignItems="center" justifyContent="space-between">
            <Typography variant="subtitle1" sx={{ fontWeight: 700, fontSize: 14 }}>
              Customize Tool Tabs
            </Typography>
            <Stack direction="row" spacing={0.75}>
              <Button
                size="small"
                variant="outlined"
                onClick={() => {
                  const defaults = resetToolDeckPrefs();
                  setDeckPrefs(defaults);
                  showToast("Tool tabs reset to defaults", "info");
                }}
              >
                Reset
              </Button>
              <Button size="small" variant="contained" onClick={() => setCustomizeDeckOpen(false)}>
                Done
              </Button>
            </Stack>
          </Stack>
          <Typography variant="caption" color="text.secondary">
            Reorder or hide bottom Develop tool tabs. Drag the top bar of the tool deck to adjust its height.
          </Typography>
          <Stack spacing={0.5} sx={{ overflowY: "auto", maxHeight: "52vh", pb: 1 }}>
            {orderedTabs.map(([id, label, icon], idx) => {
              const isVisible = !deckPrefs.hiddenTabs.includes(id);
              const isLastVisible = isVisible && visibleTabs.length <= 1;
              return (
                <Box
                  key={id}
                  sx={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    px: 1,
                    py: 0.5,
                    borderRadius: 1.5,
                    bgcolor: "background.default",
                    border: "1px solid",
                    borderColor: "divider",
                  }}
                >
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Box sx={{ color: isVisible ? "primary.main" : "text.disabled", display: "flex" }}>
                      {icon}
                    </Box>
                    <Typography
                      variant="body2"
                      sx={{ fontSize: 12.5, color: isVisible ? "text.primary" : "text.disabled" }}
                    >
                      {label}
                    </Typography>
                  </Stack>
                  <Stack direction="row" spacing={0.25} alignItems="center">
                    <IconButton
                      size="small"
                      disabled={idx === 0}
                      onClick={() =>
                        updateDeckPrefs((prev) => {
                          const nextOrder = [...prev.tabOrder];
                          [nextOrder[idx - 1], nextOrder[idx]] = [nextOrder[idx], nextOrder[idx - 1]];
                          return { ...prev, tabOrder: nextOrder };
                        })
                      }
                      title="Move Up"
                    >
                      <ArrowUpwardRoundedIcon sx={{ fontSize: 15 }} />
                    </IconButton>
                    <IconButton
                      size="small"
                      disabled={idx === orderedTabs.length - 1}
                      onClick={() =>
                        updateDeckPrefs((prev) => {
                          const nextOrder = [...prev.tabOrder];
                          [nextOrder[idx], nextOrder[idx + 1]] = [nextOrder[idx + 1], nextOrder[idx]];
                          return { ...prev, tabOrder: nextOrder };
                        })
                      }
                      title="Move Down"
                    >
                      <ArrowDownwardRoundedIcon sx={{ fontSize: 15 }} />
                    </IconButton>
                    <Switch
                      size="small"
                      checked={isVisible}
                      disabled={isLastVisible}
                      onChange={(_, checked) =>
                        updateDeckPrefs((prev) => ({
                          ...prev,
                          hiddenTabs: checked
                            ? prev.hiddenTabs.filter((x) => x !== id)
                            : [...prev.hiddenTabs, id],
                        }))
                      }
                    />
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        </Stack>
      </Drawer>
    </Box>
  );
};
