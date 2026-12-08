import { defaultRecipe, type EditRecipe } from "@studio-types/studio";
import type { MobilePreset } from "../types/mobile";

export const BUILTIN_MOBILE_PRESETS: MobilePreset[] = [
  {
    id: "as_shot",
    name: "As Shot",
    category: "Reset",
    source: "builtin",
    recipePatch: {},
  },
  {
    id: "wedding_airy_ivory",
    name: "Airy Ivory",
    category: "Wedding",
    source: "builtin",
    recipePatch: {
      basic: {
        ...defaultRecipe().basic,
        exposure: 0.28,
        contrast: -8,
        highlights: -36,
        shadows: 42,
        whites: 18,
        blacks: 10,
        temperature: 4,
        tint: 3,
        clarity: -6,
        vibrance: 10,
        saturation: -6,
      },
    },
  },
  {
    id: "fuji_classic_chrome",
    name: "Classic Chrome",
    category: "Film",
    source: "builtin",
    recipePatch: {
      basic: {
        ...defaultRecipe().basic,
        contrast: 18,
        highlights: -28,
        shadows: -10,
        whites: 6,
        blacks: -12,
        temperature: 3,
        tint: -2,
        clarity: 12,
        vibrance: -8,
        saturation: -16,
      },
      colorGrading: {
        shadows: { hue: 205, sat: 14, lum: -4 },
        midtones: { hue: 38, sat: 6, lum: 0 },
        highlights: { hue: 46, sat: 10, lum: 4 },
        globalWheel: { hue: 0, sat: 0, lum: 0 },
        blending: 60,
        balance: -8,
      },
    },
  },
  {
    id: "kodak_portra_400",
    name: "Portra 400",
    category: "Film",
    source: "builtin",
    recipePatch: {
      basic: {
        ...defaultRecipe().basic,
        exposure: 0.15,
        contrast: 8,
        highlights: -32,
        shadows: 26,
        whites: 12,
        blacks: 8,
        temperature: 8,
        tint: 4,
        vibrance: 12,
        saturation: -4,
      },
      colorGrading: {
        shadows: { hue: 195, sat: 8, lum: 4 },
        midtones: { hue: 34, sat: 10, lum: 2 },
        highlights: { hue: 48, sat: 12, lum: 2 },
        globalWheel: { hue: 0, sat: 0, lum: 0 },
        blending: 55,
        balance: 6,
      },
    },
  },
  {
    id: "studio_clean_portrait",
    name: "Clean Studio",
    category: "Portrait",
    source: "builtin",
    recipePatch: {
      basic: {
        ...defaultRecipe().basic,
        exposure: 0.18,
        contrast: 10,
        highlights: -24,
        shadows: 28,
        whites: 14,
        blacks: -6,
        clarity: 4,
        texture: -4,
        vibrance: 8,
        saturation: 0,
      },
    },
  },
  {
    id: "moody_editorial",
    name: "Moody Film",
    category: "Editorial",
    source: "builtin",
    recipePatch: {
      basic: {
        ...defaultRecipe().basic,
        exposure: -0.15,
        contrast: 22,
        highlights: -42,
        shadows: 14,
        whites: -10,
        blacks: -18,
        temperature: -5,
        clarity: 16,
        dehaze: 8,
        vibrance: -10,
        saturation: -18,
      },
    },
  },
];

import type { CopySettingsMask } from "../types/mobile";

