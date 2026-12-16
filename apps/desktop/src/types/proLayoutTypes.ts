import type { CatalogItem } from "./studio";

export type ProLayoutCanvasPresetId =
  | "ig_4x5"
  | "story_9x16"
  | "album_spread_2x1"
  | "square_1x1"
  | "a4_portrait"
  | "a4_landscape"
  | "cinema_16x9"
  | "print_4x6"
  | "custom";

export type ProLayoutMaskShape = "rect" | "circle" | "arch" | "pill" | "polaroid";
export type ProLayoutBgMode = "solid" | "gradient" | "blur_photo" | "texture";
export type ProLayoutBgTexture = "paper_warm" | "linen" | "film_grain" | "dark_slate";
export type ProLayoutTemplateCategory = "editorial" | "wedding" | "lookbook" | "social" | "poster";
export type ProLayoutRulerUnit = "px" | "in" | "cm";
export type ProLayoutBlendMode = "normal" | "multiply" | "screen" | "overlay" | "soft-light" | "darken" | "lighten";
export type ProLayoutToolId = "select" | "text" | "shape" | "frame" | "hand" | "zoom" | "eyedropper";

export interface ProLayoutLayerFxShadow {
  enabled: boolean;
  offsetX: number; // canvas_min / 1000 units
  offsetY: number;
  blur: number;
  color: string;
  opacity: number; // 0..1
}

export interface ProLayoutGuide {
  id: string;
  axis: "x" | "y";
  pos: number; // normalized 0..1
}

export interface ProLayoutCanvasPreset {
  id: ProLayoutCanvasPresetId;
  label: string;
  widthPx: number;
  heightPx: number;
  dpi: number;
  isSpread?: boolean;
}

export const PRO_LAYOUT_CANVAS_PRESETS: ProLayoutCanvasPreset[] = [
  { id: "ig_4x5", label: "IG Portrait (4:5 · 2400×3000)", widthPx: 2400, heightPx: 3000, dpi: 300 },
  { id: "story_9x16", label: "Story / Poster (9:16 · 2160×3840)", widthPx: 2160, heightPx: 3840, dpi: 300 },
  { id: "album_spread_2x1", label: "Album Spread (12×24\" · 4800×2400)", widthPx: 4800, heightPx: 2400, dpi: 300, isSpread: true },
  { id: "square_1x1", label: "Square (1:1 · 2400×2400)", widthPx: 2400, heightPx: 2400, dpi: 300 },
  { id: "a4_portrait", label: "A4 Portrait (300 DPI · 2480×3508)", widthPx: 2480, heightPx: 3508, dpi: 300 },
  { id: "a4_landscape", label: "A4 Landscape (300 DPI · 3508×2480)", widthPx: 3508, heightPx: 2480, dpi: 300, isSpread: true },
  { id: "cinema_16x9", label: "Cinema (16:9 · 3840×2160)", widthPx: 3840, heightPx: 2160, dpi: 300 },
  { id: "print_4x6", label: "Print 4×6\" (300 DPI · 1200×1800)", widthPx: 1200, heightPx: 1800, dpi: 300 },
];

export interface ProLayoutElementBase {
  id: string;
  name: string;
  groupId?: string;
  x: number; // normalized 0..1
  y: number;
  w: number;
  h: number;
  rotationDeg: number;
  opacity: number;
  flipX?: boolean;
  flipY?: boolean;
  blendMode?: ProLayoutBlendMode;
  fxShadow?: ProLayoutLayerFxShadow;
  locked: boolean;
  hidden: boolean;
  zIndex: number;
}

export interface ProLayoutPhotoElement extends ProLayoutElementBase {
  type: "photo";
  itemId: string | null;
  panX: number; // -1..+1
  panY: number; // -1..+1
  zoom: number; // 1.0..4.0
  maskShape?: ProLayoutMaskShape;
  radiusPx: number;
  borderWidth: number;
  borderColor: string;
  shadow: boolean;
}

