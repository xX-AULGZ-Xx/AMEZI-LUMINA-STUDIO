/**
 * Phase 142: Pro Typography Studio — 16+ 1-Click Visual Text Style Presets & Text Case Helper.
 */

import type {
  ProLayoutExifElement,
  ProLayoutTextCase,
  ProLayoutTextElement,
  ProLayoutTextStyleCategory,
} from "../types/proLayoutTypes";

export interface ProLayoutTextStylePreset {
  id: string;
  label: string;
  sampleText: string;
  category: ProLayoutTextStyleCategory;
  preferredFontName?: string;
  patch: Partial<ProLayoutTextElement>;
}

export function applyTextCase(text: string, textCase?: ProLayoutTextCase): string {
  if (!text) return "";
  if (textCase === "upper") return text.toUpperCase();
  if (textCase === "lower") return text.toLowerCase();
  if (textCase === "title") {
    return text.replace(/\b([a-zA-Z])(\w*)/g, (_, a: string, b: string) => a.toUpperCase() + b.toLowerCase());
  }
  return text;
}

/** Reset visual effect fields before applying a new style preset so old effects never leak */
export const CLEAN_TEXT_STYLE_RESET: Partial<ProLayoutTextElement> = {
  fontStyle: "normal",
  underline: false,
  strikethrough: false,
  textCase: "none",
  verticalText: false,
  textGradient: undefined,
  textGradientAngle: 135,
  bgColor: undefined,
  bgOpacity: 0.85,
  bgRadius: 8,
  bgPadding: 8,
  strokeWidth: 0,
  strokeColor: "#000000",
  outerStrokeWidth: 0,
  outerStrokeColor: "#ffffff",
  shadow: false,
  shadowColor: "#000000",
  shadowBlur: 6,
  glowColor: undefined,
  glowBlur: 0,
  extrudeDepth: 0,
  extrudeColor: "#000000",
  extrudeAngle: 135,
  extrudeEndColor: undefined,
  backingExtrudeDepth: 0,
  backingExtrudeColor: "#0f172a",
  dieCutWidth: 0,
  dieCutColor: "#ffffff",
  innerBevel: 0,
  slantDeg: 0,
  curveDeg: 0,
};

