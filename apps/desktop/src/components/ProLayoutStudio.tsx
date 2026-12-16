/**
 * Phase 139–141: Pro Layout Studio v3.0 — Adobe Ps & Ai Pro Workflow
 * Left Tool Rail (V/T/U/F/H/Z/I), Direct Inline Text Editing, Drag-to-Create, Shift/Alt Transform,
 * Alt+Drag Copy, ⇄ Photo Swap Handle, Right-Click Context Menu, Blend Modes + Layer FX,
 * Draggable Cyan Ruler Guides, Smart Spacing Badges, Multi-Select, Zoom/Pan & 300 DPI Export.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ArrowLeftRight,
  BookOpen,
  Camera,
  Copy,
  Group,
  ImagePlus,
  Magnet,
  Maximize,
  Plus,
  Redo2,
  RotateCw,
  Ruler,
  Scissors,
  Shapes,
  Trash2,
  Type,
  Undo2,
  Ungroup,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { studioApi } from "../api/client";
import type { CatalogItem } from "../types/studio";
import {
  PRO_LAYOUT_CANVAS_PRESETS,
  autoPopulateLayoutDoc,
  autoPopulateLayoutPage,
  makeLayoutId,
  type BrandAssetItem,
  type ProLayoutCanvasPresetId,
  type ProLayoutDocument,
  type ProLayoutElement,
  type ProLayoutGuide,
  type ProLayoutImageElement,
  type ProLayoutPage,
  type ProLayoutPhotoElement,
  type ProLayoutRulerUnit,
  type ProLayoutToolId,
  type SavedProLayoutProject,
  type SavedProLayoutTemplate,
  type StarterLayoutTemplate,
  type SystemFontInfo,
} from "../types/proLayoutTypes";
import {
  alignElements,
  autoFitPhotoFrameRatio,
  distributeElements,
  generateSmartGridElements,
  type AlignMode,
  type DistributeAxis,
} from "../utils/proLayoutGridEngine";
import { ALL_PRO_LAYOUT_TEMPLATES } from "../utils/proLayoutTemplates";
import {
  CLEAN_TEXT_STYLE_RESET,
  applyTextCase,
  type ProLayoutTextStylePreset,
} from "../utils/proLayoutTextStyles";
import { getRecipeSignature } from "../utils/recipeBadges";
import { ProLayoutContextMenu } from "./ProLayoutContextMenu";
import { ProLayoutInspector, type InspectorTabId } from "./ProLayoutInspector";
import { ProLayoutToolRail } from "./ProLayoutToolRail";

export interface ProLayoutStudioProps {
  items: CatalogItem[];
  sourceItems: CatalogItem[];
  defaultOutputDir: string;
  onPickOutputDir?: () => Promise<string | null>;
}

type DragAction =
  | {
      kind: "move";
      ids: string[];
      startClientX: number;
      startClientY: number;
      origRects: Record<string, { x: number; y: number; w: number; h: number }>;
    }
  | {
      kind: "swap";
      sourceId: string;
      startClientX: number;
      startClientY: number;
    }
  | {
      kind: "resize";
      elId: string;
      handle: "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
      startClientX: number;
      startClientY: number;
      origX: number;
      origY: number;
      origW: number;
      origH: number;
    }
  | {
      kind: "rotate";
      elId: string;
      centerX: number;
      centerY: number;
      startAngle: number;
      origRot: number;
    }
  | {
      kind: "pan";
      elId: string;
      startClientX: number;
      startClientY: number;
      origPanX: number;
      origPanY: number;
      elW: number;
      elH: number;
    }
  | {
      kind: "canvas_pan";
      startClientX: number;
      startClientY: number;
      origPanX: number;
      origPanY: number;
    }
  | {
      kind: "marquee";
      startNormX: number;
      startNormY: number;
    }
  | {
      kind: "create";
      tool: "shape" | "frame";
      startNormX: number;
      startNormY: number;
    }
  | {
      kind: "guide";
      guideId: string;
      axis: "x" | "y";
    };

interface SpacingBadge {
  x: number; // normalized 0..1
  y: number;
  label: string;
}

const SNAP_EPS = 0.011;
const AUTOSAVE_KEY = "amezi_pro_layout_autosave_v2";

function formatExifPreview(item: CatalogItem | undefined, showCam: boolean, showLens: boolean, showExp: boolean): string {
  if (!item) return "Shot on AMEZI Lumina Studio";
  const parts: string[] = [];
  if (showCam && item.cameraModel) parts.push(item.cameraModel);
  if (showLens && item.lensModel) parts.push(item.lensModel);
  if (showExp) {
    const exp = [
      item.focalLength ? `${item.focalLength}mm` : null,
      item.aperture ? `f/${item.aperture}` : null,
      item.shutter ? `${item.shutter}s` : null,
      item.iso ? `ISO ${item.iso}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
    if (exp) parts.push(exp);
  }
  return parts.join("  |  ") || item.fileName;
}

function getTextureCss(texture?: string): string | undefined {
  if (texture === "linen") {
    return "repeating-linear-gradient(0deg, rgba(0,0,0,0.03) 0px, rgba(0,0,0,0.03) 1px, transparent 1px, transparent 4px), repeating-linear-gradient(90deg, rgba(0,0,0,0.03) 0px, rgba(0,0,0,0.03) 1px, transparent 1px, transparent 4px)";
  }
  if (texture === "film_grain") {
    return "radial-gradient(rgba(255,255,255,0.06) 1px, transparent 0), radial-gradient(rgba(0,0,0,0.14) 1px, transparent 0)";
  }
  if (texture === "dark_slate") {
    return "radial-gradient(circle at 50% 45%, transparent 30%, rgba(0,0,0,0.34) 100%)";
  }
  return "radial-gradient(rgba(120,90,50,0.045) 1px, transparent 0)";
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = (hex || "#000000").replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return `rgba(${r},${g},${b},${alpha})`;
}

/**
 * True Photoshop FX Layer Stack (bottom -> top) so HTML CSS matches 300 DPI PIL 100%:
 * 1. Neon Glow & Drop Shadow
 * 2. 3D Extrude / Hard Retro Shadow
 * 3. Double Outline (Outer Stroke)
 * 4. Outline 1 (Inner Stroke)
 * 5. Pure Crisp Text Fill (Solid or Gradient) — NEVER eaten by stroke or extrude!
 */
function lerpHexColor(hexA: string, hexB: string, t: number): string {
  const c0 = (hexA || "#000000").replace("#", "");
  const c1 = (hexB || hexA || "#000000").replace("#", "");
  const r0 = parseInt(c0.slice(0, 2), 16) || 0;
  const g0 = parseInt(c0.slice(2, 4), 16) || 0;
  const b0 = parseInt(c0.slice(4, 6), 16) || 0;
  const r1 = parseInt(c1.slice(0, 2), 16) || 0;
  const g1 = parseInt(c1.slice(2, 4), 16) || 0;
  const b1 = parseInt(c1.slice(4, 6), 16) || 0;
  const r = Math.round(r0 + (r1 - r0) * t);
  const g = Math.round(g0 + (g1 - g0) * t);
  const b = Math.round(b0 + (b1 - b0) * t);
  return `rgb(${r},${g},${b})`;
}

const LayeredStyledText: React.FC<{
  idKey: string;
  text: string;
  baseStyle: React.CSSProperties;
  color: string;
  textGradient?: string;
  textGradientAngle?: number;
  strokeWidth?: number;
  strokeColor?: string;
  strokeStyle?: "round" | "sharp" | "soft";
  outerStrokeWidth?: number;
  outerStrokeColor?: string;
  extrudeDepth?: number;
  extrudeColor?: string;
  extrudeAngle?: number;
  extrudeEndColor?: string;
  backingExtrudeDepth?: number;
  backingExtrudeColor?: string;
  dieCutWidth?: number;
  dieCutColor?: string;
  innerBevel?: number;
  slantDeg?: number;
  glowColor?: string;
  glowBlur?: number;
  shadow?: boolean;
  shadowColor?: string;
  shadowBlur?: number;
  scale: number;
}> = ({
  idKey,
  text,
  baseStyle,
  color,
  textGradient,
  textGradientAngle = 135,
  strokeWidth = 0,
  strokeColor = "#000000",
  strokeStyle = "round",
  outerStrokeWidth = 0,
  outerStrokeColor = "#ffffff",
  extrudeDepth = 0,
  extrudeColor = "#e11d48",
  extrudeAngle = 135,
  extrudeEndColor,
  backingExtrudeDepth = 0,
  backingExtrudeColor = "#0c4a6e",
  dieCutWidth = 0,
  dieCutColor = "#ffffff",
  innerBevel = 0,
  slantDeg = 0,
  glowColor,
  glowBlur = 0,
  shadow = false,
  shadowColor = "#000000",
  shadowBlur = 6,
  scale,
}) => {
  const gradParts = textGradient?.includes(",") ? textGradient.split(",").map((s) => s.trim()) : null;
  const hasGrad = Boolean(gradParts && gradParts.length >= 2);
  const innerRadiusPx = strokeWidth > 0 ? Math.max(0.8, strokeWidth * scale * 1.15) : 0;
  const outerRadiusPx = outerStrokeWidth > 0 ? Math.max(1.5, (outerStrokeWidth + strokeWidth) * scale * 1.15) : 0;
  const dieCutRadiusPx = dieCutWidth > 0 ? Math.max(2.0, (outerStrokeWidth + strokeWidth + dieCutWidth) * scale * 1.15) : 0;
  const isSharp = strokeStyle === "sharp";
  const isSoft = strokeStyle === "soft";

  const innerFilterId = `ost_in_${idKey}`;
  const outerFilterId = `ost_out_${idKey}`;
  const backingFilterId = `ost_bak_${idKey}`;
  const dieCutFilterId = `ost_die_${idKey}`;

  // Directional 3D vector from extrudeAngle (0°=up, 90°=right, 135°=down-right, 220°=down-left)
  const angRad = ((extrudeAngle - 90) * Math.PI) / 180;
  const dirX = Math.cos(angRad);
  const dirY = Math.sin(angRad);

  // Back-most soft glow & drop shadow
  const backShadows: string[] = [];
  if (glowColor && glowBlur > 0) {
    const gb = Math.max(2, glowBlur * scale);
    backShadows.push(`0 0 ${gb * 0.45}px ${glowColor}`, `0 0 ${gb}px ${glowColor}`, `0 0 ${gb * 1.7}px ${glowColor}`);
  }
  if (shadow) {
    const shDist = Math.max(3, (backingExtrudeDepth + extrudeDepth * 0.4 + 4) * scale);
    backShadows.push(
      `${(dirX * shDist).toFixed(1)}px ${(dirY * shDist + 2).toFixed(1)}px ${Math.max(3, shadowBlur * scale)}px ${shadowColor || "rgba(0,0,0,0.75)"}`
    );
  }

  // Layer 5: Directional 3D Extrude with Metallic Gradient Side-Wall (BiNi / Gold / Tropical)
  const extrudeShadows: string[] = [];
  if (extrudeDepth > 0) {
    const depthPx = Math.max(1, Math.round(extrudeDepth * scale * 1.15));
    const steps = Math.min(26, Math.max(2, depthPx));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const d = t * depthPx;
      const col = extrudeEndColor ? lerpHexColor(extrudeColor, extrudeEndColor, t) : extrudeColor;
      extrudeShadows.push(`${(dirX * d).toFixed(2)}px ${(dirY * d).toFixed(2)}px 0 ${col}`);
    }
  }

  // Layer 3: Outer Sticker 3D Backing Extrude (Chill / Tropical Crush / Good Vibes)
  const backingDepthPx = backingExtrudeDepth > 0 ? Math.max(1, Math.round(backingExtrudeDepth * scale * 1.15)) : 0;
  const backingSteps = backingDepthPx > 0 ? Math.min(10, Math.max(2, Math.ceil(backingDepthPx / 1.5))) : 0;

  const absLayer: React.CSSProperties = {
    ...baseStyle,
    position: "absolute",
    inset: 0,
    pointerEvents: "none",
    userSelect: "none",
  };

  const bevelFilter =
    innerBevel > 0
      ? `drop-shadow(0px -${Math.max(0.8, innerBevel * scale * 0.35).toFixed(1)}px 0px rgba(255,255,255,0.75)) drop-shadow(0px ${Math.max(0.8, innerBevel * scale * 0.35).toFixed(1)}px 0px rgba(0,0,0,0.22))`
      : undefined;

  return (
    <span
      style={{
        position: "relative",
        display: "inline-block",
        transform: slantDeg ? `skewY(${slantDeg}deg)` : undefined,
      }}
    >
      {/* True Isotropic GPU Rounded Contour Filters (Zero Dots, Zero Spikes at any thickness!) */}
      {(innerRadiusPx > 0 || outerRadiusPx > 0 || dieCutRadiusPx > 0) && (
        <svg width={0} height={0} style={{ position: "absolute", pointerEvents: "none" }} aria-hidden="true">
          <defs>
            {dieCutRadiusPx > 0 && (
              <filter id={dieCutFilterId} x="-60%" y="-100%" width="220%" height="300%" colorInterpolationFilters="sRGB">
                <feGaussianBlur in="SourceAlpha" stdDeviation={(dieCutRadiusPx * 0.62).toFixed(2)} result="blur" />
                <feComponentTransfer in="blur" result="dilated">
                  <feFuncA type="linear" slope={32} intercept={-0.8} />
                </feComponentTransfer>
                <feFlood floodColor={dieCutColor} result="col" />
                <feComposite in="col" in2="dilated" operator="in" />
              </filter>
            )}
            {outerRadiusPx > 0 && backingDepthPx > 0 && (
              <filter id={backingFilterId} x="-60%" y="-100%" width="220%" height="300%" colorInterpolationFilters="sRGB">
                <feGaussianBlur in="SourceAlpha" stdDeviation={(outerRadiusPx * 0.62).toFixed(2)} result="blur" />
                <feComponentTransfer in="blur" result="dilated">
                  <feFuncA type="linear" slope={30} intercept={-0.8} />
                </feComponentTransfer>
                <feFlood floodColor={backingExtrudeColor} result="col" />
                <feComposite in="col" in2="dilated" operator="in" />
              </filter>
            )}
            {!isSharp && outerRadiusPx > 0 && (
              <filter id={outerFilterId} x="-60%" y="-100%" width="220%" height="300%" colorInterpolationFilters="sRGB">
                <feGaussianBlur in="SourceAlpha" stdDeviation={(outerRadiusPx * 0.62).toFixed(2)} result="blur" />
                <feComponentTransfer in="blur" result="dilated">
                  <feFuncA type="linear" slope={isSoft ? 4.5 : 28} intercept={isSoft ? -0.15 : -0.8} />
                </feComponentTransfer>
                <feFlood floodColor={outerStrokeColor} result="col" />
                <feComposite in="col" in2="dilated" operator="in" />
              </filter>
            )}
            {!isSharp && innerRadiusPx > 0 && (
              <filter id={innerFilterId} x="-50%" y="-90%" width="200%" height="280%" colorInterpolationFilters="sRGB">
                <feGaussianBlur in="SourceAlpha" stdDeviation={(innerRadiusPx * 0.62).toFixed(2)} result="blur" />
                <feComponentTransfer in="blur" result="dilated">
                  <feFuncA type="linear" slope={isSoft ? 4.5 : 28} intercept={isSoft ? -0.15 : -0.8} />
                </feComponentTransfer>
                <feFlood floodColor={strokeColor} result="col" />
                <feComposite in="col" in2="dilated" operator="in" />
              </filter>
            )}
          </defs>
        </svg>
      )}

      {/* Layer 1: Glow & Ground Drop Shadow */}
      {backShadows.length > 0 && (
        <span aria-hidden="true" style={{ ...absLayer, color: "transparent", textShadow: backShadows.join(", ") }}>
          {text}
        </span>
      )}

      {/* Layer 2: Outermost Die-Cut White Sticker Rim (Tropical Crush) */}
      {dieCutRadiusPx > 0 && (
        <>
          {backingDepthPx > 0 && (
            <span
              aria-hidden="true"
              style={{
                ...absLayer,
                color: dieCutColor,
                transform: `translate(${(dirX * backingDepthPx).toFixed(1)}px, ${(dirY * backingDepthPx).toFixed(1)}px)`,
                filter: `url(#${dieCutFilterId})`,
              }}
            >
              {text}
            </span>
          )}
          <span aria-hidden="true" style={{ ...absLayer, color: dieCutColor, filter: `url(#${dieCutFilterId})` }}>
            {text}
          </span>
        </>
      )}

      {/* Layer 3: Outer Sticker 3D Backing Extrude (Chill / Tropical Crush / Good Vibes) */}
      {outerRadiusPx > 0 && backingSteps > 0 &&
        Array.from({ length: backingSteps }, (_, idx) => {
          const d = ((backingSteps - idx) / backingSteps) * backingDepthPx;
          return (
            <span
              key={`bak_${idx}`}
              aria-hidden="true"
              style={{
                ...absLayer,
                color: backingExtrudeColor,
                transform: `translate(${(dirX * d).toFixed(1)}px, ${(dirY * d).toFixed(1)}px)`,
                filter: `url(#${backingFilterId})`,
              }}
            >
              {text}
            </span>
          );
        })}

      {/* Layer 4: Outer Rounded Sticker Contour (Double Outline) */}
      {outerRadiusPx > 0 && (
        <span
          aria-hidden="true"
          style={
            isSharp
              ? { ...absLayer, color: outerStrokeColor, WebkitTextStroke: `${outerRadiusPx * 2}px ${outerStrokeColor}` }
              : { ...absLayer, color: outerStrokeColor, filter: `url(#${outerFilterId})` }
          }
        >
          {text}
        </span>
      )}

      {/* Layer 5: Directional 3D Extrude / Metallic Gradient Side-Wall */}
      {extrudeShadows.length > 0 && (
        <span
          aria-hidden="true"
          style={{
            ...absLayer,
            color: extrudeColor,
            textShadow: extrudeShadows.join(", "),
          }}
        >
          {text}
        </span>
      )}

      {/* Layer 6: Outline 1 (Inner Solid Rounded Contour) */}
      {innerRadiusPx > 0 && (
        <span
          aria-hidden="true"
          style={
            isSharp
              ? { ...absLayer, color: strokeColor, WebkitTextStroke: `${innerRadiusPx * 2}px ${strokeColor}` }
              : { ...absLayer, color: strokeColor, filter: `url(#${innerFilterId})` }
          }
        >
          {text}
        </span>
      )}

      {/* Layer 7 (TOP): Pure Crisp Fill (Solid or Gradient) + Glossy Inner Bevel */}
      <span
        style={{
          ...baseStyle,
          position: "relative",
          display: "inline-block",
          color: hasGrad ? "transparent" : color,
          backgroundImage: hasGrad ? `linear-gradient(${textGradientAngle}deg, ${gradParts![0]}, ${gradParts![1]})` : undefined,
          WebkitBackgroundClip: hasGrad ? "text" : undefined,
          backgroundClip: hasGrad ? "text" : undefined,
          filter: bevelFilter,
        }}
      >
        {text}
      </span>
    </span>
  );
};