export interface ProLayoutImageElement extends ProLayoutElementBase {
  type: "image";
  assetId: string;
  tintColor?: string;
}

export type ProLayoutTextCase = "none" | "upper" | "lower" | "title";
export type ProLayoutVerticalAlign = "top" | "middle" | "bottom";
export type ProLayoutTextStyleCategory = "3d" | "editorial" | "thai" | "luxury" | "neon" | "retro" | "badge" | "wedding";
export type ProLayoutOutlineStyle = "round" | "sharp" | "soft";

export interface ProLayoutTextElement extends ProLayoutElementBase {
  type: "text";
  text: string;
  fontFamily: "sans" | "serif" | "mono";
  fontId?: string;
  fontDisplayName?: string;
  fontSizePct: number;
  fontWeight: "normal" | "bold";
  fontStyle?: "normal" | "italic";
  underline?: boolean;
  strikethrough?: boolean;
  textCase?: ProLayoutTextCase;
  verticalAlign?: ProLayoutVerticalAlign;
  verticalText?: boolean;
  letterSpacing: number;
  lineHeight?: number;
  color: string;
  textGradient?: string; // "hex1,hex2"
  textGradientAngle?: number;
  align: "left" | "center" | "right";
  bgColor?: string;
  bgOpacity?: number;
  bgRadius?: number;
  bgPadding?: number;
  strokeWidth?: number;
  strokeColor?: string;
  strokeStyle?: ProLayoutOutlineStyle;
  outerStrokeWidth?: number;
  outerStrokeColor?: string;
  shadow?: boolean;
  shadowColor?: string;
  shadowBlur?: number;
  glowColor?: string;
  glowBlur?: number;
  extrudeDepth?: number;
  extrudeColor?: string;
  extrudeAngle?: number; // 0..360 deg (default 135 = down-right, 215 = down-left)
  extrudeEndColor?: string; // Metallic gradient 3D side-wall end color
  backingExtrudeDepth?: number; // Outer sticker contour 3D extrusion (Chill / Tropical)
  backingExtrudeColor?: string;
  dieCutWidth?: number; // Outermost white die-cut sticker rim
  dieCutColor?: string;
  innerBevel?: number; // 0..10 glossy top/bottom face bevel
  slantDeg?: number; // -25..+25 poster perspective slant (skewY)
  curveDeg?: number; // -180..+180 (0 = straight)
}

export interface ProLayoutShapeElement extends ProLayoutElementBase {
  type: "shape";
  shapeKind: "rect" | "circle" | "line";
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  radiusPx: number;
}

export interface ProLayoutExifElement extends ProLayoutElementBase {
  type: "exif";
  sourceItemId: string | null;
  color: string;
  fontFamily?: "sans" | "serif" | "mono";
  fontId?: string;
  fontDisplayName?: string;
  fontSizePct: number;
  fontWeight?: "normal" | "bold";
  fontStyle?: "normal" | "italic";
  letterSpacing?: number;
  textCase?: ProLayoutTextCase;
  textGradient?: string;
  textGradientAngle?: number;
  bgColor?: string;
  bgOpacity?: number;
  bgRadius?: number;
  bgPadding?: number;
  strokeWidth?: number;
  strokeColor?: string;
  strokeStyle?: ProLayoutOutlineStyle;
  outerStrokeWidth?: number;
  outerStrokeColor?: string;
  shadow?: boolean;
  shadowColor?: string;
  shadowBlur?: number;
  glowColor?: string;
  glowBlur?: number;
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
  align: "left" | "center" | "right";
  showCamera: boolean;
  showLens: boolean;
  showExposure: boolean;
}

export type ProLayoutElement =
  | ProLayoutPhotoElement
  | ProLayoutImageElement
  | ProLayoutTextElement
  | ProLayoutShapeElement
  | ProLayoutExifElement;

