import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Film,
  FolderOpen,
  Grid3X3,
  ImagePlus,
  Layers,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Move,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { studioApi } from "../api/client";
import { Filmstrip } from "../components/Filmstrip";
import { ResizeHandle } from "../components/ResizeHandle";
import { useLayoutStore } from "../stores/layoutStore";
import { useStudioStore } from "../stores/studioStore";
import { isNativeDesktop, pickNativeFolder } from "../utils/nativeBridge";

type PrintMode = "contact_sheet" | "frame" | "collage" | "carousel";
type FrameStyle =
  | "camera_exif"
  | "glass_blur"
  | "ambient_edge"
  | "polaroid"
  | "instax_wide"
  | "film_35mm"
  | "film_120"
  | "cinema_239"
  | "magazine_cover"
  | "gallery_mat"
  | "double_hairline"
  | "minimal_thin";
type CollageTemplate =
  | "four_cut_strip"
  | "three_cut_strip"
  | "two_up_v"
  | "two_up_h"
  | "triptych_h"
  | "editorial_trio"
  | "hero_top_2"
  | "hero_top_3"
  | "grid_2x2"
  | "grid_2x3"
  | "grid_3x3"
  | "editorial_overlap";
type CollageAspect = "4:5" | "9:16" | "1:1" | "16:9" | "4:6" | "6:4";
type CollageFitMode = "cover_top" | "cover_center" | "contain";
type CollageBgMode = "solid" | "glass_blur" | "ambient";

const COLLAGE_TEMPLATE_CARDS: Array<{
  id: CollageTemplate;
  label: string;
  tag: string;
  rects: Array<[number, number, number, number]>; // [x%, y%, w%, h%]
}> = [
  {
    id: "four_cut_strip",
    label: "4-Cut Strip",
    tag: "4 Photos",
    rects: [
      [14, 6, 72, 19],
      [14, 28, 72, 19],
      [14, 50, 72, 19],
      [14, 72, 72, 19],
    ],
  },
  {
    id: "three_cut_strip",
    label: "3-Cut Strip",
    tag: "3 Photos",
    rects: [
      [14, 8, 72, 25],
      [14, 37, 72, 25],
      [14, 66, 72, 25],
    ],
  },
  {
    id: "two_up_v",
    label: "2-Up Vertical",
    tag: "2 Photos",
    rects: [
      [8, 8, 84, 39],
      [8, 52, 84, 39],
    ],
  },
  {
    id: "two_up_h",
    label: "2-Up Side",
    tag: "2 Photos",
    rects: [
      [8, 12, 39, 76],
      [53, 12, 39, 76],
    ],
  },
  {
    id: "triptych_h",
    label: "3-Col Triptych",
    tag: "3 Photos",
    rects: [
      [6, 12, 26, 76],
      [37, 12, 26, 76],
      [68, 12, 26, 76],
    ],
  },
  {
    id: "editorial_trio",
    label: "Editorial Trio",
    tag: "1L + 2R",
    rects: [
      [6, 8, 50, 84],
      [60, 8, 34, 39],
      [60, 53, 34, 39],
    ],
  },
  {
    id: "hero_top_2",
    label: "Hero + 2 Bot",
    tag: "3 Photos",
    rects: [
      [6, 8, 88, 48],
      [6, 61, 41, 31],
      [53, 61, 41, 31],
    ],
  },
  {
    id: "hero_top_3",
    label: "Hero + 3 Bot",
    tag: "4 Photos",
    rects: [
      [6, 8, 88, 50],
      [6, 63, 26, 29],
      [37, 63, 26, 29],
      [68, 63, 26, 29],
    ],
  },
  {
    id: "grid_2x2",
    label: "Grid 2×2",
    tag: "4 Photos",
    rects: [
      [8, 8, 39, 39],
      [53, 8, 39, 39],
      [8, 53, 39, 39],
      [53, 53, 39, 39],
    ],
  },
  {
    id: "grid_2x3",
    label: "Grid 2×3",
    tag: "6 Photos",
    rects: [
      [8, 6, 39, 26],
      [53, 6, 39, 26],
      [8, 37, 39, 26],
      [53, 37, 39, 26],
      [8, 68, 39, 26],
      [53, 68, 39, 26],
    ],
  },
  {
    id: "grid_3x3",
    label: "Grid 3×3",
    tag: "9 Photos",
    rects: [
      [6, 6, 26, 26],
      [37, 6, 26, 26],
      [68, 6, 26, 26],
      [6, 37, 26, 26],
      [37, 37, 26, 26],
      [68, 37, 26, 26],
      [6, 68, 26, 26],
      [37, 68, 26, 26],
      [68, 68, 26, 26],
    ],
  },
  {
    id: "editorial_overlap",
    label: "Inset Overlap",
    tag: "3 Photos",
    rects: [
      [6, 8, 88, 84],
      [12, 14, 38, 32],
      [50, 54, 38, 32],
    ],
  },
];

const SELF_BG_FRAMES = new Set<FrameStyle>(["film_35mm", "film_120", "cinema_239", "glass_blur", "ambient_edge"]);

const FRAME_STYLE_CARDS: Array<{
  id: FrameStyle;
  label: string;
  tag: string;
  outerBg: string;
  innerStyle: React.CSSProperties;
}> = [
  {
    id: "camera_exif",
    label: "Camera EXIF",
    tag: "Leica / Fuji",
    outerBg: "#f3f4f6",
    innerStyle: { inset: "3px 3px 8px 3px", background: "#334155" },
  },
  {
    id: "glass_blur",
    label: "Glass Blur",
    tag: "Ambient",
    outerBg: "linear-gradient(135deg, #3b82f6 0%, #8b5cf6 50%, #0f172a 100%)",
    innerStyle: { inset: "4px 5px 8px 5px", background: "#1e293b", borderRadius: 2, boxShadow: "0 2px 5px rgba(0,0,0,0.6)" },
  },
  {
    id: "ambient_edge",
    label: "Ambient Color",
    tag: "Auto Mood",
    outerBg: "#5b6d7d",
    innerStyle: { inset: "4px 4px 8px 4px", background: "#cbd5e1" },
  },
  {
    id: "polaroid",
    label: "Polaroid",
    tag: "Instant",
    outerBg: "#ffffff",
    innerStyle: { inset: "3px 3px 10px 3px", background: "#475569" },
  },
  {
    id: "instax_wide",
    label: "Instax Wide",
    tag: "Fuji",
    outerBg: "#faf8f5",
    innerStyle: { inset: "3px 4px 9px 4px", background: "#475569", border: "1px solid #cbd5e1" },
  },
  {
    id: "film_35mm",
    label: "35mm Film",
    tag: "Sprockets",
    outerBg: "#111114",
    innerStyle: { inset: "6px 2px 6px 2px", background: "#475569", borderTop: "1px dashed #eab308", borderBottom: "1px dashed #eab308" },
  },
  {
    id: "film_120",
    label: "120 Medium",
    tag: "Portra 6×7",
    outerBg: "#111114",
    innerStyle: { inset: "5px 4px 5px 4px", background: "#475569", border: "1px solid #d97706" },
  },
  {
    id: "cinema_239",
    label: "Cinema 2.39",
    tag: "Letterbox",
    outerBg: "#0a0a0c",
    innerStyle: { inset: "7px 0 7px 0", background: "#475569" },
  },
  {
    id: "magazine_cover",
    label: "Editorial Mag",
    tag: "Swiss",
    outerBg: "#faf9f6",
    innerStyle: { inset: "7px 4px 6px 4px", background: "#475569", borderTop: "1px solid #94a3b8" },
  },
  {
    id: "gallery_mat",
    label: "Gallery Mat",
    tag: "Museum",
    outerBg: "#f5f3ee",
    innerStyle: { inset: "6px 6px 8px 6px", background: "#475569", border: "1px solid #d6d3d1" },
  },
  {
    id: "double_hairline",
    label: "Double Rule",
    tag: "Fine Art",
    outerBg: "#faf8f4",
    innerStyle: { inset: "6px 6px 8px 6px", background: "#475569", outline: "1px solid #94a3b8", outlineOffset: 2 },
  },
  {
    id: "minimal_thin",
    label: "Minimal Thin",
    tag: "Max Photo",
    outerBg: "#ffffff",
    innerStyle: { inset: "2px 2px 5px 2px", background: "#475569" },
  },
];

interface PrintPresetConfig {
  id: string;
  name: string;
  builtin?: boolean;
  mode: PrintMode;
  paperSize?: string;
  dpi?: number;
  rows?: number;
  cols?: number;
  marginPct?: number;
  gutterPct?: number;
  bgColor?: string;
  headerTitle?: string;
  showFilename?: boolean;
  showExif?: boolean;
  showPageNumber?: boolean;
  fitMode?: "contain" | "cover";
  contactFormat?: "pdf" | "jpeg";
  frameStyle?: FrameStyle;
  borderScale?: number;
  caption?: string;
  aspectTarget?: "original" | "4:5" | "1:1" | "9:16";
  frameFormat?: "jpeg" | "png";
  collageTemplate?: CollageTemplate;
  collageAspect?: CollageAspect;
  collageFormat?: "jpeg" | "png";
  collageFitMode?: CollageFitMode;
  collageBgMode?: CollageBgMode;
  collageHeader?: string;
  cellBorderPx?: number;
  collageSlotOffsets?: Record<string, { x: number; y: number; zoom: number }>;
  dropShadow?: boolean;
  cornerRadius?: number;
  fontScale?: number;
  accentColor?: string;
  exifLayout?: "split" | "center";
  showCamera?: boolean;
  showLens?: boolean;
  showExposure?: boolean;
  showDate?: boolean;
  customCamera?: string;
  customLens?: string;
  customDate?: string;
  slideCount?: number;
  slideAspect?: "4:5" | "1:1";
  carouselLayout?: "panoramic_split" | "multi_strip";
  paddingPct?: number;
  carouselFormat?: "jpeg" | "png";
}