export const PRO_LAYOUT_TEXT_STYLES: ProLayoutTextStylePreset[] = [
  // EDITORIAL
  {
    id: "vogue_masthead",
    label: "Vogue Masthead",
    sampleText: "LUMINA",
    category: "editorial",
    patch: {
      fontFamily: "serif",
      fontWeight: "bold",
      fontSizePct: 7.5,
      letterSpacing: 8,
      textCase: "upper",
      color: "#ffffff",
      shadow: true,
      shadowColor: "#000000",
      shadowBlur: 8,
    },
  },
  {
    id: "tokyo_vertical",
    label: "Tokyo Vertical",
    sampleText: "AUTUMN",
    category: "editorial",
    patch: {
      fontFamily: "serif",
      fontWeight: "bold",
      fontSizePct: 4.0,
      letterSpacing: 4,
      verticalText: true,
      textCase: "upper",
      color: "#f8fafc",
      bgColor: "#0f172a",
      bgOpacity: 0.72,
      bgRadius: 4,
    },
  },
  {
    id: "cinema_subtitle",
    label: "Cinema Sub",
    sampleText: "Scene 04 · Golden Hour",
    category: "editorial",
    patch: {
      fontFamily: "sans",
      fontStyle: "italic",
      fontWeight: "normal",
      fontSizePct: 3.1,
      letterSpacing: 1.5,
      color: "#fef08a",
      strokeWidth: 1.5,
      strokeColor: "#000000",
      shadow: true,
      shadowBlur: 6,
    },
  },

  // LUXURY GOLD & METALLIC
  {
    id: "royal_gold",
    label: "Royal Gold",
    sampleText: "LUXURY",
    category: "luxury",
    patch: {
      fontFamily: "serif",
      fontWeight: "bold",
      fontSizePct: 6.2,
      letterSpacing: 6,
      textCase: "upper",
      color: "#f59e0b",
      textGradient: "#fef08a,#b45309",
      textGradientAngle: 155,
      shadow: true,
      shadowColor: "#000000",
      shadowBlur: 8,
    },
  },
  {
    id: "champagne_foil",
    label: "Champagne Foil",
    sampleText: "SIGNATURE",
    category: "luxury",
    patch: {
      fontFamily: "serif",
      fontStyle: "italic",
      fontWeight: "bold",
      fontSizePct: 5.0,
      letterSpacing: 3,
      color: "#fde68a",
      textGradient: "#fffbeb,#d97706",
      textGradientAngle: 120,
      glowColor: "#f59e0b",
      glowBlur: 8,
    },
  },
  {
    id: "chrome_silver",
    label: "Chrome Silver",
    sampleText: "STUDIO",
    category: "luxury",
    patch: {
      fontFamily: "sans",
      fontWeight: "bold",
      fontSizePct: 5.8,
      letterSpacing: 6,
      textCase: "upper",
      color: "#e2e8f0",
      textGradient: "#ffffff,#64748b",
      textGradientAngle: 180,
      strokeWidth: 1.5,
      strokeColor: "#0f172a",
    },
  },

  // NEON & GLOW
  {
    id: "cyber_pink",
    label: "Neon Pink",
    sampleText: "NIGHT",
    category: "neon",
    patch: {
      fontFamily: "sans",
      fontWeight: "bold",
      fontSizePct: 5.8,
      letterSpacing: 5,
      textCase: "upper",
      color: "#fdf2f8",
      textGradient: "#f472b6,#a855f7",
      textGradientAngle: 135,
      glowColor: "#ec4899",
      glowBlur: 18,
    },
  },
  {
    id: "electric_cyan",
    label: "Electric Cyan",
    sampleText: "GLOW",
    category: "neon",
    patch: {
      fontFamily: "sans",
      fontWeight: "bold",
      fontSizePct: 5.8,
      letterSpacing: 6,
      textCase: "upper",
      color: "#ecfeff",
      strokeWidth: 1.5,
      strokeColor: "#06b6d4",
      glowColor: "#22d3ee",
      glowBlur: 20,
    },
  },
  {
    id: "sunset_vibe",
    label: "Sunset Neon",
    sampleText: "SUMMER",
    category: "neon",
    patch: {
      fontFamily: "sans",
      fontStyle: "italic",
      fontWeight: "bold",
      fontSizePct: 5.6,
      letterSpacing: 3,
      textCase: "upper",
      color: "#fb923c",
      textGradient: "#fde047,#f43f5e",
      textGradientAngle: 135,
      glowColor: "#f43f5e",
      glowBlur: 14,
    },
  },

  // RETRO POSTER & 3D EXTRUDE
  {
    id: "retro_3d_pop",
    label: "3D Retro Pop",
    sampleText: "RETRO",
    category: "retro",
    patch: {
      fontFamily: "sans",
      fontWeight: "bold",
      fontSizePct: 6.4,
      letterSpacing: 3,
      textCase: "upper",
      color: "#fef08a",
      strokeWidth: 2.5,
      strokeColor: "#1e1b4b",
      extrudeDepth: 10,
      extrudeColor: "#e11d48",
    },
  },
  {
    id: "double_sticker",
    label: "Sticker Outline",
    sampleText: "FRESH!",
    category: "retro",
    patch: {
      fontFamily: "sans",
      fontWeight: "bold",
      fontSizePct: 6.0,
      letterSpacing: 2,
      textCase: "upper",
      color: "#38bdf8",
      strokeWidth: 2.5,
      strokeColor: "#0f172a",
      outerStrokeWidth: 7,
      outerStrokeColor: "#ffffff",
      shadow: true,
      shadowBlur: 6,
    },
  },
  {
    id: "arched_vintage",
    label: "Arched Badge",
    sampleText: "PORTRAIT CLUB",
    category: "retro",
    patch: {
      fontFamily: "serif",
      fontWeight: "bold",
      fontSizePct: 4.2,
      letterSpacing: 5,
      textCase: "upper",
      color: "#fef3c7",
      curveDeg: 58,
      shadow: true,
      shadowBlur: 5,
    },
  },

  // MINIMAL BADGE & PILL
  {
    id: "dark_pill_tag",
    label: "Dark Pill Tag",
    sampleText: "NEW COLLECTION",
    category: "badge",
    patch: {
      fontFamily: "sans",
      fontWeight: "bold",
      fontSizePct: 2.6,
      letterSpacing: 4,
      textCase: "upper",
      color: "#ffffff",
      bgColor: "#0f172a",
      bgOpacity: 0.88,
      bgRadius: 99,
      bgPadding: 14,
    },
  },
  {
    id: "cream_label",
    label: "Cream Label",
    sampleText: "EDITION 01",
    category: "badge",
    patch: {
      fontFamily: "mono",
      fontWeight: "bold",
      fontSizePct: 2.5,
      letterSpacing: 3,
      textCase: "upper",
      color: "#1c1917",
      bgColor: "#f5f5f4",
      bgOpacity: 0.94,
      bgRadius: 6,
      bgPadding: 10,
    },
  },

  // WEDDING & ROMANTIC
  {
    id: "wedding_vows",
    label: "Wedding Serif",
    sampleText: "Forever & Always",
    category: "wedding",
    patch: {
      fontFamily: "serif",
      fontStyle: "italic",
      fontWeight: "normal",
      fontSizePct: 4.8,
      letterSpacing: 2,
      color: "#fffbeb",
      shadow: true,
      shadowColor: "#292524",
      shadowBlur: 6,
    },
  },
  {
    id: "wedding_arch_crest",
    label: "Wedding Arch",
    sampleText: "SAVE THE DATE",
    category: "wedding",
    patch: {
      fontFamily: "serif",
      fontWeight: "normal",
      fontSizePct: 3.4,
      letterSpacing: 6,
      textCase: "upper",
      color: "#fef3c7",
      curveDeg: 45,
      underline: false,
    },
  },
];


