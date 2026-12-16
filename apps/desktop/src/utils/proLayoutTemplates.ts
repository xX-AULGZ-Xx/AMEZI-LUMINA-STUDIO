/**
 * Phase 140: Pro Layout Studio v2.0 — 20+ Categorized Studio Templates.
 */

import {
  PRO_LAYOUT_CANVAS_PRESETS,
  PRO_LAYOUT_STARTER_TEMPLATES,
  makeLayoutId,
  type ProLayoutCanvasPresetId,
  type ProLayoutDocument,
  type ProLayoutElement,
  type ProLayoutMaskShape,
  type ProLayoutPhotoElement,
  type ProLayoutTextElement,
  type ProLayoutTemplateCategory,
  type StarterLayoutTemplate,
} from "../types/proLayoutTypes";

function ph(
  name: string,
  x: number,
  y: number,
  w: number,
  h: number,
  zIndex: number,
  extra: Partial<ProLayoutPhotoElement> = {}
): ProLayoutPhotoElement {
  return {
    id: makeLayoutId("ph"),
    name,
    type: "photo",
    x,
    y,
    w,
    h,
    rotationDeg: 0,
    opacity: 1,
    locked: false,
    hidden: false,
    zIndex,
    itemId: null,
    panX: 0,
    panY: 0,
    zoom: 1,
    maskShape: "rect",
    radiusPx: 0,
    borderWidth: 0,
    borderColor: "#ffffff",
    shadow: false,
    ...extra,
  };
}

function tx(
  name: string,
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
  zIndex: number,
  extra: Partial<ProLayoutTextElement> = {}
): ProLayoutTextElement {
  return {
    id: makeLayoutId("tx"),
    name,
    type: "text",
    x,
    y,
    w,
    h,
    rotationDeg: 0,
    opacity: 1,
    locked: false,
    hidden: false,
    zIndex,
    text,
    fontFamily: "sans",
    fontSizePct: 3.4,
    fontWeight: "normal",
    letterSpacing: 1,
    color: "#111827",
    align: "center",
    ...extra,
  };
}

function docFrom(
  name: string,
  presetId: ProLayoutCanvasPresetId,
  page: {
    name?: string;
    bgMode?: "solid" | "gradient" | "blur_photo" | "texture";
    bgColor: string;
    bgGradient?: string;
    bgGradientAngle?: number;
    bgTexture?: "paper_warm" | "linen" | "film_grain" | "dark_slate";
    elements: ProLayoutElement[];
  }
): ProLayoutDocument {
  const preset = PRO_LAYOUT_CANVAS_PRESETS.find((p) => p.id === presetId) ?? PRO_LAYOUT_CANVAS_PRESETS[0];
  return {
    id: makeLayoutId("doc"),
    name,
    presetId,
    widthPx: preset.widthPx,
    heightPx: preset.heightPx,
    dpi: preset.dpi,
    showBleed: false,
    showCenterFold: Boolean(preset.isSpread),
    pages: [
      {
        id: makeLayoutId("pg"),
        name: page.name ?? "Page 1",
        bgMode: page.bgMode ?? (page.bgGradient ? "gradient" : "solid"),
        bgColor: page.bgColor,
        bgGradient: page.bgGradient,
        bgGradientAngle: page.bgGradientAngle,
        bgTexture: page.bgTexture,
        elements: page.elements,
      },
    ],
  };
}

// Tag existing 6 Phase 139 templates with categories
const BASE_TAGGED: StarterLayoutTemplate[] = PRO_LAYOUT_STARTER_TEMPLATES.map((t) => {
  const cat: ProLayoutTemplateCategory =
    t.id === "magazine_cover"
      ? "editorial"
      : t.id === "wedding_spread" || t.id === "storyboard_6up"
        ? "wedding"
        : t.id === "lookbook_diptych"
          ? "lookbook"
          : t.id === "ig_story_duo"
            ? "social"
            : "poster";
  return { ...t, category: cat };
});