const PRESETS_STORAGE_KEY = "amezi_print_social_presets_v2";

const BUILTIN_PRINT_PRESETS: PrintPresetConfig[] = [
  {
    id: "builtin_leica_exif",
    name: "Leica EXIF White",
    builtin: true,
    mode: "frame",
    frameStyle: "camera_exif",
    bgColor: "#ffffff",
    accentColor: "#e11d48",
    borderScale: 1.0,
    showExif: true,
    dropShadow: true,
    cornerRadius: 6,
    fontScale: 1.0,
    aspectTarget: "4:5",
    caption: "",
  },
  {
    id: "builtin_4cut_strip",
    name: "4-Cut Photo Strip",
    builtin: true,
    mode: "collage",
    collageTemplate: "four_cut_strip",
    collageAspect: "9:16",
    bgColor: "#141518",
    marginPct: 5.5,
    gutterPct: 2.5,
    cornerRadius: 12,
    dropShadow: false,
    fontScale: 1.0,
    caption: "AMEZI LUMINA STUDIO",
  },
  {
    id: "builtin_story_2up",
    name: "IG Story 2-Up",
    builtin: true,
    mode: "collage",
    collageTemplate: "two_up_v",
    collageAspect: "9:16",
    bgColor: "#f7f4ee",
    marginPct: 5.0,
    gutterPct: 2.5,
    cornerRadius: 14,
    dropShadow: true,
    fontScale: 1.0,
    caption: "AMEZI LUMINA STUDIO",
  },
  {
    id: "builtin_a4_proof",
    name: "A4 Client Proof PDF",
    builtin: true,
    mode: "contact_sheet",
    paperSize: "a4_portrait",
    dpi: 200,
    rows: 3,
    cols: 3,
    marginPct: 5.0,
    gutterPct: 2.5,
    bgColor: "#ffffff",
    showFilename: true,
    showExif: true,
    showPageNumber: true,
    fitMode: "contain",
    contactFormat: "pdf",
  },
];

const BG_SWATCHES = [
  { label: "Pure White", hex: "#ffffff" },
  { label: "Warm Cream", hex: "#f7f4ee" },
  { label: "Gallery Gray", hex: "#e5e7eb" },
  { label: "Film Slate", hex: "#20232a" },
  { label: "Matte Black", hex: "#121214" },
];