export const ProLayoutStudio: React.FC<ProLayoutStudioProps> = ({
  items,
  sourceItems,
  defaultOutputDir,
  onPickOutputDir,
}) => {
  const itemsById = useMemo(() => {
    const map = new Map<string, CatalogItem>();
    for (const it of items) map.set(it.id, it);
    return map;
  }, [items]);

  // Document + Undo/Redo History
  const [doc, setDoc] = useState<ProLayoutDocument>(() => {
    try {
      const raw = localStorage.getItem(AUTOSAVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ProLayoutDocument;
        if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0) {
          return parsed;
        }
      }
    } catch {
      // ignore corrupt autosave
    }
    return autoPopulateLayoutDoc(ALL_PRO_LAYOUT_TEMPLATES[0].build(), sourceItems);
  });
  const [undoStack, setUndoStack] = useState<ProLayoutDocument[]>([]);
  const [redoStack, setRedoStack] = useState<ProLayoutDocument[]>([]);
  const [pageIdx, setPageIdx] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [panModeId, setPanModeId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [swapHoverId, setSwapHoverId] = useState<string | null>(null);

  // Phase 141 Adobe Tool Rail, Clipboard, Context Menu & Swatches
  const [activeTool, setActiveTool] = useState<ProLayoutToolId>("select");
  const [shapeDrawKind, setShapeDrawKind] = useState<"rect" | "circle" | "line">("rect");
  const [clipboardEls, setClipboardEls] = useState<ProLayoutElement[]>([]);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [sampledColor, setSampledColor] = useState("#38bdf8");
  const [recentSwatches, setRecentSwatches] = useState<string[]>(["#ffffff", "#111827", "#38bdf8", "#fbbf24", "#f43f5e"]);

  // Stage Zoom, Pan, Rulers & Custom Size
  const stageWrapRef = useRef<HTMLDivElement | null>(null);
  const paperRef = useRef<HTMLDivElement | null>(null);
  const [stageBox, setStageBox] = useState({ w: 720, h: 520 });
  const [canvasZoom, setCanvasZoom] = useState(1.0);
  const [canvasPan, setCanvasPan] = useState({ x: 0, y: 0 });
  const [spacePressed, setSpacePressed] = useState(false);
  const [showRulers, setShowRulers] = useState(true);
  const [rulerUnit, setRulerUnit] = useState<ProLayoutRulerUnit>("cm");
  const [cursorNorm, setCursorNorm] = useState<{ x: number; y: number } | null>(null);
  const [showCustomSize, setShowCustomSize] = useState(false);
  const [customW, setCustomW] = useState(2400);
  const [customH, setCustomH] = useState(3000);
  const [customDpi, setCustomDpi] = useState(300);
  const [customUnit, setCustomUnit] = useState<ProLayoutRulerUnit>("px");

  // Snap, Spacing Badges, Marquee & Create Box
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [snapLines, setSnapLines] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });
  const [spacingBadges, setSpacingBadges] = useState<SpacingBadge[]>([]);
  const [marqueeRect, setMarqueeRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [createRect, setCreateRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const dragRef = useRef<DragAction | null>(null);
  const dragSnapshotRef = useRef<ProLayoutDocument | null>(null);

  // Smart Grid live params
  const [gridCount, setGridCount] = useState(4);
  const [gridVariant, setGridVariant] = useState(0);
  const [gridMargin, setGridMargin] = useState(4.5);
  const [gridGap, setGridGap] = useState(2.0);

  // Inspector & Backend Resources
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>("templates");
  const [savedTemplates, setSavedTemplates] = useState<SavedProLayoutTemplate[]>([]);
  const [savedProjects, setSavedProjects] = useState<SavedProLayoutProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<number | null>(null);
  const [systemFonts, setSystemFonts] = useState<SystemFontInfo[]>([]);
  const [brandAssets, setBrandAssets] = useState<BrandAssetItem[]>([]);
  const [, setFontLoadTick] = useState(0);
  const loadedFontIdsRef = useRef<Set<string>>(new Set());

  // Export state
  const [exportFormat, setExportFormat] = useState<"jpeg" | "png" | "pdf">("jpeg");
  const [exportQuality, setExportQuality] = useState(94);
  const [exportPrefix, setExportPrefix] = useState("AMEZI_Layout");
  const [outputDir, setOutputDir] = useState(defaultOutputDir);
  const [includeCropMarks, setIncludeCropMarks] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<{
    outputs: string[];
    outputDir: string;
    pageCount: number;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    studioApi.listProLayoutTemplates().then((r) => setSavedTemplates(r.templates)).catch(() => {});
    studioApi.listProLayoutProjects().then((r) => setSavedProjects(r.projects)).catch(() => {});
    studioApi.listProLayoutFonts().then((r) => setSystemFonts(r.fonts)).catch(() => {});
    studioApi.listBrandAssets().then((r) => setBrandAssets(r.assets)).catch(() => {});
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(doc));
        setLastAutoSavedAt(Date.now());
      } catch {
        // ignore quota errors
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [doc]);

  const ensureFontLoaded = useCallback((font: SystemFontInfo) => {
    if (!font.id || font.id.startsWith("os_") || loadedFontIdsRef.current.has(font.id)) return;
    loadedFontIdsRef.current.add(font.id);
    const url = studioApi.getProLayoutFontFileUrl(font.id);
    const face = new FontFace(font.id, `url("${url}")`);
    face
      .load()
      .then((loaded) => {
        document.fonts.add(loaded);
        setFontLoadTick((t) => t + 1);
      })
      .catch(() => loadedFontIdsRef.current.delete(font.id));
  }, []);

  const resolveCssFont = useCallback(
    (fontFamily: "sans" | "serif" | "mono" | undefined, fontId?: string, fontDisplayName?: string): string => {
      const fallback =
        fontFamily === "serif"
          ? "Georgia, Times New Roman, serif"
          : fontFamily === "mono"
            ? "Consolas, Courier New, monospace"
            : "Segoe UI, Inter, sans-serif";
      const parts: string[] = [];
      if (fontId && !fontId.startsWith("os_")) parts.push(`"${fontId}"`);
      if (fontDisplayName) parts.push(`"${fontDisplayName}"`);
      parts.push(fallback);
      return parts.join(", ");
    },
    []
  );

  useEffect(() => {
    if (systemFonts.length === 0) return;
    const byId = new Map(systemFonts.map((f) => [f.id, f]));
    for (const pg of doc.pages) {
      for (const el of pg.elements) {
        if (el.type === "text" && el.fontId) {
          const info = byId.get(el.fontId);
          if (info) ensureFontLoaded(info);
        }
      }
    }
  }, [doc, systemFonts, ensureFontLoaded]);

  useEffect(() => {
    const node = stageWrapRef.current;
    if (!node) return;
    const ro = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (cr && cr.width > 40 && cr.height > 40) {
        setStageBox({ w: cr.width, h: cr.height });
      }
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const currentPage: ProLayoutPage = doc.pages[Math.min(pageIdx, doc.pages.length - 1)] ?? doc.pages[0];
  const selectedEl = useMemo(
    () => (selectedIds.length === 1 ? currentPage.elements.find((e) => e.id === selectedIds[0]) ?? null : null),
    [currentPage.elements, selectedIds]
  );

  const paperRect = useMemo(() => {
    const rulerPad = showRulers ? 24 : 0;
    const pad = 44 + rulerPad;
    const availW = Math.max(120, stageBox.w - pad);
    const availH = Math.max(120, stageBox.h - pad);
    const ratio = doc.widthPx / Math.max(1, doc.heightPx);
    let baseW = availW;
    let baseH = baseW / ratio;
    if (baseH > availH) {
      baseH = availH;
      baseW = baseH * ratio;
    }
    return { w: Math.round(baseW * canvasZoom), h: Math.round(baseH * canvasZoom) };
  }, [stageBox, doc.widthPx, doc.heightPx, canvasZoom, showRulers]);

  const commitDoc = useCallback((updater: (prev: ProLayoutDocument) => ProLayoutDocument, pushUndo = true) => {
    setDoc((prev) => {
      const next = updater(prev);
      if (pushUndo) {
        setUndoStack((u) => [...u.slice(-39), prev]);
        setRedoStack([]);
      }
      return next;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const last = u[u.length - 1];
      setDoc((cur) => {
        setRedoStack((r) => [...r.slice(-39), cur]);
        return last;
      });
      return u.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setDoc((cur) => {
        setUndoStack((u) => [...u.slice(-39), cur]);
        return next;
      });
      return r.slice(0, -1);
    });
  }, []);

  const updateCurrentPage = useCallback(
    (updater: (p: ProLayoutPage) => ProLayoutPage, pushUndo = true) => {
      commitDoc(
        (prev) => ({
          ...prev,
          pages: prev.pages.map((p, idx) => (idx === pageIdx ? updater(p) : p)),
        }),
        pushUndo
      );
    },
    [commitDoc, pageIdx]
  );

  const updateElement = useCallback(
    (elId: string, patch: Partial<ProLayoutElement>, pushUndo = true) => {
      updateCurrentPage(
        (p) => ({
          ...p,
          elements: p.elements.map((e) => (e.id === elId ? ({ ...e, ...patch } as ProLayoutElement) : e)),
        }),
        pushUndo
      );
    },
    [updateCurrentPage]
  );

  const maxZ = useMemo(() => currentPage.elements.reduce((m, e) => Math.max(m, e.zIndex), 0), [currentPage.elements]);

  const deleteSelected = useCallback(
    (idsOverride?: string[]) => {
      const targets = new Set(idsOverride ?? selectedIds);
      if (targets.size === 0) return;
      updateCurrentPage((p) => ({
        ...p,
        elements: p.elements.filter((e) => !targets.has(e.id)),
      }));
      setSelectedIds([]);
      setPanModeId(null);
      setEditingTextId(null);
    },
    [selectedIds, updateCurrentPage]
  );

  // Adobe Copy / Paste / Duplicate / Arrange / Flip / Reorder
  const handleCopy = useCallback(() => {
    const picked = currentPage.elements.filter((e) => selectedIds.includes(e.id));
    if (picked.length > 0) setClipboardEls(picked.map((e) => ({ ...e })));
  }, [currentPage.elements, selectedIds]);

  const handlePaste = useCallback(
    (sourceList?: ProLayoutElement[]) => {
      const src = sourceList ?? clipboardEls;
      if (src.length === 0) return;
      let z = maxZ;
      const cloned = src.map((e) => {
        z += 1;
        return {
          ...e,
          id: makeLayoutId(e.type.slice(0, 2)),
          name: `${e.name} Copy`,
          x: Math.min(0.92, e.x + 0.025),
          y: Math.min(0.92, e.y + 0.025),
          zIndex: z,
        } as ProLayoutElement;
      });
      updateCurrentPage((p) => ({ ...p, elements: [...p.elements, ...cloned] }));
      setSelectedIds(cloned.map((c) => c.id));
    },
    [clipboardEls, maxZ, updateCurrentPage]
  );

  const handleDuplicate = useCallback(() => {
    const picked = currentPage.elements.filter((e) => selectedIds.includes(e.id));
    if (picked.length > 0) handlePaste(picked);
  }, [currentPage.elements, selectedIds, handlePaste]);

  const handleArrange = useCallback(
    (mode: "front" | "forward" | "backward" | "back") => {
      if (selectedIds.length === 0) return;
      const selSet = new Set(selectedIds);
      updateCurrentPage((p) => {
        const sorted = [...p.elements].sort((a, b) => a.zIndex - b.zIndex);
        let nextOrder: ProLayoutElement[];
        if (mode === "front") {
          nextOrder = [...sorted.filter((e) => !selSet.has(e.id)), ...sorted.filter((e) => selSet.has(e.id))];
        } else if (mode === "back") {
          nextOrder = [...sorted.filter((e) => selSet.has(e.id)), ...sorted.filter((e) => !selSet.has(e.id))];
        } else if (mode === "forward") {
          nextOrder = [...sorted];
          for (let i = nextOrder.length - 2; i >= 0; i--) {
            if (selSet.has(nextOrder[i].id) && !selSet.has(nextOrder[i + 1].id)) {
              [nextOrder[i], nextOrder[i + 1]] = [nextOrder[i + 1], nextOrder[i]];
            }
          }
        } else {
          nextOrder = [...sorted];
          for (let i = 1; i < nextOrder.length; i++) {
            if (selSet.has(nextOrder[i].id) && !selSet.has(nextOrder[i - 1].id)) {
              [nextOrder[i], nextOrder[i - 1]] = [nextOrder[i - 1], nextOrder[i]];
            }
          }
        }
        return { ...p, elements: nextOrder.map((e, i) => ({ ...e, zIndex: i + 1 })) };
      });
    },
    [selectedIds, updateCurrentPage]
  );

  const handleReorderLayer = useCallback(
    (dragId: string, targetId: string) => {
      updateCurrentPage((p) => {
        // Layers panel displays descending zIndex (top layer first)
        const desc = [...p.elements].sort((a, b) => b.zIndex - a.zIndex);
        const fromIdx = desc.findIndex((e) => e.id === dragId);
        const toIdx = desc.findIndex((e) => e.id === targetId);
        if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return p;
        const [moved] = desc.splice(fromIdx, 1);
        desc.splice(toIdx, 0, moved);
        const total = desc.length;
        return { ...p, elements: desc.map((e, i) => ({ ...e, zIndex: total - i })) };
      });
    },
    [updateCurrentPage]
  );

  const handleFlip = useCallback(
    (axis: "x" | "y") => {
      if (selectedIds.length === 0) return;
      const selSet = new Set(selectedIds);
      updateCurrentPage((p) => ({
        ...p,
        elements: p.elements.map((e) =>
          selSet.has(e.id) ? (axis === "x" ? { ...e, flipX: !e.flipX } : { ...e, flipY: !e.flipY }) : e
        ),
      }));
    },
    [selectedIds, updateCurrentPage]
  );

  const handleGroupToggle = useCallback(
    (ungroup: boolean) => {
      if (selectedIds.length === 0) return;
      if (ungroup) {
        updateCurrentPage((p) => ({
          ...p,
          elements: p.elements.map((e) => (selectedIds.includes(e.id) ? { ...e, groupId: undefined } : e)),
        }));
      } else if (selectedIds.length >= 2) {
        const gid = makeLayoutId("grp");
        updateCurrentPage((p) => ({
          ...p,
          elements: p.elements.map((e) => (selectedIds.includes(e.id) ? { ...e, groupId: gid } : e)),
        }));
      }
    },
    [selectedIds, updateCurrentPage]
  );

  const handleAlign = useCallback(
    (mode: AlignMode) => {
      if (selectedIds.length === 0) return;
      updateCurrentPage((p) => ({ ...p, elements: alignElements(p.elements, selectedIds, mode) }));
    },
    [selectedIds, updateCurrentPage]
  );

  const handleDistribute = useCallback(
    (axis: DistributeAxis) => {
      if (selectedIds.length < 3) return;
      updateCurrentPage((p) => ({ ...p, elements: distributeElements(p.elements, selectedIds, axis) }));
    },
    [selectedIds, updateCurrentPage]
  );

  // Eyedropper (I) — uses Chromium native EyeDropper API in Electron/Chrome
  const applyColorToSelection = useCallback(
    (hex: string) => {
      setSampledColor(hex);
      setRecentSwatches((prev) => [hex, ...prev.filter((c) => c.toLowerCase() !== hex.toLowerCase())].slice(0, 8));
      if (selectedEl) {
        if (selectedEl.type === "text" || selectedEl.type === "exif") {
          updateElement(selectedEl.id, { color: hex }, true);
        } else if (selectedEl.type === "shape") {
          updateElement(selectedEl.id, { fillColor: hex }, true);
        } else if (selectedEl.type === "image") {
          updateElement(selectedEl.id, { tintColor: hex }, true);
        } else if (selectedEl.type === "photo") {
          updateElement(selectedEl.id, { borderColor: hex }, true);
        }
      } else {
        updateCurrentPage((p) => ({ ...p, bgColor: hex }), true);
      }
    },
    [selectedEl, updateElement, updateCurrentPage]
  );

  const triggerEyedropper = useCallback(async () => {
    const EyeDropperCtor = (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper;
    if (EyeDropperCtor) {
      try {
        const dropper = new EyeDropperCtor();
        const res = await dropper.open();
        if (res?.sRGBHex) {
          applyColorToSelection(res.sRGBHex);
        }
      } catch {
        // user cancelled eyedropper
      } finally {
        setActiveTool("select");
      }
    }
  }, [applyColorToSelection]);

  // Adobe Keyboard Shortcuts (V/T/U/F/H/Z/I, Ctrl+C/V/D, Ctrl+[/], Arrow Nudge 1px/10px)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") {
        if (e.key === "Escape") {
          setEditingTextId(null);
          (e.target as HTMLElement).blur();
        }
        return;
      }

      if (e.code === "Space") {
        setSpacePressed(true);
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();

      // Tool Rail single-key shortcuts (when no Ctrl/Meta)
      if (!mod && !e.altKey) {
        if (k === "v") { setActiveTool("select"); return; }
        if (k === "t") { setActiveTool("text"); return; }
        if (k === "u") { setActiveTool("shape"); return; }
        if (k === "f") { setActiveTool("frame"); return; }
        if (k === "h") { setActiveTool("hand"); return; }
        if (k === "z") { setActiveTool("zoom"); return; }
        if (k === "i") { setActiveTool("eyedropper"); triggerEyedropper(); return; }
      }

      // Arrow Keys Nudge (1px / Shift = 10px)
      if (selectedIds.length > 0 && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
        const stepPx = e.shiftKey ? 10 : 1;
        const dx = (e.key === "ArrowRight" ? stepPx : e.key === "ArrowLeft" ? -stepPx : 0) / doc.widthPx;
        const dy = (e.key === "ArrowDown" ? stepPx : e.key === "ArrowUp" ? -stepPx : 0) / doc.heightPx;
        const selSet = new Set(selectedIds);
        updateCurrentPage((p) => ({
          ...p,
          elements: p.elements.map((el) => (selSet.has(el.id) && !el.locked ? { ...el, x: el.x + dx, y: el.y + dy } : el)),
        }));
        return;
      }

      if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if (mod && k === "y") {
        e.preventDefault();
        handleRedo();
      } else if (mod && k === "c") {
        e.preventDefault();
        handleCopy();
      } else if (mod && k === "v") {
        e.preventDefault();
        handlePaste();
      } else if (mod && k === "d") {
        e.preventDefault();
        handleDuplicate();
      } else if (mod && e.key === "]") {
        e.preventDefault();
        handleArrange(e.shiftKey ? "front" : "forward");
      } else if (mod && e.key === "[") {
        e.preventDefault();
        handleArrange(e.shiftKey ? "back" : "backward");
      } else if (mod && k === "g") {
        e.preventDefault();
        handleGroupToggle(e.shiftKey);
      } else if (mod && k === "a") {
        e.preventDefault();
        setSelectedIds(currentPage.elements.filter((el) => !el.locked && !el.hidden).map((el) => el.id));
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectedIds.length > 0 && !panModeId) {
        e.preventDefault();
        deleteSelected();
      } else if (e.key === "Escape") {
        setPanModeId(null);
        setEditingTextId(null);
        setSelectedIds([]);
        setActiveTool("select");
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [
    doc.widthPx,
    doc.heightPx,
    handleUndo,
    handleRedo,
    handleCopy,
    handlePaste,
    handleDuplicate,
    handleArrange,
    handleGroupToggle,
    triggerEyedropper,
    currentPage.elements,
    selectedIds,
    panModeId,
    deleteSelected,
    updateCurrentPage,
  ]);

  // Quick Add Buttons
  const addPhotoSlot = () => {
    const id = makeLayoutId("ph");
    const el: ProLayoutPhotoElement = {
      id,
      name: `Photo ${currentPage.elements.filter((e) => e.type === "photo").length + 1}`,
      type: "photo",
      x: 0.25,
      y: 0.25,
      w: 0.45,
      h: 0.45,
      rotationDeg: 0,
      opacity: 1,
      locked: false,
      hidden: false,
      zIndex: maxZ + 1,
      itemId: sourceItems[0]?.id ?? null,
      panX: 0,
      panY: 0,
      zoom: 1,
      maskShape: "rect",
      radiusPx: 0,
      borderWidth: 0,
      borderColor: "#ffffff",
      shadow: false,
    };
    updateCurrentPage((p) => ({ ...p, elements: [...p.elements, el] }));
    setSelectedIds([id]);
    setInspectorTab("props");
  };

  const addTextSlot = (atX = 0.15, atY = 0.12, inlineEdit = false) => {
    const id = makeLayoutId("tx");
    updateCurrentPage((p) => ({
      ...p,
      elements: [
        ...p.elements,
        {
          id,
          name: "Heading Text",
          type: "text",
          x: Math.max(0.02, Math.min(0.7, atX)),
          y: Math.max(0.02, Math.min(0.88, atY)),
          w: 0.55,
          h: 0.1,
          rotationDeg: 0,
          opacity: 1,
          locked: false,
          hidden: false,
          zIndex: maxZ + 1,
          text: "LUMINA STUDIO",
          fontFamily: "serif",
          fontSizePct: 4.5,
          fontWeight: "bold",
          letterSpacing: 3,
          lineHeight: 1.25,
          color: currentPage.bgColor === "#ffffff" ? "#111827" : "#ffffff",
          align: "center",
        },
      ],
    }));
    setSelectedIds([id]);
    setInspectorTab("props");
    if (inlineEdit) setEditingTextId(id);
  };

  const handleApplyTextStyle = useCallback(
    (preset: ProLayoutTextStylePreset) => {
      // Auto-resolve bundled 3D Display / Thai font when the style defines preferredFontName
      let fontPatch: { fontId?: string; fontDisplayName?: string } = {};
      if (preset.preferredFontName && systemFonts.length > 0) {
        const q = preset.preferredFontName.toLowerCase();
        const match =
          systemFonts.find((f) => f.displayName.toLowerCase() === q) ??
          systemFonts.find((f) => f.family.toLowerCase() === q || f.displayName.toLowerCase().includes(q));
        if (match) {
          ensureFontLoaded(match);
          fontPatch = { fontId: match.id, fontDisplayName: match.family };
        }
      }

      if (selectedEl && selectedEl.type === "text") {
        updateElement(selectedEl.id, { ...CLEAN_TEXT_STYLE_RESET, ...preset.patch, ...fontPatch }, true);
        return;
      }
      if (selectedEl && selectedEl.type === "exif") {
        const p = preset.patch;
        updateElement(
          selectedEl.id,
          {
            fontFamily: p.fontFamily ?? "mono",
            ...fontPatch,
            fontWeight: p.fontWeight ?? "normal",
            fontStyle: p.fontStyle ?? "normal",
            letterSpacing: p.letterSpacing ?? 1,
            textCase: p.textCase ?? "none",
            color: p.color ?? selectedEl.color,
            textGradient: p.textGradient,
            textGradientAngle: p.textGradientAngle ?? 135,
            bgColor: p.bgColor,
            bgOpacity: p.bgOpacity ?? 0.85,
            bgRadius: p.bgRadius ?? 8,
            bgPadding: p.bgPadding ?? 8,
            strokeWidth: p.strokeWidth ?? 0,
            strokeColor: p.strokeColor ?? "#000000",
            outerStrokeWidth: p.outerStrokeWidth ?? 0,
            outerStrokeColor: p.outerStrokeColor ?? "#ffffff",
            shadow: Boolean(p.shadow),
            shadowColor: p.shadowColor ?? "#000000",
            shadowBlur: p.shadowBlur ?? 6,
            glowColor: p.glowColor,
            glowBlur: p.glowBlur ?? 0,
            extrudeDepth: p.extrudeDepth ?? 0,
            extrudeColor: p.extrudeColor ?? "#000000",
            extrudeAngle: p.extrudeAngle ?? 135,
            extrudeEndColor: p.extrudeEndColor,
            backingExtrudeDepth: p.backingExtrudeDepth ?? 0,
            backingExtrudeColor: p.backingExtrudeColor ?? "#0c4a6e",
            dieCutWidth: p.dieCutWidth ?? 0,
            dieCutColor: p.dieCutColor ?? "#ffffff",
            innerBevel: p.innerBevel ?? 0,
            slantDeg: p.slantDeg ?? 0,
          },
          true
        );
        return;
      }
      const id = makeLayoutId("tx");
      const isVert = Boolean(preset.patch.verticalText);
      const isCurved = Math.abs(preset.patch.curveDeg ?? 0) > 2;
      const anchorPhoto = selectedEl && selectedEl.type === "photo" ? selectedEl : null;

      // If a Photo element (e.g. Hero Photo) is selected, anchor the new styled Text directly over it!
      const x = anchorPhoto
        ? isVert
          ? anchorPhoto.x + anchorPhoto.w * 0.82
          : anchorPhoto.x + anchorPhoto.w * 0.06
        : isVert
          ? 0.78
          : 0.14;
      const w = anchorPhoto
        ? isVert
          ? Math.max(0.08, anchorPhoto.w * 0.15)
          : anchorPhoto.w * 0.88
        : isVert
          ? 0.14
          : 0.72;
      const h = anchorPhoto
        ? isVert
          ? anchorPhoto.h * 0.72
          : isCurved
            ? Math.min(0.28, anchorPhoto.h * 0.34)
            : Math.min(0.16, Math.max(0.09, anchorPhoto.h * 0.18))
        : isVert
          ? 0.65
          : isCurved
            ? 0.24
            : 0.12;
      const y = anchorPhoto
        ? isVert
          ? anchorPhoto.y + anchorPhoto.h * 0.14
          : preset.category === "badge"
            ? anchorPhoto.y + anchorPhoto.h * 0.78
            : anchorPhoto.y + (anchorPhoto.h - h) * 0.5
        : isVert
          ? 0.14
          : 0.38;

      updateCurrentPage((p) => ({
        ...p,
        elements: [
          ...p.elements,
          {
            id,
            name: anchorPhoto ? `${preset.label} (${anchorPhoto.name})` : preset.label,
            type: "text",
            x,
            y,
            w,
            h,
            rotationDeg: anchorPhoto ? anchorPhoto.rotationDeg : 0,
            opacity: 1,
            locked: false,
            hidden: false,
            zIndex: maxZ + 1,
            text: preset.sampleText,
            fontFamily: "serif",
            fontSizePct: 5.0,
            fontWeight: "bold",
            letterSpacing: 2,
            lineHeight: 1.25,
            color: "#ffffff",
            align: "center",
            ...CLEAN_TEXT_STYLE_RESET,
            ...preset.patch,
            ...fontPatch,
          },
        ],
      }));
      setSelectedIds([id]);
      setInspectorTab("props");
    },
    [selectedEl, maxZ, systemFonts, ensureFontLoaded, updateElement, updateCurrentPage]
  );

  const addShapeSlot = () => {
    const id = makeLayoutId("sh");
    updateCurrentPage((p) => ({
      ...p,
      elements: [
        ...p.elements,
        {
          id,
          name: "Accent Shape",
          type: "shape",
          x: 0.35,
          y: 0.35,
          w: 0.3,
          h: 0.015,
          rotationDeg: 0,
          opacity: 0.85,
          locked: false,
          hidden: false,
          zIndex: maxZ + 1,
          shapeKind: "line",
          fillColor: sampledColor,
          strokeColor: sampledColor,
          strokeWidth: 4,
          radiusPx: 0,
        },
      ],
    }));
    setSelectedIds([id]);
    setInspectorTab("props");
  };

  const addExifSlot = () => {
    const id = makeLayoutId("ex");
    updateCurrentPage((p) => ({
      ...p,
      elements: [
        ...p.elements,
        {
          id,
          name: "EXIF Bar",
          type: "exif",
          x: 0.1,
          y: 0.9,
          w: 0.8,
          h: 0.05,
          rotationDeg: 0,
          opacity: 0.9,
          locked: false,
          hidden: false,
          zIndex: maxZ + 1,
          sourceItemId: sourceItems[0]?.id ?? null,
          color: currentPage.bgColor === "#ffffff" ? "#475569" : "#e2e8f0",
          fontSizePct: 1.8,
          align: "center",
          showCamera: true,
          showLens: true,
          showExposure: true,
        },
      ],
    }));
    setSelectedIds([id]);
    setInspectorTab("props");
  };

  const addBrandAssetToCanvas = (asset: BrandAssetItem) => {
    const id = makeLayoutId("img");
    const ratio = asset.width / Math.max(1, asset.height);
    const w = 0.22;
    const h = Math.max(0.06, Math.min(0.4, (w * (doc.widthPx / doc.heightPx)) / ratio));
    const el: ProLayoutImageElement = {
      id,
      name: asset.name,
      type: "image",
      assetId: asset.id,
      x: 0.74,
      y: 0.84,
      w,
      h,
      rotationDeg: 0,
      opacity: 0.9,
      locked: false,
      hidden: false,
      zIndex: maxZ + 1,
    };
    updateCurrentPage((p) => ({ ...p, elements: [...p.elements, el] }));
    setSelectedIds([id]);
    setInspectorTab("props");
  };

  const handleApplySmartGrid = useCallback(
    (count: number, variant: number, margin: number, gap: number) => {
      setGridCount(count);
      setGridVariant(variant);
      setGridMargin(margin);
      setGridGap(gap);
      updateCurrentPage((p) => {
        const existingPhotos = p.elements.filter((e): e is ProLayoutPhotoElement => e.type === "photo");
        const nonPhotos = p.elements.filter((e) => e.type !== "photo");
        const newPhotos = generateSmartGridElements(count, variant, margin, gap, existingPhotos, sourceItems);
        return { ...p, elements: [...newPhotos, ...nonPhotos] };
      });
    },
    [sourceItems, updateCurrentPage]
  );

  // Pull a new Illustrator Cyan Guide out from Top or Left Ruler
  const startPullGuide = (axis: "x" | "y", e: React.PointerEvent) => {
    e.stopPropagation();
    const paper = paperRef.current;
    if (!paper) return;
    const rect = paper.getBoundingClientRect();
    const pos =
      axis === "x"
        ? (e.clientX - rect.left) / Math.max(1, rect.width)
        : (e.clientY - rect.top) / Math.max(1, rect.height);
    const gid = makeLayoutId("gd");
    const newGuide: ProLayoutGuide = { id: gid, axis, pos };
    updateCurrentPage((p) => ({ ...p, guides: [...(p.guides ?? []), newGuide] }), true);
    dragRef.current = { kind: "guide", guideId: gid, axis };
  };

  // Pointer Move / Up
  const handleStagePointerMove = useCallback(
    (e: React.PointerEvent) => {
      const paper = paperRef.current;
      if (paper) {
        const rect = paper.getBoundingClientRect();
        setCursorNorm({
          x: (e.clientX - rect.left) / Math.max(1, rect.width),
          y: (e.clientY - rect.top) / Math.max(1, rect.height),
        });
      }

      const act = dragRef.current;
      if (!act) return;

      if (act.kind === "canvas_pan") {
        setCanvasPan({
          x: act.origPanX + (e.clientX - act.startClientX),
          y: act.origPanY + (e.clientY - act.startClientY),
        });
        return;
      }

      if (!paper) return;
      const rect = paper.getBoundingClientRect();
      const dxN = "startClientX" in act ? (e.clientX - act.startClientX) / Math.max(1, rect.width) : 0;
      const dyN = "startClientY" in act ? (e.clientY - act.startClientY) / Math.max(1, rect.height) : 0;

      if (act.kind === "guide") {
        const pos =
          act.axis === "x"
            ? (e.clientX - rect.left) / Math.max(1, rect.width)
            : (e.clientY - rect.top) / Math.max(1, rect.height);
        updateCurrentPage(
          (p) => ({
            ...p,
            guides: (p.guides ?? []).map((g) => (g.id === act.guideId ? { ...g, pos } : g)),
          }),
          false
        );
        return;
      }

      if (act.kind === "create") {
        const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
        const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
        setCreateRect({
          x: Math.min(act.startNormX, nx),
          y: Math.min(act.startNormY, ny),
          w: Math.abs(nx - act.startNormX),
          h: Math.abs(ny - act.startNormY),
        });
        return;
      }

      if (act.kind === "swap") {
        const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
        const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
        const target = currentPage.elements.find(
          (el) =>
            el.type === "photo" &&
            el.id !== act.sourceId &&
            !el.hidden &&
            nx >= el.x &&
            nx <= el.x + el.w &&
            ny >= el.y &&
            ny <= el.y + el.h
        );
        setSwapHoverId(target?.id ?? null);
        return;
      }

      if (act.kind === "marquee") {
        const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
        const ny = (e.clientY - rect.top) / Math.max(1, rect.height);
        setMarqueeRect({
          x: Math.min(act.startNormX, nx),
          y: Math.min(act.startNormY, ny),
          w: Math.abs(nx - act.startNormX),
          h: Math.abs(ny - act.startNormY),
        });
        return;
      }

      if (act.kind === "move") {
        const rects = act.ids.map((id) => act.origRects[id]).filter(Boolean);
        if (rects.length === 0) return;
        const minX = Math.min(...rects.map((r) => r.x)) + dxN;
        const minY = Math.min(...rects.map((r) => r.y)) + dyN;
        const maxX = Math.max(...rects.map((r) => r.x + r.w)) + dxN;
        const maxY = Math.max(...rects.map((r) => r.y + r.h)) + dyN;
        const bw = maxX - minX;
        const bh = maxY - minY;

        let adjX = 0;
        let adjY = 0;
        const sxLines: number[] = [];
        const syLines: number[] = [];
        const badges: SpacingBadge[] = [];
        const movingSet = new Set(act.ids);

        if (snapEnabled) {
          const candX = [0.05, 0.5, 0.95];
          const candY = [0.05, 0.5, 0.95];
          // Include Illustrator Cyan Guides in snap targets!
          for (const g of currentPage.guides ?? []) {
            if (g.axis === "x") candX.push(g.pos);
            else candY.push(g.pos);
          }
          for (const other of currentPage.elements) {
            if (movingSet.has(other.id) || other.hidden) continue;
            candX.push(other.x, other.x + other.w * 0.5, other.x + other.w);
            candY.push(other.y, other.y + other.h * 0.5, other.y + other.h);
          }
          for (const cx of candX) {
            if (Math.abs(minX - cx) < SNAP_EPS) { adjX = cx - minX; sxLines.push(cx); break; }
            if (Math.abs(minX + bw * 0.5 - cx) < SNAP_EPS) { adjX = cx - (minX + bw * 0.5); sxLines.push(cx); break; }
            if (Math.abs(minX + bw - cx) < SNAP_EPS) { adjX = cx - (minX + bw); sxLines.push(cx); break; }
          }
          for (const cy of candY) {
            if (Math.abs(minY - cy) < SNAP_EPS) { adjY = cy - minY; syLines.push(cy); break; }
            if (Math.abs(minY + bh * 0.5 - cy) < SNAP_EPS) { adjY = cy - (minY + bh * 0.5); syLines.push(cy); break; }
            if (Math.abs(minY + bh - cy) < SNAP_EPS) { adjY = cy - (minY + bh); syLines.push(cy); break; }
          }
        }

        // Illustrator Smart Spacing Badges to closest horizontal & vertical neighbor
        const curMinX = minX + adjX;
        const curMaxX = curMinX + bw;
        const curMinY = minY + adjY;
        const curMaxY = curMinY + bh;
        let bestH: { dist: number; badge: SpacingBadge } | null = null;
        let bestV: { dist: number; badge: SpacingBadge } | null = null;

        for (const other of currentPage.elements) {
          if (movingSet.has(other.id) || other.hidden) continue;
          const overlapY = Math.min(curMaxY, other.y + other.h) - Math.max(curMinY, other.y);
          if (overlapY > 0.02) {
            const gapRight = other.x - curMaxX;
            const gapLeft = curMinX - (other.x + other.w);
            if (gapRight > 0.004 && gapRight < 0.25 && (!bestH || gapRight < bestH.dist)) {
              bestH = {
                dist: gapRight,
                badge: { x: curMaxX + gapRight * 0.5, y: (Math.max(curMinY, other.y) + Math.min(curMaxY, other.y + other.h)) * 0.5, label: `${Math.round(gapRight * doc.widthPx)}px` },
              };
            } else if (gapLeft > 0.004 && gapLeft < 0.25 && (!bestH || gapLeft < bestH.dist)) {
              bestH = {
                dist: gapLeft,
                badge: { x: other.x + other.w + gapLeft * 0.5, y: (Math.max(curMinY, other.y) + Math.min(curMaxY, other.y + other.h)) * 0.5, label: `${Math.round(gapLeft * doc.widthPx)}px` },
              };
            }
          }
          const overlapX = Math.min(curMaxX, other.x + other.w) - Math.max(curMinX, other.x);
          if (overlapX > 0.02) {
            const gapDown = other.y - curMaxY;
            const gapUp = curMinY - (other.y + other.h);
            if (gapDown > 0.004 && gapDown < 0.25 && (!bestV || gapDown < bestV.dist)) {
              bestV = {
                dist: gapDown,
                badge: { x: (Math.max(curMinX, other.x) + Math.min(curMaxX, other.x + other.w)) * 0.5, y: curMaxY + gapDown * 0.5, label: `${Math.round(gapDown * doc.heightPx)}px` },
              };
            } else if (gapUp > 0.004 && gapUp < 0.25 && (!bestV || gapUp < bestV.dist)) {
              bestV = {
                dist: gapUp,
                badge: { x: (Math.max(curMinX, other.x) + Math.min(curMaxX, other.x + other.w)) * 0.5, y: other.y + other.h + gapUp * 0.5, label: `${Math.round(gapUp * doc.heightPx)}px` },
              };
            }
          }
        }
        if (bestH) badges.push(bestH.badge);
        if (bestV) badges.push(bestV.badge);

        setSnapLines({ x: sxLines, y: syLines });
        setSpacingBadges(badges);

        const finalDx = dxN + adjX;
        const finalDy = dyN + adjY;
        updateCurrentPage(
          (p) => ({
            ...p,
            elements: p.elements.map((el) => {
              if (!movingSet.has(el.id)) return el;
              const o = act.origRects[el.id];
              return o ? { ...el, x: o.x + finalDx, y: o.y + finalDy } : el;
            }),
          }),
          false
        );
      } else if (act.kind === "resize") {
        let nx = act.origX;
        let ny = act.origY;
        let nw = act.origW;
        let nh = act.origH;
        const h = act.handle;

        if (h.includes("e")) nw = Math.max(0.03, act.origW + dxN);
        if (h.includes("s")) nh = Math.max(0.02, act.origH + dyN);
        if (h.includes("w")) {
          const nextW = Math.max(0.03, act.origW - dxN);
          nx = act.origX + (act.origW - nextW);
          nw = nextW;
        }
        if (h.includes("n")) {
          const nextH = Math.max(0.02, act.origH - dyN);
          ny = act.origY + (act.origH - nextH);
          nh = nextH;
        }

        // Shift = Lock Aspect Ratio (Adobe standard)
        if (e.shiftKey && act.origH > 0.001) {
          const ratio = act.origW / act.origH;
          if (h === "n" || h === "s") {
            nw = nh * ratio;
          } else {
            nh = nw / ratio;
            if (h.includes("n")) ny = act.origY + (act.origH - nh);
          }
        }

        // Alt = Scale symmetrically from center (Adobe standard)
        if (e.altKey) {
          const cx = act.origX + act.origW * 0.5;
          const cy = act.origY + act.origH * 0.5;
          const dw = nw - act.origW;
          const dh = nh - act.origH;
          nw = Math.max(0.03, act.origW + dw * 2);
          nh = Math.max(0.02, act.origH + dh * 2);
          nx = cx - nw * 0.5;
          ny = cy - nh * 0.5;
        }

        updateElement(act.elId, { x: nx, y: ny, w: nw, h: nh }, false);
      } else if (act.kind === "rotate") {
        const ang = (Math.atan2(e.clientY - act.centerY, e.clientX - act.centerX) * 180) / Math.PI;
        let deg = act.origRot + (ang - act.startAngle);
        if (e.shiftKey) deg = Math.round(deg / 15) * 15;
        updateElement(act.elId, { rotationDeg: Math.round(deg * 10) / 10 }, false);
      } else if (act.kind === "pan") {
        const px = Math.max(-1, Math.min(1, act.origPanX + ((e.clientX - act.startClientX) / Math.max(40, act.elW)) * 2));
        const py = Math.max(-1, Math.min(1, act.origPanY + ((e.clientY - act.startClientY) / Math.max(40, act.elH)) * 2));
        updateElement(act.elId, { panX: px, panY: py }, false);
      }
    },
    [currentPage.elements, currentPage.guides, doc.widthPx, doc.heightPx, snapEnabled, updateCurrentPage, updateElement]
  );

  const handleStagePointerUp = useCallback(() => {
    const act = dragRef.current;

    if (act?.kind === "guide") {
      // Delete guide if dragged off artboard (<0 or >1)
      updateCurrentPage(
        (p) => ({
          ...p,
          guides: (p.guides ?? []).filter((g) => g.pos >= 0 && g.pos <= 1),
        }),
        false
      );
    } else if (act?.kind === "create" && createRect) {
      const w = Math.max(0.08, createRect.w);
      const h = Math.max(0.04, createRect.h);
      if (act.tool === "frame") {
        const id = makeLayoutId("ph");
        const el: ProLayoutPhotoElement = {
          id,
          name: `Photo ${currentPage.elements.filter((e) => e.type === "photo").length + 1}`,
          type: "photo",
          x: createRect.x,
          y: createRect.y,
          w,
          h,
          rotationDeg: 0,
          opacity: 1,
          locked: false,
          hidden: false,
          zIndex: maxZ + 1,
          itemId: sourceItems[0]?.id ?? null,
          panX: 0,
          panY: 0,
          zoom: 1,
          maskShape: "rect",
          radiusPx: 0,
          borderWidth: 0,
          borderColor: "#ffffff",
          shadow: false,
        };
        updateCurrentPage((p) => ({ ...p, elements: [...p.elements, el] }), true);
        setSelectedIds([id]);
      } else {
        const id = makeLayoutId("sh");
        updateCurrentPage(
          (p) => ({
            ...p,
            elements: [
              ...p.elements,
              {
                id,
                name: shapeDrawKind === "circle" ? "Ellipse" : shapeDrawKind === "line" ? "Line" : "Rectangle",
                type: "shape",
                x: createRect.x,
                y: createRect.y,
                w,
                h: shapeDrawKind === "line" ? Math.max(0.015, h) : h,
                rotationDeg: 0,
                opacity: 1,
                locked: false,
                hidden: false,
                zIndex: maxZ + 1,
                shapeKind: shapeDrawKind,
                fillColor: sampledColor,
                strokeColor: "transparent",
                strokeWidth: shapeDrawKind === "line" ? 4 : 0,
                radiusPx: 0,
              },
            ],
          }),
          true
        );
        setSelectedIds([id]);
      }
      setCreateRect(null);
      setActiveTool("select"); // Auto-return to V (Select) per Adobe workflow
      setInspectorTab("props");
    } else if (act?.kind === "swap" && swapHoverId) {
      updateCurrentPage((p) => {
        const src = p.elements.find((e): e is ProLayoutPhotoElement => e.id === act.sourceId && e.type === "photo");
        const dst = p.elements.find((e): e is ProLayoutPhotoElement => e.id === swapHoverId && e.type === "photo");
        if (!src || !dst) return p;
        return {
          ...p,
          elements: p.elements.map((e) => {
            if (e.id === src.id) return { ...e, itemId: dst.itemId, panX: 0, panY: 0, zoom: 1 };
            if (e.id === dst.id) return { ...e, itemId: src.itemId, panX: 0, panY: 0, zoom: 1 };
            return e;
          }),
        };
      }, true);
    } else if (act?.kind === "marquee" && marqueeRect) {
      if (marqueeRect.w > 0.01 || marqueeRect.h > 0.01) {
        const hit = currentPage.elements
          .filter(
            (el) =>
              !el.hidden &&
              !el.locked &&
              el.x + el.w >= marqueeRect.x &&
              el.x <= marqueeRect.x + marqueeRect.w &&
              el.y + el.h >= marqueeRect.y &&
              el.y <= marqueeRect.y + marqueeRect.h
          )
          .map((el) => el.id);
        setSelectedIds(hit);
      }
      setMarqueeRect(null);
    } else if (dragRef.current && dragSnapshotRef.current) {
      const snap = dragSnapshotRef.current;
      setUndoStack((u) => [...u.slice(-39), snap]);
      setRedoStack([]);
    }

    dragRef.current = null;
    dragSnapshotRef.current = null;
    setSwapHoverId(null);
    setSnapLines({ x: [], y: [] });
    setSpacingBadges([]);
  }, [createRect, swapHoverId, marqueeRect, currentPage.elements, maxZ, sourceItems, shapeDrawKind, sampledColor, updateCurrentPage]);

  const expandWithGroup = useCallback(
    (el: ProLayoutElement): string[] => {
      if (!el.groupId) return [el.id];
      return currentPage.elements.filter((e) => e.groupId === el.groupId).map((e) => e.id);
    },
    [currentPage.elements]
  );

  const applyCustomSize = () => {
    const dpi = Math.max(72, Math.min(600, customDpi));
    const toPx = (val: number) =>
      customUnit === "in" ? Math.round(val * dpi) : customUnit === "cm" ? Math.round((val / 2.54) * dpi) : Math.round(val);
    const widthPx = Math.max(300, Math.min(9600, toPx(customW)));
    const heightPx = Math.max(300, Math.min(9600, toPx(customH)));
    commitDoc((prev) => ({ ...prev, presetId: "custom", widthPx, heightPx, dpi }));
    setShowCustomSize(false);
  };

  const handleExportProjectJson = () => {
    const blob = new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(doc.name || "AMEZI_Project").replace(/[^A-Za-z0-9._-]+/g, "_")}.amezilayout`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportProjectJson = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ProLayoutDocument;
      if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0) {
        commitDoc(() => parsed);
        setPageIdx(0);
        setSelectedIds([]);
      }
    } catch {
      setExportError("Invalid .amezilayout file");
    }
  };

  const handleRunExport = async () => {
    setExporting(true);
    setExportError(null);
    setExportResult(null);
    try {
      const res = await studioApi.exportProLayout({
        document: doc,
        format: exportFormat,
        quality: exportQuality,
        outputDir: outputDir.trim() || undefined,
        filenamePrefix: exportPrefix.trim() || "AMEZI_Layout",
        includeCropMarks,
      });
      setExportResult({ outputs: res.outputs, outputDir: res.outputDir, pageCount: res.pageCount });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Export failed");
    } finally {
      setExporting(false);
    }
  };

  const bgMode = currentPage.bgMode ?? (currentPage.bgGradient ? "gradient" : "solid");
  const blurBgItem = useMemo(() => {
    if (bgMode !== "blur_photo") return null;
    if (currentPage.bgPhotoItemId) return itemsById.get(currentPage.bgPhotoItemId) ?? null;
    const firstPhoto = currentPage.elements.find((e): e is ProLayoutPhotoElement => e.type === "photo" && Boolean(e.itemId));
    return firstPhoto?.itemId ? itemsById.get(firstPhoto.itemId) ?? null : null;
  }, [bgMode, currentPage.bgPhotoItemId, currentPage.elements, itemsById]);

  const pageBackgroundCss = useMemo(() => {
    if (bgMode === "gradient" && currentPage.bgGradient) {
      const parts = currentPage.bgGradient.split(",").map((s) => s.trim());
      const c0 = parts[0] || currentPage.bgColor;
      const c1 = parts[1] || c0;
      const ang = currentPage.bgGradientAngle ?? 180;
      return `linear-gradient(${ang}deg, ${c0}, ${c1})`;
    }
    return currentPage.bgColor;
  }, [bgMode, currentPage.bgColor, currentPage.bgGradient, currentPage.bgGradientAngle]);

  const formatRulerVal = (norm: number, pxSpan: number) => {
    const px = norm * pxSpan;
    if (rulerUnit === "in") return (px / doc.dpi).toFixed(1);
    if (rulerUnit === "cm") return ((px / doc.dpi) * 2.54).toFixed(1);
    return String(Math.round(px));
  };

  const sortedElementsAsc = useMemo(() => [...currentPage.elements].sort((a, b) => a.zIndex - b.zIndex), [currentPage.elements]);

  const stageCursor =
    spacePressed || activeTool === "hand"
      ? "grab"
      : activeTool === "zoom"
        ? "zoom-in"
        : activeTool === "text"
          ? "text"
          : activeTool === "shape" || activeTool === "frame"
            ? "crosshair"
            : "default";

  return (
    <div style={{ flex: 1, display: "flex", minHeight: 0, overflow: "hidden", background: "#0b0d12" }}>
      {/* ================= LEFT ADOBE TOOL RAIL (V/T/U/F/H/Z/I) ================= */}
      <ProLayoutToolRail
        activeTool={activeTool}
        onSelectTool={setActiveTool}
        shapeDrawKind={shapeDrawKind}
        onShapeDrawKindChange={setShapeDrawKind}
        sampledColor={sampledColor}
        onTriggerEyedropper={triggerEyedropper}
      />

      {/* ================= CENTER COLUMN: TOOLBAR + ARTBOARD + MULTI-PAGE STRIP ================= */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0 }}>
        {/* Top Action Toolbar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "6px 10px",
            borderBottom: "1px solid rgba(255,255,255,0.08)",
            background: "#12151c",
            flexWrap: "wrap",
          }}
        >
          <select
            value={doc.presetId}
            onChange={(e) => {
              const pid = e.target.value as ProLayoutCanvasPresetId;
              if (pid === "custom") {
                setCustomW(doc.widthPx);
                setCustomH(doc.heightPx);
                setCustomDpi(doc.dpi);
                setCustomUnit("px");
                setShowCustomSize(true);
                return;
              }
              const preset = PRO_LAYOUT_CANVAS_PRESETS.find((p) => p.id === pid);
              if (!preset) return;
              commitDoc((prev) => ({
                ...prev,
                presetId: preset.id,
                widthPx: preset.widthPx,
                heightPx: preset.heightPx,
                dpi: preset.dpi,
                showCenterFold: Boolean(preset.isSpread),
              }));
            }}
            style={{
              background: "#0b0e14",
              color: "#e2e8f0",
              border: "1px solid rgba(255,255,255,0.14)",
              borderRadius: 6,
              padding: "4px 8px",
              fontSize: 11,
              fontWeight: 600,
            }}
          >
            {PRO_LAYOUT_CANVAS_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
            <option value="custom">Custom ({doc.widthPx}×{doc.heightPx} · {doc.dpi} DPI)...</option>
          </select>

          <button
            type="button"
            onClick={() => {
              setCustomW(doc.widthPx);
              setCustomH(doc.heightPx);
              setCustomDpi(doc.dpi);
              setShowCustomSize((v) => !v);
            }}
            style={{
              padding: "4px 7px",
              borderRadius: 6,
              border: showCustomSize ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.12)",
              background: showCustomSize ? "rgba(56,189,248,0.16)" : "rgba(255,255,255,0.04)",
              color: "#cbd5e1",
              fontSize: 10.5,
              cursor: "pointer",
            }}
          >
            Size
          </button>

          <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.1)" }} />

          <button type="button" onClick={addPhotoSlot} className="btn btn-sm" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11 }}>
            <ImagePlus size={12} /> Photo
          </button>
          <button type="button" onClick={() => addTextSlot()} className="btn btn-sm" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11 }}>
            <Type size={12} /> Text
          </button>
          <button type="button" onClick={addShapeSlot} className="btn btn-sm" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11 }}>
            <Shapes size={12} /> Shape
          </button>
          <button type="button" onClick={addExifSlot} className="btn btn-sm" style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11 }}>
            <Camera size={12} /> EXIF
          </button>

          <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.1)" }} />

          <button type="button" disabled={undoStack.length === 0} onClick={handleUndo} className="btn btn-sm" title="Undo (Ctrl+Z)">
            <Undo2 size={12} />
          </button>
          <button type="button" disabled={redoStack.length === 0} onClick={handleRedo} className="btn btn-sm" title="Redo (Ctrl+Y)">
            <Redo2 size={12} />
          </button>

          {/* Align & Distribute */}
          {selectedIds.length > 0 && (
            <>
              <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.1)" }} />
              <div style={{ display: "inline-flex", alignItems: "center", gap: 2, background: "rgba(56,189,248,0.08)", borderRadius: 6, padding: "2px 4px", border: "1px solid rgba(56,189,248,0.22)" }}>
                <button type="button" onClick={() => handleAlign("left")} title="Align Left" style={{ background: "transparent", border: "none", color: "#bae6fd", cursor: "pointer", padding: 3 }}><AlignStartHorizontal size={12} /></button>
                <button type="button" onClick={() => handleAlign("centerH")} title="Align Center H" style={{ background: "transparent", border: "none", color: "#bae6fd", cursor: "pointer", padding: 3 }}><AlignCenterHorizontal size={12} /></button>
                <button type="button" onClick={() => handleAlign("right")} title="Align Right" style={{ background: "transparent", border: "none", color: "#bae6fd", cursor: "pointer", padding: 3 }}><AlignEndHorizontal size={12} /></button>
                <button type="button" onClick={() => handleAlign("top")} title="Align Top" style={{ background: "transparent", border: "none", color: "#bae6fd", cursor: "pointer", padding: 3 }}><AlignStartVertical size={12} /></button>
                <button type="button" onClick={() => handleAlign("centerV")} title="Align Middle V" style={{ background: "transparent", border: "none", color: "#bae6fd", cursor: "pointer", padding: 3 }}><AlignCenterVertical size={12} /></button>
                <button type="button" onClick={() => handleAlign("bottom")} title="Align Bottom" style={{ background: "transparent", border: "none", color: "#bae6fd", cursor: "pointer", padding: 3 }}><AlignEndVertical size={12} /></button>
                {selectedIds.length >= 3 && (
                  <>
                    <button type="button" onClick={() => handleDistribute("horizontal")} title="Distribute Horizontally" style={{ background: "transparent", border: "none", color: "#34d399", cursor: "pointer", padding: 3 }}><AlignHorizontalSpaceAround size={12} /></button>
                    <button type="button" onClick={() => handleDistribute("vertical")} title="Distribute Vertically" style={{ background: "transparent", border: "none", color: "#34d399", cursor: "pointer", padding: 3 }}><AlignVerticalSpaceAround size={12} /></button>
                  </>
                )}
                {selectedIds.length >= 2 && (
                  <button type="button" onClick={() => handleGroupToggle(false)} title="Group (Ctrl+G)" style={{ background: "transparent", border: "none", color: "#e9d5ff", cursor: "pointer", padding: 3 }}><Group size={12} /></button>
                )}
                <button type="button" onClick={() => handleGroupToggle(true)} title="Ungroup (Ctrl+Shift+G)" style={{ background: "transparent", border: "none", color: "#cbd5e1", cursor: "pointer", padding: 3 }}><Ungroup size={12} /></button>
              </div>
            </>
          )}

          {/* Right side: Guides, Rulers & Zoom */}
          <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4 }}>
            <button
              type="button"
              onClick={() => setSnapEnabled((s) => !s)}
              title="Smart Magnetic Snap"
              style={{
                padding: "4px 6px",
                borderRadius: 5,
                border: snapEnabled ? "1px solid rgba(56,189,248,0.5)" : "1px solid rgba(255,255,255,0.1)",
                background: snapEnabled ? "rgba(56,189,248,0.14)" : "transparent",
                color: snapEnabled ? "#38bdf8" : "#64748b",
                cursor: "pointer",
              }}
            >
              <Magnet size={12} />
            </button>
            <button
              type="button"
              onClick={() => setShowRulers((r) => !r)}
              title="Toggle Rulers (Drag from Rulers to pull Cyan Guides)"
              style={{
                padding: "4px 6px",
                borderRadius: 5,
                border: showRulers ? "1px solid rgba(56,189,248,0.5)" : "1px solid rgba(255,255,255,0.1)",
                background: showRulers ? "rgba(56,189,248,0.14)" : "transparent",
                color: showRulers ? "#38bdf8" : "#64748b",
                cursor: "pointer",
              }}
            >
              <Ruler size={12} />
            </button>
            <button
              type="button"
              onClick={() => commitDoc((d) => ({ ...d, showBleed: !d.showBleed }), false)}
              title="Toggle Print Bleed / Safe Guides"
              style={{
                padding: "4px 6px",
                borderRadius: 5,
                border: doc.showBleed ? "1px solid rgba(251,191,36,0.5)" : "1px solid rgba(255,255,255,0.1)",
                background: doc.showBleed ? "rgba(251,191,36,0.14)" : "transparent",
                color: doc.showBleed ? "#fbbf24" : "#64748b",
                cursor: "pointer",
              }}
            >
              <Scissors size={12} />
            </button>
            <button
              type="button"
              onClick={() => commitDoc((d) => ({ ...d, showCenterFold: !d.showCenterFold }), false)}
              title="Toggle Album Center Fold Guide"
              style={{
                padding: "4px 6px",
                borderRadius: 5,
                border: doc.showCenterFold ? "1px solid rgba(168,85,247,0.5)" : "1px solid rgba(255,255,255,0.1)",
                background: doc.showCenterFold ? "rgba(168,85,247,0.14)" : "transparent",
                color: doc.showCenterFold ? "#d8b4fe" : "#64748b",
                cursor: "pointer",
              }}
            >
              <BookOpen size={12} />
            </button>

            <div style={{ width: 1, height: 18, background: "rgba(255,255,255,0.1)" }} />

            <button type="button" onClick={() => setCanvasZoom((z) => Math.max(0.35, Number((z - 0.15).toFixed(2))))} style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", padding: 3 }} title="Zoom Out">
              <ZoomOut size={12} />
            </button>
            <button
              type="button"
              onClick={() => { setCanvasZoom(1); setCanvasPan({ x: 0, y: 0 }); }}
              style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.1)", color: "#cbd5e1", borderRadius: 5, padding: "2px 6px", fontSize: 10, cursor: "pointer", minWidth: 42 }}
            >
              {Math.round(canvasZoom * 100)}%
            </button>
            <button type="button" onClick={() => setCanvasZoom((z) => Math.min(4.0, Number((z + 0.15).toFixed(2))))} style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", padding: 3 }} title="Zoom In">
              <ZoomIn size={12} />
            </button>
            <button type="button" onClick={() => { setCanvasZoom(1); setCanvasPan({ x: 0, y: 0 }); }} style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", padding: 3 }} title="Fit to Stage">
              <Maximize size={12} />
            </button>
          </div>
        </div>

        {/* Custom Canvas Size Bar */}
        {showCustomSize && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 12px", background: "#161b25", borderBottom: "1px solid rgba(56,189,248,0.28)", fontSize: 11, color: "#cbd5e1", flexWrap: "wrap" }}>
            <span style={{ fontWeight: 700, color: "#38bdf8" }}>Custom Canvas:</span>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              W <input type="number" value={customW} onChange={(e) => setCustomW(Number(e.target.value))} style={{ width: 70, background: "#0b0e14", color: "#fff", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 4, padding: "2px 6px" }} />
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              H <input type="number" value={customH} onChange={(e) => setCustomH(Number(e.target.value))} style={{ width: 70, background: "#0b0e14", color: "#fff", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 4, padding: "2px 6px" }} />
            </label>
            <select value={customUnit} onChange={(e) => setCustomUnit(e.target.value as ProLayoutRulerUnit)} style={{ background: "#0b0e14", color: "#fff", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 4, padding: "2px 6px" }}>
              <option value="px">px</option>
              <option value="in">inch</option>
              <option value="cm">cm</option>
            </select>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              DPI <input type="number" value={customDpi} onChange={(e) => setCustomDpi(Number(e.target.value))} style={{ width: 58, background: "#0b0e14", color: "#fff", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 4, padding: "2px 6px" }} />
            </label>
            <button type="button" onClick={applyCustomSize} style={{ padding: "3px 10px", borderRadius: 5, border: "none", background: "#0284c7", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
              Apply
            </button>
          </div>
        )}

        {/* Interactive Adobe Artboard Stage */}
        <div
          ref={stageWrapRef}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerUp}
          onPointerLeave={handleStagePointerUp}
          onContextMenu={(e) => {
            e.preventDefault();
            setContextMenu({ x: e.clientX, y: e.clientY });
          }}
          onWheel={(e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.12 : -0.12;
              setCanvasZoom((z) => Math.max(0.35, Math.min(4.0, Number((z + delta).toFixed(2)))));
            }
          }}
          onPointerDown={(e) => {
            setContextMenu(null);
            if (spacePressed || activeTool === "hand" || e.button === 1) {
              e.preventDefault();
              dragRef.current = {
                kind: "canvas_pan",
                startClientX: e.clientX,
                startClientY: e.clientY,
                origPanX: canvasPan.x,
                origPanY: canvasPan.y,
              };
              return;
            }
            if (activeTool === "zoom" && e.button === 0) {
              e.preventDefault();
              setCanvasZoom((z) => Math.max(0.35, Math.min(4.0, Number((z + (e.altKey ? -0.25 : 0.25)).toFixed(2)))));
              return;
            }
            const paper = paperRef.current;
            if (!paper) return;
            const rect = paper.getBoundingClientRect();
            const nx = (e.clientX - rect.left) / Math.max(1, rect.width);
            const ny = (e.clientY - rect.top) / Math.max(1, rect.height);

            if (activeTool === "text" && e.button === 0) {
              e.preventDefault();
              addTextSlot(nx - 0.22, ny - 0.05, true);
              setActiveTool("select");
              return;
            }
            if ((activeTool === "shape" || activeTool === "frame") && e.button === 0) {
              e.preventDefault();
              setSelectedIds([]);
              dragRef.current = { kind: "create", tool: activeTool, startNormX: nx, startNormY: ny };
              setCreateRect({ x: nx, y: ny, w: 0, h: 0 });
              return;
            }

            if (e.target === stageWrapRef.current || e.target === paperRef.current) {
              setSelectedIds([]);
              setPanModeId(null);
              setEditingTextId(null);
              if (e.button === 0) {
                dragRef.current = { kind: "marquee", startNormX: nx, startNormY: ny };
              }
            }
          }}
          style={{
            flex: 1,
            position: "relative",
            overflow: "hidden",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: stageCursor,
            userSelect: "none",
          }}
        >
          {/* Toggleable Interactive Rulers (Drag from Ruler to pull Illustrator Cyan Guides!) */}
          {showRulers && (
            <>
              <button
                type="button"
                onClick={() => setRulerUnit((u) => (u === "cm" ? "in" : u === "in" ? "px" : "cm"))}
                title="Switch ruler unit (cm / in / px)"
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: 22,
                  height: 20,
                  zIndex: 42,
                  background: "#171c26",
                  border: "none",
                  borderRight: "1px solid rgba(255,255,255,0.12)",
                  borderBottom: "1px solid rgba(255,255,255,0.12)",
                  color: "#38bdf8",
                  fontSize: 8.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  padding: 0,
                }}
              >
                {rulerUnit}
              </button>
              <div
                onPointerDown={(e) => startPullGuide("y", e)}
                title="Drag down to pull a Horizontal Cyan Guide"
                style={{
                  position: "absolute",
                  top: 0,
                  left: 22,
                  right: 0,
                  height: 20,
                  background: "#12161f",
                  borderBottom: "1px solid rgba(255,255,255,0.08)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "0 24px",
                  fontSize: 9,
                  color: "#64748b",
                  cursor: "row-resize",
                  zIndex: 40,
                }}
              >
                {[0, 0.25, 0.5, 0.75, 1].map((t) => (
                  <span key={t}>{formatRulerVal(t, doc.widthPx)}</span>
                ))}
                {cursorNorm && cursorNorm.x >= 0 && cursorNorm.x <= 1 && (
                  <span style={{ color: "#38bdf8", fontWeight: 700 }}>
                    X: {formatRulerVal(cursorNorm.x, doc.widthPx)} · Y: {formatRulerVal(cursorNorm.y, doc.heightPx)} {rulerUnit}
                  </span>
                )}
              </div>
              <div
                onPointerDown={(e) => startPullGuide("x", e)}
                title="Drag right to pull a Vertical Cyan Guide"
                style={{
                  position: "absolute",
                  top: 20,
                  left: 0,
                  bottom: 0,
                  width: 22,
                  background: "#12161f",
                  borderRight: "1px solid rgba(255,255,255,0.08)",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "20px 0",
                  fontSize: 8.5,
                  color: "#64748b",
                  cursor: "col-resize",
                  zIndex: 40,
                }}
              >
                {[0, 0.5, 1].map((t) => (
                  <span key={t} style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}>
                    {formatRulerVal(t, doc.heightPx)}
                  </span>
                ))}
              </div>
            </>
          )}

          {/* Live WYSIWYG Artboard Paper */}
          <div
            ref={paperRef}
            style={{
              width: paperRect.w,
              height: paperRect.h,
              transform: `translate(${canvasPan.x}px, ${canvasPan.y}px)`,
              position: "relative",
              background: pageBackgroundCss,
              boxShadow: "0 18px 50px rgba(0,0,0,0.65)",
              overflow: "hidden",
              flexShrink: 0,
            }}
          >
            {/* Blurred Photo Background */}
            {bgMode === "blur_photo" && blurBgItem && (
              <>
                <img
                  src={studioApi.getProLayoutPhotoUrl(blurBgItem.id, getRecipeSignature(blurBgItem.recipe), 720)}
                  alt=""
                  draggable={false}
                  style={{
                    position: "absolute",
                    inset: -24,
                    width: "calc(100% + 48px)",
                    height: "calc(100% + 48px)",
                    objectFit: "cover",
                    filter: "blur(22px)",
                    pointerEvents: "none",
                  }}
                />
                <div style={{ position: "absolute", inset: 0, background: currentPage.bgColor, opacity: currentPage.bgOverlayOpacity ?? 0.35, pointerEvents: "none" }} />
              </>
            )}

            {/* Procedural Texture Overlay */}
            {bgMode === "texture" && (
              <div
                style={{
                  position: "absolute",
                  inset: 0,
                  backgroundImage: getTextureCss(currentPage.bgTexture),
                  backgroundSize: currentPage.bgTexture === "film_grain" ? "6px 6px" : currentPage.bgTexture === "paper_warm" ? "8px 8px" : undefined,
                  pointerEvents: "none",
                }}
              />
            )}

            {/* Elements */}
            {sortedElementsAsc.map((el) => {
              if (el.hidden) return null;
              const isSelected = selectedIds.includes(el.id);
              const isPanning = panModeId === el.id && el.type === "photo";
              const isEditingText = editingTextId === el.id && el.type === "text";
              const isSwapTarget = swapHoverId === el.id;
              const leftPx = el.x * paperRect.w;
              const topPx = el.y * paperRect.h;
              const wPx = el.w * paperRect.w;
              const hPx = el.h * paperRect.h;
              const canvasMin = Math.min(paperRect.w, paperRect.h);

              const photoItem = el.type === "photo" && el.itemId ? itemsById.get(el.itemId) : undefined;
              const maskShape = el.type === "photo" ? el.maskShape ?? "rect" : "rect";

              const fxFilter = el.fxShadow?.enabled
                ? `drop-shadow(${((el.fxShadow.offsetX / 1000) * canvasMin).toFixed(1)}px ${((el.fxShadow.offsetY / 1000) * canvasMin).toFixed(1)}px ${((el.fxShadow.blur / 1000) * canvasMin).toFixed(1)}px ${hexToRgba(el.fxShadow.color, el.fxShadow.opacity)})`
                : undefined;

              const innerTransform = [
                el.flipX ? "scaleX(-1)" : "",
                el.flipY ? "scaleY(-1)" : "",
              ]
                .filter(Boolean)
                .join(" ") || undefined;

              return (
                <div
                  key={el.id}
                  onDragOver={(e) => {
                    if (el.type === "photo") e.preventDefault();
                  }}
                  onDrop={(e) => {
                    if (el.type !== "photo") return;
                    e.preventDefault();
                    const droppedPhotoId = e.dataTransfer.getData("text/amezi-photo-id");
                    if (droppedPhotoId) {
                      updateElement(el.id, { itemId: droppedPhotoId, panX: 0, panY: 0, zoom: 1 }, true);
                      setSelectedIds([el.id]);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!isSelected) setSelectedIds(expandWithGroup(el));
                    setContextMenu({ x: e.clientX, y: e.clientY });
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (el.locked) return;
                    if (el.type === "photo") {
                      setPanModeId((cur) => (cur === el.id ? null : el.id));
                    } else if (el.type === "text") {
                      setEditingTextId(el.id);
                    }
                  }}
                  onWheel={(e) => {
                    if (isPanning && el.type === "photo") {
                      e.preventDefault();
                      e.stopPropagation();
                      const nextZ = Math.max(1, Math.min(4, el.zoom + (e.deltaY < 0 ? 0.12 : -0.12)));
                      updateElement(el.id, { zoom: Number(nextZ.toFixed(2)) }, false);
                    }
                  }}
                  onPointerDown={(e) => {
                    if (spacePressed || activeTool === "hand" || activeTool === "zoom" || activeTool === "shape" || activeTool === "frame" || e.button === 1) return;
                    if (isEditingText) { e.stopPropagation(); return; }
                    if (e.button === 2) {
                      e.stopPropagation();
                      if (!isSelected) setSelectedIds(expandWithGroup(el));
                      return;
                    }
                    e.stopPropagation();
                    setContextMenu(null);

                    if (el.locked) {
                      setSelectedIds([el.id]);
                      return;
                    }

                    if (isPanning && el.type === "photo") {
                      dragSnapshotRef.current = doc;
                      dragRef.current = {
                        kind: "pan",
                        elId: el.id,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origPanX: el.panX,
                        origPanY: el.panY,
                        elW: wPx,
                        elH: hPx,
                      };
                      return;
                    }

                    let nextSel: string[];
                    if (e.shiftKey) {
                      nextSel = isSelected ? selectedIds.filter((id) => id !== el.id) : [...selectedIds, el.id];
                    } else if (isSelected && selectedIds.length > 1) {
                      nextSel = selectedIds;
                    } else {
                      nextSel = expandWithGroup(el);
                    }

                    // Adobe Standard: Alt + Drag clones selected element(s) in-place & drags the clone!
                    if (e.altKey) {
                      dragSnapshotRef.current = doc;
                      let z = maxZ;
                      const clones: ProLayoutElement[] = [];
                      const origRects: Record<string, { x: number; y: number; w: number; h: number }> = {};
                      for (const id of nextSel) {
                        const found = currentPage.elements.find((it) => it.id === id);
                        if (found && !found.locked) {
                          z += 1;
                          const cloneId = makeLayoutId(found.type.slice(0, 2));
                          clones.push({ ...found, id: cloneId, name: `${found.name} Copy`, zIndex: z } as ProLayoutElement);
                          origRects[cloneId] = { x: found.x, y: found.y, w: found.w, h: found.h };
                        }
                      }
                      if (clones.length > 0) {
                        updateCurrentPage((p) => ({ ...p, elements: [...p.elements, ...clones] }), false);
                        const cloneIds = clones.map((c) => c.id);
                        setSelectedIds(cloneIds);
                        dragRef.current = {
                          kind: "move",
                          ids: cloneIds,
                          startClientX: e.clientX,
                          startClientY: e.clientY,
                          origRects,
                        };
                      }
                      return;
                    }

                    setSelectedIds(nextSel);
                    setPanModeId(null);
                    setEditingTextId(null);

                    const origRects: Record<string, { x: number; y: number; w: number; h: number }> = {};
                    for (const id of nextSel) {
                      const found = currentPage.elements.find((it) => it.id === id);
                      if (found && !found.locked) {
                        origRects[id] = { x: found.x, y: found.y, w: found.w, h: found.h };
                      }
                    }
                    dragSnapshotRef.current = doc;
                    dragRef.current = {
                      kind: "move",
                      ids: Object.keys(origRects),
                      startClientX: e.clientX,
                      startClientY: e.clientY,
                      origRects,
                    };
                  }}
                  style={{
                    position: "absolute",
                    left: leftPx,
                    top: topPx,
                    width: wPx,
                    height: hPx,
                    transform: el.rotationDeg ? `rotate(${el.rotationDeg}deg)` : undefined,
                    opacity: el.opacity,
                    mixBlendMode: (el.blendMode ?? "normal") as React.CSSProperties["mixBlendMode"],
                    cursor: isEditingText ? "text" : isPanning ? "grab" : el.locked ? "not-allowed" : "move",
                    outline: isSwapTarget
                      ? "3px solid #10b981"
                      : isPanning
                        ? "2px dashed #34d399"
                        : isSelected
                          ? "2px solid #38bdf8"
                          : "none",
                    outlineOffset: 1,
                    boxSizing: "border-box",
                    zIndex: el.zIndex,
                  }}
                >
                  <div style={{ width: "100%", height: "100%", transform: innerTransform, filter: fxFilter }}>
                    {/* PHOTO ELEMENT */}
                    {el.type === "photo" && (() => {
                      const rad = (el.radiusPx / 1000) * canvasMin;
                      const bw = (el.borderWidth / 1000) * canvasMin;
                      const isPolaroid = maskShape === "polaroid";
                      const clipRadius =
                        maskShape === "circle"
                          ? "50%"
                          : maskShape === "pill"
                            ? "9999px"
                            : maskShape === "arch"
                              ? `${Math.round(wPx * 0.5)}px ${Math.round(wPx * 0.5)}px 0 0`
                              : isPolaroid
                                ? `${Math.max(2, canvasMin * 0.004)}px`
                                : `${rad}px`;
                      return (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            borderRadius: clipRadius,
                            border: !isPolaroid && bw > 0 ? `${bw}px solid ${el.borderColor}` : undefined,
                            boxShadow: el.shadow || isPolaroid ? "0 10px 24px rgba(0,0,0,0.42)" : undefined,
                            background: isPolaroid ? "#faf9f6" : "#1e222b",
                            padding: isPolaroid ? `${Math.max(4, Math.min(wPx, hPx) * 0.06)}px ${Math.max(4, Math.min(wPx, hPx) * 0.06)}px ${Math.max(14, hPx * 0.19)}px` : 0,
                            overflow: "hidden",
                            boxSizing: "border-box",
                            position: "relative",
                          }}
                        >
                          <div style={{ width: "100%", height: "100%", overflow: "hidden", position: "relative", background: "#1e222b" }}>
                            {photoItem ? (
                              <img
                                src={studioApi.getProLayoutPhotoUrl(
                                  photoItem.id,
                                  getRecipeSignature(photoItem.recipe),
                                  canvasZoom > 1.4 ? 2400 : 1600
                                )}
                                alt={photoItem.fileName}
                                draggable={false}
                                style={{
                                  width: "100%",
                                  height: "100%",
                                  objectFit: "cover",
                                  objectPosition: `${50 - el.panX * 50}% ${50 - el.panY * 50}%`,
                                  transform: el.zoom !== 1 ? `scale(${el.zoom})` : undefined,
                                  pointerEvents: "none",
                                }}
                              />
                            ) : (
                              <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "#64748b", fontSize: 10, textAlign: "center", padding: 4 }}>
                                Drop photo
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {/* BRAND LOGO / IMAGE ASSET */}
                    {el.type === "image" && (
                      el.tintColor ? (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            backgroundColor: el.tintColor,
                            WebkitMaskImage: `url("${studioApi.getBrandAssetFileUrl(el.assetId)}")`,
                            maskImage: `url("${studioApi.getBrandAssetFileUrl(el.assetId)}")`,
                            WebkitMaskSize: "contain",
                            maskSize: "contain",
                            WebkitMaskRepeat: "no-repeat",
                            maskRepeat: "no-repeat",
                            WebkitMaskPosition: "center",
                            maskPosition: "center",
                            pointerEvents: "none",
                          }}
                        />
                      ) : (
                        <img src={studioApi.getBrandAssetFileUrl(el.assetId)} alt={el.name} draggable={false} style={{ width: "100%", height: "100%", objectFit: "contain", pointerEvents: "none" }} />
                      )
                    )}

                    {/* SHAPE ELEMENT */}
                    {el.type === "shape" && (
                      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center" }}>
                        {el.shapeKind === "line" ? (
                          <div style={{ width: "100%", height: Math.max(2, (el.strokeWidth / 1000) * canvasMin), background: el.fillColor !== "transparent" ? el.fillColor : el.strokeColor }} />
                        ) : (
                          <div
                            style={{
                              width: "100%",
                              height: "100%",
                              borderRadius: el.shapeKind === "circle" ? "50%" : (el.radiusPx / 1000) * canvasMin,
                              background: el.fillColor === "transparent" ? "transparent" : el.fillColor,
                              border: el.strokeWidth > 0 && el.strokeColor !== "transparent" ? `${Math.max(1, (el.strokeWidth / 1000) * canvasMin)}px solid ${el.strokeColor}` : undefined,
                              boxSizing: "border-box",
                            }}
                          />
                        )}
                      </div>
                    )}

                    {/* TEXT ELEMENT (Direct Inline Editing + Pro Typography WYSIWYG!) */}
                    {el.type === "text" && (() => {
                      const fontFamCss = resolveCssFont(el.fontFamily, el.fontId, el.fontDisplayName);
                      const fontPx = Math.max(8, canvasMin * (el.fontSizePct / 100));
                      const displayText = applyTextCase(el.text, el.textCase);
                      const scale = canvasMin / 1000;
                      const gradParts = el.textGradient?.includes(",") ? el.textGradient.split(",").map((s) => s.trim()) : null;
                      const hasGrad = Boolean(gradParts && gradParts.length >= 2);
                      const hasBg = Boolean(el.bgColor && el.bgColor !== "transparent");

                      // Build layered text-shadow (Neon Glow + 3D Extrude + Classic Shadow)
                      const shadows: string[] = [];
                      if (el.extrudeDepth && el.extrudeDepth > 0) {
                        const depthPx = Math.max(1, Math.round(el.extrudeDepth * scale));
                        const exCol = el.extrudeColor || "#e11d48";
                        for (let s = 1; s <= Math.min(18, depthPx); s++) {
                          shadows.push(`${s}px ${s}px 0 ${exCol}`);
                        }
                      }
                      if (el.glowColor && el.glowBlur && el.glowBlur > 0) {
                        const gb = Math.max(2, el.glowBlur * scale);
                        shadows.push(`0 0 ${gb * 0.4}px ${el.glowColor}`, `0 0 ${gb}px ${el.glowColor}`, `0 0 ${gb * 1.6}px ${el.glowColor}`);
                      }
                      if (el.shadow) {
                        shadows.push(`2px 3px ${Math.max(3, (el.shadowBlur ?? 6) * scale)}px ${el.shadowColor || "rgba(0,0,0,0.7)"}`);
                      }
                      const textShadowCss = shadows.length > 0 ? shadows.join(", ") : undefined;
                      const decor = [el.underline ? "underline" : "", el.strikethrough ? "line-through" : ""].filter(Boolean).join(" ") || "none";

                      const isNativeWeightFont = Boolean(
                        el.fontId &&
                          !el.fontId.startsWith("os_") &&
                          /(bold|black|heavy)/i.test(el.fontDisplayName || "")
                      );
                      const resolvedFontWeight = isNativeWeightFont ? 400 : el.fontWeight === "bold" ? 700 : 400;
                      const sharedTextStyle: React.CSSProperties = {
                        fontFamily: fontFamCss,
                        fontSize: fontPx,
                        fontWeight: resolvedFontWeight,
                        fontStyle: el.fontStyle === "italic" ? "italic" : "normal",
                        fontSynthesis: "weight style",
                        textDecoration: decor,
                        textDecorationColor: el.color,
                        letterSpacing: `${el.letterSpacing * 0.04}em`,
                        lineHeight: el.lineHeight ?? 1.25,
                        color: el.color,
                        textAlign: el.align,
                      };

                      if (isEditingText) {
                        return (
                          <textarea
                            autoFocus
                            value={el.text}
                            onChange={(e) => updateElement(el.id, { text: e.target.value }, false)}
                            onBlur={() => setEditingTextId(null)}
                            style={{
                              ...sharedTextStyle,
                              width: "100%",
                              height: "100%",
                              background: "rgba(15,23,42,0.55)",
                              border: "1px dashed #38bdf8",
                              borderRadius: 4,
                              outline: "none",
                              resize: "none",
                              padding: "2px 4px",
                              boxSizing: "border-box",
                            }}
                          />
                        );
                      }

                      // Curved / Arc Text via crisp SVG textPath (supports Align, Top/Mid/Bottom, B/I/U/S & Gradient!)
                      if (Math.abs(el.curveDeg ?? 0) > 2 && !el.verticalText) {
                        const deg = Math.max(-160, Math.min(160, el.curveDeg ?? 0));
                        const bend = (deg / 160) * hPx * 0.9;
                        const pathId = `arc_${el.id}`;
                        const gradId = `tgrad_${el.id}`;
                        const yBase =
                          el.verticalAlign === "top"
                            ? Math.max(fontPx * 0.85, hPx * 0.25 + (deg > 0 ? bend * 0.35 : 0))
                            : el.verticalAlign === "bottom"
                              ? Math.min(hPx - 4, hPx * 0.88 - (deg < 0 ? -bend * 0.35 : 0))
                              : deg > 0
                                ? hPx * 0.7
                                : hPx * 0.32;
                        const dPath = `M ${wPx * 0.04} ${yBase} Q ${wPx * 0.5} ${yBase - bend} ${wPx * 0.96} ${yBase}`;
                        const tpOffset = el.align === "left" ? "2%" : el.align === "right" ? "98%" : "50%";
                        const tpAnchor = el.align === "left" ? "start" : el.align === "right" ? "end" : "middle";
                        return (
                          <svg
                            width={wPx}
                            height={hPx}
                            style={{
                              overflow: "visible",
                              display: "block",
                              transform: el.slantDeg ? `skewY(${el.slantDeg}deg)` : undefined,
                            }}
                          >
                            <defs>
                              <path id={pathId} d={dPath} fill="none" />
                              {hasGrad && (
                                <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
                                  <stop offset="0%" stopColor={gradParts![0]} />
                                  <stop offset="100%" stopColor={gradParts![1]} />
                                </linearGradient>
                              )}
                            </defs>
                            <text
                              fill={hasGrad ? `url(#${gradId})` : el.color}
                              fontFamily={fontFamCss}
                              fontSize={fontPx}
                              fontWeight={resolvedFontWeight}
                              fontStyle={el.fontStyle === "italic" ? "italic" : "normal"}
                              textDecoration={decor}
                              letterSpacing={`${el.letterSpacing * 0.04}em`}
                              stroke={el.strokeWidth && el.strokeWidth > 0 ? el.strokeColor || "#000" : undefined}
                              strokeWidth={el.strokeWidth ? Math.max(0.5, el.strokeWidth * scale * 2) : undefined}
                              strokeLinejoin="round"
                              paintOrder="stroke"
                              style={{ textShadow: textShadowCss, fontSynthesis: "weight style" }}
                            >
                              <textPath href={`#${pathId}`} startOffset={tpOffset} textAnchor={tpAnchor}>
                                {displayText.replace(/\n/g, " ")}
                              </textPath>
                            </text>
                          </svg>
                        );
                      }

                      const vAlignCss = el.verticalAlign === "top" ? "flex-start" : el.verticalAlign === "bottom" ? "flex-end" : "center";
                      const hAlignCss = el.align === "left" ? "flex-start" : el.align === "right" ? "flex-end" : "center";
                      const bgFill = hasBg ? hexToRgba(el.bgColor!, el.bgOpacity ?? 0.85) : "transparent";
                      const padPx = hasBg ? Math.max(3, (el.bgPadding ?? 8) * scale) : 4;
                      const radPx = hasBg ? Math.min(Math.min(wPx, hPx) * 0.5, (el.bgRadius ?? 8) * scale) : 0;
                      return (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            display: "flex",
                            alignItems: vAlignCss,
                            justifyContent: hAlignCss,
                            background: bgFill,
                            borderRadius: radPx,
                            padding: `${padPx}px`,
                            boxSizing: "border-box",
                            position: "relative",
                          }}
                        >
                          <LayeredStyledText
                            idKey={el.id}
                            text={displayText}
                            baseStyle={{
                              ...sharedTextStyle,
                              whiteSpace: "pre-wrap",
                              writingMode: el.verticalText ? "vertical-rl" : undefined,
                              textOrientation: el.verticalText ? "upright" : undefined,
                            }}
                            color={el.color}
                            textGradient={el.textGradient}
                            textGradientAngle={el.textGradientAngle}
                            strokeWidth={el.strokeWidth}
                            strokeColor={el.strokeColor}
                            strokeStyle={el.strokeStyle}
                            outerStrokeWidth={el.outerStrokeWidth}
                            outerStrokeColor={el.outerStrokeColor}
                            extrudeDepth={el.extrudeDepth}
                            extrudeColor={el.extrudeColor}
                            extrudeAngle={el.extrudeAngle}
                            extrudeEndColor={el.extrudeEndColor}
                            backingExtrudeDepth={el.backingExtrudeDepth}
                            backingExtrudeColor={el.backingExtrudeColor}
                            dieCutWidth={el.dieCutWidth}
                            dieCutColor={el.dieCutColor}
                            innerBevel={el.innerBevel}
                            slantDeg={el.slantDeg}
                            glowColor={el.glowColor}
                            glowBlur={el.glowBlur}
                            shadow={el.shadow}
                            shadowColor={el.shadowColor}
                            shadowBlur={el.shadowBlur}
                            scale={scale}
                          />
                        </div>
                      );
                    })()}

                    {/* EXIF ELEMENT (True Photoshop FX Layer Stack — 100% Parity with 300 DPI PIL!) */}
                    {el.type === "exif" && (() => {
                      const scale = canvasMin / 1000;
                      const rawExif = formatExifPreview(
                        el.sourceItemId ? itemsById.get(el.sourceItemId) : sourceItems[0],
                        el.showCamera,
                        el.showLens,
                        el.showExposure
                      );
                      const displayExif = applyTextCase(rawExif, el.textCase);
                      const hasBg = Boolean(el.bgColor && el.bgColor !== "transparent");
                      const fontFamCss = resolveCssFont(el.fontFamily ?? "mono", el.fontId, el.fontDisplayName);
                      const fontPx = Math.max(7, canvasMin * (el.fontSizePct / 100));
                      const resolvedWeight = el.fontId && !el.fontId.startsWith("os_") ? 400 : el.fontWeight === "bold" ? 700 : 400;
                      return (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: el.align === "left" ? "flex-start" : el.align === "right" ? "flex-end" : "center",
                            background: hasBg ? hexToRgba(el.bgColor!, el.bgOpacity ?? 0.85) : "transparent",
                            borderRadius: hasBg ? Math.min(Math.min(wPx, hPx) * 0.5, (el.bgRadius ?? 8) * scale) : 0,
                            padding: hasBg ? `${Math.max(2, (el.bgPadding ?? 8) * scale)}px` : "0 4px",
                            boxSizing: "border-box",
                            overflow: "visible",
                          }}
                        >
                          <LayeredStyledText
                            idKey={el.id}
                            text={displayExif}
                            baseStyle={{
                              fontFamily: fontFamCss,
                              fontSize: fontPx,
                              fontWeight: resolvedWeight,
                              fontStyle: el.fontStyle === "italic" ? "italic" : "normal",
                              letterSpacing: `${(el.letterSpacing ?? 1.5) * 0.04}em`,
                              lineHeight: 1.25,
                              textAlign: el.align,
                              whiteSpace: "pre-wrap",
                              wordBreak: "break-word",
                              maxWidth: "100%",
                            }}
                            color={el.color}
                            textGradient={el.textGradient}
                            textGradientAngle={el.textGradientAngle}
                            strokeWidth={el.strokeWidth}
                            strokeColor={el.strokeColor}
                            strokeStyle={el.strokeStyle}
                            outerStrokeWidth={el.outerStrokeWidth}
                            outerStrokeColor={el.outerStrokeColor}
                            extrudeDepth={el.extrudeDepth}
                            extrudeColor={el.extrudeColor}
                            extrudeAngle={el.extrudeAngle}
                            extrudeEndColor={el.extrudeEndColor}
                            backingExtrudeDepth={el.backingExtrudeDepth}
                            backingExtrudeColor={el.backingExtrudeColor}
                            dieCutWidth={el.dieCutWidth}
                            dieCutColor={el.dieCutColor}
                            innerBevel={el.innerBevel}
                            slantDeg={el.slantDeg}
                            glowColor={el.glowColor}
                            glowBlur={el.glowBlur}
                            shadow={el.shadow}
                            shadowColor={el.shadowColor}
                            shadowBlur={el.shadowBlur}
                            scale={scale}
                          />
                        </div>
                      );
                    })()}
                  </div>

                  {/* 8 Resize Handles + Top Rotate Handle + Dedicated ⇄ Swap Handle (Single Selection) */}
                  {isSelected && selectedIds.length === 1 && !el.locked && !isPanning && !isEditingText && (
                    <>
                      {(["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const).map((h) => (
                        <div
                          key={h}
                          title="Resize (Shift = Lock Ratio · Alt = Scale from Center)"
                          style={{
                            position: "absolute",
                            width: 9,
                            height: 9,
                            background: "#ffffff",
                            border: "1.5px solid #0284c7",
                            borderRadius: 2,
                            zIndex: 30,
                            left: h.includes("w") ? -5 : h.includes("e") ? "calc(100% - 4px)" : "calc(50% - 4.5px)",
                            top: h.includes("n") ? -5 : h.includes("s") ? "calc(100% - 4px)" : "calc(50% - 4.5px)",
                            cursor: `${h}-resize`,
                          }}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            dragSnapshotRef.current = doc;
                            dragRef.current = {
                              kind: "resize",
                              elId: el.id,
                              handle: h,
                              startClientX: e.clientX,
                              startClientY: e.clientY,
                              origX: el.x,
                              origY: el.y,
                              origW: el.w,
                              origH: el.h,
                            };
                          }}
                        />
                      ))}

                      {/* Top Rotate Handle */}
                      <div
                        title="Drag to rotate (Shift = 15° snap)"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          const paper = paperRef.current;
                          if (!paper) return;
                          const rect = paper.getBoundingClientRect();
                          const cx = rect.left + (el.x + el.w * 0.5) * rect.width;
                          const cy = rect.top + (el.y + el.h * 0.5) * rect.height;
                          dragSnapshotRef.current = doc;
                          dragRef.current = {
                            kind: "rotate",
                            elId: el.id,
                            centerX: cx,
                            centerY: cy,
                            startAngle: (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI,
                            origRot: el.rotationDeg,
                          };
                        }}
                        style={{
                          position: "absolute",
                          top: -24,
                          left: "calc(50% - 9px)",
                          width: 18,
                          height: 18,
                          borderRadius: "50%",
                          background: "#0284c7",
                          color: "#ffffff",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "grab",
                          zIndex: 31,
                        }}
                      >
                        <RotateCw size={10} />
                      </div>

                      {/* Dedicated ⇄ Photo Swap Handle (conflict-free with Adobe Alt+Drag Copy!) */}
                      {el.type === "photo" && (
                        <div
                          title="Drag onto another photo frame to Swap photos"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            dragRef.current = {
                              kind: "swap",
                              sourceId: el.id,
                              startClientX: e.clientX,
                              startClientY: e.clientY,
                            };
                          }}
                          style={{
                            position: "absolute",
                            top: 6,
                            right: 6,
                            padding: "3px 6px",
                            borderRadius: 999,
                            background: "rgba(16,185,129,0.92)",
                            color: "#ffffff",
                            fontSize: 9.5,
                            fontWeight: 700,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 3,
                            cursor: "grab",
                            boxShadow: "0 2px 8px rgba(0,0,0,0.45)",
                            zIndex: 32,
                          }}
                        >
                          <ArrowLeftRight size={10} /> Swap
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}

            {/* Illustrator Draggable Cyan Ruler Guides */}
            {(currentPage.guides ?? []).map((g) => (
              <div
                key={g.id}
                title="Drag to move Guide · Double-click or drag off artboard to delete"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  dragRef.current = { kind: "guide", guideId: g.id, axis: g.axis };
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  updateCurrentPage((p) => ({ ...p, guides: (p.guides ?? []).filter((it) => it.id !== g.id) }), true);
                }}
                style={
                  g.axis === "x"
                    ? {
                        position: "absolute",
                        left: g.pos * paperRect.w - 2,
                        top: 0,
                        bottom: 0,
                        width: 5,
                        cursor: "col-resize",
                        zIndex: 52,
                        display: "flex",
                        justifyContent: "center",
                      }
                    : {
                        position: "absolute",
                        top: g.pos * paperRect.h - 2,
                        left: 0,
                        right: 0,
                        height: 5,
                        cursor: "row-resize",
                        zIndex: 52,
                        display: "flex",
                        alignItems: "center",
                      }
                }
              >
                <div
                  style={
                    g.axis === "x"
                      ? { width: 1, height: "100%", background: "#22d3ee", boxShadow: "0 0 3px rgba(34,211,238,0.8)" }
                      : { height: 1, width: "100%", background: "#22d3ee", boxShadow: "0 0 3px rgba(34,211,238,0.8)" }
                  }
                />
              </div>
            ))}

            {/* Drag-to-Create Preview Box (U / F Tools) */}
            {createRect && (
              <div
                style={{
                  position: "absolute",
                  left: createRect.x * paperRect.w,
                  top: createRect.y * paperRect.h,
                  width: createRect.w * paperRect.w,
                  height: createRect.h * paperRect.h,
                  border: "1.5px dashed #38bdf8",
                  background: "rgba(56,189,248,0.16)",
                  borderRadius: activeTool === "shape" && shapeDrawKind === "circle" ? "50%" : 0,
                  pointerEvents: "none",
                  zIndex: 62,
                }}
              />
            )}

            {/* Marquee Selection Box */}
            {marqueeRect && (
              <div
                style={{
                  position: "absolute",
                  left: marqueeRect.x * paperRect.w,
                  top: marqueeRect.y * paperRect.h,
                  width: marqueeRect.w * paperRect.w,
                  height: marqueeRect.h * paperRect.h,
                  border: "1.5px solid #38bdf8",
                  background: "rgba(56,189,248,0.14)",
                  pointerEvents: "none",
                  zIndex: 60,
                }}
              />
            )}

            {/* Smart Snap Lines */}
            {snapLines.x.map((sx, i) => (
              <div key={`sx-${i}`} style={{ position: "absolute", left: sx * paperRect.w, top: 0, bottom: 0, width: 1, background: "#f43f5e", pointerEvents: "none", zIndex: 55 }} />
            ))}
            {snapLines.y.map((sy, i) => (
              <div key={`sy-${i}`} style={{ position: "absolute", top: sy * paperRect.h, left: 0, right: 0, height: 1, background: "#f43f5e", pointerEvents: "none", zIndex: 55 }} />
            ))}

            {/* Illustrator Smart Spacing Badges */}
            {spacingBadges.map((b, i) => (
              <div
                key={`sp-${i}`}
                style={{
                  position: "absolute",
                  left: b.x * paperRect.w,
                  top: b.y * paperRect.h,
                  transform: "translate(-50%, -50%)",
                  background: "#ec4899",
                  color: "#ffffff",
                  fontSize: 9.5,
                  fontWeight: 700,
                  padding: "1px 5px",
                  borderRadius: 4,
                  boxShadow: "0 2px 6px rgba(0,0,0,0.45)",
                  pointerEvents: "none",
                  zIndex: 65,
                }}
              >
                {b.label}
              </div>
            ))}

            {/* Bleed / Safe Guides */}
            {doc.showBleed && (
              <div style={{ position: "absolute", inset: "3%", border: "1px dashed rgba(251,191,36,0.75)", pointerEvents: "none", zIndex: 50 }} />
            )}

            {/* Album Center Fold Guide */}
            {doc.showCenterFold && (
              <div style={{ position: "absolute", left: "50%", top: 0, bottom: 0, width: 0, borderLeft: "1.5px dashed rgba(168,85,247,0.85)", pointerEvents: "none", zIndex: 50 }} />
            )}
          </div>
        </div>

        {/* Bottom Multi-Page Strip */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 12px", borderTop: "1px solid rgba(255,255,255,0.08)", background: "#12151c", overflowX: "auto" }}>
          {doc.pages.map((p, idx) => {
            const active = idx === pageIdx;
            return (
              <div
                key={p.id}
                onClick={() => { setPageIdx(idx); setSelectedIds([]); setEditingTextId(null); }}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "4px 9px",
                  borderRadius: 6,
                  cursor: "pointer",
                  fontSize: 11,
                  fontWeight: active ? 700 : 500,
                  border: active ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                  background: active ? "rgba(56,189,248,0.16)" : "rgba(255,255,255,0.03)",
                  color: active ? "#bae6fd" : "#94a3b8",
                }}
              >
                <span>{idx + 1}. {p.name}</span>
                {doc.pages.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      commitDoc((prev) => ({ ...prev, pages: prev.pages.filter((_, i) => i !== idx) }));
                      setPageIdx((cur) => Math.max(0, cur - (idx <= cur ? 1 : 0)));
                    }}
                    style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", padding: 0 }}
                  >
                    <Trash2 size={10} />
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            onClick={() => {
              commitDoc((prev) => ({
                ...prev,
                pages: [...prev.pages, { id: makeLayoutId("pg"), name: `Page ${prev.pages.length + 1}`, bgColor: currentPage.bgColor, elements: [] }],
              }));
              setPageIdx(doc.pages.length);
              setSelectedIds([]);
            }}
            style={{ padding: "4px 8px", borderRadius: 6, border: "1px dashed rgba(255,255,255,0.2)", background: "transparent", color: "#cbd5e1", fontSize: 11, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 }}
          >
            <Plus size={11} /> Page
          </button>
          <button
            type="button"
            onClick={() => {
              const dup: ProLayoutPage = {
                ...currentPage,
                id: makeLayoutId("pg"),
                name: `${currentPage.name} Copy`,
                elements: currentPage.elements.map((e) => ({ ...e, id: makeLayoutId(e.type.slice(0, 2)) })),
              };
              commitDoc((prev) => ({ ...prev, pages: [...prev.pages, dup] }));
              setPageIdx(doc.pages.length);
            }}
            style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.12)", background: "rgba(255,255,255,0.03)", color: "#cbd5e1", fontSize: 11, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4 }}
          >
            <Copy size={11} /> Duplicate
          </button>
        </div>
      </div>

      {/* ================= MODULAR RIGHT INSPECTOR ================= */}
      <ProLayoutInspector
        tab={inspectorTab}
        onTabChange={setInspectorTab}
        doc={doc}
        page={currentPage}
        selectedIds={selectedIds}
        selectedEl={selectedEl}
        sourceItems={sourceItems}
        savedTemplates={savedTemplates}
        savedProjects={savedProjects}
        activeProjectId={activeProjectId}
        lastAutoSavedAt={lastAutoSavedAt}
        onApplyStarterTemplate={(tpl: StarterLayoutTemplate) => {
          commitDoc(() => autoPopulateLayoutDoc(tpl.build(), sourceItems));
          setPageIdx(0);
          setSelectedIds([]);
        }}
        onApplySavedTemplate={(tpl: SavedProLayoutTemplate) => {
          commitDoc(() => autoPopulateLayoutDoc(tpl.document, sourceItems));
          setPageIdx(0);
          setSelectedIds([]);
        }}
        onSaveTemplate={async (name) => {
          const saved = await studioApi.saveProLayoutTemplate(name, doc);
          setSavedTemplates((prev) => [saved, ...prev]);
        }}
        onDeleteTemplate={async (id) => {
          await studioApi.deleteProLayoutTemplate(id);
          setSavedTemplates((prev) => prev.filter((t) => t.id !== id));
        }}
        onSaveProject={async (name) => {
          const saved = await studioApi.saveProLayoutProject(name, { ...doc, name }, activeProjectId);
          setActiveProjectId(saved.id);
          setSavedProjects((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
        }}
        onLoadProject={(proj) => {
          commitDoc(() => proj.document);
          setActiveProjectId(proj.id);
          setPageIdx(0);
          setSelectedIds([]);
        }}
        onDeleteProject={async (id) => {
          await studioApi.deleteProLayoutProject(id);
          if (activeProjectId === id) setActiveProjectId(null);
          setSavedProjects((prev) => prev.filter((p) => p.id !== id));
        }}
        onExportProjectJson={handleExportProjectJson}
        onImportProjectJson={handleImportProjectJson}
        gridCount={gridCount}
        gridVariant={gridVariant}
        gridMargin={gridMargin}
        gridGap={gridGap}
        onApplySmartGrid={handleApplySmartGrid}
        onAutoFillPage={(overwrite) => updateCurrentPage((p) => autoPopulateLayoutPage(p, sourceItems, overwrite))}
        onAutoFillAllPages={(overwrite) => commitDoc((prev) => autoPopulateLayoutDoc(prev, sourceItems, overwrite))}
        onUpdateElement={updateElement}
        onAutoFitPhoto={(el) => {
          const item = el.itemId ? itemsById.get(el.itemId) : undefined;
          const fitted = autoFitPhotoFrameRatio(el, item, doc.widthPx, doc.heightPx);
          updateElement(el.id, fitted, true);
        }}
        onUpdatePage={(patch, pushUndo = true) => updateCurrentPage((p) => ({ ...p, ...patch }), pushUndo)}
        onSelectElement={(id) => {
          setSelectedIds([id]);
          setInspectorTab("props");
        }}
        onMoveLayer={(id, dir) => {
          updateCurrentPage((p) => {
            const sorted = [...p.elements].sort((a, b) => a.zIndex - b.zIndex);
            const idx = sorted.findIndex((e) => e.id === id);
            if (idx < 0) return p;
            const swapIdx = dir === "up" ? idx + 1 : idx - 1;
            if (swapIdx < 0 || swapIdx >= sorted.length) return p;
            const tmp = sorted[idx].zIndex;
            sorted[idx] = { ...sorted[idx], zIndex: sorted[swapIdx].zIndex };
            sorted[swapIdx] = { ...sorted[swapIdx], zIndex: tmp };
            return { ...p, elements: sorted };
          });
        }}
        onReorderLayer={handleReorderLayer}
        onDeleteElement={(id) => deleteSelected([id])}
        recentSwatches={recentSwatches}
        onApplySwatchColor={applyColorToSelection}
        onApplyTextStyle={handleApplyTextStyle}
        systemFonts={systemFonts}
        onEnsureFontLoaded={ensureFontLoaded}
        brandAssets={brandAssets}
        onUploadBrandAsset={async (file) => {
          const created = await studioApi.uploadBrandAsset(file);
          setBrandAssets((prev) => [created, ...prev]);
        }}
        onAddBrandAssetToCanvas={addBrandAssetToCanvas}
        onDeleteBrandAsset={async (id) => {
          await studioApi.deleteBrandAsset(id);
          setBrandAssets((prev) => prev.filter((a) => a.id !== id));
        }}
        exportFormat={exportFormat}
        onExportFormatChange={setExportFormat}
        exportQuality={exportQuality}
        onExportQualityChange={setExportQuality}
        exportPrefix={exportPrefix}
        onExportPrefixChange={setExportPrefix}
        outputDir={outputDir}
        onOutputDirChange={setOutputDir}
        includeCropMarks={includeCropMarks}
        onIncludeCropMarksChange={setIncludeCropMarks}
        onPickOutputDir={onPickOutputDir}
        exporting={exporting}
        exportResult={exportResult}
        exportError={exportError}
        onRunExport={handleRunExport}
      />

      {/* Adobe Right-Click Context Menu */}
      {contextMenu && (
        <ProLayoutContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          hasSelection={selectedIds.length > 0}
          multiSelection={selectedIds.length >= 2}
          isLocked={Boolean(selectedEl?.locked)}
          hasClipboard={clipboardEls.length > 0}
          onClose={() => setContextMenu(null)}
          onDuplicate={handleDuplicate}
          onCopy={handleCopy}
          onPaste={() => handlePaste()}
          onArrange={handleArrange}
          onFlip={handleFlip}
          onGroup={handleGroupToggle}
          onToggleLock={() => {
            const selSet = new Set(selectedIds);
            const nextLocked = !selectedEl?.locked;
            updateCurrentPage((p) => ({
              ...p,
              elements: p.elements.map((e) => (selSet.has(e.id) ? { ...e, locked: nextLocked } : e)),
            }));
          }}
          onDelete={() => deleteSelected()}
        />
      )}
    </div>
  );
};