export interface ProLayoutPage {
  id: string;
  name: string;
  bgMode?: ProLayoutBgMode;
  bgColor: string;
  bgGradient?: string;
  bgGradientAngle?: number;
  bgPhotoItemId?: string | null;
  bgOverlayOpacity?: number;
  bgTexture?: ProLayoutBgTexture;
  guides?: ProLayoutGuide[];
  elements: ProLayoutElement[];
}

export interface ProLayoutDocument {
  id: string;
  name: string;
  presetId: ProLayoutCanvasPresetId;
  widthPx: number;
  heightPx: number;
  dpi: number;
  showBleed: boolean;
  showCenterFold: boolean;
  pages: ProLayoutPage[];
}

export interface SavedProLayoutTemplate {
  id: string;
  name: string;
  createdAt: number;
  document: ProLayoutDocument;
}

export interface SystemFontInfo {
  id: string;
  family: string;
  style: string;
  displayName: string;
  category: "thai" | "serif" | "sans" | "script" | "mono";
  hasThai: boolean;
  isBold: boolean;
  isItalic: boolean;
  ext: string;
}

export interface BrandAssetItem {
  id: string;
  name: string;
  fileName: string;
  ext: string;
  width: number;
  height: number;
  createdAt: number;
}

export interface SavedProLayoutProject {
  id: string;
  name: string;
  presetId: string;
  pageCount: number;
  updatedAt: number;
  document: ProLayoutDocument;
}

export function makeLayoutId(prefix = "el"): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export interface StarterLayoutTemplate {
  id: string;
  label: string;
  tag: string;
  category?: ProLayoutTemplateCategory;
  presetId: ProLayoutCanvasPresetId;
  build: () => ProLayoutDocument;
}

