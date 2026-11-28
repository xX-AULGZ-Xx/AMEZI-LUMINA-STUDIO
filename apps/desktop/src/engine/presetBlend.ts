/**
 * Safe Film Preset Blender & Amount Scaler (0% - 150%, Lightroom Classic Style).
 * Preserves per-photo geometry, exposure, RAW profile, local masks, spot healing, and AI retouch
 * while scaling Color/Tone/Curves/HSL/Grading/Calibration/Effects cleanly by `amount`.
 */

import {
  defaultCalibration,
  defaultEffects,
  type CalibrationSettings,
  type ColorWheel,
  type EditRecipe,
  type EffectsSettings,
  type HSLChannels,
} from "../types/studio";

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function scaleCurvePts(
  pts: [number, number][] | undefined,
  amount: number
): [number, number][] {
  if (!pts || pts.length === 0) {
    return [
      [0, 0],
      [1, 1],
    ];
  }
  return pts.map(([x, y]) => {
    const ny = clamp(x + (y - x) * amount, 0, 1);
    return [x, Number(ny.toFixed(4))];
  });
}

function scaleHsl(ch: HSLChannels, amount: number): HSLChannels {
  return {
    red: clamp(ch.red * amount, -100, 100),
    orange: clamp(ch.orange * amount, -100, 100),
    yellow: clamp(ch.yellow * amount, -100, 100),
    green: clamp(ch.green * amount, -100, 100),
    aqua: clamp(ch.aqua * amount, -100, 100),
    blue: clamp(ch.blue * amount, -100, 100),
    purple: clamp(ch.purple * amount, -100, 100),
    magenta: clamp(ch.magenta * amount, -100, 100),
  };
}

function scaleWheel(w: ColorWheel | undefined, amount: number): ColorWheel {
  if (!w) return { hue: 0, sat: 0, lum: 0 };
  return {
    hue: w.hue,
    sat: clamp(w.sat * amount, 0, 100),
    lum: clamp(w.lum * amount, -100, 100),
  };
}

export function blendPresetSafely(
  base: EditRecipe,
  preset: EditRecipe,
  amount = 1.0
): EditRecipe {
  const a = clamp(amount, 0, 1.5);
  const pb = preset.basic;
  const bb = base.basic;

  // B&W preset detection (saturation <= -95): smoothly desaturate to -100 at amount >= 1.0
  const isBwPreset = pb.saturation <= -95;
  const blendedSat = isBwPreset
    ? clamp(bb.saturation + (-100 - bb.saturation) * Math.min(1, a), -100, 100)
    : clamp(pb.saturation * a, -100, 100);

  const pCal: CalibrationSettings = { ...defaultCalibration(), ...(preset.calibration ?? {}) };
  const pFx: EffectsSettings = { ...defaultEffects(), ...(preset.effects ?? {}) };
  const bFx: EffectsSettings = { ...defaultEffects(), ...(base.effects ?? {}) };

  return {
    ...base,
    // Explicitly preserve per-photo geometry, RAW profile, local masks, spot healing, AI retouch, LUT
    raw: base.raw,
    crop: base.crop,
    masks: base.masks,
    healSpots: base.healSpots,
    retouch: base.retouch,
    faceReshape: base.faceReshape,
    colorTransfer: base.colorTransfer,
    lut: base.lut,
    basic: {
      ...bb,
      // Preserve user's Exposure! Apply preset's look-defining basic sliders scaled by amount
      exposure: bb.exposure,
      temperature: clamp(pb.temperature * a, -100, 100),
      tint: clamp(pb.tint * a, -100, 100),
      contrast: clamp(pb.contrast * a, -100, 100),
      highlights: clamp(pb.highlights * a, -100, 100),
      shadows: clamp(pb.shadows * a, -100, 100),
      whites: clamp(pb.whites * a, -100, 100),
      blacks: clamp(pb.blacks * a, -100, 100),
      texture: clamp(pb.texture * a, -100, 100),
      clarity: clamp(pb.clarity * a, -100, 100),
      dehaze: clamp(pb.dehaze * a, -100, 100),
      vibrance: clamp(pb.vibrance * a, -100, 100),
      saturation: blendedSat,
    },
    toneCurve: {
      luma: scaleCurvePts(preset.toneCurve?.luma, a),
      rgb: scaleCurvePts(preset.toneCurve?.rgb, a),
      r: scaleCurvePts(preset.toneCurve?.r, a),
      g: scaleCurvePts(preset.toneCurve?.g, a),
      b: scaleCurvePts(preset.toneCurve?.b, a),
    },
    hsl: {
      hue: scaleHsl(preset.hsl.hue, a),
      saturation: scaleHsl(preset.hsl.saturation, a),
      luminance: scaleHsl(preset.hsl.luminance, a),
    },
    colorGrading: {
      shadows: scaleWheel(preset.colorGrading.shadows, a),
      midtones: scaleWheel(preset.colorGrading.midtones, a),
      highlights: scaleWheel(preset.colorGrading.highlights, a),
      globalWheel: scaleWheel(preset.colorGrading.globalWheel, a),
      blending: preset.colorGrading.blending ?? 50,
      balance: clamp((preset.colorGrading.balance ?? 0) * a, -100, 100),
    },
    calibration: {
      shadowsTint: clamp(pCal.shadowsTint * a, -100, 100),
      redHue: clamp(pCal.redHue * a, -100, 100),
      redSat: clamp(pCal.redSat * a, -100, 100),
      greenHue: clamp(pCal.greenHue * a, -100, 100),
      greenSat: clamp(pCal.greenSat * a, -100, 100),
      blueHue: clamp(pCal.blueHue * a, -100, 100),
      blueSat: clamp(pCal.blueSat * a, -100, 100),
    },
    effects: {
      ...bFx,
      vignetteAmount: clamp(pFx.vignetteAmount * a, -100, 100),
      vignetteMidpoint: pFx.vignetteMidpoint,
      vignetteRoundness: pFx.vignetteRoundness,
      vignetteFeather: pFx.vignetteFeather,
      grainAmount: clamp(pFx.grainAmount * a, 0, 100),
      grainSize: pFx.grainSize,
      grainRoughness: pFx.grainRoughness,
      glowAmount: clamp(pFx.glowAmount * a, 0, 100),
      glowRadius: pFx.glowRadius,
      glowThreshold: pFx.glowThreshold,
      halationAmount: clamp(pFx.halationAmount * a, 0, 100),
      halationSpread: pFx.halationSpread,
      halationThreshold: pFx.halationThreshold,
      halationHue: pFx.halationHue,
      flareAmount: clamp(pFx.flareAmount * a, 0, 100),
      flareStyle: pFx.flareStyle,
      flareSize: pFx.flareSize,
      flareAngle: pFx.flareAngle,
      flareWarmth: pFx.flareWarmth,
      flareX: pFx.flareX,
      flareY: pFx.flareY,
    },
  };
}