// Phase 142b: Additional 10 Thai & Studio Text Styles (Total: 26 Styles)
PRO_LAYOUT_TEXT_STYLES.push(
  {
    id: "thai_magazine_cover",
    label: "ปกนิตยสารไทย",
    sampleText: "เสน่ห์แสงเหนือ",
    category: "thai",
    preferredFontName: "Chonburi",
    patch: {
      fontFamily: "serif",
      fontWeight: "bold",
      fontSizePct: 6.0,
      letterSpacing: 2,
      color: "#ffffff",
      shadow: true,
      shadowColor: "#000000",
      shadowBlur: 10,
    },
  },
  {
    id: "thai_wedding_gold",
    label: "การ์ดแต่งงานไทย",
    sampleText: "พิธีมงคลสมรส",
    category: "thai",
    preferredFontName: "Chonburi",
    patch: {
      fontFamily: "serif",
      fontWeight: "bold",
      fontSizePct: 5.2,
      letterSpacing: 2,
      color: "#fde68a",
      textGradient: "#fef9c3,#b45309",
      textGradientAngle: 150,
      shadow: true,
      shadowColor: "#292524",
      shadowBlur: 6,
    },
  },
  {
    id: "thai_cafe_board",
    label: "ป้ายคาเฟ่มินิมอล",
    sampleText: "เมนูแนะนำวันนี้",
    category: "thai",
    preferredFontName: "Sriracha",
    patch: {
      fontFamily: "sans",
      fontWeight: "bold",
      fontSizePct: 3.4,
      letterSpacing: 1.5,
      color: "#fef3c7",
      bgColor: "#292524",
      bgOpacity: 0.92,
      bgRadius: 10,
      bgPadding: 12,
    },
  },
  {
    id: "thai_concert_neon",
    label: "โปสเตอร์คอนเสิร์ต",
    sampleText: "คืนแสงสี",
    category: "thai",
    preferredFontName: "Kanit Black",
    patch: {
      fontFamily: "sans",
      fontWeight: "bold",
      fontSizePct: 6.4,
      letterSpacing: 2,
      color: "#f472b6",
      textGradient: "#fde047,#ec4899",
      textGradientAngle: 135,
      strokeWidth: 2,
      strokeColor: "#1e1b4b",
      glowColor: "#ec4899",
      glowBlur: 18,
    },
  },
  {
    id: "thai_cute_sticker",
    label: "สติกเกอร์ขอบขาว",
    sampleText: "น่ารักมาก!",
    category: "thai",
    preferredFontName: "Mitr Bold",
    patch: {
      fontFamily: "sans",
      fontWeight: "bold",
      fontSizePct: 5.4,
      letterSpacing: 1,
      color: "#fb7185",
      strokeWidth: 2,
      strokeColor: "#881337",
      outerStrokeWidth: 8,
      outerStrokeColor: "#ffffff",
      shadow: true,
      shadowBlur: 6,
    },
  },
  {
    id: "thai_vertical_editorial",
    label: "แฟชั่นแนวตั้งไทย",
    sampleText: "ฤดูหนาว",
    category: "thai",
    patch: {
      fontFamily: "serif",
      fontWeight: "bold",
      fontSizePct: 4.2,
      letterSpacing: 2,
      verticalText: true,
      color: "#ffffff",
      bgColor: "#0f172a",
      bgOpacity: 0.72,
      bgRadius: 4,
    },
  },
  {
    id: "cinema_ticket_mono",
    label: "Cinema Ticket",
    sampleText: "ADMIT ONE · ROW A 09",
    category: "badge",
    patch: {
      fontFamily: "mono",
      fontWeight: "bold",
      fontSizePct: 2.4,
      letterSpacing: 3,
      textCase: "upper",
      color: "#1c1917",
      bgColor: "#fef3c7",
      bgOpacity: 0.96,
      bgRadius: 4,
      bgPadding: 10,
    },
  },
  {
    id: "film_date_stamp",
    label: "Film Date Stamp",
    sampleText: "'26 12 16",
    category: "retro",
    patch: {
      fontFamily: "mono",
      fontWeight: "bold",
      fontSizePct: 3.2,
      letterSpacing: 3,
      color: "#fb923c",
      glowColor: "#ea580c",
      glowBlur: 10,
    },
  },
  {
    id: "streetwear_drop",
    label: "Streetwear Drop",
    sampleText: "LIMITED DROP",
    category: "retro",
    patch: {
      fontFamily: "sans",
      fontStyle: "italic",
      fontWeight: "bold",
      fontSizePct: 5.8,
      letterSpacing: 3,
      textCase: "upper",
      color: "#ffffff",
      extrudeDepth: 10,
      extrudeColor: "#0284c7",
      strokeWidth: 2,
      strokeColor: "#0f172a",
    },
  },
  {
    id: "editorial_pull_quote",
    label: "Magazine Quote",
    sampleText: "“Captured in natural light.”",
    category: "editorial",
    patch: {
      fontFamily: "serif",
      fontStyle: "italic",
      fontWeight: "normal",
      fontSizePct: 3.6,
      letterSpacing: 1,
      color: "#f8fafc",
      underline: true,
      shadow: true,
      shadowBlur: 6,
    },
  }
);