export const PRO_LAYOUT_STARTER_TEMPLATES: StarterLayoutTemplate[] = [
  {
    id: "magazine_cover",
    label: "Magazine Cover",
    tag: "Editorial 4:5",
    presetId: "ig_4x5",
    build: () => ({
      id: makeLayoutId("doc"),
      name: "Magazine Cover",
      presetId: "ig_4x5",
      widthPx: 2400,
      heightPx: 3000,
      dpi: 300,
      showBleed: false,
      showCenterFold: false,
      pages: [
        {
          id: makeLayoutId("pg"),
          name: "Cover",
          bgColor: "#101216",
          elements: [
            {
              id: makeLayoutId("ph"),
              name: "Hero Photo",
              type: "photo",
              x: 0.05,
              y: 0.05,
              w: 0.9,
              h: 0.9,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: 1,
              itemId: null,
              panX: 0,
              panY: 0,
              zoom: 1,
              radiusPx: 0,
              borderWidth: 0,
              borderColor: "#ffffff",
              shadow: false,
            },
            {
              id: makeLayoutId("tx"),
              name: "Masthead Title",
              type: "text",
              x: 0.08,
              y: 0.07,
              w: 0.84,
              h: 0.12,
              rotationDeg: 0,
              opacity: 0.95,
              locked: false,
              hidden: false,
              zIndex: 2,
              text: "LUMINA",
              fontFamily: "serif",
              fontSizePct: 9.2,
              fontWeight: "bold",
              letterSpacing: 10,
              color: "#ffffff",
              align: "center",
            },
            {
              id: makeLayoutId("tx"),
              name: "Issue Subtitle",
              type: "text",
              x: 0.12,
              y: 0.84,
              w: 0.76,
              h: 0.06,
              rotationDeg: 0,
              opacity: 0.9,
              locked: false,
              hidden: false,
              zIndex: 3,
              text: "AUTUMN PORTRAIT EDITION · ISSUE 09",
              fontFamily: "sans",
              fontSizePct: 2.2,
              fontWeight: "bold",
              letterSpacing: 4,
              color: "#f8fafc",
              align: "center",
            },
            {
              id: makeLayoutId("ex"),
              name: "EXIF Credit",
              type: "exif",
              x: 0.12,
              y: 0.90,
              w: 0.76,
              h: 0.04,
              rotationDeg: 0,
              opacity: 0.85,
              locked: false,
              hidden: false,
              zIndex: 4,
              sourceItemId: null,
              color: "#e2e8f0",
              fontSizePct: 1.6,
              align: "center",
              showCamera: true,
              showLens: false,
              showExposure: true,
            },
          ],
        },
      ],
    }),
  },
  {
    id: "wedding_spread",
    label: "Wedding Spread",
    tag: "Album 2:1",
    presetId: "album_spread_2x1",
    build: () => ({
      id: makeLayoutId("doc"),
      name: "Wedding Spread",
      presetId: "album_spread_2x1",
      widthPx: 4800,
      heightPx: 2400,
      dpi: 300,
      showBleed: true,
      showCenterFold: true,
      pages: [
        {
          id: makeLayoutId("pg"),
          name: "Spread 01",
          bgColor: "#f8f6f2",
          elements: [
            {
              id: makeLayoutId("ph"),
              name: "Left Hero",
              type: "photo",
              x: 0.04,
              y: 0.08,
              w: 0.43,
              h: 0.84,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: 1,
              itemId: null,
              panX: 0,
              panY: 0,
              zoom: 1,
              radiusPx: 4,
              borderWidth: 0,
              borderColor: "#ffffff",
              shadow: true,
            },
            {
              id: makeLayoutId("ph"),
              name: "Right Top",
              type: "photo",
              x: 0.53,
              y: 0.08,
              w: 0.43,
              h: 0.48,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: 2,
              itemId: null,
              panX: 0,
              panY: 0,
              zoom: 1,
              radiusPx: 4,
              borderWidth: 0,
              borderColor: "#ffffff",
              shadow: true,
            },
            {
              id: makeLayoutId("ph"),
              name: "Right Bottom Left",
              type: "photo",
              x: 0.53,
              y: 0.60,
              w: 0.205,
              h: 0.32,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: 3,
              itemId: null,
              panX: 0,
              panY: 0,
              zoom: 1,
              radiusPx: 4,
              borderWidth: 0,
              borderColor: "#ffffff",
              shadow: false,
            },
            {
              id: makeLayoutId("ph"),
              name: "Right Bottom Right",
              type: "photo",
              x: 0.755,
              y: 0.60,
              w: 0.205,
              h: 0.32,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: 4,
              itemId: null,
              panX: 0,
              panY: 0,
              zoom: 1,
              radiusPx: 4,
              borderWidth: 0,
              borderColor: "#ffffff",
              shadow: false,
            },
          ],
        },
      ],
    }),
  },
  {
    id: "editorial_trio",
    label: "Editorial Trio",
    tag: "3 Photos 4:5",
    presetId: "ig_4x5",
    build: () => ({
      id: makeLayoutId("doc"),
      name: "Editorial Trio",
      presetId: "ig_4x5",
      widthPx: 2400,
      heightPx: 3000,
      dpi: 300,
      showBleed: false,
      showCenterFold: false,
      pages: [
        {
          id: makeLayoutId("pg"),
          name: "Page 1",
          bgColor: "#ffffff",
          elements: [
            {
              id: makeLayoutId("ph"),
              name: "Main Left",
              type: "photo",
              x: 0.06,
              y: 0.07,
              w: 0.54,
              h: 0.78,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: 1,
              itemId: null,
              panX: 0,
              panY: 0,
              zoom: 1,
              radiusPx: 8,
              borderWidth: 0,
              borderColor: "#ffffff",
              shadow: false,
            },
            {
              id: makeLayoutId("ph"),
              name: "Top Right",
              type: "photo",
              x: 0.63,
              y: 0.07,
              w: 0.31,
              h: 0.375,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: 2,
              itemId: null,
              panX: 0,
              panY: 0,
              zoom: 1,
              radiusPx: 8,
              borderWidth: 0,
              borderColor: "#ffffff",
              shadow: false,
            },
            {
              id: makeLayoutId("ph"),
              name: "Bottom Right",
              type: "photo",
              x: 0.63,
              y: 0.475,
              w: 0.31,
              h: 0.375,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: 3,
              itemId: null,
              panX: 0,
              panY: 0,
              zoom: 1,
              radiusPx: 8,
              borderWidth: 0,
              borderColor: "#ffffff",
              shadow: false,
            },
            {
              id: makeLayoutId("ex"),
              name: "EXIF Footer",
              type: "exif",
              x: 0.06,
              y: 0.89,
              w: 0.88,
              h: 0.05,
              rotationDeg: 0,
              opacity: 0.85,
              locked: false,
              hidden: false,
              zIndex: 4,
              sourceItemId: null,
              color: "#475569",
              fontSizePct: 1.7,
              align: "center",
              showCamera: true,
              showLens: true,
              showExposure: true,
            },
          ],
        },
      ],
    }),
  },
  {
    id: "lookbook_2x2",
    label: "Lookbook 2×2",
    tag: "4 Photos 4:5",
    presetId: "ig_4x5",
    build: () => ({
      id: makeLayoutId("doc"),
      name: "Lookbook 2×2",
      presetId: "ig_4x5",
      widthPx: 2400,
      heightPx: 3000,
      dpi: 300,
      showBleed: false,
      showCenterFold: false,
      pages: [
        {
          id: makeLayoutId("pg"),
          name: "Lookbook",
          bgColor: "#14161b",
          elements: [
            {
              id: makeLayoutId("tx"),
              name: "Header",
              type: "text",
              x: 0.06,
              y: 0.04,
              w: 0.88,
              h: 0.06,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: 5,
              text: "LOOKBOOK · 2026 COLLECTION",
              fontFamily: "sans",
              fontSizePct: 2.5,
              fontWeight: "bold",
              letterSpacing: 5,
              color: "#f8fafc",
              align: "center",
            },
            ...[
              [0.06, 0.13],
              [0.52, 0.13],
              [0.06, 0.54],
              [0.52, 0.54],
            ].map(([x, y], idx) => ({
              id: makeLayoutId("ph"),
              name: `Photo ${idx + 1}`,
              type: "photo" as const,
              x,
              y,
              w: 0.42,
              h: 0.38,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: idx + 1,
              itemId: null,
              panX: 0,
              panY: 0,
              zoom: 1,
              radiusPx: 10,
              borderWidth: 0,
              borderColor: "#ffffff",
              shadow: true,
            })),
          ],
        },
      ],
    }),
  },
  {
    id: "ig_story_poster",
    label: "IG Story Poster",
    tag: "9:16 Vertical",
    presetId: "story_9x16",
    build: () => ({
      id: makeLayoutId("doc"),
      name: "IG Story Poster",
      presetId: "story_9x16",
      widthPx: 2160,
      heightPx: 3840,
      dpi: 300,
      showBleed: false,
      showCenterFold: false,
      pages: [
        {
          id: makeLayoutId("pg"),
          name: "Story",
          bgColor: "#18181b",
          bgGradient: "#18181b,#2e1065",
          elements: [
            {
              id: makeLayoutId("ph"),
              name: "Story Hero",
              type: "photo",
              x: 0.08,
              y: 0.12,
              w: 0.84,
              h: 0.62,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: 1,
              itemId: null,
              panX: 0,
              panY: 0,
              zoom: 1,
              radiusPx: 18,
              borderWidth: 3,
              borderColor: "#ffffff",
              shadow: true,
            },
            {
              id: makeLayoutId("tx"),
              name: "Headline",
              type: "text",
              x: 0.08,
              y: 0.78,
              w: 0.84,
              h: 0.08,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: 2,
              text: "GOLDEN HOUR MEMORIES",
              fontFamily: "serif",
              fontSizePct: 4.5,
              fontWeight: "bold",
              letterSpacing: 3,
              color: "#ffffff",
              align: "center",
            },
            {
              id: makeLayoutId("ex"),
              name: "EXIF Stamp",
              type: "exif",
              x: 0.08,
              y: 0.87,
              w: 0.84,
              h: 0.04,
              rotationDeg: 0,
              opacity: 0.8,
              locked: false,
              hidden: false,
              zIndex: 3,
              sourceItemId: null,
              color: "#cbd5e1",
              fontSizePct: 1.8,
              align: "center",
              showCamera: true,
              showLens: false,
              showExposure: true,
            },
          ],
        },
      ],
    }),
  },
  {
    id: "four_cut_strip",
    label: "4-Cut Photo Strip",
    tag: "4 Photos 9:16",
    presetId: "story_9x16",
    build: () => ({
      id: makeLayoutId("doc"),
      name: "4-Cut Photo Strip",
      presetId: "story_9x16",
      widthPx: 2160,
      heightPx: 3840,
      dpi: 300,
      showBleed: false,
      showCenterFold: false,
      pages: [
        {
          id: makeLayoutId("pg"),
          name: "Strip",
          bgColor: "#ffffff",
          elements: [
            ...[0.05, 0.265, 0.48, 0.695].map((y, idx) => ({
              id: makeLayoutId("ph"),
              name: `Cut ${idx + 1}`,
              type: "photo" as const,
              x: 0.1,
              y,
              w: 0.8,
              h: 0.195,
              rotationDeg: 0,
              opacity: 1,
              locked: false,
              hidden: false,
              zIndex: idx + 1,
              itemId: null,
              panX: 0,
              panY: 0,
              zoom: 1,
              radiusPx: 6,
              borderWidth: 0,
              borderColor: "#ffffff",
              shadow: false,
            })),
            {
              id: makeLayoutId("tx"),
              name: "Strip Caption",
              type: "text",
              x: 0.1,
              y: 0.915,
              w: 0.8,
              h: 0.05,
              rotationDeg: 0,
              opacity: 0.9,
              locked: false,
              hidden: false,
              zIndex: 5,
              text: "AMEZI LUMINA STUDIO · 2026",
              fontFamily: "mono",
              fontSizePct: 2.1,
              fontWeight: "bold",
              letterSpacing: 3,
              color: "#1e293b",
              align: "center",
            },
          ],
        },
      ],
    }),
  },
];