function lerpNum(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function scaleWheel(
  w: EditRecipe["colorGrading"]["shadows"] | undefined,
  amt: number
): EditRecipe["colorGrading"]["shadows"] {
  if (!w) return { hue: 0, sat: 0, lum: 0 };
  return {
    hue: w.hue,
    sat: Math.max(0, Math.min(100, Math.round(w.sat * amt))),
    lum: Math.max(-100, Math.min(100, Math.round(w.lum * amt))),
  };
}

export function applyPresetToRecipe(
  base: EditRecipe,
  preset: MobilePreset,
  amount = 1
): EditRecipe {
  if (preset.id === "as_shot") {
    return { ...defaultRecipe(), crop: base.crop, masks: base.masks };
  }
  const amt = Math.max(0, Math.min(1.5, Number.isFinite(amount) ? amount : 1));
  const fresh = defaultRecipe();
  const pb = { ...fresh.basic, ...(preset.recipePatch.basic ?? {}) };
  const pg = { ...fresh.colorGrading, ...(preset.recipePatch.colorGrading ?? {}) };
  const pe = { ...fresh.effects, ...(preset.recipePatch.effects ?? {}) };

  const scaledBasic = {
    ...fresh.basic,
    exposure: Number((pb.exposure * amt).toFixed(2)),
    contrast: Math.round(pb.contrast * amt),
    highlights: Math.round(pb.highlights * amt),
    shadows: Math.round(pb.shadows * amt),
    whites: Math.round(pb.whites * amt),
    blacks: Math.round(pb.blacks * amt),
    temperature: Math.round(pb.temperature * amt),
    tint: Math.round(pb.tint * amt),
    texture: Math.round(pb.texture * amt),
    clarity: Math.round(pb.clarity * amt),
    dehaze: Math.round(pb.dehaze * amt),
    vibrance: Math.round(pb.vibrance * amt),
    saturation: Math.round(pb.saturation * amt),
  };

  return {
    ...fresh,
    ...preset.recipePatch,
    basic: scaledBasic,
    colorGrading: {
      shadows: scaleWheel(pg.shadows, amt),
      midtones: scaleWheel(pg.midtones, amt),
      highlights: scaleWheel(pg.highlights, amt),
      globalWheel: scaleWheel(pg.globalWheel, amt),
      blending: pg.blending ?? 50,
      balance: Math.round((pg.balance ?? 0) * amt),
    },
    effects: {
      ...fresh.effects!,
      vignetteAmount: Math.round(lerpNum(0, pe.vignetteAmount ?? 0, amt)),
      grainAmount: Math.max(0, Math.min(100, Math.round(lerpNum(0, pe.grainAmount ?? 0, amt)))),
      glowAmount: Math.max(0, Math.min(100, Math.round(lerpNum(0, pe.glowAmount ?? 0, amt)))),
    },
    crop: base.crop,
    masks: base.masks,
  };
}

export function applySelectivePaste(
  target: EditRecipe,
  source: EditRecipe,
  mask: CopySettingsMask
): EditRecipe {
  const next: EditRecipe = {
    ...target,
    basic: { ...target.basic },
    toneCurve: { ...target.toneCurve },
    hsl: {
      hue: { ...target.hsl.hue },
      saturation: { ...target.hsl.saturation },
      luminance: { ...target.hsl.luminance },
    },
    colorGrading: { ...target.colorGrading },
    effects: target.effects ? { ...target.effects } : undefined,
    crop: { ...target.crop },
  };
  if (mask.light) {
    next.basic.exposure = source.basic.exposure;
    next.basic.contrast = source.basic.contrast;
    next.basic.highlights = source.basic.highlights;
    next.basic.shadows = source.basic.shadows;
    next.basic.whites = source.basic.whites;
    next.basic.blacks = source.basic.blacks;
  }
  if (mask.color) {
    next.basic.temperature = source.basic.temperature;
    next.basic.tint = source.basic.tint;
    next.basic.vibrance = source.basic.vibrance;
    next.basic.saturation = source.basic.saturation;
  }
  if (mask.detail) {
    next.basic.texture = source.basic.texture;
    next.basic.clarity = source.basic.clarity;
    next.basic.dehaze = source.basic.dehaze;
  }
  if (mask.curve) {
    next.toneCurve = JSON.parse(JSON.stringify(source.toneCurve)) as EditRecipe["toneCurve"];
  }
  if (mask.hsl) {
    next.hsl = JSON.parse(JSON.stringify(source.hsl)) as EditRecipe["hsl"];
  }
  if (mask.grading) {
    next.colorGrading = JSON.parse(JSON.stringify(source.colorGrading)) as EditRecipe["colorGrading"];
  }
  if (mask.fx) {
    next.effects = JSON.parse(JSON.stringify(source.effects)) as EditRecipe["effects"];
  }
  if (mask.crop) {
    next.crop = JSON.parse(JSON.stringify(source.crop)) as EditRecipe["crop"];
  }
  return next;
}