function loadSavedPresets(): PrintPresetConfig[] {
  try {
    const raw = window.localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const PrintSocialView: React.FC = () => {
  const { items, activeId, selectedIds, toggleSelectId } = useStudioStore();
  const { filmstripHeight, filmstripOpen, setFilmstripHeight, toggleFilmstrip } = useLayoutStore();

  const [printMode, setPrintMode] = useState<PrintMode>("frame");
  const [useAllPhotos, setUseAllPhotos] = useState(false);
  const [customOrder, setCustomOrder] = useState<string[]>([]);

  // Contact Sheet state
  const [paperSize, setPaperSize] = useState("a4_portrait");
  const [dpi, setDpi] = useState(200);
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [marginPct, setMarginPct] = useState(5.0);
  const [gutterPct, setGutterPct] = useState(2.5);
  const [bgColor, setBgColor] = useState("#ffffff");
  const [headerTitle, setHeaderTitle] = useState("AMEZI LUMINA STUDIO — CONTACT SHEET");
  const [showFilename, setShowFilename] = useState(true);
  const [showExif, setShowExif] = useState(true);
  const [showPageNumber, setShowPageNumber] = useState(true);
  const [fitMode, setFitMode] = useState<"contain" | "cover">("contain");
  const [contactFormat, setContactFormat] = useState<"pdf" | "jpeg">("pdf");

  // Frame & Camera EXIF state
  const [frameStyle, setFrameStyle] = useState<FrameStyle>("camera_exif");
  const [borderScale, setBorderScale] = useState(1.0);
  const [caption, setCaption] = useState("AMEZI LUMINA STUDIO");
  const [aspectTarget, setAspectTarget] = useState<"original" | "4:5" | "1:1" | "9:16">("original");
  const [frameFormat, setFrameFormat] = useState<"jpeg" | "png">("jpeg");

  // Social Collage & Story state
  const [collageTemplate, setCollageTemplate] = useState<CollageTemplate>("four_cut_strip");
  const [collageAspect, setCollageAspect] = useState<CollageAspect>("9:16");
  const [collageFormat, setCollageFormat] = useState<"jpeg" | "png">("jpeg");
  const [collageFitMode, setCollageFitMode] = useState<CollageFitMode>("cover_top");
  const [collageBgMode, setCollageBgMode] = useState<CollageBgMode>("solid");
  const [collageHeader, setCollageHeader] = useState("");
  const [cellBorderPx, setCellBorderPx] = useState(0);
  const [collageSlotOffsets, setCollageSlotOffsets] = useState<
    Record<string, { x: number; y: number; zoom: number }>
  >({});
  const [committedSlotOffsets, setCommittedSlotOffsets] = useState<
    Record<string, { x: number; y: number; zoom: number }>
  >({});
  const collageSlotOffsetsRef = useRef(collageSlotOffsets);
  collageSlotOffsetsRef.current = collageSlotOffsets;

  const [collageLayout, setCollageLayout] = useState<{
    canvasW: number;
    canvasH: number;
    radius: number;
    borderPx: number;
    slots: { index: number; x: number; y: number; w: number; h: number }[];
  } | null>(null);
  const [activeCollageSlot, setActiveCollageSlot] = useState(0);
  const [hoveredCollageSlot, setHoveredCollageSlot] = useState<number | null>(null);
  const [liveSlotIdx, setLiveSlotIdx] = useState<number | null>(null);
  const [isDraggingPan, setIsDraggingPan] = useState(false);
  const [previewRenderSize, setPreviewRenderSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [previewNatSize, setPreviewNatSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [slotNaturalDims, setSlotNaturalDims] = useState<Record<string, { w: number; h: number }>>({});
  const stageRef = useRef<HTMLDivElement | null>(null);
  const previewImgRef = useRef<HTMLImageElement | null>(null);
  const wheelCommitTimerRef = useRef<number | null>(null);
  const panDragRef = useRef<{
    active: boolean;
    slotIdx: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    slotW: number;
    slotH: number;
  }>({ active: false, slotIdx: 0, startX: 0, startY: 0, origX: 0, origY: 0, slotW: 240, slotH: 240 });

  const activeTemplateSlotCount = useMemo(
    () => COLLAGE_TEMPLATE_CARDS.find((c) => c.id === collageTemplate)?.rects.length ?? 4,
    [collageTemplate]
  );

  useEffect(() => {
    if (activeCollageSlot >= activeTemplateSlotCount) {
      setActiveCollageSlot(0);
    }
  }, [activeTemplateSlotCount, activeCollageSlot]);

  const getSlotOffset = (idx: number) => collageSlotOffsets[String(idx)] ?? { x: 0, y: 0, zoom: 1.0 };
  const activeSlotOffset = getSlotOffset(activeCollageSlot);
  const commitSlotOffsetsNow = (override?: Record<string, { x: number; y: number; zoom: number }>) => {
    const next = override ?? collageSlotOffsetsRef.current;
    setCommittedSlotOffsets(next);
  };
  const updateSlotOffset = (
    idx: number,
    patch: Partial<{ x: number; y: number; zoom: number }>,
    commitImmediately = false
  ) => {
    setCollageSlotOffsets((prev) => {
      const key = String(idx);
      const cur = prev[key] ?? { x: 0, y: 0, zoom: 1.0 };
      const nextVal = {
        x: Math.max(-1, Math.min(1, Number((patch.x ?? cur.x).toFixed(3)))),
        y: Math.max(-1, Math.min(1, Number((patch.y ?? cur.y).toFixed(3)))),
        zoom: Math.max(1, Math.min(2.5, Number((patch.zoom ?? cur.zoom).toFixed(3)))),
      };
      const nextMap = { ...prev, [key]: nextVal };
      collageSlotOffsetsRef.current = nextMap;
      if (commitImmediately) {
        setCommittedSlotOffsets(nextMap);
      }
      return nextMap;
    });
  };
  const resetActiveSlot = () => {
    setCollageSlotOffsets((prev) => {
      const next = { ...prev };
      delete next[String(activeCollageSlot)];
      collageSlotOffsetsRef.current = next;
      setCommittedSlotOffsets(next);
      return next;
    });
  };
  const resetAllSlots = () => {
    collageSlotOffsetsRef.current = {};
    setCollageSlotOffsets({});
    setCommittedSlotOffsets({});
  };
  const hasAnySlotOffset = Object.values(collageSlotOffsets).some(
    (o) => Math.abs(o.x) > 0.001 || Math.abs(o.y) > 0.001 || Math.abs(o.zoom - 1) > 0.001
  );

  // Shared Pro Styling state
  const [dropShadow, setDropShadow] = useState(true);
  const [cornerRadius, setCornerRadius] = useState(8);
  const [fontScale, setFontScale] = useState(1.0);
  const [accentColor, setAccentColor] = useState("#e11d48");
  const [exifLayout, setExifLayout] = useState<"split" | "center">("split");
  const [showCamera, setShowCamera] = useState(true);
  const [showLens, setShowLens] = useState(true);
  const [showExposure, setShowExposure] = useState(true);
  const [showDate, setShowDate] = useState(false);
  const [customCamera, setCustomCamera] = useState("");
  const [customLens, setCustomLens] = useState("");
  const [customDate, setCustomDate] = useState("");
  const [logoPath, setLogoPath] = useState<string | null>(null);
  const [logoName, setLogoName] = useState<string>("");
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  // IG Seamless Carousel state
  const [slideCount, setSlideCount] = useState(3);
  const [slideAspect, setSlideAspect] = useState<"4:5" | "1:1">("4:5");
  const [carouselLayout, setCarouselLayout] = useState<"panoramic_split" | "multi_strip">("panoramic_split");
  const [paddingPct, setPaddingPct] = useState(0);
  const [carouselFormat, setCarouselFormat] = useState<"jpeg" | "png">("jpeg");

  // Preview Navigation & Zoom
  const [previewPage, setPreviewPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [previewSlide, setPreviewSlide] = useState(0); // 0 = full strip
  const [totalSlides, setTotalSlides] = useState(3);
  const [zoomActual, setZoomActual] = useState(false);

  // Saved Custom Print Presets
  const [userPresets, setUserPresets] = useState<PrintPresetConfig[]>(() => loadSavedPresets());
  const [newPresetName, setNewPresetName] = useState("");

  // Output & Preview state
  const [outputName, setOutputName] = useState("AMEZI_Print");
  const [outputDir, setOutputDir] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewRev, setPreviewRev] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<{
    outputDir: string;
    files: string[];
    count: number;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const prevUrlRef = useRef<string | null>(null);

  const baseTargetIds = useMemo(() => {
    if (items.length === 0) return [];
    if (useAllPhotos) return items.map((it) => it.id);
    if (selectedIds.length > 0) return selectedIds;
    if (activeId) return [activeId];
    return [items[0].id];
  }, [items, activeId, selectedIds, useAllPhotos]);

  // Apply custom photo queue order while dropping removed items and appending newly selected ones
  const targetItemIds = useMemo(() => {
    if (customOrder.length === 0) return baseTargetIds;
    const baseSet = new Set(baseTargetIds);
    const kept = customOrder.filter((id) => baseSet.has(id));
    const keptSet = new Set(kept);
    const appended = baseTargetIds.filter((id) => !keptSet.has(id));
    return [...kept, ...appended];
  }, [baseTargetIds, customOrder]);

  const itemMap = useMemo(() => {
    const m = new Map<string, (typeof items)[number]>();
    for (const it of items) m.set(it.id, it);
    return m;
  }, [items]);

  const moveQueueItem = (idx: number, delta: -1 | 1) => {
    const next = [...targetItemIds];
    const swap = idx + delta;
    if (swap < 0 || swap >= next.length) return;
    [next[idx], next[swap]] = [next[swap], next[idx]];
    setCustomOrder(next);
  };

  useEffect(() => {
    setPreviewPage(1);
    setPreviewSlide(0);
  }, [printMode, rows, cols, slideCount]);

  // Preload developed slot images for zero-latency 60fps real-time pan/zoom in Collage mode
  useEffect(() => {
    if (printMode !== "collage" || targetItemIds.length === 0) return;
    let cancelled = false;
    const ids = targetItemIds.slice(0, 9);
    for (const id of ids) {
      const img = new Image();
      img.onload = () => {
        if (cancelled || !img.naturalWidth || !img.naturalHeight) return;
        setSlotNaturalDims((prev) => {
          const cur = prev[id];
          if (cur && cur.w === img.naturalWidth && cur.h === img.naturalHeight) return prev;
          return { ...prev, [id]: { w: img.naturalWidth, h: img.naturalHeight } };
        });
      };
      img.src = studioApi.exportPreviewUrl(id, 1024);
    }
    return () => {
      cancelled = true;
    };
  }, [printMode, targetItemIds]);

  // Track stage container size so the preview wrapper hugs the exact aspect-fitted photo bounds (no letterbox mismatch)
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const updateStage = () => {
      const w = Math.max(0, el.clientWidth - 48);
      const h = Math.max(0, el.clientHeight - 48);
      setStageSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    updateStage();
    const ro = new ResizeObserver(updateStage);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fittedPreviewBox = useMemo(() => {
    if (zoomActual || !previewNatSize.w || !previewNatSize.h || !stageSize.w || !stageSize.h) {
      return null;
    }
    const scale = Math.min(stageSize.w / previewNatSize.w, stageSize.h / previewNatSize.h);
    return {
      w: Math.max(1, Math.floor(previewNatSize.w * scale)),
      h: Math.max(1, Math.floor(previewNatSize.h * scale)),
    };
  }, [zoomActual, previewNatSize, stageSize]);

  useEffect(() => {
    if (fittedPreviewBox) {
      setPreviewRenderSize(fittedPreviewBox);
    }
  }, [fittedPreviewBox]);

  const requestPayload = useMemo(
    () => ({
      mode: printMode,
      itemIds: targetItemIds,
      outputDir: outputDir.trim() || null,
      outputName: outputName.trim() || "AMEZI_Print",
      previewPage,
      previewSlide,
      paperSize,
      dpi,
      rows,
      cols,
      marginPct,
      gutterPct,
      bgColor,
      headerTitle,
      showFilename,
      showExif,
      showPageNumber,
      fitMode,
      contactFormat,
      frameStyle,
      borderScale,
      caption,
      aspectTarget,
      frameFormat,
      collageTemplate,
      collageAspect,
      collageFormat,
      collageFitMode,
      collageBgMode,
      collageHeader,
      cellBorderPx,
      collageSlotOffsets: committedSlotOffsets,
      dropShadow,
      cornerRadius,
      fontScale,
      logoPath,
      accentColor,
      exifLayout,
      showCamera,
      showLens,
      showExposure,
      showDate,
      customCamera,
      customLens,
      customDate,
      slideCount,
      slideAspect,
      carouselLayout,
      paddingPct,
      carouselFormat,
    }),
    [
      printMode,
      targetItemIds,
      outputDir,
      outputName,
      previewPage,
      previewSlide,
      paperSize,
      dpi,
      rows,
      cols,
      marginPct,
      gutterPct,
      bgColor,
      headerTitle,
      showFilename,
      showExif,
      showPageNumber,
      fitMode,
      contactFormat,
      frameStyle,
      borderScale,
      caption,
      aspectTarget,
      frameFormat,
      collageTemplate,
      collageAspect,
      collageFormat,
      collageFitMode,
      collageBgMode,
      collageHeader,
      cellBorderPx,
      committedSlotOffsets,
      dropShadow,
      cornerRadius,
      fontScale,
      logoPath,
      accentColor,
      exifLayout,
      showCamera,
      showLens,
      showExposure,
      showDate,
      customCamera,
      customLens,
      customDate,
      slideCount,
      slideAspect,
      carouselLayout,
      paddingPct,
      carouselFormat,
    ]
  );

  useEffect(() => {
    if (targetItemIds.length === 0) {
      setPreviewUrl(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      setPreviewLoading(true);
      setPreviewError(null);
      studioApi
        .renderPrintPreview(requestPayload, ctrl.signal)
        .then(({ blob, totalPages: tp, totalSlides: ts, collageLayout: layout }) => {
          if (ctrl.signal.aborted) return;
          setTotalPages(tp);
          setTotalSlides(ts);
          setCollageLayout(layout);
          if (!panDragRef.current.active) setLiveSlotIdx(null);
          if (previewPage > tp) setPreviewPage(tp);
          const url = URL.createObjectURL(blob);
          if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current);
          prevUrlRef.current = url;
          setPreviewUrl(url);
        })
        .catch((err) => {
          if (ctrl.signal.aborted) return;
          setPreviewError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setPreviewLoading(false);
        });
    }, 200);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [requestPayload, previewRev, targetItemIds.length]);

  useEffect(() => {
    return () => {
      if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current);
    };
  }, []);

  const applyPreset = (p: PrintPresetConfig) => {
    setPrintMode(p.mode);
    if (p.paperSize !== undefined) setPaperSize(p.paperSize);
    if (p.dpi !== undefined) setDpi(p.dpi);
    if (p.rows !== undefined) setRows(p.rows);
    if (p.cols !== undefined) setCols(p.cols);
    if (p.marginPct !== undefined) setMarginPct(p.marginPct);
    if (p.gutterPct !== undefined) setGutterPct(p.gutterPct);
    if (p.bgColor !== undefined) setBgColor(p.bgColor);
    if (p.headerTitle !== undefined) setHeaderTitle(p.headerTitle);
    if (p.showFilename !== undefined) setShowFilename(p.showFilename);
    if (p.showExif !== undefined) setShowExif(p.showExif);
    if (p.showPageNumber !== undefined) setShowPageNumber(p.showPageNumber);
    if (p.fitMode !== undefined) setFitMode(p.fitMode);
    if (p.contactFormat !== undefined) setContactFormat(p.contactFormat);
    if (p.frameStyle !== undefined) setFrameStyle(p.frameStyle);
    if (p.borderScale !== undefined) setBorderScale(p.borderScale);
    if (p.caption !== undefined) setCaption(p.caption);
    if (p.aspectTarget !== undefined) setAspectTarget(p.aspectTarget);
    if (p.frameFormat !== undefined) setFrameFormat(p.frameFormat);
    if (p.collageTemplate !== undefined) setCollageTemplate(p.collageTemplate);
    if (p.collageAspect !== undefined) setCollageAspect(p.collageAspect);
    if (p.collageFormat !== undefined) setCollageFormat(p.collageFormat);
    if (p.collageFitMode !== undefined) setCollageFitMode(p.collageFitMode);
    if (p.collageBgMode !== undefined) setCollageBgMode(p.collageBgMode);
    if (p.collageHeader !== undefined) setCollageHeader(p.collageHeader);
    if (p.cellBorderPx !== undefined) setCellBorderPx(p.cellBorderPx);
    if (p.collageSlotOffsets !== undefined) {
      collageSlotOffsetsRef.current = p.collageSlotOffsets;
      setCollageSlotOffsets(p.collageSlotOffsets);
      setCommittedSlotOffsets(p.collageSlotOffsets);
    }
    if (p.dropShadow !== undefined) setDropShadow(p.dropShadow);
    if (p.cornerRadius !== undefined) setCornerRadius(p.cornerRadius);
    if (p.fontScale !== undefined) setFontScale(p.fontScale);
    if (p.accentColor !== undefined) setAccentColor(p.accentColor);
    if (p.exifLayout !== undefined) setExifLayout(p.exifLayout);
    if (p.showCamera !== undefined) setShowCamera(p.showCamera);
    if (p.showLens !== undefined) setShowLens(p.showLens);
    if (p.showExposure !== undefined) setShowExposure(p.showExposure);
    if (p.showDate !== undefined) setShowDate(p.showDate);
    if (p.customCamera !== undefined) setCustomCamera(p.customCamera);
    if (p.customLens !== undefined) setCustomLens(p.customLens);
    if (p.customDate !== undefined) setCustomDate(p.customDate);
    if (p.slideCount !== undefined) setSlideCount(p.slideCount);
    if (p.slideAspect !== undefined) setSlideAspect(p.slideAspect);
    if (p.carouselLayout !== undefined) setCarouselLayout(p.carouselLayout);
    if (p.paddingPct !== undefined) setPaddingPct(p.paddingPct);
    if (p.carouselFormat !== undefined) setCarouselFormat(p.carouselFormat);
  };

  const handleSavePreset = () => {
    const clean = newPresetName.trim();
    if (!clean) return;
    const preset: PrintPresetConfig = {
      id: `user_${Date.now()}`,
      name: clean,
      mode: printMode,
      paperSize,
      dpi,
      rows,
      cols,
      marginPct,
      gutterPct,
      bgColor,
      headerTitle,
      showFilename,
      showExif,
      showPageNumber,
      fitMode,
      contactFormat,
      frameStyle,
      borderScale,
      caption,
      aspectTarget,
      frameFormat,
      collageTemplate,
      collageAspect,
      collageFormat,
      collageFitMode,
      collageBgMode,
      collageHeader,
      cellBorderPx,
      collageSlotOffsets,
      dropShadow,
      cornerRadius,
      fontScale,
      accentColor,
      exifLayout,
      showCamera,
      showLens,
      showExposure,
      showDate,
      customCamera,
      customLens,
      customDate,
      slideCount,
      slideAspect,
      carouselLayout,
      paddingPct,
      carouselFormat,
    };
    const next = [...userPresets, preset];
    setUserPresets(next);
    try {
      window.localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    setNewPresetName("");
  };

  const handleDeletePreset = (id: string) => {
    const next = userPresets.filter((p) => p.id !== id);
    setUserPresets(next);
    try {
      window.localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleBrowseFolder = async () => {
    if (!isNativeDesktop()) return;
    const picked = await pickNativeFolder(outputDir || undefined, "Select Print & Social Output Folder");
    if (picked) setOutputDir(picked);
  };

  const handleUploadLogo = async (file: File | null) => {
    if (!file) return;
    try {
      const res = await studioApi.uploadWatermarkLogo(file);
      setLogoPath(res.path);
      setLogoName(res.filename || file.name);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExport = async () => {
    if (targetItemIds.length === 0 || exporting) return;
    setExporting(true);
    setExportError(null);
    setExportResult(null);
    try {
      const res = await studioApi.exportPrintStudio({
        ...requestPayload,
        collageSlotOffsets: collageSlotOffsetsRef.current,
      });
      setExportResult({ outputDir: res.outputDir, files: res.files, count: res.count });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, overflow: "hidden" }}>
      <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
        {/* Center WYSIWYG Stage */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, background: "#121316" }}>
          {/* Sub-Toolbar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 6,
              padding: "8px 14px",
              borderBottom: "1px solid var(--border)",
              background: "var(--bg-1)",
              flexWrap: "wrap",
            }}
          >
            <button
              className={`btn ${printMode === "frame" ? "btn-primary" : ""}`}
              style={{ fontSize: 11.5, padding: "5px 10px" }}
              onClick={() => setPrintMode("frame")}
            >
              <Film size={13} /> Frames &amp; EXIF
            </button>
            <button
              className={`btn ${printMode === "collage" ? "btn-primary" : ""}`}
              style={{ fontSize: 11.5, padding: "5px 10px" }}
              onClick={() => setPrintMode("collage")}
            >
              <LayoutGrid size={13} /> Collage &amp; Story
            </button>
            <button
              className={`btn ${printMode === "contact_sheet" ? "btn-primary" : ""}`}
              style={{ fontSize: 11.5, padding: "5px 10px" }}
              onClick={() => setPrintMode("contact_sheet")}
            >
              <Grid3X3 size={13} /> Contact Sheet
            </button>
            <button
              className={`btn ${printMode === "carousel" ? "btn-primary" : ""}`}
              style={{ fontSize: 11.5, padding: "5px 10px" }}
              onClick={() => setPrintMode("carousel")}
            >
              <Layers size={13} /> IG Carousel
            </button>

            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
              {/* Multi-Page Navigation (Contact Sheet) */}
              {printMode === "contact_sheet" && totalPages > 1 && (
                <div style={{ display: "flex", alignItems: "center", gap: 4, fontVariantNumeric: "tabular-nums" }}>
                  <button
                    className="btn"
                    style={{ padding: "3px 6px" }}
                    disabled={previewPage <= 1}
                    onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                    title="Previous Page"
                  >
                    <ChevronLeft size={12} />
                  </button>
                  <span style={{ fontSize: 11, color: "var(--text-1)" }}>
                    Page {previewPage}/{totalPages}
                  </span>
                  <button
                    className="btn"
                    style={{ padding: "3px 6px" }}
                    disabled={previewPage >= totalPages}
                    onClick={() => setPreviewPage((p) => Math.min(totalPages, p + 1))}
                    title="Next Page"
                  >
                    <ChevronRight size={12} />
                  </button>
                </div>
              )}

              {/* Slide-by-Slide Navigation (IG Carousel) */}
              {printMode === "carousel" && (
                <div style={{ display: "flex", alignItems: "center", gap: 4, fontVariantNumeric: "tabular-nums" }}>
                  <button
                    className={`btn ${previewSlide === 0 ? "btn-primary" : ""}`}
                    style={{ fontSize: 10.5, padding: "3px 7px" }}
                    onClick={() => setPreviewSlide(0)}
                  >
                    All Slides
                  </button>
                  <button
                    className="btn"
                    style={{ padding: "3px 6px" }}
                    onClick={() => setPreviewSlide((s) => (s <= 1 ? totalSlides : s - 1))}
                    title="Previous Slide"
                  >
                    <ChevronLeft size={12} />
                  </button>
                  <span style={{ fontSize: 11, color: "var(--text-1)" }}>
                    {previewSlide === 0 ? `Strip (${totalSlides})` : `Slide ${previewSlide}/${totalSlides}`}
                  </span>
                  <button
                    className="btn"
                    style={{ padding: "3px 6px" }}
                    onClick={() => setPreviewSlide((s) => (s >= totalSlides ? 1 : s + 1))}
                    title="Next Slide"
                  >
                    <ChevronRight size={12} />
                  </button>
                </div>
              )}

              <button
                className={`btn ${!useAllPhotos ? "btn-primary" : ""}`}
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => setUseAllPhotos(false)}
                title="Use currently selected filmstrip photos"
              >
                Selected ({selectedIds.length || (activeId ? 1 : 0)})
              </button>
              <button
                className={`btn ${useAllPhotos ? "btn-primary" : ""}`}
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => setUseAllPhotos(true)}
                title="Include all photos in the active catalog"
              >
                All ({items.length})
              </button>
              <button
                className="btn"
                style={{ fontSize: 11, padding: "4px 7px" }}
                onClick={() => setZoomActual((z) => !z)}
                title={zoomActual ? "Fit preview to stage" : "Inspect preview at 100%"}
              >
                {zoomActual ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
              </button>
              <button
                className="btn"
                style={{ fontSize: 11, padding: "4px 7px" }}
                onClick={() => setPreviewRev((r) => r + 1)}
                title="Force refresh live preview"
              >
                <RefreshCw size={12} />
              </button>
            </div>
          </div>

          {/* Live Preview Canvas */}
          <div
            ref={stageRef}
            style={{
              flex: 1,
              position: "relative",
              display: "flex",
              alignItems: zoomActual ? "flex-start" : "center",
              justifyContent: zoomActual ? "flex-start" : "center",
              padding: 24,
              overflow: "auto",
            }}
          >
            {items.length === 0 ? (
              <div style={{ color: "var(--text-2)", fontSize: 13 }}>
                Import photos into your catalog first to preview Frames, Collages, Contact Sheets, or Carousels.
              </div>
            ) : previewError ? (
              <div style={{ color: "#f87171", fontSize: 12.5, maxWidth: 460, textAlign: "center" }}>
                Preview error: {previewError}
              </div>
            ) : previewUrl ? (
              <div
                style={{
                  position: "relative",
                  display: "block",
                  width: fittedPreviewBox ? fittedPreviewBox.w : undefined,
                  height: fittedPreviewBox ? fittedPreviewBox.h : undefined,
                  maxWidth: zoomActual ? "none" : "100%",
                  maxHeight: zoomActual ? "none" : "100%",
                  flexShrink: 0,
                  lineHeight: 0,
                }}
              >
                <img
                  ref={previewImgRef}
                  src={previewUrl}
                  alt="Print & Social Live Preview"
                  draggable={false}
                  onLoad={(e) => {
                    const nw = e.currentTarget.naturalWidth;
                    const nh = e.currentTarget.naturalHeight;
                    if (nw > 0 && nh > 0) {
                      setPreviewNatSize((prev) => (prev.w === nw && prev.h === nh ? prev : { w: nw, h: nh }));
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (rect.width > 0 && rect.height > 0) {
                      setPreviewRenderSize({ w: rect.width, h: rect.height });
                    }
                  }}
                  style={{
                    display: "block",
                    width: fittedPreviewBox ? "100%" : "auto",
                    height: fittedPreviewBox ? "100%" : "auto",
                    maxWidth: zoomActual ? "none" : "100%",
                    maxHeight: zoomActual ? "none" : "100%",
                    borderRadius: 4,
                    boxShadow: "0 18px 50px rgba(0, 0, 0, 0.55)",
                    opacity: previewLoading && liveSlotIdx === null ? 0.78 : 1,
                    transition: "opacity 120ms ease",
                    userSelect: "none",
                  }}
                />

                {/* 60fps Real-Time Interactive Slot Overlay (Collage & Story Mode) */}
                {printMode === "collage" &&
                  !zoomActual &&
                  collageLayout &&
                  previewRenderSize.w > 0 &&
                  previewRenderSize.h > 0 && (
                    <div
                      style={{
                        position: "absolute",
                        inset: 0,
                        pointerEvents: "none",
                      }}
                    >
                      {collageLayout.slots.map((slot) => {
                        const isActive = activeCollageSlot === slot.index;
                        const isHovered = hoveredCollageSlot === slot.index;
                        const liveOff = getSlotOffset(slot.index);
                        const commOff = committedSlotOffsets[String(slot.index)] ?? { x: 0, y: 0, zoom: 1.0 };
                        const hasPendingDiff =
                          Math.abs(liveOff.x - commOff.x) > 0.001 ||
                          Math.abs(liveOff.y - commOff.y) > 0.001 ||
                          Math.abs(liveOff.zoom - commOff.zoom) > 0.001;
                        const showLiveLayer = liveSlotIdx === slot.index || hasPendingDiff;

                        const swPx = (slot.w / collageLayout.canvasW) * previewRenderSize.w;
                        const shPx = (slot.h / collageLayout.canvasH) * previewRenderSize.h;
                        const radPx = (collageLayout.radius / collageLayout.canvasW) * previewRenderSize.w;

                        const slotItemId =
                          targetItemIds.length > 0
                            ? targetItemIds[slot.index % targetItemIds.length]
                            : null;
                        const nat = slotItemId ? slotNaturalDims[slotItemId] : undefined;

                        let liveImgStyle: React.CSSProperties | null = null;
                        if (showLiveLayer && slotItemId && nat && nat.w > 0 && nat.h > 0) {
                          const baseScale =
                            collageFitMode === "contain"
                              ? Math.min(swPx / nat.w, shPx / nat.h)
                              : Math.max(swPx / nat.w, shPx / nat.h);
                          const effScale = baseScale * liveOff.zoom;
                          const renW = nat.w * effScale;
                          const renH = nat.h * effScale;
                          const baseCy = collageFitMode === "cover_top" ? 0.22 : 0.5;
                          const cx = Math.max(0, Math.min(1, 0.5 - liveOff.x * 0.5));
                          const cy = Math.max(0, Math.min(1, baseCy - liveOff.y * 0.5));
                          const imgLeft = renW <= swPx ? (swPx - renW) / 2 : -(renW - swPx) * cx;
                          const imgTop = renH <= shPx ? (shPx - renH) / 2 : -(renH - shPx) * cy;
                          liveImgStyle = {
                            position: "absolute",
                            left: imgLeft,
                            top: imgTop,
                            width: renW,
                            height: renH,
                            maxWidth: "none",
                            maxHeight: "none",
                            pointerEvents: "none",
                            userSelect: "none",
                          };
                        }

                        return (
                          <div
                            key={slot.index}
                            onMouseEnter={() => setHoveredCollageSlot(slot.index)}
                            onMouseLeave={() =>
                              setHoveredCollageSlot((cur) => (cur === slot.index ? null : cur))
                            }
                            onPointerDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              setActiveCollageSlot(slot.index);
                              setLiveSlotIdx(slot.index);
                              const cur = getSlotOffset(slot.index);
                              panDragRef.current = {
                                active: true,
                                slotIdx: slot.index,
                                startX: e.clientX,
                                startY: e.clientY,
                                origX: cur.x,
                                origY: cur.y,
                                slotW: Math.max(60, swPx),
                                slotH: Math.max(60, shPx),
                              };
                              setIsDraggingPan(true);
                              try {
                                e.currentTarget.setPointerCapture(e.pointerId);
                              } catch {
                                // ignore
                              }
                            }}
                            onPointerMove={(e) => {
                              if (!panDragRef.current.active || panDragRef.current.slotIdx !== slot.index) return;
                              e.stopPropagation();
                              const dx = e.clientX - panDragRef.current.startX;
                              const dy = e.clientY - panDragRef.current.startY;
                              const nx = panDragRef.current.origX + dx / (panDragRef.current.slotW * 0.65);
                              const ny = panDragRef.current.origY + dy / (panDragRef.current.slotH * 0.65);
                              updateSlotOffset(slot.index, { x: nx, y: ny }, false);
                            }}
                            onPointerUp={(e) => {
                              if (!panDragRef.current.active || panDragRef.current.slotIdx !== slot.index) return;
                              e.stopPropagation();
                              panDragRef.current.active = false;
                              setIsDraggingPan(false);
                              commitSlotOffsetsNow();
                              try {
                                e.currentTarget.releasePointerCapture(e.pointerId);
                              } catch {
                                // ignore
                              }
                            }}
                            onPointerCancel={() => {
                              if (panDragRef.current.slotIdx !== slot.index) return;
                              panDragRef.current.active = false;
                              setIsDraggingPan(false);
                              commitSlotOffsetsNow();
                            }}
                            onWheel={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setActiveCollageSlot(slot.index);
                              setLiveSlotIdx(slot.index);
                              const cur = getSlotOffset(slot.index);
                              const delta = e.deltaY < 0 ? 0.08 : -0.08;
                              updateSlotOffset(slot.index, { zoom: cur.zoom + delta }, false);
                              if (wheelCommitTimerRef.current) {
                                window.clearTimeout(wheelCommitTimerRef.current);
                              }
                              wheelCommitTimerRef.current = window.setTimeout(() => {
                                commitSlotOffsetsNow();
                              }, 180);
                            }}
                            style={{
                              position: "absolute",
                              left: `${(slot.x / collageLayout.canvasW) * 100}%`,
                              top: `${(slot.y / collageLayout.canvasH) * 100}%`,
                              width: `${(slot.w / collageLayout.canvasW) * 100}%`,
                              height: `${(slot.h / collageLayout.canvasH) * 100}%`,
                              borderRadius: radPx,
                              overflow: "hidden",
                              pointerEvents: "auto",
                              zIndex: slot.index + 1,
                              cursor: isDraggingPan && isActive ? "grabbing" : "grab",
                              touchAction: "none",
                              background:
                                showLiveLayer && collageFitMode === "contain"
                                  ? collageBgMode === "solid"
                                    ? bgColor
                                    : "#141518"
                                  : "transparent",
                              boxShadow: isActive
                                ? "inset 0 0 0 2px rgba(56, 189, 248, 0.92)"
                                : isHovered
                                ? "inset 0 0 0 1.5px rgba(255, 255, 255, 0.65)"
                                : "none",
                            }}
                          >
                            {liveImgStyle && slotItemId && (
                              <img
                                src={studioApi.exportPreviewUrl(slotItemId, 1024)}
                                alt=""
                                draggable={false}
                                style={liveImgStyle}
                              />
                            )}
                            {(isActive || isHovered) && (
                              <div
                                style={{
                                  position: "absolute",
                                  top: 5,
                                  left: 5,
                                  padding: "2px 6px",
                                  borderRadius: 999,
                                  background: isActive
                                    ? "rgba(14, 165, 233, 0.92)"
                                    : "rgba(18, 20, 24, 0.78)",
                                  color: "#ffffff",
                                  fontSize: 10,
                                  fontWeight: 700,
                                  lineHeight: 1.3,
                                  pointerEvents: "none",
                                  fontVariantNumeric: "tabular-nums",
                                }}
                              >
                                #{slot.index + 1}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
              </div>
            ) : (
              <div style={{ color: "var(--text-2)", fontSize: 12.5 }}>Rendering WYSIWYG preview...</div>
            )}

            {printMode === "collage" && previewUrl && !zoomActual && (
              <div
                style={{
                  position: "absolute",
                  bottom: 14,
                  left: 14,
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: "rgba(22, 23, 26, 0.86)",
                  border: "1px solid var(--border)",
                  color: "var(--text-1)",
                  fontSize: 11,
                  pointerEvents: "none",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                <Move size={11} color="var(--accent)" />
                <span>
                  Drag slot to pan · Scroll to zoom · <strong>Slot #{activeCollageSlot + 1}</strong> (X{" "}
                  {Math.round(activeSlotOffset.x * 100)}% · Y {Math.round(activeSlotOffset.y * 100)}% ·{" "}
                  {activeSlotOffset.zoom.toFixed(2)}×)
                </span>
              </div>
            )}

            {previewLoading && (
              <div
                style={{
                  position: "absolute",
                  top: 14,
                  right: 14,
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: "rgba(22, 23, 26, 0.88)",
                  border: "1px solid rgba(56, 189, 248, 0.35)",
                  color: "var(--accent)",
                  fontSize: 11,
                  fontWeight: 600,
                }}
              >
                Updating Preview...
              </div>
            )}
          </div>
        </div>

        {/* Right Controls Sidebar */}
        <aside className="sidebar-right" style={{ width: 340, display: "flex", flexDirection: "column" }}>
          <div style={{ flex: 1, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 12 }}>
            {/* Quick Templates & Saved Presets */}
            <div style={{ display: "flex", flexDirection: "column", gap: 6, borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase", display: "flex", alignItems: "center", gap: 5 }}>
                <Sparkles size={11} color="var(--accent)" /> Quick Templates &amp; Presets
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 5 }}>
                {BUILTIN_PRINT_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    className="btn"
                    style={{ fontSize: 10.5, padding: "5px 7px", justifyContent: "flex-start" }}
                    onClick={() => applyPreset(p)}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              {userPresets.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 2 }}>
                  {userPresets.map((p) => (
                    <div key={p.id} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                      <button
                        className="btn"
                        style={{ flex: 1, fontSize: 10.5, padding: "4px 8px", justifyContent: "flex-start" }}
                        onClick={() => applyPreset(p)}
                      >
                        {p.name}
                      </button>
                      <button
                        className="btn"
                        style={{ padding: "4px 6px", color: "#f87171" }}
                        onClick={() => handleDeletePreset(p.id)}
                        title="Delete saved preset"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div style={{ display: "flex", gap: 5, marginTop: 2 }}>
                <input
                  className="input"
                  style={{ flex: 1, fontSize: 11, padding: "4px 7px" }}
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="Save current layout as preset..."
                />
                <button
                  className="btn"
                  style={{ padding: "4px 8px", fontSize: 11 }}
                  disabled={!newPresetName.trim()}
                  onClick={handleSavePreset}
                  title="Save Print Preset"
                >
                  <Save size={12} />
                </button>
              </div>
            </div>

            {/* MODE 1: FRAMES & CAMERA EXIF */}
            {printMode === "frame" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)", textTransform: "uppercase" }}>
                  Frames &amp; Camera EXIF Studio
                </div>

                <div>
                  <div style={{ fontSize: 11.5, marginBottom: 5 }}>Frame Style ({FRAME_STYLE_CARDS.length} Styles)</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                    {FRAME_STYLE_CARDS.map((card) => {
                      const active = frameStyle === card.id;
                      return (
                        <button
                          key={card.id}
                          type="button"
                          onClick={() => setFrameStyle(card.id)}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 7,
                            padding: "5px 7px",
                            borderRadius: 6,
                            background: active ? "rgba(56, 189, 248, 0.14)" : "var(--bg-0)",
                            border: active ? "1px solid var(--accent)" : "1px solid var(--border)",
                            color: "var(--text-0)",
                            cursor: "pointer",
                            textAlign: "left",
                          }}
                        >
                          <span
                            style={{
                              position: "relative",
                              width: 24,
                              height: 28,
                              borderRadius: 2,
                              background: card.outerBg,
                              border: "1px solid rgba(255,255,255,0.16)",
                              flexShrink: 0,
                              overflow: "hidden",
                            }}
                          >
                            <span style={{ position: "absolute", ...card.innerStyle }} />
                          </span>
                          <span style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
                            <span style={{ fontSize: 11, fontWeight: 600, lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {card.label}
                            </span>
                            <span style={{ fontSize: 9.5, color: "var(--text-2)" }}>{card.tag}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  Social Aspect Pad
                  <select className="select" value={aspectTarget} onChange={(e) => setAspectTarget(e.target.value as typeof aspectTarget)}>
                    <option value="original">Original Photo Aspect</option>
                    <option value="4:5">Instagram Portrait (4:5)</option>
                    <option value="1:1">Instagram Square (1:1)</option>
                    <option value="9:16">Instagram Story / Reels (9:16)</option>
                  </select>
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                  Border Thickness ({Math.round(borderScale * 100)}%)
                  <input
                    type="range"
                    min={0.5}
                    max={1.6}
                    step={0.05}
                    value={borderScale}
                    onChange={(e) => setBorderScale(Number(e.target.value))}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  Caption / Subtitle
                  <input
                    className="input"
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                    placeholder="Optional caption or camera label..."
                  />
                </label>

                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, cursor: "pointer" }}>
                  <input type="checkbox" checked={showExif} onChange={(e) => setShowExif(e.target.checked)} />
                  Stamp Camera &amp; Exposure EXIF (Lens · mm · f/ · Shutter · ISO)
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  Output Format
                  <select className="select" value={frameFormat} onChange={(e) => setFrameFormat(e.target.value as "jpeg" | "png")}>
                    <option value="jpeg">High-Res JPEG (Q94)</option>
                    <option value="png">Lossless PNG</option>
                  </select>
                </label>
              </div>
            )}

            {/* MODE 2: SOCIAL COLLAGE & STORY STUDIO */}
            {printMode === "collage" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)", textTransform: "uppercase" }}>
                  Social Collage &amp; Story Studio
                </div>

                <div>
                  <div style={{ fontSize: 11.5, marginBottom: 5 }}>
                    Collage Template ({COLLAGE_TEMPLATE_CARDS.length} Layouts)
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                    {COLLAGE_TEMPLATE_CARDS.map((card) => {
                      const active = collageTemplate === card.id;
                      return (
                        <button
                          key={card.id}
                          type="button"
                          onClick={() => setCollageTemplate(card.id)}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 7,
                            padding: "5px 7px",
                            borderRadius: 6,
                            background: active ? "rgba(56, 189, 248, 0.14)" : "var(--bg-0)",
                            border: active ? "1px solid var(--accent)" : "1px solid var(--border)",
                            color: "var(--text-0)",
                            cursor: "pointer",
                            textAlign: "left",
                          }}
                        >
                          <span
                            style={{
                              position: "relative",
                              width: 24,
                              height: 28,
                              borderRadius: 2,
                              background: "#1c1f26",
                              border: "1px solid rgba(255,255,255,0.16)",
                              flexShrink: 0,
                              overflow: "hidden",
                            }}
                          >
                            {card.rects.map(([rx, ry, rw, rh], ri) => (
                              <span
                                key={ri}
                                style={{
                                  position: "absolute",
                                  left: `${rx}%`,
                                  top: `${ry}%`,
                                  width: `${rw}%`,
                                  height: `${rh}%`,
                                  background:
                                    card.id === "editorial_overlap" && ri === 0
                                      ? "rgba(148, 163, 184, 0.35)"
                                      : active
                                      ? "#38bdf8"
                                      : "#94a3b8",
                                  borderRadius: 1,
                                  border:
                                    card.id === "editorial_overlap" && ri > 0
                                      ? "1px solid #ffffff"
                                      : undefined,
                                }}
                              />
                            ))}
                          </span>
                          <span style={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
                            <span style={{ fontSize: 11, fontWeight: 600, lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {card.label}
                            </span>
                            <span style={{ fontSize: 9.5, color: "var(--text-2)" }}>{card.tag}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                    Canvas Ratio
                    <select
                      className="select"
                      value={collageAspect}
                      onChange={(e) => setCollageAspect(e.target.value as CollageAspect)}
                    >
                      <option value="9:16">9:16 IG Story / Reels</option>
                      <option value="4:5">4:5 IG Portrait Feed</option>
                      <option value="1:1">1:1 Square Feed</option>
                      <option value="16:9">16:9 Widescreen</option>
                      <option value="4:6">4:6 (4×6&quot; Print Strip)</option>
                      <option value="6:4">6:4 (6×4&quot; Postcard)</option>
                    </select>
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                    Photo Framing
                    <select
                      className="select"
                      value={collageFitMode}
                      onChange={(e) => setCollageFitMode(e.target.value as CollageFitMode)}
                    >
                      <option value="cover_top">Fill · Top-Safe (Faces)</option>
                      <option value="cover_center">Fill · Center Crop</option>
                      <option value="contain">Fit Whole Photo</option>
                    </select>
                  </label>
                </div>

                {/* Per-Slot Photo Position (Pan X/Y) & Zoom */}
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 7,
                    padding: "8px 9px",
                    borderRadius: 7,
                    background: "var(--bg-0)",
                    border: "1px solid var(--border)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <span
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        fontSize: 11,
                        fontWeight: 700,
                        color: "var(--text-1)",
                      }}
                    >
                      <Move size={11} color="var(--accent)" /> Slot Position &amp; Zoom
                    </span>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button
                        type="button"
                        className="btn"
                        style={{ fontSize: 10, padding: "2px 6px" }}
                        onClick={resetActiveSlot}
                        disabled={
                          Math.abs(activeSlotOffset.x) < 0.001 &&
                          Math.abs(activeSlotOffset.y) < 0.001 &&
                          Math.abs(activeSlotOffset.zoom - 1) < 0.001
                        }
                        title="Reset active slot position & zoom"
                      >
                        <RotateCcw size={9} /> Slot #{activeCollageSlot + 1}
                      </button>
                      {hasAnySlotOffset && (
                        <button
                          type="button"
                          className="btn"
                          style={{ fontSize: 10, padding: "2px 6px" }}
                          onClick={resetAllSlots}
                          title="Reset all slots"
                        >
                          All
                        </button>
                      )}
                    </div>
                  </div>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                    {Array.from({ length: activeTemplateSlotCount }, (_, idx) => {
                      const active = activeCollageSlot === idx;
                      const off = getSlotOffset(idx);
                      const modified =
                        Math.abs(off.x) > 0.001 || Math.abs(off.y) > 0.001 || Math.abs(off.zoom - 1) > 0.001;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setActiveCollageSlot(idx)}
                          style={{
                            position: "relative",
                            minWidth: 32,
                            padding: "3px 7px",
                            borderRadius: 5,
                            fontSize: 11,
                            fontWeight: active ? 700 : 500,
                            fontVariantNumeric: "tabular-nums",
                            cursor: "pointer",
                            background: active ? "rgba(56, 189, 248, 0.18)" : "var(--bg-1)",
                            border: active ? "1px solid var(--accent)" : "1px solid var(--border)",
                            color: active ? "var(--accent)" : "var(--text-1)",
                          }}
                        >
                          #{idx + 1}
                          {modified && (
                            <span
                              style={{
                                position: "absolute",
                                top: 2,
                                right: 2,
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

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>Pan X ({Math.round(activeSlotOffset.x * 100)}%)</span>
                      <input
                        type="range"
                        min={-1}
                        max={1}
                        step={0.01}
                        value={activeSlotOffset.x}
                        onPointerDown={() => setLiveSlotIdx(activeCollageSlot)}
                        onChange={(e) => {
                          setLiveSlotIdx(activeCollageSlot);
                          updateSlotOffset(activeCollageSlot, { x: Number(e.target.value) }, false);
                        }}
                        onPointerUp={() => commitSlotOffsetsNow()}
                        onKeyUp={() => commitSlotOffsetsNow()}
                        onDoubleClick={() => updateSlotOffset(activeCollageSlot, { x: 0 }, true)}
                        title="Double-click to center X"
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                      <span>Pan Y ({Math.round(activeSlotOffset.y * 100)}%)</span>
                      <input
                        type="range"
                        min={-1}
                        max={1}
                        step={0.01}
                        value={activeSlotOffset.y}
                        onPointerDown={() => setLiveSlotIdx(activeCollageSlot)}
                        onChange={(e) => {
                          setLiveSlotIdx(activeCollageSlot);
                          updateSlotOffset(activeCollageSlot, { y: Number(e.target.value) }, false);
                        }}
                        onPointerUp={() => commitSlotOffsetsNow()}
                        onKeyUp={() => commitSlotOffsetsNow()}
                        onDoubleClick={() => updateSlotOffset(activeCollageSlot, { y: 0 }, true)}
                        title="Double-click to center Y"
                      />
                    </label>
                  </div>

                  <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                    <span>Zoom ({activeSlotOffset.zoom.toFixed(2)}×)</span>
                    <input
                      type="range"
                      min={1}
                      max={2.5}
                      step={0.02}
                      value={activeSlotOffset.zoom}
                      onPointerDown={() => setLiveSlotIdx(activeCollageSlot)}
                      onChange={(e) => {
                        setLiveSlotIdx(activeCollageSlot);
                        updateSlotOffset(activeCollageSlot, { zoom: Number(e.target.value) }, false);
                      }}
                      onPointerUp={() => commitSlotOffsetsNow()}
                      onKeyUp={() => commitSlotOffsetsNow()}
                      onDoubleClick={() => updateSlotOffset(activeCollageSlot, { zoom: 1.0 }, true)}
                      title="Double-click to reset Zoom to 1.00×"
                    />
                  </label>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                    Background Mode
                    <select
                      className="select"
                      value={collageBgMode}
                      onChange={(e) => setCollageBgMode(e.target.value as CollageBgMode)}
                    >
                      <option value="solid">Solid Color</option>
                      <option value="glass_blur">Glass Blur (Hero Photo)</option>
                      <option value="ambient">Ambient Auto Color</option>
                    </select>
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                    Cell Border ({cellBorderPx}px)
                    <input
                      type="range"
                      min={0}
                      max={8}
                      step={1}
                      value={cellBorderPx}
                      onChange={(e) => setCellBorderPx(Number(e.target.value))}
                    />
                  </label>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                    Margin ({marginPct.toFixed(1)}%)
                    <input
                      type="range"
                      min={1}
                      max={14}
                      step={0.5}
                      value={marginPct}
                      onChange={(e) => setMarginPct(Number(e.target.value))}
                    />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                    Gutter ({gutterPct.toFixed(1)}%)
                    <input
                      type="range"
                      min={0}
                      max={8}
                      step={0.5}
                      value={gutterPct}
                      onChange={(e) => setGutterPct(Number(e.target.value))}
                    />
                  </label>
                </div>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  Top Header Title (optional)
                  <input
                    className="input"
                    value={collageHeader}
                    onChange={(e) => setCollageHeader(e.target.value)}
                    placeholder="e.g. COSPLAY FEST 2026"
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  Footer Caption
                  <input
                    className="input"
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                    placeholder="AMEZI LUMINA STUDIO"
                  />
                </label>

                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, cursor: "pointer" }}>
                  <input type="checkbox" checked={showExif} onChange={(e) => setShowExif(e.target.checked)} />
                  Show EXIF Info under Collage footer
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  Output Format
                  <select
                    className="select"
                    value={collageFormat}
                    onChange={(e) => setCollageFormat(e.target.value as "jpeg" | "png")}
                  >
                    <option value="jpeg">High-Res JPEG (Q95)</option>
                    <option value="png">Lossless PNG</option>
                  </select>
                </label>
              </div>
            )}

            {/* MODE 3: CONTACT SHEET */}
            {printMode === "contact_sheet" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)", textTransform: "uppercase" }}>
                  Contact Sheet Settings
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                    Paper Size
                    <select className="select" value={paperSize} onChange={(e) => setPaperSize(e.target.value)}>
                      <option value="a4_portrait">A4 Portrait</option>
                      <option value="a4_landscape">A4 Landscape</option>
                      <option value="letter_portrait">US Letter Portrait</option>
                      <option value="letter_landscape">US Letter Landscape</option>
                      <option value="square">Square 10×10&quot;</option>
                    </select>
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                    Print DPI
                    <select className="select" value={dpi} onChange={(e) => setDpi(Number(e.target.value))}>
                      <option value={150}>150 DPI (Fast Proof)</option>
                      <option value={200}>200 DPI (Standard)</option>
                      <option value={300}>300 DPI (Pro Print)</option>
                    </select>
                  </label>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                    Rows ({rows})
                    <input type="range" min={1} max={8} value={rows} onChange={(e) => setRows(Number(e.target.value))} />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                    Columns ({cols})
                    <input type="range" min={1} max={6} value={cols} onChange={(e) => setCols(Number(e.target.value))} />
                  </label>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                    Margin ({marginPct.toFixed(1)}%)
                    <input
                      type="range"
                      min={1}
                      max={15}
                      step={0.5}
                      value={marginPct}
                      onChange={(e) => setMarginPct(Number(e.target.value))}
                    />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                    Gutter ({gutterPct.toFixed(1)}%)
                    <input
                      type="range"
                      min={0}
                      max={8}
                      step={0.5}
                      value={gutterPct}
                      onChange={(e) => setGutterPct(Number(e.target.value))}
                    />
                  </label>
                </div>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  Header Title
                  <input className="input" value={headerTitle} onChange={(e) => setHeaderTitle(e.target.value)} />
                </label>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                    Image Fit
                    <select className="select" value={fitMode} onChange={(e) => setFitMode(e.target.value as "contain" | "cover")}>
                      <option value="contain">Fit Whole Photo</option>
                      <option value="cover">Fill Cell (Crop)</option>
                    </select>
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                    Output Format
                    <select className="select" value={contactFormat} onChange={(e) => setContactFormat(e.target.value as "pdf" | "jpeg")}>
                      <option value="pdf">Multi-Page PDF</option>
                      <option value="jpeg">JPEG Pages</option>
                    </select>
                  </label>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 5, fontSize: 11.5 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                    <input type="checkbox" checked={showFilename} onChange={(e) => setShowFilename(e.target.checked)} />
                    Show Filename under each cell
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                    <input type="checkbox" checked={showExif} onChange={(e) => setShowExif(e.target.checked)} />
                    Show EXIF (Focal · Aperture · Shutter · ISO)
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                    <input type="checkbox" checked={showPageNumber} onChange={(e) => setShowPageNumber(e.target.checked)} />
                    Show Page Numbers (Page 1 / N)
                  </label>
                </div>
              </div>
            )}

            {/* MODE 4: IG SEAMLESS CAROUSEL */}
            {printMode === "carousel" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: "var(--accent)", textTransform: "uppercase" }}>
                  IG Seamless Carousel Slicer
                </div>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  Carousel Layout
                  <select
                    className="select"
                    value={carouselLayout}
                    onChange={(e) => setCarouselLayout(e.target.value as "panoramic_split" | "multi_strip")}
                  >
                    <option value="panoramic_split">Panoramic Single Photo Split</option>
                    <option value="multi_strip">Multi-Photo Seamless Story Strip</option>
                  </select>
                </label>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                    Slides ({slideCount})
                    <input type="range" min={2} max={6} value={slideCount} onChange={(e) => setSlideCount(Number(e.target.value))} />
                  </label>
                  <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                    Slide Ratio
                    <select className="select" value={slideAspect} onChange={(e) => setSlideAspect(e.target.value as "4:5" | "1:1")}>
                      <option value="4:5">4:5 (1080×1350)</option>
                      <option value="1:1">1:1 (1080×1080)</option>
                    </select>
                  </label>
                </div>

                <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                  Border Padding ({paddingPct.toFixed(1)}%)
                  <input
                    type="range"
                    min={0}
                    max={14}
                    step={0.5}
                    value={paddingPct}
                    onChange={(e) => setPaddingPct(Number(e.target.value))}
                  />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  Slide Output Format
                  <select className="select" value={carouselFormat} onChange={(e) => setCarouselFormat(e.target.value as "jpeg" | "png")}>
                    <option value="jpeg">JPEG (Q95 · IG Optimal)</option>
                    <option value="png">Lossless PNG</option>
                  </select>
                </label>
              </div>
            )}

            {/* EXIF Display & Custom Override Controls (Frame & Collage) */}
            {(printMode === "frame" || printMode === "collage") && showExif && (
              <div style={{ display: "flex", flexDirection: "column", gap: 7, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
                  EXIF Display &amp; Override
                </div>

                {printMode === "frame" && frameStyle === "camera_exif" && (
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                    <button
                      className={`btn ${exifLayout === "split" ? "btn-primary" : ""}`}
                      style={{ fontSize: 11, padding: "4px 6px", justifyContent: "center" }}
                      onClick={() => setExifLayout("split")}
                    >
                      Leica Split (L/R)
                    </button>
                    <button
                      className={`btn ${exifLayout === "center" ? "btn-primary" : ""}`}
                      style={{ fontSize: 11, padding: "4px 6px", justifyContent: "center" }}
                      onClick={() => setExifLayout("center")}
                    >
                      Minimal Center
                    </button>
                  </div>
                )}

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 5, fontSize: 11.5 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input type="checkbox" checked={showCamera} onChange={(e) => setShowCamera(e.target.checked)} />
                    Camera Model
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input type="checkbox" checked={showLens} onChange={(e) => setShowLens(e.target.checked)} />
                    Lens Model
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input type="checkbox" checked={showExposure} onChange={(e) => setShowExposure(e.target.checked)} />
                    mm · f/ · s · ISO
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input type="checkbox" checked={showDate} onChange={(e) => setShowDate(e.target.checked)} />
                    Capture Date
                  </label>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  <input
                    className="input"
                    style={{ fontSize: 11, padding: "4px 7px" }}
                    value={customCamera}
                    onChange={(e) => setCustomCamera(e.target.value)}
                    placeholder="Override Camera..."
                  />
                  <input
                    className="input"
                    style={{ fontSize: 11, padding: "4px 7px" }}
                    value={customLens}
                    onChange={(e) => setCustomLens(e.target.value)}
                    placeholder="Override Lens..."
                  />
                </div>
                {showDate && (
                  <input
                    className="input"
                    style={{ fontSize: 11, padding: "4px 7px" }}
                    value={customDate}
                    onChange={(e) => setCustomDate(e.target.value)}
                    placeholder="Override Date (e.g. 2026.12.08)..."
                  />
                )}
              </div>
            )}

            {/* Shared Custom Styling (Color Picker, Drop Shadow, Corner Radius, Font Scale, Studio Logo) */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
                Background &amp; Styling
              </div>

              {!(printMode === "frame" && SELF_BG_FRAMES.has(frameStyle)) &&
                !(printMode === "collage" && collageBgMode !== "solid") && (
                <div>
                  <div style={{ fontSize: 11, color: "var(--text-1)", marginBottom: 4 }}>Background Color</div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    {BG_SWATCHES.map((sw) => (
                      <button
                        key={sw.hex}
                        title={sw.label}
                        onClick={() => setBgColor(sw.hex)}
                        style={{
                          width: 24,
                          height: 22,
                          borderRadius: 5,
                          background: sw.hex,
                          border: bgColor.toLowerCase() === sw.hex ? "2px solid var(--accent)" : "1px solid var(--border)",
                          cursor: "pointer",
                        }}
                      />
                    ))}
                    <input
                      type="color"
                      value={bgColor}
                      onChange={(e) => setBgColor(e.target.value)}
                      style={{ width: 28, height: 22, padding: 0, border: "1px solid var(--border)", borderRadius: 4, background: "transparent", cursor: "pointer" }}
                      title="Custom background color"
                    />
                    <span style={{ fontSize: 10.5, color: "var(--text-2)", fontFamily: "monospace" }}>{bgColor}</span>
                  </div>
                </div>
              )}

              {(printMode === "frame" || printMode === "collage") && (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      Corner Radius ({cornerRadius}px)
                      <input
                        type="range"
                        min={0}
                        max={48}
                        step={2}
                        value={cornerRadius}
                        onChange={(e) => setCornerRadius(Number(e.target.value))}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                      Font Scale ({Math.round(fontScale * 100)}%)
                      <input
                        type="range"
                        min={0.8}
                        max={1.4}
                        step={0.05}
                        value={fontScale}
                        onChange={(e) => setFontScale(Number(e.target.value))}
                      />
                    </label>
                  </div>

                  <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, cursor: "pointer" }}>
                    <input type="checkbox" checked={dropShadow} onChange={(e) => setDropShadow(e.target.checked)} />
                    Soft Drop Shadow behind photo(s)
                  </label>

                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <button
                      className="btn"
                      style={{ flex: 1, fontSize: 11, padding: "5px 8px" }}
                      onClick={() => logoInputRef.current?.click()}
                    >
                      <ImagePlus size={12} /> {logoName ? `Logo: ${logoName}` : "Add Studio PNG Logo..."}
                    </button>
                    {logoPath && (
                      <button
                        className="btn"
                        style={{ padding: "5px 7px", color: "#f87171" }}
                        onClick={() => {
                          setLogoPath(null);
                          setLogoName("");
                        }}
                        title="Remove Studio Logo"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/webp,image/svg+xml"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        void handleUploadLogo(e.target.files?.[0] ?? null);
                        e.target.value = "";
                      }}
                    />
                  </div>
                </>
              )}
            </div>

            {/* Photo Order Queue (for multi-photo layouts) */}
            {targetItemIds.length > 1 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
                    Photo Order ({targetItemIds.length})
                  </span>
                  {customOrder.length > 0 && (
                    <button
                      className="btn"
                      style={{ fontSize: 10, padding: "2px 6px" }}
                      onClick={() => setCustomOrder([])}
                      title="Reset photo order"
                    >
                      <RotateCcw size={10} /> Reset
                    </button>
                  )}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 140, overflowY: "auto" }}>
                  {targetItemIds.slice(0, 12).map((id, idx) => {
                    const it = itemMap.get(id);
                    if (!it) return null;
                    return (
                      <div
                        key={id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          padding: "3px 6px",
                          borderRadius: 5,
                          background: "var(--bg-0)",
                          border: "1px solid var(--border)",
                          fontSize: 11,
                        }}
                      >
                        <span style={{ color: "var(--text-2)", width: 16, fontVariantNumeric: "tabular-nums" }}>
                          #{idx + 1}
                        </span>
                        <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {it.fileName}
                        </span>
                        <button
                          className="btn"
                          style={{ padding: "2px 4px" }}
                          disabled={idx === 0}
                          onClick={() => moveQueueItem(idx, -1)}
                          title="Move Up"
                        >
                          <ArrowUp size={10} />
                        </button>
                        <button
                          className="btn"
                          style={{ padding: "2px 4px" }}
                          disabled={idx === targetItemIds.length - 1}
                          onClick={() => moveQueueItem(idx, 1)}
                          title="Move Down"
                        >
                          <ArrowDown size={10} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Output Destination */}
            <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
                Export Destination
              </div>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                Filename Prefix
                <input className="input" value={outputName} onChange={(e) => setOutputName(e.target.value)} />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                Output Folder (blank = default exports/print_studio)
                <div style={{ display: "flex", gap: 5 }}>
                  <input
                    className="input"
                    style={{ flex: 1 }}
                    value={outputDir}
                    onChange={(e) => setOutputDir(e.target.value)}
                    placeholder="C:\Users\...\Pictures\PrintStudio"
                  />
                  {isNativeDesktop() && (
                    <button
                      className="btn"
                      style={{ padding: "5px 9px", fontSize: 11, flexShrink: 0 }}
                      onClick={() => void handleBrowseFolder()}
                      title="Browse Windows folder"
                    >
                      <FolderOpen size={12} /> Browse
                    </button>
                  )}
                </div>
              </label>

              {exportError && (
                <div style={{ fontSize: 11.5, color: "#f87171", background: "rgba(239,68,68,0.12)", padding: "6px 8px", borderRadius: 6 }}>
                  {exportError}
                </div>
              )}

              {exportResult && (
                <div
                  style={{
                    fontSize: 11,
                    color: "#86efac",
                    background: "rgba(34,197,94,0.12)",
                    border: "1px solid rgba(34,197,94,0.3)",
                    padding: "8px 10px",
                    borderRadius: 6,
                    display: "flex",
                    flexDirection: "column",
                    gap: 5,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <span style={{ display: "flex", alignItems: "center", gap: 5, fontWeight: 700 }}>
                      <CheckCircle2 size={13} /> Exported {exportResult.count} file{exportResult.count > 1 ? "s" : ""}
                    </span>
                    <button
                      className="btn"
                      style={{ fontSize: 10.5, padding: "3px 7px" }}
                      onClick={() => void studioApi.openExportFolder(exportResult.outputDir)}
                    >
                      <FolderOpen size={11} /> Open Folder
                    </button>
                  </div>
                  <div style={{ color: "var(--text-1)", wordBreak: "break-all" }}>{exportResult.outputDir}</div>
                </div>
              )}
            </div>
          </div>

          {/* Sticky Export CTA */}
          <div style={{ padding: 12, borderTop: "1px solid var(--border)", background: "var(--bg-1)" }}>
            <button
              className="btn btn-primary"
              style={{ width: "100%", justifyContent: "center", padding: "9px 12px", fontSize: 12.5, fontWeight: 700 }}
              disabled={exporting || targetItemIds.length === 0}
              onClick={() => void handleExport()}
            >
              {printMode === "contact_sheet" ? <Printer size={14} /> : <Download size={14} />}
              {exporting
                ? "Rendering High-Res Output..."
                : printMode === "contact_sheet"
                ? `Export Contact Sheet (${targetItemIds.length} photos)`
                : printMode === "frame"
                ? `Export ${targetItemIds.length} Framed Photo${targetItemIds.length > 1 ? "s" : ""}`
                : printMode === "collage"
                ? `Export Social Collage (${collageAspect})`
                : `Export ${slideCount} IG Carousel Slides`}
            </button>
          </div>
        </aside>
      </div>

      {/* Bottom Filmstrip */}
      <ResizeHandle
        direction="horizontal"
        side="bottom"
        isOpen={filmstripOpen}
        onResize={(d) => setFilmstripHeight(filmstripHeight - d)}
        onToggleOpen={toggleFilmstrip}
        onResetSize={() => setFilmstripHeight(112)}
      />
      {filmstripOpen && (
        <Filmstrip
          items={items}
          activeId={activeId}
          selectedIds={selectedIds}
          height={filmstripHeight}
          onSelect={(id, multi, range) => {
            toggleSelectId(id, multi, Boolean(range));
          }}
        />
      )}
    </div>
  );
};
