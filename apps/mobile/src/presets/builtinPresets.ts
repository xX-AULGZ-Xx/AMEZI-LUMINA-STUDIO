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

export function applyPresetToRecipe(base: EditRecipe, preset: MobilePreset): EditRecipe {
  if (preset.id === "as_shot") {
    return defaultRecipe();
  }
  const fresh = defaultRecipe();
  return {
    ...fresh,
    ...preset.recipePatch,
    basic: {
      ...fresh.basic,
      ...(preset.recipePatch.basic ?? {}),
    },
    colorGrading: {
      ...fresh.colorGrading,
      ...(preset.recipePatch.colorGrading ?? {}),
    },
    crop: base.crop,
  };
}