const EXTRA_PRO_TEMPLATES: StarterLayoutTemplate[] = [
  {
    id: "arch_romance_spread",
    label: "Arch Romance Spread",
    tag: "Wedding 2:1",
    category: "wedding",
    presetId: "album_spread_2x1",
    build: () =>
      docFrom("Arch Romance Spread", "album_spread_2x1", {
        name: "Spread 1",
        bgMode: "texture",
        bgColor: "#f7f3ec",
        bgTexture: "paper_warm",
        elements: [
          ph("Arch Portrait", 0.08, 0.1, 0.34, 0.8, 1, { maskShape: "arch", shadow: true }),
          ph("Detail Top", 0.54, 0.1, 0.38, 0.42, 2),
          ph("Detail Bottom Left", 0.54, 0.56, 0.18, 0.34, 3),
          ph("Detail Bottom Right", 0.74, 0.56, 0.18, 0.34, 4),
          tx("Couple Title", "FOREVER & ALWAYS", 0.04, 0.91, 0.42, 0.06, 5, {
            fontFamily: "serif",
            fontSizePct: 2.3,
            letterSpacing: 5,
            color: "#3f3830",
          }),
        ],
      }),
  },
  {
    id: "minimal_vows",
    label: "Minimal Vows Album",
    tag: "Wedding 2:1",
    category: "wedding",
    presetId: "album_spread_2x1",
    build: () =>
      docFrom("Minimal Vows Album", "album_spread_2x1", {
        name: "Vows",
        bgMode: "texture",
        bgColor: "#fcfbf8",
        bgTexture: "linen",
        elements: [
          ph("Left Hero", 0.04, 0.07, 0.43, 0.86, 1),
          ph("Right Inset", 0.58, 0.16, 0.32, 0.56, 2, { shadow: true }),
          tx("Vow Quote", "“Two souls with but a single thought.”", 0.55, 0.76, 0.38, 0.08, 3, {
            fontFamily: "serif",
            fontSizePct: 2.2,
            color: "#4b453e",
          }),
        ],
      }),
  },
  {
    id: "ceremony_collage",
    label: "Ceremony 5-Up",
    tag: "Wedding 2:1",
    category: "wedding",
    presetId: "album_spread_2x1",
    build: () =>
      docFrom("Ceremony 5-Up", "album_spread_2x1", {
        name: "Ceremony",
        bgColor: "#ffffff",
        elements: [
          ph("Main", 0.03, 0.06, 0.44, 0.88, 1),
          ph("Top L", 0.49, 0.06, 0.23, 0.42, 2),
          ph("Top R", 0.74, 0.06, 0.23, 0.42, 3),
          ph("Bot L", 0.49, 0.52, 0.23, 0.42, 4),
          ph("Bot R", 0.74, 0.52, 0.23, 0.42, 5),
        ],
      }),
  },
  {
    id: "fashion_feature",
    label: "Fashion Feature",
    tag: "Editorial 4:5",
    category: "editorial",
    presetId: "ig_4x5",
    build: () =>
      docFrom("Fashion Feature", "ig_4x5", {
        name: "Feature",
        bgMode: "texture",
        bgColor: "#f4f1ea",
        bgTexture: "paper_warm",
        elements: [
          tx("Header", "NOIR / STUDIO", 0.06, 0.04, 0.88, 0.08, 1, {
            fontFamily: "serif",
            fontSizePct: 5.5,
            fontWeight: "bold",
            letterSpacing: 7,
            color: "#18181b",
          }),
          ph("Main Look", 0.08, 0.14, 0.58, 0.76, 2),
          ph("Inset Circle", 0.62, 0.52, 0.32, 0.26, 3, {
            maskShape: "circle",
            borderWidth: 5,
            borderColor: "#f4f1ea",
            shadow: true,
          }),
          tx("Note", "AUTUMN COLLECTION\nBANGKOK 2026", 0.69, 0.16, 0.26, 0.16, 4, {
            fontFamily: "mono",
            fontSizePct: 1.7,
            align: "left",
            color: "#3f3f46",
          }),
        ],
      }),
  },
  {
    id: "monochrome_monograph",
    label: "Monochrome Monograph",
    tag: "Editorial 4:5",
    category: "editorial",
    presetId: "ig_4x5",
    build: () =>
      docFrom("Monochrome Monograph", "ig_4x5", {
        name: "Monograph",
        bgMode: "texture",
        bgColor: "#111215",
        bgTexture: "dark_slate",
        elements: [
          ph("Hero Frame", 0.11, 0.12, 0.78, 0.66, 1, { borderWidth: 3, borderColor: "#e4e4e7" }),
          tx("Title", "SILENCE & LIGHT", 0.1, 0.81, 0.8, 0.07, 2, {
            fontFamily: "serif",
            fontSizePct: 3.8,
            letterSpacing: 6,
            color: "#f4f4f5",
          }),
          tx("Sub", "SERIES IV · FINE ART ARCHIVE", 0.1, 0.89, 0.8, 0.04, 3, {
            fontFamily: "mono",
            fontSizePct: 1.6,
            letterSpacing: 3,
            color: "#a1a1aa",
          }),
        ],
      }),
  },
  {
    id: "minimal_gallery",
    label: "Minimal Gallery Matte",
    tag: "Editorial 1:1",
    category: "editorial",
    presetId: "square_1x1",
    build: () =>
      docFrom("Minimal Gallery Matte", "square_1x1", {
        name: "Gallery",
        bgColor: "#f9f9f7",
        elements: [
          ph("Artwork", 0.14, 0.12, 0.72, 0.68, 1, { shadow: true }),
          tx("Caption", "EXHIBITION PRINT · EDITION 1/25", 0.14, 0.85, 0.72, 0.05, 2, {
            fontFamily: "mono",
            fontSizePct: 1.8,
            letterSpacing: 3,
            color: "#52525b",
          }),
        ],
      }),
  },
  {
    id: "studio_grid_4up",
    label: "Lookbook 4-Up Grid",
    tag: "Lookbook 4:5",
    category: "lookbook",
    presetId: "ig_4x5",
    build: () =>
      docFrom("Lookbook 4-Up Grid", "ig_4x5", {
        name: "Lookbook",
        bgColor: "#ffffff",
        elements: [
          ph("Look 1", 0.05, 0.05, 0.435, 0.41, 1),
          ph("Look 2", 0.515, 0.05, 0.435, 0.41, 2),
          ph("Look 3", 0.05, 0.48, 0.435, 0.41, 3),
          ph("Look 4", 0.515, 0.48, 0.435, 0.41, 4),
          tx("Brand Footer", "LOOKBOOK 2026 · AMEZI STUDIO", 0.05, 0.915, 0.9, 0.05, 5, {
            fontFamily: "sans",
            fontSizePct: 2.0,
            fontWeight: "bold",
            letterSpacing: 4,
            color: "#18181b",
          }),
        ],
      }),
  },
  {
    id: "cinema_frame_16x9",
    label: "Cinema Still 16:9",
    tag: "Lookbook 16:9",
    category: "lookbook",
    presetId: "cinema_16x9",
    build: () =>
      docFrom("Cinema Still 16:9", "cinema_16x9", {
        name: "Cinema",
        bgColor: "#090a0d",
        elements: [
          ph("Still 1", 0.03, 0.11, 0.455, 0.78, 1),
          ph("Still 2", 0.515, 0.11, 0.455, 0.78, 2),
          tx("Slate", "SCENE 04 — GOLDEN HOUR", 0.03, 0.91, 0.94, 0.06, 3, {
            fontFamily: "mono",
            fontSizePct: 2.1,
            letterSpacing: 5,
            color: "#d4d4d8",
          }),
        ],
      }),
  },
  {
    id: "artist_contact_sheet",
    label: "Film Contact Strip",
    tag: "Lookbook A4",
    category: "lookbook",
    presetId: "a4_portrait",
    build: () =>
      docFrom("Film Contact Strip", "a4_portrait", {
        name: "Contact",
        bgMode: "texture",
        bgColor: "#141416",
        bgTexture: "film_grain",
        elements: [
          tx("Roll", "KODAK PORTRA 400 · ROLL 12", 0.06, 0.03, 0.88, 0.04, 1, {
            fontFamily: "mono",
            fontSizePct: 1.9,
            letterSpacing: 4,
            color: "#fbbf24",
            align: "left",
          }),
          ph("F1", 0.06, 0.09, 0.42, 0.27, 2),
          ph("F2", 0.52, 0.09, 0.42, 0.27, 3),
          ph("F3", 0.06, 0.39, 0.42, 0.27, 4),
          ph("F4", 0.52, 0.39, 0.42, 0.27, 5),
          ph("F5", 0.06, 0.69, 0.42, 0.27, 6),
          ph("F6", 0.52, 0.69, 0.42, 0.27, 7),
        ],
      }),
  },
  {
    id: "polaroid_stack_story",
    label: "Polaroid Scrapbook",
    tag: "Social 9:16",
    category: "social",
    presetId: "story_9x16",
    build: () =>
      docFrom("Polaroid Scrapbook", "story_9x16", {
        name: "Polaroid Story",
        bgMode: "gradient",
        bgColor: "#f5ebe0",
        bgGradient: "#f5ebe0,#e3d5ca",
        bgGradientAngle: 155,
        elements: [
          ph("Snap 1", 0.08, 0.09, 0.66, 0.36, 1, {
            maskShape: "polaroid" as ProLayoutMaskShape,
            rotationDeg: -4,
            shadow: true,
          }),
          ph("Snap 2", 0.26, 0.44, 0.66, 0.36, 2, {
            maskShape: "polaroid" as ProLayoutMaskShape,
            rotationDeg: 3.5,
            shadow: true,
          }),
          tx("Story Note", "WEEKEND MEMORIES", 0.1, 0.85, 0.8, 0.07, 3, {
            fontFamily: "serif",
            fontSizePct: 4.2,
            letterSpacing: 4,
            color: "#43362c",
          }),
        ],
      }),
  },
  {
    id: "blur_mood_story",
    label: "Blur Backdrop Story",
    tag: "Social 9:16",
    category: "social",
    presetId: "story_9x16",
    build: () =>
      docFrom("Blur Backdrop Story", "story_9x16", {
        name: "Blur Story",
        bgMode: "blur_photo",
        bgColor: "#0f172a",
        elements: [
          ph("Center Card", 0.1, 0.16, 0.8, 0.62, 1, {
            radiusPx: 22,
            borderWidth: 4,
            borderColor: "#ffffff",
            shadow: true,
          }),
          tx("Headline", "NEW STORY", 0.1, 0.06, 0.8, 0.07, 2, {
            fontFamily: "sans",
            fontSizePct: 4.8,
            fontWeight: "bold",
            letterSpacing: 6,
            color: "#ffffff",
            shadow: true,
          }),
          tx("Swipe", "AMEZI LUMINA STUDIO", 0.1, 0.83, 0.8, 0.05, 3, {
            fontFamily: "mono",
            fontSizePct: 2.1,
            letterSpacing: 4,
            color: "#e2e8f0",
          }),
        ],
      }),
  },
  {
    id: "square_trio",
    label: "Square Trio Grid",
    tag: "Social 1:1",
    category: "social",
    presetId: "square_1x1",
    build: () =>
      docFrom("Square Trio Grid", "square_1x1", {
        name: "Trio",
        bgColor: "#ffffff",
        elements: [
          ph("Left Tall", 0.04, 0.04, 0.54, 0.92, 1, { radiusPx: 10 }),
          ph("Top Right", 0.61, 0.04, 0.35, 0.445, 2, { radiusPx: 10 }),
          ph("Bot Right", 0.61, 0.515, 0.35, 0.445, 3, { radiusPx: 10 }),
        ],
      }),
  },
  {
    id: "quote_portrait_4x5",
    label: "Arch Portrait + Quote",
    tag: "Social 4:5",
    category: "social",
    presetId: "ig_4x5",
    build: () =>
      docFrom("Arch Portrait + Quote", "ig_4x5", {
        name: "Arch Quote",
        bgMode: "gradient",
        bgColor: "#1f2937",
        bgGradient: "#1f2937,#0f172a",
        bgGradientAngle: 160,
        elements: [
          ph("Arch Photo", 0.16, 0.08, 0.68, 0.66, 1, { maskShape: "arch", shadow: true }),
          tx("Quote", "Light makes photography.\nEmbrace light.", 0.1, 0.78, 0.8, 0.14, 2, {
            fontFamily: "serif",
            fontSizePct: 3.1,
            lineHeight: 1.35,
            color: "#f8fafc",
          }),
        ],
      }),
  },
  {
    id: "event_poster_a4",
    label: "Studio Event Poster",
    tag: "Poster A4",
    category: "poster",
    presetId: "a4_portrait",
    build: () =>
      docFrom("Studio Event Poster", "a4_portrait", {
        name: "Poster",
        bgMode: "gradient",
        bgColor: "#0c0a09",
        bgGradient: "#1c1917,#0c0a09",
        bgGradientAngle: 180,
        elements: [
          ph("Poster Hero", 0.07, 0.16, 0.86, 0.6, 1, { radiusPx: 12 }),
          tx("Event Title", "PORTRAIT SHOWCASE", 0.06, 0.04, 0.88, 0.1, 2, {
            fontFamily: "sans",
            fontSizePct: 5.2,
            fontWeight: "bold",
            letterSpacing: 5,
            color: "#fafaf9",
            shadow: true,
          }),
          tx("Date Line", "24 DECEMBER 2026 · CHIANG RAI GALLERY", 0.06, 0.8, 0.88, 0.06, 3, {
            fontFamily: "mono",
            fontSizePct: 2.1,
            letterSpacing: 3,
            color: "#fbbf24",
          }),
          tx("Footer", "FREE ADMISSION · DOORS OPEN 18:00", 0.06, 0.88, 0.88, 0.05, 4, {
            fontFamily: "sans",
            fontSizePct: 1.8,
            letterSpacing: 3,
            color: "#a8a29e",
          }),
        ],
      }),
  },
  {
    id: "vintage_postcard_4x6",
    label: "4×6 Vintage Postcard",
    tag: "Print 4×6\"",
    category: "poster",
    presetId: "print_4x6",
    build: () =>
      docFrom("4×6 Vintage Postcard", "print_4x6", {
        name: "Postcard",
        bgMode: "texture",
        bgColor: "#f8f4ec",
        bgTexture: "paper_warm",
        elements: [
          ph("Postcard Photo", 0.07, 0.06, 0.86, 0.72, 1, { borderWidth: 4, borderColor: "#ffffff", shadow: true }),
          tx("Greeting", "GREETINGS FROM STUDIO", 0.08, 0.81, 0.84, 0.08, 2, {
            fontFamily: "serif",
            fontSizePct: 4.1,
            fontWeight: "bold",
            letterSpacing: 4,
            color: "#292524",
          }),
          tx("Stamp", "EST. 2026 · 300 DPI PRINT", 0.08, 0.9, 0.84, 0.05, 3, {
            fontFamily: "mono",
            fontSizePct: 2.0,
            letterSpacing: 3,
            color: "#78716c",
          }),
        ],
      }),
  },
];

export const ALL_PRO_LAYOUT_TEMPLATES: StarterLayoutTemplate[] = [
  ...BASE_TAGGED,
  ...EXTRA_PRO_TEMPLATES,
];