const USER_TEXT_STYLES_KEY = "amezi_pro_layout_user_text_styles_v1";

export function loadUserTextStyles(): ProLayoutTextStylePreset[] {
  try {
    const raw = localStorage.getItem(USER_TEXT_STYLES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveUserTextStyle(name: string, el: ProLayoutTextElement): ProLayoutTextStylePreset[] {
  const cleanName = (name || "My Text Style").trim().slice(0, 40);
  const {
    id: _id,
    name: _name,
    type: _type,
    x: _x,
    y: _y,
    w: _w,
    h: _h,
    zIndex: _z,
    locked: _l,
    hidden: _h2,
    groupId: _g,
    text,
    ...stylePatch
  } = el;
  const entry: ProLayoutTextStylePreset = {
    id: `uts_${Date.now().toString(36)}`,
    label: cleanName,
    sampleText: (text || cleanName).slice(0, 18),
    category: "editorial",
    patch: stylePatch,
  };
  const next = [entry, ...loadUserTextStyles()].slice(0, 30);
  try {
    localStorage.setItem(USER_TEXT_STYLES_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota
  }
  return next;
}

export function deleteUserTextStyle(id: string): ProLayoutTextStylePreset[] {
  const next = loadUserTextStyles().filter((s) => s.id !== id);
  try {
    localStorage.setItem(USER_TEXT_STYLES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}


// Phase 143: 6 Signature 3D Cinema & Sticker Text Styles (Ref 1–4 + 2 Bonus Metallic 3D)
PRO_LAYOUT_TEXT_STYLES.unshift(
  {
    id: "good_vibes_3d",
    label: "Good Vibes 3D",
    sampleText: "GOOD THINGS",
    category: "3d",
    preferredFontName: "Titan One",
    patch: {
      fontFamily: "sans",
      fontWeight: "bold",
      fontSizePct: 6.4,
      letterSpacing: 1.5,
      textCase: "upper",
      color: "#fef3c7",
      strokeWidth: 1.5,
      strokeColor: "#ea580c",
      strokeStyle: "round",
      extrudeDepth: 8,
      extrudeColor: "#fb923c",
      extrudeEndColor: "#ea580c",
      extrudeAngle: 145,
      outerStrokeWidth: 3.5,
      outerStrokeColor: "#1d4ed8",
      backingExtrudeDepth: 12,
      backingExtrudeColor: "#1e1b4b",
      slantDeg: -7,
      shadow: true,
      shadowColor: "#1e1b4b",
      shadowBlur: 6,
    },
  },
  {
    id: "tropical_crush_3d",
    label: "Tropical Crush 3D",
    sampleText: "TROPICAL",
    category: "3d",
    preferredFontName: "Luckiest Guy",
    patch: {
      fontFamily: "sans",
      fontWeight: "bold",
      fontSizePct: 6.4,
      letterSpacing: 1.5,
      textCase: "upper",
      color: "#fde047",
      textGradient: "#fef08a,#f59e0b",
      textGradientAngle: 180,
      innerBevel: 6,
      strokeWidth: 1.5,
      strokeColor: "#d97706",
      strokeStyle: "round",
      extrudeDepth: 9,
      extrudeColor: "#ea580c",
      extrudeEndColor: "#9a3412",
      extrudeAngle: 120,
      outerStrokeWidth: 11,
      outerStrokeColor: "#0284c7",
      backingExtrudeDepth: 11,
      backingExtrudeColor: "#0c4a6e",
      dieCutWidth: 5,
      dieCutColor: "#ffffff",
      slantDeg: -5,
      shadow: true,
      shadowColor: "#000000",
      shadowBlur: 10,
    },
  },
  {
    id: "chill_3d_pop",
    label: "Chill 3D Pop",
    sampleText: "Chill",
    category: "3d",
    preferredFontName: "Lilita One",
    patch: {
      fontFamily: "sans",
      fontStyle: "italic",
      fontWeight: "bold",
      fontSizePct: 7.2,
      letterSpacing: 1,
      color: "#ffffff",
      textGradient: "#ffffff,#e2e8f0",
      textGradientAngle: 180,
      innerBevel: 7,
      strokeWidth: 1.0,
      strokeColor: "#cbd5e1",
      strokeStyle: "round",
      extrudeDepth: 8,
      extrudeColor: "#cbd5e1",
      extrudeEndColor: "#94a3b8",
      extrudeAngle: 220,
      outerStrokeWidth: 9,
      outerStrokeColor: "#facc15",
      backingExtrudeDepth: 12,
      backingExtrudeColor: "#d97706",
      shadow: true,
      shadowColor: "#0f172a",
      shadowBlur: 12,
    },
  },
  {
    id: "bini_chrome_3d",
    label: "BiNi Chrome 3D",
    sampleText: "BiNi",
    category: "3d",
    preferredFontName: "Poppins Black",
    patch: {
      fontFamily: "sans",
      fontWeight: "bold",
      fontSizePct: 7.4,
      letterSpacing: 1.5,
      color: "#fdf2f8",
      textGradient: "#ffffff,#f472b6",
      textGradientAngle: 165,
      innerBevel: 8,
      strokeWidth: 1.2,
      strokeColor: "#fbcfe8",
      strokeStyle: "round",
      extrudeDepth: 15,
      extrudeColor: "#d946ef",
      extrudeEndColor: "#4c1d95",
      extrudeAngle: 125,
      glowColor: "#e879f9",
      glowBlur: 16,
      slantDeg: -10,
      shadow: true,
      shadowColor: "#3b0764",
      shadowBlur: 14,
    },
  },
  {
    id: "gold_bar_3d",
    label: "Gold Bar 3D",
    sampleText: "PREMIUM",
    category: "3d",
    patch: {
      fontFamily: "serif",
      fontWeight: "bold",
      fontSizePct: 6.4,
      letterSpacing: 4,
      textCase: "upper",
      color: "#fef08a",
      textGradient: "#fef9c3,#d97706",
      textGradientAngle: 170,
      innerBevel: 8,
      strokeWidth: 1.2,
      strokeColor: "#fef08a",
      strokeStyle: "round",
      extrudeDepth: 12,
      extrudeColor: "#b45309",
      extrudeEndColor: "#451a03",
      extrudeAngle: 135,
      glowColor: "#f59e0b",
      glowBlur: 12,
      shadow: true,
      shadowColor: "#000000",
      shadowBlur: 10,
    },
  },
  {
    id: "cyber_chrome_3d",
    label: "Cyber Chrome 3D",
    sampleText: "FUTURE",
    category: "3d",
    preferredFontName: "Bungee",
    patch: {
      fontFamily: "sans",
      fontStyle: "italic",
      fontWeight: "bold",
      fontSizePct: 6.6,
      letterSpacing: 3,
      textCase: "upper",
      color: "#e0f2fe",
      textGradient: "#ffffff,#38bdf8",
      textGradientAngle: 175,
      innerBevel: 8,
      strokeWidth: 1.2,
      strokeColor: "#bae6fd",
      strokeStyle: "round",
      extrudeDepth: 14,
      extrudeColor: "#0284c7",
      extrudeEndColor: "#1e1b4b",
      extrudeAngle: 130,
      glowColor: "#38bdf8",
      glowBlur: 18,
      slantDeg: -8,
    },
  }
);


const STYLE_OVERRIDES_KEY = "amezi_pro_layout_text_style_overrides_v1";

export function extractStylePatchFromElement(
  el: ProLayoutTextElement | ProLayoutExifElement
): Partial<ProLayoutTextElement> {
  const rec = el as unknown as Record<string, unknown>;
  const keys: (keyof ProLayoutTextElement)[] = [
    "fontFamily",
    "fontId",
    "fontDisplayName",
    "fontSizePct",
    "fontWeight",
    "fontStyle",
    "underline",
    "strikethrough",
    "textCase",
    "verticalAlign",
    "verticalText",
    "letterSpacing",
    "lineHeight",
    "color",
    "textGradient",
    "textGradientAngle",
    "bgColor",
    "bgOpacity",
    "bgRadius",
    "bgPadding",
    "strokeWidth",
    "strokeColor",
    "strokeStyle",
    "outerStrokeWidth",
    "outerStrokeColor",
    "shadow",
    "shadowColor",
    "shadowBlur",
    "glowColor",
    "glowBlur",
    "extrudeDepth",
    "extrudeColor",
    "extrudeAngle",
    "extrudeEndColor",
    "backingExtrudeDepth",
    "backingExtrudeColor",
    "dieCutWidth",
    "dieCutColor",
    "innerBevel",
    "slantDeg",
    "curveDeg",
  ];
  const patch: Record<string, unknown> = {};
  for (const k of keys) {
    if (rec[k] !== undefined) patch[k] = rec[k];
  }
  return patch as Partial<ProLayoutTextElement>;
}

export function loadTextStyleOverrides(): Record<string, Partial<ProLayoutTextElement>> {
  try {
    const raw = localStorage.getItem(STYLE_OVERRIDES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function saveTextStyleOverride(
  styleId: string,
  el: ProLayoutTextElement | ProLayoutExifElement
): Record<string, Partial<ProLayoutTextElement>> {
  const next = {
    ...loadTextStyleOverrides(),
    [styleId]: extractStylePatchFromElement(el),
  };
  try {
    localStorage.setItem(STYLE_OVERRIDES_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota
  }
  return next;
}

export function resetTextStyleOverride(styleId: string): Record<string, Partial<ProLayoutTextElement>> {
  const next = { ...loadTextStyleOverrides() };
  delete next[styleId];
  try {
    localStorage.setItem(STYLE_OVERRIDES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function updateUserTextStyle(
  styleId: string,
  el: ProLayoutTextElement | ProLayoutExifElement
): ProLayoutTextStylePreset[] {
  const patch = extractStylePatchFromElement(el);
  const next = loadUserTextStyles().map((s) => (s.id === styleId ? { ...s, patch } : s));
  try {
    localStorage.setItem(USER_TEXT_STYLES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}
