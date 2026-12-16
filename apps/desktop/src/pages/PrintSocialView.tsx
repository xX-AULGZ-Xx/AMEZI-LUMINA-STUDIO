import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Film,
  Flag,
  FolderOpen,
  Grid3X3,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  LayoutGrid,
  Minimize2,
  Move,
  Palette,
  Printer,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { studioApi } from "../api/client";
import { Filmstrip } from "../components/Filmstrip";
import { FolderPickerModal } from "../components/FolderPickerModal";
import { ProLayoutStudio } from "../components/ProLayoutStudio";
import { ResizeHandle } from "../components/ResizeHandle";
import { useLayoutStore } from "../stores/layoutStore";
import { useStudioStore } from "../stores/studioStore";
import { isNativeDesktop, pickNativeFolder } from "../utils/nativeBridge";
import {
  loadPrintSocialPrefs,
  resetPrintSocialPrefs,
  savePrintSocialPrefs,
  type PhotoSourceFilter,
  type PrintInspectorTab,
} from "../utils/printSocialPrefs";

type PrintMode = "contact_sheet" | "frame" | "collage" | "carousel" | "pro_layout";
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
  const { items, activeId, selectedIds, toggleSelectId, editedThumbById } = useStudioStore();
  const { filmstripHeight, filmstripOpen, setFilmstripHeight, toggleFilmstrip } = useLayoutStore();

  const initPrefs = useMemo(() => loadPrintSocialPrefs(), []);

  const [printMode, setPrintMode] = useState<PrintMode>(initPrefs.printMode);
  const [inspectorTab, setInspectorTab] = useState<PrintInspectorTab>(initPrefs.inspectorTab);
  const [photoSource, setPhotoSource] = useState<PhotoSourceFilter>(initPrefs.photoSource);
  const [customOrder, setCustomOrder] = useState<string[]>([]);
  const [pinnedQueue, setPinnedQueue] = useState<string[] | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<number | null>(null);
  const [copiedImage, setCopiedImage] = useState(false);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const [redecodingRaw, setRedecodingRaw] = useState(false);

  // Contact Sheet state
  const [paperSize, setPaperSize] = useState(initPrefs.paperSize);
  const [dpi, setDpi] = useState(initPrefs.dpi);
  const [rows, setRows] = useState(initPrefs.rows);
  const [cols, setCols] = useState(initPrefs.cols);
  const [marginPct, setMarginPct] = useState(initPrefs.marginPct);
  const [gutterPct, setGutterPct] = useState(initPrefs.gutterPct);
  const [bgColor, setBgColor] = useState(initPrefs.bgColor);
  const [headerTitle, setHeaderTitle] = useState(initPrefs.headerTitle);
  const [showFilename, setShowFilename] = useState(initPrefs.showFilename);
  const [showExif, setShowExif] = useState(initPrefs.showExif);
  const [showPageNumber, setShowPageNumber] = useState(initPrefs.showPageNumber);
  const [fitMode, setFitMode] = useState<"contain" | "cover">(initPrefs.fitMode);
  const [contactFormat, setContactFormat] = useState<"pdf" | "jpeg">(initPrefs.contactFormat);

  // Frame & Camera EXIF state
  const [frameStyle, setFrameStyle] = useState<FrameStyle>(initPrefs.frameStyle);
  const [borderScale, setBorderScale] = useState(initPrefs.borderScale);
  const [caption, setCaption] = useState(initPrefs.caption);
  const [aspectTarget, setAspectTarget] = useState<"original" | "4:5" | "1:1" | "9:16">(initPrefs.aspectTarget);
  const [frameFormat, setFrameFormat] = useState<"jpeg" | "png">(initPrefs.frameFormat);

  // Social Collage & Story state
  const [collageTemplate, setCollageTemplate] = useState<CollageTemplate>(initPrefs.collageTemplate);
  const [collageAspect, setCollageAspect] = useState<CollageAspect>(initPrefs.collageAspect);
  const [collageFormat, setCollageFormat] = useState<"jpeg" | "png">(initPrefs.collageFormat);
  const [collageFitMode, setCollageFitMode] = useState<CollageFitMode>(initPrefs.collageFitMode);
  const [collageBgMode, setCollageBgMode] = useState<CollageBgMode>(initPrefs.collageBgMode);
  const [collageHeader, setCollageHeader] = useState(initPrefs.collageHeader);
  const [cellBorderPx, setCellBorderPx] = useState(initPrefs.cellBorderPx);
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
  const [dropShadow, setDropShadow] = useState(initPrefs.dropShadow);
  const [cornerRadius, setCornerRadius] = useState(initPrefs.cornerRadius);
  const [fontScale, setFontScale] = useState(initPrefs.fontScale);
  const [accentColor, setAccentColor] = useState(initPrefs.accentColor);
  const [exifLayout, setExifLayout] = useState<"split" | "center">(initPrefs.exifLayout);
  const [showCamera, setShowCamera] = useState(initPrefs.showCamera);
  const [showLens, setShowLens] = useState(initPrefs.showLens);
  const [showExposure, setShowExposure] = useState(initPrefs.showExposure);
  const [showDate, setShowDate] = useState(initPrefs.showDate);
  const [customCamera, setCustomCamera] = useState(initPrefs.customCamera);
  const [customLens, setCustomLens] = useState(initPrefs.customLens);
  const [customDate, setCustomDate] = useState(initPrefs.customDate);
  const [logoPath, setLogoPath] = useState<string | null>(null);
  const [logoName, setLogoName] = useState<string>("");
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  // IG Seamless Carousel state
  const [slideCount, setSlideCount] = useState(initPrefs.slideCount);
  const [slideAspect, setSlideAspect] = useState<"4:5" | "1:1">(initPrefs.slideAspect);
  const [carouselLayout, setCarouselLayout] = useState<"panoramic_split" | "multi_strip">(initPrefs.carouselLayout);
  const [paddingPct, setPaddingPct] = useState(initPrefs.paddingPct);
  const [carouselFormat, setCarouselFormat] = useState<"jpeg" | "png">(initPrefs.carouselFormat);

  // Preview Navigation & Stage Zoom/Pan (Phase 121: Cursor-Anchored Zoom + Collage Gesture-Safe Pan)
  const [previewPage, setPreviewPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [previewSlide, setPreviewSlide] = useState(0); // 0 = full strip
  const [totalSlides, setTotalSlides] = useState(3);
  const [previewItemIdx, setPreviewItemIdx] = useState(0);
  const [stageZoom, setStageZoom] = useState<"fit" | number>("fit");
  const [stagePan, setStagePan] = useState({ x: 0, y: 0 });
  const [isStagePanning, setIsStagePanning] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const stagePanRef = useRef<{ active: boolean; sx: number; sy: number; ox: number; oy: number }>({
    active: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
  });

  // Saved Custom Print Presets
  const [userPresets, setUserPresets] = useState<PrintPresetConfig[]>(() => loadSavedPresets());
  const [newPresetName, setNewPresetName] = useState("");

  // Output & Preview state
  const [outputName, setOutputName] = useState(initPrefs.outputName);
  const [outputDir, setOutputDir] = useState(initPrefs.outputDir);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const lastPreviewBlobRef = useRef<Blob | null>(null);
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

  const pickedCount = useMemo(() => items.filter((it) => it.pickFlag === "pick").length, [items]);
  const ratedCount = useMemo(() => items.filter((it) => (it.rating ?? 0) >= 1).length, [items]);

  const itemMap = useMemo(() => {
    const m = new Map<string, (typeof items)[number]>();
    for (const it of items) m.set(it.id, it);
    return m;
  }, [items]);

  const baseTargetIds = useMemo(() => {
    if (items.length === 0) return [];
    if (photoSource === "all") return items.map((it) => it.id);
    if (photoSource === "picked") {
      const picked = items.filter((it) => it.pickFlag === "pick").map((it) => it.id);
      return picked.length > 0 ? picked : activeId ? [activeId] : [items[0].id];
    }
    if (photoSource === "rated") {
      const rated = items.filter((it) => (it.rating ?? 0) >= 1).map((it) => it.id);
      return rated.length > 0 ? rated : activeId ? [activeId] : [items[0].id];
    }
    if (selectedIds.length > 0) return selectedIds;
    if (activeId) return [activeId];
    return [items[0].id];
  }, [items, activeId, selectedIds, photoSource]);

  // Apply pinned drag-drop queue OR custom photo queue order
  const targetItemIds = useMemo(() => {
    if (pinnedQueue && pinnedQueue.length > 0) {
      const valid = pinnedQueue.filter((id) => itemMap.has(id));
      if (valid.length > 0) return valid;
    }
    if (customOrder.length === 0) return baseTargetIds;
    const baseSet = new Set(baseTargetIds);
    const kept = customOrder.filter((id) => baseSet.has(id));
    const keptSet = new Set(kept);
    const appended = baseTargetIds.filter((id) => !keptSet.has(id));
    return [...kept, ...appended];
  }, [baseTargetIds, customOrder, pinnedQueue, itemMap]);

  // Auto-persist Print & Social settings across tab switches & restarts
  useEffect(() => {
    const timer = window.setTimeout(() => {
      savePrintSocialPrefs({
        printMode,
        inspectorTab,
        photoSource,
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
        outputName,
        outputDir,
      });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [
    printMode,
    inspectorTab,
    photoSource,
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
    outputName,
    outputDir,
  ]);

  const moveQueueItem = (idx: number, delta: -1 | 1) => {
    const next = [...targetItemIds];
    const swap = idx + delta;
    if (swap < 0 || swap >= next.length) return;
    [next[idx], next[swap]] = [next[swap], next[idx]];
    if (pinnedQueue) setPinnedQueue(next);
    else setCustomOrder(next);
  };

  const removeQueueItem = (idx: number) => {
    if (targetItemIds.length <= 1) return;
    const next = targetItemIds.filter((_, i) => i !== idx);
    setPinnedQueue(next);
  };

  const assignPhotoToSlot = (slotIdx: number, photoId: string) => {
    if (!itemMap.has(photoId)) return;
    const base = targetItemIds.length > 0 ? [...targetItemIds] : [photoId];
    const needed = Math.max(base.length, slotIdx + 1);
    const next: string[] = [];
    for (let i = 0; i < needed; i++) {
      next.push(base[i % base.length]);
    }
    next[slotIdx] = photoId;
    setPinnedQueue(next);
    setActiveCollageSlot(slotIdx);
  };

  const swapCollageSlot = (slotIdx: number, delta: -1 | 1) => {
    const targetIdx = slotIdx + delta;
    if (targetIdx < 0 || targetIdx >= activeTemplateSlotCount || targetItemIds.length === 0) return;
    const needed = Math.max(targetItemIds.length, activeTemplateSlotCount);
    const next: string[] = [];
    for (let i = 0; i < needed; i++) {
      next.push(targetItemIds[i % targetItemIds.length]);
    }
    [next[slotIdx], next[targetIdx]] = [next[targetIdx], next[slotIdx]];
    setPinnedQueue(next);
    setActiveCollageSlot(targetIdx);
  };

  const handleCopyPreviewImage = useCallback(async () => {
    const blob = lastPreviewBlobRef.current;
    if (!blob) return;
    try {
      let pngBlob = blob;
      if (blob.type !== "image/png") {
        const bmp = await createImageBitmap(blob);
        const canvas = document.createElement("canvas");
        canvas.width = bmp.width;
        canvas.height = bmp.height;
        const ctx = canvas.getContext("2d");
        if (ctx) ctx.drawImage(bmp, 0, 0);
        bmp.close();
        pngBlob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encode failed"))), "image/png")
        );
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })]);
      setCopiedImage(true);
      window.setTimeout(() => setCopiedImage(false), 1600);
    } catch (err) {
      setExportError(err instanceof Error ? `Clipboard copy failed: ${err.message}` : "Clipboard copy failed");
    }
  }, []);

  // Track Space key for Collage stage panning + Ctrl+0 / Ctrl+1 / Ctrl++ / Ctrl+- zoom shortcuts + Ctrl+C copy
  useEffect(() => {
    const isTyping = () => {
      const tag = (document.activeElement?.tagName || "").toLowerCase();
      return tag === "input" || tag === "textarea" || tag === "select";
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !e.repeat && !isTyping()) {
        setSpaceHeld(true);
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !isTyping()) {
        if (e.code === "KeyC" && !e.shiftKey) {
          const sel = window.getSelection()?.toString();
          if (sel) return;
          e.preventDefault();
          void handleCopyPreviewImage();
          return;
        }
        if (e.key === "0") {
          e.preventDefault();
          setStageZoom("fit");
          setStagePan({ x: 0, y: 0 });
          return;
        }
        if (e.key === "1") {
          e.preventDefault();
          setStageZoom(1.0);
          setStagePan({ x: 0, y: 0 });
          return;
        }
        if (e.key === "=" || e.key === "+") {
          e.preventDefault();
          setStageZoom((prev) => {
            const base = prev === "fit" ? fitScaleRef.current : prev;
            return Math.max(0.25, Math.min(4.0, Number((base * 1.25).toFixed(3))));
          });
          return;
        }
        if (e.key === "-") {
          e.preventDefault();
          setStageZoom((prev) => {
            const base = prev === "fit" ? fitScaleRef.current : prev;
            const next = Number((base / 1.25).toFixed(3));
            if (next <= fitScaleRef.current * 1.02) {
              setStagePan({ x: 0, y: 0 });
              return "fit";
            }
            return Math.max(0.25, next);
          });
          return;
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceHeld(false);
    };
    const onBlur = () => setSpaceHeld(false);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [handleCopyPreviewImage]);

  // Reset Print stage zoom/pan when switching Print mode
  useEffect(() => {
    setStageZoom("fit");
    setStagePan({ x: 0, y: 0 });
  }, [printMode]);

  const handleResetAllDefaults = () => {
    const d = resetPrintSocialPrefs();
    setPrintMode(d.printMode);
    setPhotoSource(d.photoSource);
    setPaperSize(d.paperSize);
    setDpi(d.dpi);
    setRows(d.rows);
    setCols(d.cols);
    setMarginPct(d.marginPct);
    setGutterPct(d.gutterPct);
    setBgColor(d.bgColor);
    setHeaderTitle(d.headerTitle);
    setShowFilename(d.showFilename);
    setShowExif(d.showExif);
    setShowPageNumber(d.showPageNumber);
    setFitMode(d.fitMode);
    setContactFormat(d.contactFormat);
    setFrameStyle(d.frameStyle);
    setBorderScale(d.borderScale);
    setCaption(d.caption);
    setAspectTarget(d.aspectTarget);
    setFrameFormat(d.frameFormat);
    setCollageTemplate(d.collageTemplate);
    setCollageAspect(d.collageAspect);
    setCollageFormat(d.collageFormat);
    setCollageFitMode(d.collageFitMode);
    setCollageBgMode(d.collageBgMode);
    setCollageHeader(d.collageHeader);
    setCellBorderPx(d.cellBorderPx);
    setDropShadow(d.dropShadow);
    setCornerRadius(d.cornerRadius);
    setFontScale(d.fontScale);
    setAccentColor(d.accentColor);
    setExifLayout(d.exifLayout);
    setShowCamera(d.showCamera);
    setShowLens(d.showLens);
    setShowExposure(d.showExposure);
    setShowDate(d.showDate);
    setCustomCamera(d.customCamera);
    setCustomLens(d.customLens);
    setCustomDate(d.customDate);
    setSlideCount(d.slideCount);
    setSlideAspect(d.slideAspect);
    setCarouselLayout(d.carouselLayout);
    setPaddingPct(d.paddingPct);
    setCarouselFormat(d.carouselFormat);
    setOutputName(d.outputName);
    setOutputDir(d.outputDir);
    setPinnedQueue(null);
    setCustomOrder([]);
    resetAllSlots();
  };

  useEffect(() => {
    setPreviewPage(1);
    setPreviewSlide(0);
  }, [printMode, rows, cols, slideCount]);

  useEffect(() => {
    if (previewItemIdx >= targetItemIds.length) {
      setPreviewItemIdx(0);
    }
  }, [targetItemIds.length, previewItemIdx]);

  // For single-photo preview modes (Frame & Panoramic Carousel), put the clicked queue photo first for preview only
  const previewItemIds = useMemo(() => {
    if (
      targetItemIds.length <= 1 ||
      previewItemIdx <= 0 ||
      previewItemIdx >= targetItemIds.length ||
      !(printMode === "frame" || (printMode === "carousel" && carouselLayout === "panoramic_split"))
    ) {
      return targetItemIds;
    }
    const chosen = targetItemIds[previewItemIdx];
    return [chosen, ...targetItemIds.filter((_, i) => i !== previewItemIdx)];
  }, [targetItemIds, previewItemIdx, printMode, carouselLayout]);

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

  const fitScale = useMemo(() => {
    if (!previewNatSize.w || !previewNatSize.h || !stageSize.w || !stageSize.h) return 1;
    return Math.min(stageSize.w / previewNatSize.w, stageSize.h / previewNatSize.h);
  }, [previewNatSize, stageSize]);
  const fitScaleRef = useRef(1);
  fitScaleRef.current = fitScale;

  const fittedPreviewBox = useMemo(() => {
    if (!previewNatSize.w || !previewNatSize.h || !stageSize.w || !stageSize.h) {
      return null;
    }
    return {
      w: Math.max(1, Math.floor(previewNatSize.w * fitScale)),
      h: Math.max(1, Math.floor(previewNatSize.h * fitScale)),
    };
  }, [previewNatSize, stageSize, fitScale]);

  const effectiveStageScale = stageZoom === "fit" ? fitScale : stageZoom;
  const stageRelScale = fitScale > 0 ? effectiveStageScale / fitScale : 1;
  const isStageZoomed = stageZoom !== "fit" && Math.abs(stageRelScale - 1) > 0.02;

  const zoomStageAtClientPoint = useCallback(
    (targetScale: number, clientX?: number, clientY?: number) => {
      const clamped = Math.max(0.25, Math.min(4.0, Number(targetScale.toFixed(3))));
      const nextRel = fitScale > 0 ? clamped / fitScale : 1;
      const prevRel = stageRelScale;
      if (clientX !== undefined && clientY !== undefined && stageRef.current) {
        const rect = stageRef.current.getBoundingClientRect();
        const cx = clientX - (rect.left + rect.width / 2);
        const cy = clientY - (rect.top + rect.height / 2);
        const ratio = nextRel / Math.max(0.01, prevRel);
        setStagePan((p) => ({
          x: cx - (cx - p.x) * ratio,
          y: cy - (cy - p.y) * ratio,
        }));
      }
      setStageZoom(clamped);
    },
    [fitScale, stageRelScale]
  );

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
    if (printMode === "pro_layout") return;
    if (targetItemIds.length === 0) {
      setPreviewUrl(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      setPreviewLoading(true);
      setPreviewError(null);
      studioApi
        .renderPrintPreview({ ...requestPayload, itemIds: previewItemIds }, ctrl.signal)
        .then(({ blob, totalPages: tp, totalSlides: ts, collageLayout: layout }) => {
          if (ctrl.signal.aborted) return;
          setTotalPages(tp);
          setTotalSlides(ts);
          setCollageLayout(layout);
          if (!panDragRef.current.active) setLiveSlotIdx(null);
          if (previewPage > tp) setPreviewPage(tp);
          lastPreviewBlobRef.current = blob;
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
  }, [requestPayload, previewItemIds, previewRev, targetItemIds.length]);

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

  const isRawFileName = (name?: string) =>
    Boolean(name && /\.(cr2|cr3|nef|nrw|arw|srf|sr2|dng|raf|orf|rw2|pef|srw|3fr|iiq|erf|mef|mrw|raw)$/i.test(name));

  const activeRawIds = useMemo(() => {
    const scopeIds =
      printMode === "frame"
        ? previewItemIds.slice(0, 1)
        : printMode === "collage"
        ? targetItemIds.slice(0, activeTemplateSlotCount)
        : targetItemIds.slice(0, 12);
    return scopeIds.filter((id) => {
      const it = itemMap.get(id);
      return isRawFileName(it?.fileName);
    });
  }, [printMode, previewItemIds, targetItemIds, activeTemplateSlotCount, itemMap]);

  const handleRedecodePrintRaw = async () => {
    if (redecodingRaw || activeRawIds.length === 0) return;
    setRedecodingRaw(true);
    setPreviewError(null);
    try {
      for (const id of activeRawIds) {
        const it = itemMap.get(id);
        if (!it || !isRawFileName(it.fileName)) continue;
        await studioApi.redecodeRaw(
          id,
          it.recipe.raw ?? {
            profile: "camera_match",
            profileAmount: 1.0,
            wbPreset: "as_shot",
            highlightMode: "blend",
            chromaticAberration: true,
            hotPixelClean: true,
          }
        );
      }
      setPreviewRev((r) => r + 1);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : String(err));
    } finally {
      setRedecodingRaw(false);
    }
  };

  const handleBrowseFolder = async () => {
    if (isNativeDesktop()) {
      const picked = await pickNativeFolder(outputDir || undefined, "Select Print & Social Output Folder");
      if (picked) {
        setOutputDir(picked);
        return;
      }
    }
    setFolderPickerOpen(true);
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
    <div className="workspace-print" style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, overflow: "hidden" }}>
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
            <button
              className={`btn ${printMode === "pro_layout" ? "btn-primary" : ""}`}
              style={{ fontSize: 11.5, padding: "5px 10px" }}
              onClick={() => setPrintMode("pro_layout")}
              title="Pro Layout Studio — 60fps Freeform Canvas, Album Spreads, Typography & 300 DPI Export"
            >
              <Sparkles size={13} /> Pro Layout
            </button>

            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
              {/* Photo-by-Photo Preview Navigation (Frames & Panoramic Carousel when multiple photos queued) */}
              {(printMode === "frame" || (printMode === "carousel" && carouselLayout === "panoramic_split")) &&
                targetItemIds.length > 1 && (
                  <div style={{ display: "flex", alignItems: "center", gap: 4, fontVariantNumeric: "tabular-nums" }}>
                    <button
                      className="btn"
                      style={{ padding: "3px 6px" }}
                      onClick={() =>
                        setPreviewItemIdx((i) => (i <= 0 ? targetItemIds.length - 1 : i - 1))
                      }
                      title="Previous Photo"
                    >
                      <ChevronLeft size={12} />
                    </button>
                    <span style={{ fontSize: 11, color: "var(--text-1)" }}>
                      Photo {Math.min(previewItemIdx + 1, targetItemIds.length)}/{targetItemIds.length}
                    </span>
                    <button
                      className="btn"
                      style={{ padding: "3px 6px" }}
                      onClick={() =>
                        setPreviewItemIdx((i) => (i >= targetItemIds.length - 1 ? 0 : i + 1))
                      }
                      title="Next Photo"
                    >
                      <ChevronRight size={12} />
                    </button>
                  </div>
                )}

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
                className={`btn ${photoSource === "selected" ? "btn-primary" : ""}`}
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => {
                  setPhotoSource("selected");
                  setPinnedQueue(null);
                }}
                title="Use currently selected filmstrip photos"
              >
                Selected ({selectedIds.length || (activeId ? 1 : 0)})
              </button>
              <button
                className={`btn ${photoSource === "picked" ? "btn-primary" : ""}`}
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => {
                  setPhotoSource("picked");
                  setPinnedQueue(null);
                }}
                title="Use all Picked (P) photos"
              >
                <Flag size={11} /> Picked ({pickedCount})
              </button>
              <button
                className={`btn ${photoSource === "all" ? "btn-primary" : ""}`}
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => {
                  setPhotoSource("all");
                  setPinnedQueue(null);
                }}
                title="Include all photos in the active catalog"
              >
                All ({items.length})
              </button>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                <button
                  className="btn"
                  style={{ fontSize: 11, padding: "4px 6px" }}
                  onClick={() => {
                    const next = effectiveStageScale / 1.25;
                    if (next <= fitScale * 1.02) {
                      setStageZoom("fit");
                      setStagePan({ x: 0, y: 0 });
                    } else {
                      setStageZoom(Math.max(0.25, Number(next.toFixed(3))));
                    }
                  }}
                  title="Zoom Out (Ctrl+-)"
                >
                  −
                </button>
                <select
                  className="zoom-select"
                  style={{ fontSize: 10.5, padding: "3px 5px", height: 26 }}
                  value={
                    stageZoom === "fit"
                      ? "fit"
                      : [0.5, 1, 1.5, 2, 3].find((z) => Math.abs(stageZoom - z) < 0.03)
                        ? String([0.5, 1, 1.5, 2, 3].find((z) => Math.abs(stageZoom - z) < 0.03))
                        : "custom"
                  }
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === "fit") {
                      setStageZoom("fit");
                      setStagePan({ x: 0, y: 0 });
                    } else if (v !== "custom") {
                      setStageZoom(Number(v));
                      setStagePan({ x: 0, y: 0 });
                    }
                  }}
                  title="Stage Zoom Level (Ctrl+0 = Fit, Ctrl+1 = 100%)"
                >
                  <option value="fit">Fit ({Math.round(fitScale * 100)}%)</option>
                  <option value="0.5">50%</option>
                  <option value="1">100%</option>
                  <option value="1.5">150%</option>
                  <option value="2">200%</option>
                  <option value="3">300%</option>
                  {stageZoom !== "fit" &&
                    ![0.5, 1, 1.5, 2, 3].some((z) => Math.abs(stageZoom - z) < 0.03) && (
                      <option value="custom">{Math.round(stageZoom * 100)}%</option>
                    )}
                </select>
                <button
                  className="btn"
                  style={{ fontSize: 11, padding: "4px 6px" }}
                  onClick={() => setStageZoom(Math.min(4.0, Number((effectiveStageScale * 1.25).toFixed(3))))}
                  title="Zoom In (Ctrl++)"
                >
                  +
                </button>
                {isStageZoomed && (
                  <button
                    className="btn"
                    style={{ fontSize: 10.5, padding: "4px 6px" }}
                    onClick={() => {
                      setStageZoom("fit");
                      setStagePan({ x: 0, y: 0 });
                    }}
                    title="Reset Zoom to Fit (Ctrl+0)"
                  >
                    <Minimize2 size={11} />
                  </button>
                )}
              </div>
              {activeRawIds.length > 0 && (
                <button
                  className="btn"
                  style={{ fontSize: 11, padding: "4px 8px" }}
                  disabled={redecodingRaw}
                  onClick={() => void handleRedecodePrintRaw()}
                  title={`Re-decode ${activeRawIds.length} 16-bit RAW photo${activeRawIds.length > 1 ? "s" : ""} for Print & Social`}
                >
                  <RefreshCw size={12} className={redecodingRaw ? "spin" : ""} />
                  {redecodingRaw ? "Re-decoding..." : "Re-decode RAW"}
                </button>
              )}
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

          {/* Live Preview Canvas (Phase 121: Cursor-Anchored Zoom + Collage Gesture-Safe Pan) */}
          {/* Stage Area: Pro Layout Studio OR Standard Print Preview */}
          {printMode === "pro_layout" ? (
            <ProLayoutStudio
              items={items}
              sourceItems={(() => {
                const byId = new Map(items.map((it) => [it.id, it]));
                const ordered = targetItemIds
                  .map((id) => byId.get(id))
                  .filter((it): it is NonNullable<typeof it> => Boolean(it));
                return ordered.length > 0 ? ordered : items;
              })()}
              defaultOutputDir={outputDir}
              onPickOutputDir={async () => {
                if (isNativeDesktop()) {
                  return pickNativeFolder("Select Pro Layout Export Folder");
                }
                setFolderPickerOpen(true);
                return null;
              }}
            />
          ) : (
          <div
            ref={stageRef}
            onWheel={(e) => {
              if (!previewUrl) return;
              // In Collage mode, normal Wheel zooms inside collage slots; Ctrl+Wheel zooms the entire Print stage!
              if (printMode === "collage" && !e.ctrlKey && !e.metaKey) return;
              e.preventDefault();
              const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
              const nextScale = effectiveStageScale * factor;
              if (nextScale <= fitScale * 1.02 && factor < 1) {
                setStageZoom("fit");
                setStagePan({ x: 0, y: 0 });
              } else {
                zoomStageAtClientPoint(nextScale, e.clientX, e.clientY);
              }
            }}
            onDoubleClick={(e) => {
              if (!previewUrl || printMode === "collage") return;
              if (isStageZoomed) {
                setStageZoom("fit");
                setStagePan({ x: 0, y: 0 });
              } else {
                zoomStageAtClientPoint(1.0, e.clientX, e.clientY);
              }
            }}
            onMouseDown={(e) => {
              if (!previewUrl) return;
              const isMiddle = e.button === 1;
              const isLeft = e.button === 0;
              if (!isMiddle && !isLeft) return;
              // In Collage mode, pan stage with Space+Drag, Middle-Drag, or dragging outside the preview box
              if (printMode === "collage" && isLeft && !spaceHeld && e.target !== e.currentTarget) {
                return;
              }
              if (!isStageZoomed && !isMiddle && !spaceHeld) return;
              e.preventDefault();
              stagePanRef.current = {
                active: true,
                sx: e.clientX,
                sy: e.clientY,
                ox: stagePan.x,
                oy: stagePan.y,
              };
              setIsStagePanning(true);
              const onMove = (ev: MouseEvent) => {
                if (!stagePanRef.current.active) return;
                setStagePan({
                  x: stagePanRef.current.ox + (ev.clientX - stagePanRef.current.sx),
                  y: stagePanRef.current.oy + (ev.clientY - stagePanRef.current.sy),
                });
              };
              const onUp = () => {
                stagePanRef.current.active = false;
                setIsStagePanning(false);
                window.removeEventListener("mousemove", onMove);
                window.removeEventListener("mouseup", onUp);
              };
              window.addEventListener("mousemove", onMove);
              window.addEventListener("mouseup", onUp);
            }}
            style={{
              flex: 1,
              position: "relative",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 24,
              overflow: "hidden",
              cursor: isStagePanning
                ? "grabbing"
                : spaceHeld || (isStageZoomed && printMode !== "collage")
                  ? "grab"
                  : "default",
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
                  maxWidth: "100%",
                  maxHeight: "100%",
                  flexShrink: 0,
                  lineHeight: 0,
                  transform:
                    Math.abs(stageRelScale - 1) > 0.002 || Math.abs(stagePan.x) > 0.5 || Math.abs(stagePan.y) > 0.5
                      ? `translate(${stagePan.x}px, ${stagePan.y}px) scale(${stageRelScale})`
                      : "none",
                  transformOrigin: "center center",
                  willChange: "transform",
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
                    maxWidth: "100%",
                    maxHeight: "100%",
                    borderRadius: 4,
                    boxShadow: "0 18px 50px rgba(0, 0, 0, 0.55)",
                    opacity: previewLoading && liveSlotIdx === null ? 0.78 : 1,
                    transition: "opacity 120ms ease",
                    userSelect: "none",
                  }}
                />

                {/* 60fps Real-Time Interactive Slot Overlay (Collage & Story Mode) */}
                {printMode === "collage" &&
                  !spaceHeld &&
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

                        const isDragTarget = dragOverSlot === slot.index;
                        return (
                          <div
                            key={slot.index}
                            onDragOver={(e) => {
                              e.preventDefault();
                              e.dataTransfer.dropEffect = "copy";
                              if (dragOverSlot !== slot.index) setDragOverSlot(slot.index);
                            }}
                            onDragLeave={() =>
                              setDragOverSlot((cur) => (cur === slot.index ? null : cur))
                            }
                            onDrop={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setDragOverSlot(null);
                              const droppedId = e.dataTransfer.getData("text/amezi-photo-id");
                              if (droppedId) {
                                assignPhotoToSlot(slot.index, droppedId);
                              }
                            }}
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
                              boxShadow: isDragTarget
                                ? "inset 0 0 0 3px #38bdf8, 0 0 18px rgba(56, 189, 248, 0.55)"
                                : isActive
                                ? "inset 0 0 0 2px rgba(56, 189, 248, 0.92)"
                                : isHovered
                                ? "inset 0 0 0 1.5px rgba(255, 255, 255, 0.65)"
                                : "none",
                            }}
                          >
                            {isDragTarget && (
                              <div
                                style={{
                                  position: "absolute",
                                  inset: 0,
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  background: "rgba(14, 165, 233, 0.28)",
                                  color: "#ffffff",
                                  fontSize: 12,
                                  fontWeight: 700,
                                  pointerEvents: "none",
                                  zIndex: 4,
                                  textShadow: "0 1px 4px rgba(0,0,0,0.8)",
                                }}
                              >
                                Drop into Slot #{slot.index + 1}
                              </div>
                            )}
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

            {printMode === "collage" && previewUrl && (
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
                  Drag photo from Filmstrip onto slot · Drag slot to pan · Scroll to zoom ·{" "}
                  <strong>Slot #{activeCollageSlot + 1}</strong> ({activeSlotOffset.zoom.toFixed(2)}×)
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
          )}
        </div>

        {/* Right Controls Sidebar — 3-Zone Sticky Inspector (Sub-Tabs | Scrollable Body | Copy & Export Footer) */}
        {printMode !== "pro_layout" && (
        <aside className="sidebar-right" style={{ width: 356, display: "flex", flexDirection: "column" }}>
          {/* Sticky Inspector Sub-Tabs (Zero-Scroll Navigation) */}
          <div style={{ padding: "10px 12px 8px", borderBottom: "1px solid var(--border)", background: "var(--bg-1)", flexShrink: 0 }}>
            <div className="tether-segmented">
              {(
                [
                  ["layout", "Layout", <LayoutGrid key="l" size={12} />],
                  ["style", "Style", <Palette key="s" size={12} />],
                  ["photos", `Photos (${targetItemIds.length})`, <ImageIcon key="p" size={12} />],
                  ["output", "Output", <Download key="o" size={12} />],
                ] as Array<[PrintInspectorTab, string, React.ReactNode]>
              ).map(([tabId, label, icon]) => {
                const active = inspectorTab === tabId;
                return (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setInspectorTab(tabId)}
                    style={{
                      flex: 1,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 4,
                      height: 28,
                      padding: "0 4px",
                      fontSize: 11,
                      fontWeight: 600,
                      borderRadius: 6,
                      cursor: "pointer",
                      border: active ? "1px solid rgba(56,189,248,0.45)" : "1px solid transparent",
                      background: active ? "rgba(56,189,248,0.16)" : "transparent",
                      color: active ? "#f0f9ff" : "var(--text-2)",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {icon}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scrollable Active Sub-Tab Body */}
          <div style={{ flex: 1, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 12 }}>
            {/* SUB-TAB 1: LAYOUT */}
            {inspectorTab === "layout" && (
              <>
                {/* 1-Click Quick Templates */}
                <div style={{ display: "flex", flexDirection: "column", gap: 6, borderBottom: "1px solid var(--border)", paddingBottom: 10 }}>
                  <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase", display: "flex", alignItems: "center", gap: 5 }}>
                    <Sparkles size={11} color="var(--accent)" /> Quick Start Presets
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
                </div>

                {/* MODE 1: FRAMES LAYOUT */}
                {printMode === "frame" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div>
                      <div style={{ fontSize: 11.5, fontWeight: 600, marginBottom: 6 }}>
                        Frame Style ({FRAME_STYLE_CARDS.length} Styles)
                      </div>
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
                  </div>
                )}

                {/* MODE 2: COLLAGE LAYOUT */}
                {printMode === "collage" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    <div>
                      <div style={{ fontSize: 11.5, fontWeight: 600, marginBottom: 6 }}>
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

                    {/* Per-Slot Photo Position (Pan X/Y), Zoom & 1-Click Swap */}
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
                        <span style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, fontWeight: 700, color: "var(--text-1)" }}>
                          <Move size={11} color="var(--accent)" /> Slot #{activeCollageSlot + 1} Position &amp; Swap
                        </span>
                        <div style={{ display: "flex", gap: 4 }}>
                          <button
                            type="button"
                            className="btn"
                            style={{ fontSize: 10, padding: "2px 6px" }}
                            disabled={activeCollageSlot <= 0}
                            onClick={() => swapCollageSlot(activeCollageSlot, -1)}
                            title="Swap with previous slot"
                          >
                            <ArrowLeftRight size={9} /> Prev
                          </button>
                          <button
                            type="button"
                            className="btn"
                            style={{ fontSize: 10, padding: "2px 6px" }}
                            disabled={activeCollageSlot >= activeTemplateSlotCount - 1}
                            onClick={() => swapCollageSlot(activeCollageSlot, 1)}
                            title="Swap with next slot"
                          >
                            Next
                          </button>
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
                            <RotateCcw size={9} />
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
                        />
                      </label>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                        Margin ({marginPct.toFixed(1)}%)
                        <input type="range" min={1} max={14} step={0.5} value={marginPct} onChange={(e) => setMarginPct(Number(e.target.value))} />
                      </label>
                      <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                        Gutter ({gutterPct.toFixed(1)}%)
                        <input type="range" min={0} max={8} step={0.5} value={gutterPct} onChange={(e) => setGutterPct(Number(e.target.value))} />
                      </label>
                    </div>
                  </div>
                )}

                {/* MODE 3: CONTACT SHEET LAYOUT */}
                {printMode === "contact_sheet" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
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
                        <input type="range" min={1} max={15} step={0.5} value={marginPct} onChange={(e) => setMarginPct(Number(e.target.value))} />
                      </label>
                      <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                        Gutter ({gutterPct.toFixed(1)}%)
                        <input type="range" min={0} max={8} step={0.5} value={gutterPct} onChange={(e) => setGutterPct(Number(e.target.value))} />
                      </label>
                    </div>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                      Image Fit
                      <select className="select" value={fitMode} onChange={(e) => setFitMode(e.target.value as "contain" | "cover")}>
                        <option value="contain">Fit Whole Photo</option>
                        <option value="cover">Fill Cell (Crop)</option>
                      </select>
                    </label>
                  </div>
                )}

                {/* MODE 4: IG CAROUSEL LAYOUT */}
                {printMode === "carousel" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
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
                      <input type="range" min={0} max={14} step={0.5} value={paddingPct} onChange={(e) => setPaddingPct(Number(e.target.value))} />
                    </label>
                  </div>
                )}
              </>
            )}

            {/* SUB-TAB 2: STYLE & EXIF */}
            {inspectorTab === "style" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {printMode === "collage" && (
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                      Background Mode
                      <select className="select" value={collageBgMode} onChange={(e) => setCollageBgMode(e.target.value as CollageBgMode)}>
                        <option value="solid">Solid Color</option>
                        <option value="glass_blur">Glass Blur (Hero)</option>
                        <option value="ambient">Ambient Auto Color</option>
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11.5 }}>
                      Cell Border ({cellBorderPx}px)
                      <input type="range" min={0} max={8} step={1} value={cellBorderPx} onChange={(e) => setCellBorderPx(Number(e.target.value))} />
                    </label>
                  </div>
                )}

                {!(printMode === "frame" && SELF_BG_FRAMES.has(frameStyle)) &&
                  !(printMode === "collage" && collageBgMode !== "solid") && (
                  <div>
                    <div style={{ fontSize: 11, color: "var(--text-1)", marginBottom: 5 }}>Background Color</div>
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
                        <input type="range" min={0} max={48} step={2} value={cornerRadius} onChange={(e) => setCornerRadius(Number(e.target.value))} />
                      </label>
                      <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                        Font Scale ({Math.round(fontScale * 100)}%)
                        <input type="range" min={0.8} max={1.4} step={0.05} value={fontScale} onChange={(e) => setFontScale(Number(e.target.value))} />
                      </label>
                    </div>

                    <label className="tether-check">
                      <input type="checkbox" checked={dropShadow} onChange={(e) => setDropShadow(e.target.checked)} />
                      Soft Drop Shadow behind photo(s)
                    </label>

                    {printMode === "collage" && (
                      <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                        Top Header Title (optional)
                        <input className="input" value={collageHeader} onChange={(e) => setCollageHeader(e.target.value)} placeholder="e.g. COSPLAY FEST 2026" />
                      </label>
                    )}

                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                      Caption / Subtitle
                      <input className="input" value={caption} onChange={(e) => setCaption(e.target.value)} placeholder="Optional caption or studio label..." />
                    </label>

                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <button className="btn" style={{ flex: 1, fontSize: 11, height: 30 }} onClick={() => logoInputRef.current?.click()}>
                        <ImagePlus size={12} /> {logoName ? `Logo: ${logoName}` : "Add Studio PNG Logo..."}
                      </button>
                      {logoPath && (
                        <button
                          className="btn"
                          style={{ height: 30, padding: "0 8px", color: "#f87171" }}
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

                {printMode === "contact_sheet" && (
                  <>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                      Header Title
                      <input className="input" value={headerTitle} onChange={(e) => setHeaderTitle(e.target.value)} />
                    </label>
                    <label className="tether-check">
                      <input type="checkbox" checked={showFilename} onChange={(e) => setShowFilename(e.target.checked)} />
                      Show Filename under each cell
                    </label>
                    <label className="tether-check">
                      <input type="checkbox" checked={showPageNumber} onChange={(e) => setShowPageNumber(e.target.checked)} />
                      Show Page Numbers (Page 1 / N)
                    </label>
                  </>
                )}

                {/* EXIF Stamp & Overrides */}
                <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                  <label className="tether-check" style={{ fontWeight: 600 }}>
                    <input type="checkbox" checked={showExif} onChange={(e) => setShowExif(e.target.checked)} />
                    Stamp Camera &amp; Exposure EXIF
                  </label>

                  {(printMode === "frame" || printMode === "collage") && showExif && (
                    <>
                      {printMode === "frame" && frameStyle === "camera_exif" && (
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                          <button
                            className={`btn ${exifLayout === "split" ? "btn-primary" : ""}`}
                            style={{ fontSize: 11, height: 28, justifyContent: "center" }}
                            onClick={() => setExifLayout("split")}
                          >
                            Leica Split (L/R)
                          </button>
                          <button
                            className={`btn ${exifLayout === "center" ? "btn-primary" : ""}`}
                            style={{ fontSize: 11, height: 28, justifyContent: "center" }}
                            onClick={() => setExifLayout("center")}
                          >
                            Minimal Center
                          </button>
                        </div>
                      )}

                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                        <label className="tether-check">
                          <input type="checkbox" checked={showCamera} onChange={(e) => setShowCamera(e.target.checked)} />
                          Camera Model
                        </label>
                        <label className="tether-check">
                          <input type="checkbox" checked={showLens} onChange={(e) => setShowLens(e.target.checked)} />
                          Lens Model
                        </label>
                        <label className="tether-check">
                          <input type="checkbox" checked={showExposure} onChange={(e) => setShowExposure(e.target.checked)} />
                          mm · f/ · s · ISO
                        </label>
                        <label className="tether-check">
                          <input type="checkbox" checked={showDate} onChange={(e) => setShowDate(e.target.checked)} />
                          Capture Date
                        </label>
                      </div>

                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                        <input className="input" style={{ fontSize: 11 }} value={customCamera} onChange={(e) => setCustomCamera(e.target.value)} placeholder="Override Camera..." />
                        <input className="input" style={{ fontSize: 11 }} value={customLens} onChange={(e) => setCustomLens(e.target.value)} placeholder="Override Lens..." />
                      </div>
                      {showDate && (
                        <input className="input" style={{ fontSize: 11 }} value={customDate} onChange={(e) => setCustomDate(e.target.value)} placeholder="Override Date (e.g. 2026.12.08)..." />
                      )}
                    </>
                  )}
                </div>
              </div>
            )}

            {/* SUB-TAB 3: PHOTOS & QUEUE */}
            {inspectorTab === "photos" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase", marginBottom: 6 }}>
                    Quick Photo Source
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                    <button
                      className={`btn ${photoSource === "selected" ? "btn-primary" : ""}`}
                      style={{ height: 30, fontSize: 11, justifyContent: "center" }}
                      onClick={() => {
                        setPhotoSource("selected");
                        setPinnedQueue(null);
                      }}
                    >
                      Selected ({selectedIds.length || (activeId ? 1 : 0)})
                    </button>
                    <button
                      className={`btn ${photoSource === "picked" ? "btn-primary" : ""}`}
                      style={{ height: 30, fontSize: 11, justifyContent: "center" }}
                      onClick={() => {
                        setPhotoSource("picked");
                        setPinnedQueue(null);
                      }}
                    >
                      <Flag size={11} /> Picked ({pickedCount})
                    </button>
                    <button
                      className={`btn ${photoSource === "rated" ? "btn-primary" : ""}`}
                      style={{ height: 30, fontSize: 11, justifyContent: "center" }}
                      onClick={() => {
                        setPhotoSource("rated");
                        setPinnedQueue(null);
                      }}
                    >
                      <Star size={11} /> ★ Rated ({ratedCount})
                    </button>
                    <button
                      className={`btn ${photoSource === "all" ? "btn-primary" : ""}`}
                      style={{ height: 30, fontSize: 11, justifyContent: "center" }}
                      onClick={() => {
                        setPhotoSource("all");
                        setPinnedQueue(null);
                      }}
                    >
                      All Catalog ({items.length})
                    </button>
                  </div>
                </div>

                {printMode === "collage" && (
                  <div style={{ fontSize: 11, color: "var(--text-2)", background: "var(--bg-0)", border: "1px solid var(--border)", borderRadius: 6, padding: "7px 9px", lineHeight: 1.45 }}>
                    <b style={{ color: "var(--accent)" }}>Tip:</b> Drag any photo directly from the bottom <b>Filmstrip</b> and drop it onto any <b>Collage Slot (#1–#{activeTemplateSlotCount})</b> to replace it instantly.
                  </div>
                )}

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
                    Photo Queue ({targetItemIds.length})
                  </span>
                  {(customOrder.length > 0 || pinnedQueue !== null) && (
                    <button
                      className="btn"
                      style={{ fontSize: 10.5, padding: "2px 7px" }}
                      onClick={() => {
                        setCustomOrder([]);
                        setPinnedQueue(null);
                      }}
                    >
                      <RotateCcw size={10} /> Reset Queue
                    </button>
                  )}
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  {targetItemIds.slice(0, 48).map((id, idx) => {
                    const it = itemMap.get(id);
                    if (!it) return null;
                    const isRowActive =
                      printMode === "collage"
                        ? activeCollageSlot === idx
                        : printMode === "contact_sheet"
                        ? Math.floor(idx / Math.max(1, rows * cols)) + 1 === previewPage
                        : previewItemIdx === idx;
                    return (
                      <div
                        key={`${id}_${idx}`}
                        onClick={() => {
                          setPreviewItemIdx(idx);
                          if (printMode === "collage" && idx < activeTemplateSlotCount) {
                            setActiveCollageSlot(idx);
                          } else if (printMode === "contact_sheet") {
                            const perPage = Math.max(1, rows * cols);
                            setPreviewPage(Math.floor(idx / perPage) + 1);
                          }
                        }}
                        title="Click to preview this photo"
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 7,
                          padding: "4px 6px",
                          borderRadius: 6,
                          background: isRowActive ? "rgba(56,189,248,0.14)" : "var(--bg-0)",
                          border: isRowActive ? "1px solid var(--accent)" : "1px solid var(--border)",
                          fontSize: 11,
                          cursor: "pointer",
                        }}
                      >
                        <img
                          src={editedThumbById[id] || studioApi.thumbUrl(id)}
                          alt=""
                          style={{ width: 28, height: 28, borderRadius: 4, objectFit: "cover", flexShrink: 0, background: "#0d0f13" }}
                        />
                        <span style={{ color: isRowActive ? "var(--accent)" : "var(--text-2)", fontWeight: 700, width: 20, fontVariantNumeric: "tabular-nums" }}>
                          #{idx + 1}
                        </span>
                        <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {it.fileName}
                        </span>
                        <button className="btn" style={{ padding: "2px 4px" }} disabled={idx === 0} onClick={(e) => { e.stopPropagation(); moveQueueItem(idx, -1); }} title="Move Up">
                          <ArrowUp size={10} />
                        </button>
                        <button className="btn" style={{ padding: "2px 4px" }} disabled={idx === targetItemIds.length - 1} onClick={(e) => { e.stopPropagation(); moveQueueItem(idx, 1); }} title="Move Down">
                          <ArrowDown size={10} />
                        </button>
                        {targetItemIds.length > 1 && (
                          <button className="btn" style={{ padding: "2px 4px", color: "#f87171" }} onClick={(e) => { e.stopPropagation(); removeQueueItem(idx); }} title="Remove from queue">
                            <X size={10} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* SUB-TAB 4: OUTPUT & PRESETS */}
            {inspectorTab === "output" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  Output Format
                  {printMode === "contact_sheet" ? (
                    <select className="select" value={contactFormat} onChange={(e) => setContactFormat(e.target.value as "pdf" | "jpeg")}>
                      <option value="pdf">Multi-Page PDF</option>
                      <option value="jpeg">JPEG Pages</option>
                    </select>
                  ) : printMode === "frame" ? (
                    <select className="select" value={frameFormat} onChange={(e) => setFrameFormat(e.target.value as "jpeg" | "png")}>
                      <option value="jpeg">High-Res JPEG (Q94)</option>
                      <option value="png">Lossless PNG</option>
                    </select>
                  ) : printMode === "collage" ? (
                    <select className="select" value={collageFormat} onChange={(e) => setCollageFormat(e.target.value as "jpeg" | "png")}>
                      <option value="jpeg">High-Res JPEG (Q95)</option>
                      <option value="png">Lossless PNG</option>
                    </select>
                  ) : (
                    <select className="select" value={carouselFormat} onChange={(e) => setCarouselFormat(e.target.value as "jpeg" | "png")}>
                      <option value="jpeg">JPEG (Q95 · IG Optimal)</option>
                      <option value="png">Lossless PNG</option>
                    </select>
                  )}
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  Filename Prefix
                  <input className="input" value={outputName} onChange={(e) => setOutputName(e.target.value)} />
                </label>

                <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11.5 }}>
                  Output Folder (blank = default exports/print_studio)
                  <div style={{ display: "flex", gap: 6 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      value={outputDir}
                      onChange={(e) => setOutputDir(e.target.value)}
                      placeholder="C:\Users\...\Pictures\PrintStudio"
                    />
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 32, padding: "0 10px", fontSize: 11, flexShrink: 0 }}
                      onClick={() => void handleBrowseFolder()}
                      title="Choose output folder"
                    >
                      <FolderOpen size={12} /> Browse
                    </button>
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
                      <button className="btn" style={{ fontSize: 10.5, padding: "3px 7px" }} onClick={() => void studioApi.openExportFolder(exportResult.outputDir)}>
                        <FolderOpen size={11} /> Open Folder
                      </button>
                    </div>
                    <div style={{ color: "var(--text-1)", wordBreak: "break-all" }}>{exportResult.outputDir}</div>
                  </div>
                )}

                {/* Saved Custom Presets */}
                <div style={{ display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
                    My Saved Presets ({userPresets.length})
                  </div>
                  <div style={{ display: "flex", gap: 5 }}>
                    <input
                      className="input"
                      style={{ flex: 1, fontSize: 11 }}
                      value={newPresetName}
                      onChange={(e) => setNewPresetName(e.target.value)}
                      placeholder="Save current layout as preset..."
                    />
                    <button className="btn" style={{ height: 32, padding: "0 10px" }} disabled={!newPresetName.trim()} onClick={handleSavePreset} title="Save Print Preset">
                      <Save size={12} />
                    </button>
                  </div>
                  {userPresets.map((p) => (
                    <div key={p.id} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                      <button className="btn" style={{ flex: 1, fontSize: 11, padding: "4px 8px", justifyContent: "flex-start" }} onClick={() => applyPreset(p)}>
                        {p.name}
                      </button>
                      <button className="btn" style={{ padding: "4px 6px", color: "#f87171" }} onClick={() => handleDeletePreset(p.id)} title="Delete saved preset">
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ))}
                </div>

                <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                  <button className="btn" style={{ width: "100%", justifyContent: "center", fontSize: 11 }} onClick={handleResetAllDefaults}>
                    <RotateCcw size={12} /> Reset Print &amp; Social Defaults
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Sticky Bottom Footer: Copy Image (Ctrl+C) + Export */}
          <div style={{ padding: 12, borderTop: "1px solid var(--border)", background: "var(--bg-1)", display: "flex", gap: 6, flexShrink: 0 }}>
            <button
              className="btn"
              style={{
                padding: "9px 11px",
                fontSize: 11.5,
                fontWeight: 600,
                flexShrink: 0,
                color: copiedImage ? "#34d399" : undefined,
                borderColor: copiedImage ? "rgba(52,211,153,0.45)" : undefined,
              }}
              disabled={!previewUrl}
              onClick={() => void handleCopyPreviewImage()}
              title="Copy rendered image to Windows Clipboard (Ctrl+C)"
            >
              {copiedImage ? <Check size={14} /> : <Copy size={14} />}
              {copiedImage ? "Copied" : "Copy"}
            </button>
            <button
              className="btn btn-primary"
              style={{ flex: 1, justifyContent: "center", padding: "9px 12px", fontSize: 12, fontWeight: 700 }}
              disabled={exporting || targetItemIds.length === 0}
              onClick={() => void handleExport()}
            >
              {printMode === "contact_sheet" ? <Printer size={14} /> : <Download size={14} />}
              {exporting
                ? "Rendering..."
                : printMode === "contact_sheet"
                ? `Export Contact (${targetItemIds.length})`
                : printMode === "frame"
                ? `Export ${targetItemIds.length} Frame${targetItemIds.length > 1 ? "s" : ""}`
                : printMode === "collage"
                ? `Export Collage (${collageAspect})`
                : `Export ${slideCount} Slides`}
            </button>
          </div>
        </aside>
        )}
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
      <FolderPickerModal
        open={folderPickerOpen}
        initialPath={outputDir}
        onClose={() => setFolderPickerOpen(false)}
        onSelect={(path) => {
          setOutputDir(path);
          setFolderPickerOpen(false);
        }}
      />
    </div>
  );
};
