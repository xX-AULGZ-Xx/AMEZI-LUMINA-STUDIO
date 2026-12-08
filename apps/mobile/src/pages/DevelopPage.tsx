import React, { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import {
  Activity,
  Check,
  Clipboard,
  CloudUpload,
  Columns2,
  Copy,
  Cpu,
  Crop,
  Disc,
  Download,
  Eye,
  Film,
  FlipHorizontal2,
  History,
  Info,
  Palette,
  Pipette,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  Server,
  Sliders,
  Sparkles,
  Star,
  Sun,
  Trash2,
  Undo2,
  Upload,
  Wand2,
  X,
  type LucideIcon,
} from "lucide-react";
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
import { MobileCropOverlay } from "../components/MobileCropOverlay";
import { MobileHistogramHud, type HudMode } from "../components/MobileHistogramHud";
import { MobileMaskOverlay } from "../components/MobileMaskOverlay";
import { MobileToneCurve } from "../components/MobileToneCurve";
import { decodeBase64Bytes, OnnxAi } from "../plugins/onnxAi";
import { analyzeImageAutoTone } from "../services/autoToneService";
import { loadHtmlImage, saveXmpPresetFile } from "../services/exportService";
import {
  MobileDevelopRenderer,
  rasterizeManualMask,
  solveWbFromNeutralRgb,
  type RendererTier,
} from "../services/mobileDevelopRenderer";
import { offloadHeavyAiToPc, type PcAiOffloadMode } from "../services/pcHybridClient";
import { serializeRecipeToXmp } from "../services/xmpParser";
import { useMobileStore } from "../stores/mobileStore";
import type { MobilePreset } from "../types/mobile";

type ToolGroup = "presets" | "light" | "curve" | "color" | "hsl" | "grading" | "detail" | "crop" | "fx" | "ai";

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
  { id: "original", label: "Original", ratio: null },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
  { id: "2:3", label: "2:3", ratio: 2 / 3 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
  { id: "3:2", label: "3:2", ratio: 3 / 2 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
];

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

  const [toolGroup, setToolGroup] = useState<ToolGroup>("light");
  const [rendererTier, setRendererTier] = useState<RendererTier>("webgl2-mobile");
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
    void loadHtmlImage(photo.previewUrl)
      .then((img) => {
        if (cancelled || !engineRef.current || !canvasRef.current) return;
        loadedImgRef.current = img;
        const maxEdge = 1600;
        const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const baseW = Math.max(1, Math.round(img.naturalWidth * scale));
        const baseH = Math.max(1, Math.round(img.naturalHeight * scale));
        baseDimsRef.current = { w: baseW, h: baseH };
        const rot90 = ((photo.recipe.crop.rotate90 ?? 0) % 360 + 360) % 360;
        const swap = rot90 === 90 || rot90 === 270;
        const w = swap ? baseH : baseW;
        const h = swap ? baseW : baseH;
        canvasRef.current.width = w;
        canvasRef.current.height = h;
        imgAspectRef.current = w / h;
        setCanvasDims({ w, h });
        engineRef.current.clearMaskTextures();
        engineRef.current.uploadImage(img, true);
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
          { splitX, showClipping, showMaskOverlay: toolGroup === "ai" && showMaskOverlay }
        );
        setRenderTick((t) => t + 1);
      })
      .catch(() => {
        if (!cancelled) showToast("Failed to decode image preview", "error");
      });
    return () => {
      cancelled = true;
    };
  }, [photo?.id, photo?.previewUrl, rendererTier]);

  useEffect(() => {
    if (!photo || !engineRef.current || !canvasRef.current) return;
    const rafId = window.requestAnimationFrame(() => {
      if (!engineRef.current || !canvasRef.current) return;
      const rot90 = ((photo.recipe.crop.rotate90 ?? 0) % 360 + 360) % 360;
      const swap = rot90 === 90 || rot90 === 270;
      const targetW = swap ? baseDimsRef.current.h : baseDimsRef.current.w;
      const targetH = swap ? baseDimsRef.current.w : baseDimsRef.current.h;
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
        { splitX, showClipping, showMaskOverlay: toolGroup === "ai" && showMaskOverlay }
      );
      setRenderTick((t) => t + 1);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [photo?.recipe, showBefore, splitMode, splitX, showClipping, showMaskOverlay, toolGroup]);

  if (!photo) {
    return (
      <div className="scroll-body" style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div className="card" style={{ alignItems: "center", textAlign: "center", padding: 24 }}>
          <Sliders size={32} color="var(--accent)" />
          <div style={{ fontWeight: 700 }}>No Photo Selected</div>
          <button className="btn btn-primary" onClick={() => setActiveTab("library")}>
            Go to Library
          </button>
        </div>
      </div>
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
    const srcAspect = imgAspectRef.current || 1.5;
    if (!targetRatio) {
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
      crop: { ...prev.crop, x: (1 - w) / 2, y: (1 - h) / 2, w, h, aspectRatio: id },
    }));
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

  const toolTabs: Array<[ToolGroup, string, LucideIcon]> = [
    ["presets", "Presets", Sparkles],
    ["light", "Light", Sun],
    ["curve", "Curve", Activity],
    ["color", "Color", Palette],
    ["hsl", "HSL", Sliders],
    ["grading", "Grading", Disc],
    ["detail", "Detail", Sliders],
    ["crop", "Crop", Crop],
    ["fx", "FX", Film],
    ["ai", "Mask/AI", Wand2],
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <header className="mobile-header">
        <div style={{ minWidth: 0, flex: 1 }}>
          <div
            style={{
              fontSize: 13,
              fontWeight: 700,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {photo.fileName}
          </div>
          <div style={{ fontSize: 10, color: "var(--text-2)" }}>
            {photo.exifSummary
              ? `${photo.isRaw ? `RAW${photo.rawSource === "pc_demosaic" ? " · 16-bit PC" : photo.rawSource === "image_decoder" ? " · Decoded" : ""} · ` : ""}${photo.exifSummary}`
              : `${photo.isRaw ? `RAW${photo.rawSource === "pc_demosaic" ? " · 16-bit PC" : photo.rawSource === "image_decoder" ? " · Decoded" : ""} · ` : ""}${rendererTier === "webgl2-pro" ? "WebGL2 16-bit" : rendererTier === "webgl2-mobile" ? "WebGL2 Mobile" : "Canvas 2D"} · ${photo.width}×${photo.height}`}
          </div>
        </div>
        <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
          <button
            className="btn"
            style={{ padding: "5px 6px" }}
            disabled={!canUndo}
            onClick={() => {
              undoActiveRecipe();
              triggerLightHaptic();
            }}
            title="Undo"
          >
            <Undo2 size={13} />
          </button>
          <button
            className="btn"
            style={{ padding: "5px 6px" }}
            disabled={!canRedo}
            onClick={() => {
              redoActiveRecipe();
              triggerLightHaptic();
            }}
            title="Redo"
          >
            <Redo2 size={13} />
          </button>
          <button
            className={`btn ${splitMode ? "btn-primary" : ""}`}
            style={{ padding: "5px 6px" }}
            onClick={() => setSplitMode((v) => !v)}
            title="Split Before/After"
          >
            <Columns2 size={13} />
          </button>
          <button
            className="btn"
            style={{ padding: "5px 6px" }}
            onClick={() => setVersionsSheetOpen(true)}
            title="Photo Versions"
          >
            <History size={13} />
          </button>
          <button
            className={`btn ${hudMode !== "hidden" ? "btn-primary" : ""}`}
            style={{ padding: "5px 6px" }}
            onClick={cycleHudMode}
            title="Cycle Histogram / EXIF / Hide"
          >
            <Info size={13} />
          </button>
          <button
            className={`btn ${showBefore ? "btn-primary" : ""}`}
            style={{ padding: "5px 6px" }}
            onPointerDown={() => setShowBefore(true)}
            onPointerUp={() => setShowBefore(false)}
            onPointerLeave={() => setShowBefore(false)}
            title="Hold to view Before"
          >
            <Eye size={13} />
          </button>
          <button className="btn" style={{ padding: "5px 6px" }} onClick={resetActiveRecipe} title="Reset">
            <RotateCcw size={13} />
          </button>
          {pcHybrid.serverUrl && (
            <button
              className="btn"
              style={{
                padding: "5px 6px",
                borderColor: photo.pcSyncStatus === "synced" ? "var(--ok)" : undefined,
                color: photo.pcSyncStatus === "synced" ? "var(--ok)" : undefined,
              }}
              disabled={photo.pcSyncStatus === "uploading"}
              onClick={() => void sendPhotoToPc(photo.id)}
              title="Send Photo + EditRecipe to PC Studio"
            >
              <Server size={13} />
            </button>
          )}
          <button
            className="btn"
            style={{ padding: "5px 6px" }}
            disabled={photo.immichStatus === "uploading"}
            onClick={() => void uploadPhotoToImmich(photo.id)}
            title="Upload Edited to Immich"
          >
            <CloudUpload size={13} />
          </button>
          <button
            className="btn btn-primary"
            style={{ padding: "5px 8px", fontSize: 11.5 }}
            onClick={() => setExportModalOpen(true)}
          >
            <Download size={13} />
          </button>
        </div>
      </header>

      {/* Quick Culling + Star Rating + Selective Copy/Paste Bar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "5px 10px",
          background: "var(--bg-0)",
          borderBottom: "1px solid var(--border)",
          gap: 6,
          overflowX: "auto",
        }}
      >
        <div style={{ display: "flex", gap: 4, alignItems: "center", flexShrink: 0 }}>
          <button
            className={`btn ${photo.pickFlag === "pick" ? "btn-primary" : ""}`}
            style={{ padding: "3px 7px", fontSize: 11 }}
            onClick={() => setPhotoFlag(photo.id, photo.pickFlag === "pick" ? "none" : "pick")}
          >
            <Check size={12} />
          </button>
          <button
            className="btn"
            style={{
              padding: "3px 7px",
              fontSize: 11,
              borderColor: photo.pickFlag === "reject" ? "var(--danger)" : undefined,
              color: photo.pickFlag === "reject" ? "var(--danger)" : undefined,
            }}
            onClick={() => setPhotoFlag(photo.id, photo.pickFlag === "reject" ? "none" : "reject")}
          >
            <X size={12} />
          </button>
          <div style={{ display: "flex", alignItems: "center", gap: 1, marginLeft: 3 }}>
            {[1, 2, 3, 4, 5].map((star) => {
              const filled = (photo.rating ?? 0) >= star;
              return (
                <button
                  key={star}
                  type="button"
                  onClick={() => {
                    const next = photo.rating === star ? 0 : star;
                    setPhotoRating(photo.id, next);
                    triggerLightHaptic();
                  }}
                  style={{
                    background: "transparent",
                    border: "none",
                    padding: "2px 2px",
                    cursor: "pointer",
                    display: "flex",
                    color: filled ? "#f59e0b" : "var(--text-2)",
                  }}
                  title={`Rate ${star} star${star > 1 ? "s" : ""}`}
                >
                  <Star size={13} fill={filled ? "#f59e0b" : "none"} />
                </button>
              );
            })}
          </div>
        </div>
        <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
          {photo.isRaw && pcHybrid.serverUrl && (
            <button
              className={`btn ${photo.rawSource === "pc_demosaic" ? "btn-primary" : ""}`}
              style={{ padding: "3px 7px", fontSize: 10.5 }}
              disabled={pcRawBusy}
              onClick={async () => {
                setPcRawBusy(true);
                try {
                  await decodeRawViaPc(photo.id);
                } finally {
                  setPcRawBusy(false);
                }
              }}
              title="Decode full 16-bit RAW on connected PC Server"
            >
              <Server size={11} /> {pcRawBusy ? "..." : photo.rawSource === "pc_demosaic" ? "16b ✓" : "16b PC"}
            </button>
          )}
          <button className="btn" style={{ padding: "3px 7px", fontSize: 11 }} onClick={() => setCopySheetOpen(true)}>
            <Copy size={11} /> Copy
          </button>
          <button
            className="btn"
            style={{ padding: "3px 7px", fontSize: 11 }}
            disabled={!copiedRecipe}
            onClick={() => pasteRecipeToPhotos([photo.id])}
          >
            <Clipboard size={11} /> Paste
          </button>
        </div>
      </div>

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
                      src={p.thumbUrl || p.previewUrl}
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

        {/* Horizontally Scrollable Pro Touch Control Deck */}
        <div className="develop-deck">
        <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
          {toolTabs.map(([id, label, Icon]) => (
            <button
              key={id}
              className={`btn ${toolGroup === id ? "btn-primary" : ""}`}
              style={{ padding: "5px 10px", fontSize: 11, flexShrink: 0 }}
              onClick={() => setToolGroup(id)}
            >
              <Icon size={12} /> {label}
            </button>
          ))}
        </div>

        <div style={{ overflowY: "auto", paddingRight: 2 }}>
          {toolGroup === "presets" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {savingPresetMode && (
                <div className="card" style={{ padding: 8, gap: 6 }}>
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      className="input"
                      style={{ flex: 1, padding: "6px 8px", fontSize: 12 }}
                      placeholder="Preset name (e.g. Warm Wedding)"
                      value={newPresetName}
                      onChange={(e) => setNewPresetName(e.target.value)}
                    />
                    <input
                      className="input"
                      style={{ width: 96, padding: "6px 8px", fontSize: 12 }}
                      placeholder="Category"
                      value={newPresetCat}
                      onChange={(e) => setNewPresetCat(e.target.value)}
                    />
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      className="btn btn-primary"
                      style={{ flex: 1, padding: "6px 8px", fontSize: 11.5 }}
                      disabled={!newPresetName.trim()}
                      onClick={handleSaveNewPreset}
                    >
                      Save Current Adjustments
                    </button>
                    <button
                      className="btn"
                      style={{ padding: "6px 10px", fontSize: 11.5 }}
                      onClick={() => setSavingPresetMode(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {activePresetObj && activePresetObj.id !== "as_shot" && (
                <div className="slider-row" style={{ padding: "0 2px" }}>
                  <div
                    className="slider-header"
                    onDoubleClick={() => {
                      setPresetAmount(1);
                      applyPresetToActive(activePresetObj, 1);
                    }}
                  >
                    <span>Amount — {activePresetObj.name}</span>
                    <strong>{Math.round(presetAmount * 100)}%</strong>
                  </div>
                  <input
                    type="range"
                    className="studio-slider"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={presetAmount}
                    onChange={(e) => {
                      const amt = Number(e.target.value);
                      setPresetAmount(amt);
                      applyPresetToActive(activePresetObj, amt);
                    }}
                  />
                </div>
              )}

              <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
                <button
                  className="btn btn-primary"
                  style={{ flexShrink: 0, flexDirection: "column", padding: "8px 10px", minWidth: 88 }}
                  onClick={() => setSavingPresetMode((v) => !v)}
                >
                  <Plus size={14} />
                  <span style={{ fontSize: 11 }}>Save Preset</span>
                </button>
                <button
                  className="btn"
                  style={{ flexShrink: 0, flexDirection: "column", padding: "8px 10px", minWidth: 88 }}
                  onClick={() => xmpInputRef.current?.click()}
                >
                  <Upload size={14} />
                  <span style={{ fontSize: 11 }}>Import .xmp</span>
                </button>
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
                  <div
                    key={preset.id}
                    style={{
                      position: "relative",
                      flexShrink: 0,
                      display: "flex",
                      flexDirection: "column",
                      minWidth: 116,
                      borderRadius: 8,
                      border: "1px solid var(--border)",
                      background: "var(--bg-2)",
                      padding: "7px 10px",
                      gap: 4,
                    }}
                    onClick={() => {
                      setActivePresetObj(preset);
                      setPresetAmount(1);
                      applyPresetToActive(preset, 1);
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 700, paddingRight: preset.source === "user" ? 18 : 0 }}>
                      {preset.name}
                    </span>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
                      <span style={{ fontSize: 10, color: "var(--text-2)" }}>{preset.category}</span>
                      {preset.source === "user" && (
                        <div style={{ display: "flex", gap: 4 }}>
                          <button
                            className="btn-ghost"
                            style={{ padding: "1px 4px", fontSize: 9.5, color: "var(--accent)" }}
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
                          </button>
                          <button
                            className="btn-ghost"
                            style={{ padding: 1, color: "var(--danger)" }}
                            onClick={(e) => {
                              e.stopPropagation();
                              deleteUserPreset(preset.id);
                              showToast(`Deleted preset: ${preset.name}`, "info");
                            }}
                            title="Delete preset"
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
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
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 2 }}>
                {HSL_BANDS.map((b) => (
                  <button
                    key={b.key}
                    className="btn"
                    style={{
                      flexShrink: 0,
                      padding: "5px 9px",
                      fontSize: 11,
                      borderColor: hslBand === b.key ? b.hex : "var(--border)",
                      background: hslBand === b.key ? "rgba(255,255,255,0.08)" : "var(--bg-0)",
                    }}
                    onClick={() => setHslBand(b.key)}
                  >
                    <span style={{ width: 9, height: 9, borderRadius: "50%", background: b.hex }} />
                    {b.label}
                  </button>
                ))}
              </div>
              {(["hue", "saturation", "luminance"] as const).map((ch) => (
                <div key={ch} className="slider-row">
                  <div className="slider-header">
                    <span style={{ textTransform: "capitalize" }}>{hslBand} {ch}</span>
                    <strong>{Math.round(photo.recipe.hsl[ch][hslBand])}</strong>
                  </div>
                  <input
                    type="range"
                    className="studio-slider"
                    min={-100}
                    max={100}
                    step={1}
                    value={photo.recipe.hsl[ch][hslBand]}
                    onChange={(e) => handleHslChange(ch, Number(e.target.value))}
                    onDoubleClick={() => handleHslChange(ch, 0)}
                  />
                </div>
              ))}
            </div>
          ) : toolGroup === "crop" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  className="btn"
                  style={{ flex: 1 }}
                  onClick={() =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      crop: { ...prev.crop, rotate90: (((prev.crop.rotate90 || 0) + 90) % 360) as 0 | 90 | 180 | 270 },
                    }))
                  }
                >
                  <RotateCw size={14} /> Rotate 90°
                </button>
                <button
                  className={`btn ${photo.recipe.crop.flipH ? "btn-primary" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      crop: { ...prev.crop, flipH: !prev.crop.flipH },
                    }))
                  }
                >
                  <FlipHorizontal2 size={14} /> Flip H
                </button>
              </div>
              <div className="slider-row">
                <div className="slider-header">
                  <span>Straighten</span>
                  <strong>{(photo.recipe.crop.angleDeg || 0).toFixed(1)}°</strong>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={-45}
                  max={45}
                  step={0.5}
                  value={photo.recipe.crop.angleDeg || 0}
                  onChange={(e) =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      crop: { ...prev.crop, angleDeg: Number(e.target.value) },
                    }))
                  }
                  onDoubleClick={() =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      crop: { ...prev.crop, angleDeg: 0 },
                    }))
                  }
                />
              </div>
              <div style={{ display: "flex", gap: 6, overflowX: "auto" }}>
                {ASPECT_RATIOS.map((ar) => (
                  <button
                    key={ar.id}
                    className={`btn ${photo.recipe.crop.aspectRatio === ar.id ? "btn-primary" : ""}`}
                    style={{ flexShrink: 0, padding: "5px 10px", fontSize: 11.5 }}
                    onClick={() => handleAspectCrop(ar.id, ar.ratio)}
                  >
                    {ar.label}
                  </button>
                ))}
              </div>
            </div>
          ) : toolGroup === "fx" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="slider-row">
                <div className="slider-header">
                  <span>Vignette</span>
                  <strong>{Math.round(photo.recipe.effects?.vignetteAmount ?? 0)}</strong>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={-100}
                  max={100}
                  step={1}
                  value={photo.recipe.effects?.vignetteAmount ?? 0}
                  onChange={(e) =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      effects: { ...prev.effects!, vignetteAmount: Number(e.target.value) },
                    }))
                  }
                />
              </div>
              <div className="slider-row">
                <div className="slider-header">
                  <span>Film Grain</span>
                  <strong>{Math.round(photo.recipe.effects?.grainAmount ?? 0)}</strong>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={100}
                  step={1}
                  value={photo.recipe.effects?.grainAmount ?? 0}
                  onChange={(e) =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      effects: { ...prev.effects!, grainAmount: Number(e.target.value) },
                    }))
                  }
                />
              </div>
              <div className="slider-row">
                <div className="slider-header">
                  <span>Optical Glow</span>
                  <strong>{Math.round(photo.recipe.effects?.glowAmount ?? 0)}</strong>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={0}
                  max={100}
                  step={1}
                  value={photo.recipe.effects?.glowAmount ?? 0}
                  onChange={(e) =>
                    updatePhotoRecipe(photo.id, (prev) => ({
                      ...prev,
                      effects: { ...prev.effects!, glowAmount: Number(e.target.value) },
                    }))
                  }
                />
              </div>
            </div>
          ) : toolGroup === "ai" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button className="btn btn-primary" disabled={aiBusy} onClick={handleAutoTone}>
                <Wand2 size={14} /> Instant Auto Tone &amp; Bradford WB (Offline)
              </button>

              <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
                Manual Touch Masks (Drag Pins on Photo)
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <button className="btn" onClick={() => createManualMask("linear")}>
                  + Linear Gradient
                </button>
                <button className="btn" onClick={() => createManualMask("radial")}>
                  + Radial Gradient
                </button>
              </div>

              <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
                <Cpu size={11} style={{ verticalAlign: "middle" }} /> On-Device ONNX AI Masks
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <button className="btn" disabled={aiBusy} onClick={() => void handleOnDeviceAiMask("modnet_portrait_matting", "AI Subject", false)}>
                  Subject Mask
                </button>
                <button className="btn" disabled={aiBusy} onClick={() => void handleOnDeviceAiMask("modnet_portrait_matting", "AI Background", true)}>
                  Background Mask
                </button>
                <button className="btn" disabled={aiBusy} onClick={() => void handleOnDeviceAiMask("skyseg_u2net", "AI Sky", false)}>
                  Sky Mask
                </button>
                <button className="btn" disabled={aiBusy} onClick={() => void handleOnDeviceAiMask("bisenet_face_parse", "AI Face/Skin", false)}>
                  Face / Skin Mask
                </button>
              </div>

              {activeMask && activeAiMaskLabel && (
                <div className="card" style={{ padding: 8, gap: 6 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5, fontWeight: 700, gap: 6 }}>
                    <span style={{ color: "var(--accent)" }}>Active: {activeAiMaskLabel}</span>
                    <div style={{ display: "flex", gap: 5 }}>
                      <button
                        className={`btn ${showMaskOverlay ? "btn-primary" : ""}`}
                        style={{ fontSize: 10, padding: "2px 6px" }}
                        onClick={() => setShowMaskOverlay((v) => !v)}
                      >
                        Overlay
                      </button>
                      {(activeMask.type === "linear" || activeMask.type === "radial") && (
                        <button
                          className={`btn ${activeMask.invert ? "btn-primary" : ""}`}
                          style={{ fontSize: 10, padding: "2px 6px" }}
                          onClick={() => applyManualMaskLayer({ ...activeMask, invert: !activeMask.invert })}
                        >
                          Invert
                        </button>
                      )}
                      <button
                        className="btn-ghost"
                        style={{ fontSize: 11, padding: "0 4px", color: "var(--danger)" }}
                        onClick={() => {
                          engineRef.current?.clearMaskTextures();
                          updatePhotoRecipe(photo.id, (prev) => ({ ...prev, masks: [] }));
                          setActiveAiMaskLabel("");
                        }}
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <div className="slider-row">
                    <div className="slider-header">
                      <span>Mask Exposure</span>
                      <strong>{activeMask.adjustments.exposure.toFixed(2)}</strong>
                    </div>
                    <input
                      type="range"
                      className="studio-slider"
                      min={-2}
                      max={2}
                      step={0.05}
                      value={activeMask.adjustments.exposure}
                      onChange={(e) => updateActiveMaskAdj({ exposure: Number(e.target.value) })}
                    />
                  </div>
                  <div className="slider-row">
                    <div className="slider-header">
                      <span>Mask Warmth</span>
                      <strong>{Math.round(activeMask.adjustments.temperature)}</strong>
                    </div>
                    <input
                      type="range"
                      className="studio-slider"
                      min={-100}
                      max={100}
                      step={1}
                      value={activeMask.adjustments.temperature}
                      onChange={(e) => updateActiveMaskAdj({ temperature: Number(e.target.value) })}
                    />
                  </div>
                  <div className="slider-row">
                    <div className="slider-header" onDoubleClick={() => updateActiveMaskAdj({ clarity: 0 })}>
                      <span>Mask Clarity</span>
                      <strong>{Math.round(activeMask.adjustments.clarity ?? 0)}</strong>
                    </div>
                    <input
                      type="range"
                      className="studio-slider"
                      min={-100}
                      max={100}
                      step={1}
                      value={activeMask.adjustments.clarity ?? 0}
                      onChange={(e) => updateActiveMaskAdj({ clarity: Number(e.target.value) })}
                    />
                  </div>
                  <div className="slider-row">
                    <div className="slider-header" onDoubleClick={() => updateActiveMaskAdj({ highlights: 0 })}>
                      <span>Mask Highlights</span>
                      <strong>{Math.round(activeMask.adjustments.highlights ?? 0)}</strong>
                    </div>
                    <input
                      type="range"
                      className="studio-slider"
                      min={-100}
                      max={100}
                      step={1}
                      value={activeMask.adjustments.highlights ?? 0}
                      onChange={(e) => updateActiveMaskAdj({ highlights: Number(e.target.value) })}
                    />
                  </div>
                  <div className="slider-row">
                    <div className="slider-header" onDoubleClick={() => updateActiveMaskAdj({ shadows: 0 })}>
                      <span>Mask Shadows</span>
                      <strong>{Math.round(activeMask.adjustments.shadows ?? 0)}</strong>
                    </div>
                    <input
                      type="range"
                      className="studio-slider"
                      min={-100}
                      max={100}
                      step={1}
                      value={activeMask.adjustments.shadows ?? 0}
                      onChange={(e) => updateActiveMaskAdj({ shadows: Number(e.target.value) })}
                    />
                  </div>
                </div>
              )}

              <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
                <Server size={11} style={{ verticalAlign: "middle" }} /> Hybrid PC Heavy AI Offload{" "}
                {pcHybrid.connected ? "(Connected)" : "(Offline)"}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
                <button className="btn" style={{ fontSize: 11, padding: "7px 4px" }} disabled={aiBusy || !pcHybrid.connected} onClick={() => void handlePcAiOffload("portrait_retouch", "Portrait Retouch")}>
                  Portrait AI
                </button>
                <button className="btn" style={{ fontSize: 11, padding: "7px 4px" }} disabled={aiBusy || !pcHybrid.connected} onClick={() => void handlePcAiOffload("ai_denoise", "AI Denoise")}>
                  AI Denoise
                </button>
                <button className="btn" style={{ fontSize: 11, padding: "7px 4px" }} disabled={aiBusy || !pcHybrid.connected} onClick={() => void handlePcAiOffload("relight", "3D Relight")}>
                  3D Relight
                </button>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {toolGroup === "color" && (
                <div style={{ display: "flex", gap: 5, overflowX: "auto", paddingBottom: 4 }}>
                  <button
                    className={`btn ${wbPickerMode ? "btn-primary" : ""}`}
                    style={{ padding: "4px 8px", fontSize: 11, flexShrink: 0 }}
                    onClick={() => setWbPickerMode((v) => !v)}
                    title="Tap a neutral point on the photo to set White Balance"
                  >
                    <Pipette size={12} /> WB Dropper
                  </button>
                  {WB_PRESETS.map((wb) => (
                    <button
                      key={wb.label}
                      className="btn"
                      style={{ padding: "4px 8px", fontSize: 10.5, flexShrink: 0 }}
                      onClick={() => {
                        updatePhotoRecipe(photo.id, (prev) => ({
                          ...prev,
                          basic: { ...prev.basic, temperature: wb.temp, tint: wb.tint },
                        }));
                        triggerLightHaptic();
                      }}
                    >
                      {wb.label}
                    </button>
                  ))}
                </div>
              )}
              {activeSliders.map((s) => {
                const rawVal = Number(photo.recipe.basic[s.key] ?? 0);
                return (
                  <div key={s.key} className="slider-row">
                    <div
                      className="slider-header"
                      onDoubleClick={() => {
                        handleBasicChange(s.key, 0);
                        triggerLightHaptic();
                      }}
                      title="Double-tap to reset to 0"
                    >
                      <span>{s.label}</span>
                      <strong>{s.key === "exposure" ? rawVal.toFixed(2) : Math.round(rawVal)}</strong>
                    </div>
                    <input
                      type="range"
                      className="studio-slider"
                      min={s.min}
                      max={s.max}
                      step={s.step}
                      value={rawVal}
                      onChange={(e) => handleBasicChange(s.key, Number(e.target.value))}
                      onDoubleClick={() => handleBasicChange(s.key, 0)}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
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
    </div>
  );
};