export function autoPopulateLayoutDoc(
  doc: ProLayoutDocument,
  sourceItems: CatalogItem[],
  overwrite = false
): ProLayoutDocument {
  if (sourceItems.length === 0) return doc;
  let cursor = 0;
  const firstId = sourceItems[0]?.id ?? null;
  return {
    ...doc,
    pages: doc.pages.map((p) => ({
      ...p,
      elements: p.elements.map((el) => {
        if (el.type === "photo" && (overwrite || !el.itemId)) {
          const picked = sourceItems[cursor % sourceItems.length];
          cursor += 1;
          return { ...el, itemId: picked.id };
        }
        if (el.type === "exif" && (overwrite || !el.sourceItemId)) {
          return { ...el, sourceItemId: firstId };
        }
        return el;
      }),
    })),
  };
}

export function autoPopulateLayoutPage(
  page: ProLayoutPage,
  sourceItems: CatalogItem[],
  overwrite = false
): ProLayoutPage {
  if (sourceItems.length === 0) return page;
  let cursor = 0;
  const firstId = sourceItems[0]?.id ?? null;
  return {
    ...page,
    elements: page.elements.map((el) => {
      if (el.type === "photo" && (overwrite || !el.itemId)) {
        const picked = sourceItems[cursor % sourceItems.length];
        cursor += 1;
        return { ...el, itemId: picked.id };
      }
      if (el.type === "exif" && (overwrite || !el.sourceItemId)) {
        return { ...el, sourceItemId: firstId };
      }
      return el;
    }),
  };
}
