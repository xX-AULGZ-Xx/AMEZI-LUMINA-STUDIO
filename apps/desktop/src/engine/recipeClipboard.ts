/**
 * Lightroom Classic-Style Selective Copy & Paste Settings Engine.
 * Deep-clones and merges only checked modules from source EditRecipe onto target EditRecipe.
 */

import {
  defaultAiDenoise,
  defaultBackdropReplace,
  defaultBodyReshape,
  defaultCalibration,
  defaultColorTransfer,
  defaultEffects,
  defaultFaceReshape,
  defaultLensBlur,
  defaultLensTransform,
  defaultMakeup,
  defaultRawSettings,
  defaultRelighting,
  defaultSkyReplace,
  type EditRecipe,
} from "../types/studio";

export interface CopySettingsMask {
  rawProfile: boolean;
  whiteBalance: boolean;
  basicTone: boolean;
  toneCurve: boolean;
  hsl: boolean;
  pointColor: boolean;
  colorGrading: boolean;
  calibration: boolean;
  lut: boolean;
  effects: boolean;
  detail: boolean;
  lensTransform: boolean;
  aiRetouch: boolean;
  aiBodyBackdrop: boolean;
  aiDenoiseBokeh: boolean;
  aiLightingSky: boolean;
  crop: boolean;
  masks: boolean;
  healSpots: boolean;
}

export const COPY_MASK_ITEMS: { key: keyof CopySettingsMask; label: string; group: "color" | "ai" | "local" }[] = [
  { key: "rawProfile", label: "RAW Profile", group: "color" },
  { key: "whiteBalance", label: "White Balance (Temp / Tint)", group: "color" },
  { key: "basicTone", label: "Basic Tone (Exp / Contrast / Presence)", group: "color" },
  { key: "toneCurve", label: "Tone Curve (Luma / RGB)", group: "color" },
  { key: "hsl", label: "HSL / Color Mixer", group: "color" },
  { key: "pointColor", label: "Point Color Swatches", group: "color" },
  { key: "colorGrading", label: "Color Grading (3-Way)", group: "color" },
  { key: "calibration", label: "Camera Calibration", group: "color" },
  { key: "lut", label: "3D .cube LUT", group: "color" },
  { key: "effects", label: "Effects & Optical (Grain / Glow / Halation)", group: "color" },
  { key: "detail", label: "Detail (Sharpen / NR)", group: "color" },
  { key: "lensTransform", label: "Lens Profile & Upright Transform", group: "color" },
  { key: "aiRetouch", label: "AI Portrait, Face Reshape & Virtual Makeup", group: "ai" },
  { key: "aiBodyBackdrop", label: "AI Body Reshape & Studio Backdrop", group: "ai" },
  { key: "aiDenoiseBokeh", label: "AI Denoise & Lens Blur (Bokeh)", group: "ai" },
  { key: "aiLightingSky", label: "3D Studio Relighting & AI Sky Replace", group: "ai" },
  { key: "crop", label: "Crop & Transform", group: "local" },
  { key: "masks", label: "Local Masks", group: "local" },
  { key: "healSpots", label: "Spot Heal / Clone / AI Erase", group: "local" },
];

export function defaultCopySettingsMask(): CopySettingsMask {
  return {
    rawProfile: true,
    whiteBalance: true,
    basicTone: true,
    toneCurve: true,
    hsl: true,
    pointColor: true,
    colorGrading: true,
    calibration: true,
    lut: true,
    effects: true,
    detail: true,
    lensTransform: true,
    aiRetouch: true,
    aiBodyBackdrop: false,
    aiDenoiseBokeh: false,
    aiLightingSky: false,
    crop: false,
    masks: false,
    healSpots: false,
  };
}

const STORAGE_KEY = "amezi_copy_mask";

export function loadSavedCopyMask(): CopySettingsMask {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultCopySettingsMask();
    return { ...defaultCopySettingsMask(), ...(JSON.parse(raw) as Partial<CopySettingsMask>) };
  } catch {
    return defaultCopySettingsMask();
  }
}

export function saveCopyMask(mask: CopySettingsMask): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(mask));
  } catch {
    // ignore storage quota errors
  }
}

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function mergeCopiedRecipe(
  target: EditRecipe,
  source: EditRecipe,
  mask: CopySettingsMask
): EditRecipe {
  const next = deepClone(target);
  const src = deepClone(source);

  if (mask.rawProfile) {
    const tRaw = { ...defaultRawSettings(), ...(next.raw ?? {}) };
    const sRaw = { ...defaultRawSettings(), ...(src.raw ?? {}) };
    next.raw = { ...tRaw, profile: sRaw.profile, profileAmount: sRaw.profileAmount };
  }

  if (mask.whiteBalance) {
    next.basic.temperature = src.basic.temperature;
    next.basic.tint = src.basic.tint;
  }

  if (mask.basicTone) {
    next.basic.exposure = src.basic.exposure;
    next.basic.contrast = src.basic.contrast;
    next.basic.highlights = src.basic.highlights;
    next.basic.shadows = src.basic.shadows;
    next.basic.whites = src.basic.whites;
    next.basic.blacks = src.basic.blacks;
    next.basic.texture = src.basic.texture;
    next.basic.clarity = src.basic.clarity;
    next.basic.dehaze = src.basic.dehaze;
    next.basic.vibrance = src.basic.vibrance;
    next.basic.saturation = src.basic.saturation;
  }

  if (mask.toneCurve) {
    next.toneCurve = src.toneCurve;
  }
  if (mask.hsl) {
    next.hsl = src.hsl;
  }
  if (mask.pointColor) {
    next.pointColor = src.pointColor ?? [];
  }
  if (mask.colorGrading) {
    next.colorGrading = src.colorGrading;
  }
  if (mask.calibration) {
    next.calibration = { ...defaultCalibration(), ...(src.calibration ?? {}) };
  }
  if (mask.lut) {
    next.lut = src.lut;
  }
  if (mask.effects) {
    next.effects = { ...defaultEffects(), ...(src.effects ?? {}) };
  }
  if (mask.detail) {
    next.detail = src.detail;
  }
  if (mask.lensTransform) {
    next.lensTransform = { ...defaultLensTransform(), ...(src.lensTransform ?? {}) };
  }
  if (mask.aiRetouch) {
    next.retouch = src.retouch;
    next.faceReshape = { ...defaultFaceReshape(), ...(src.faceReshape ?? {}) };
    next.makeup = { ...defaultMakeup(), ...(src.makeup ?? {}) };
    next.colorTransfer = { ...defaultColorTransfer(), ...(src.colorTransfer ?? {}) };
  }
  if (mask.aiBodyBackdrop) {
    next.bodyReshape = { ...defaultBodyReshape(), ...(src.bodyReshape ?? {}) };
    next.backdropReplace = { ...defaultBackdropReplace(), ...(src.backdropReplace ?? {}) };
  }
  if (mask.aiDenoiseBokeh) {
    next.aiDenoise = { ...defaultAiDenoise(), ...(src.aiDenoise ?? {}) };
    next.lensBlur = { ...defaultLensBlur(), ...(src.lensBlur ?? {}) };
  }
  if (mask.aiLightingSky) {
    next.relighting = { ...defaultRelighting(), ...(src.relighting ?? {}) };
    next.skyReplace = { ...defaultSkyReplace(), ...(src.skyReplace ?? {}) };
  }
  if (mask.crop) {
    next.crop = src.crop;
  }
  if (mask.masks) {
    next.masks = src.masks ?? [];
  }
  if (mask.healSpots) {
    next.healSpots = src.healSpots ?? [];
  }

  return next;
}

const SYNC_MASK_STORAGE_KEY = "amezi_sync_mask";

export function loadSavedSyncMask(): CopySettingsMask {
  try {
    const raw = localStorage.getItem(SYNC_MASK_STORAGE_KEY);
    if (!raw) return defaultCopySettingsMask();
    return { ...defaultCopySettingsMask(), ...(JSON.parse(raw) as Partial<CopySettingsMask>) };
  } catch {
    return defaultCopySettingsMask();
  }
}

export function saveSyncMask(mask: CopySettingsMask): void {
  try {
    localStorage.setItem(SYNC_MASK_STORAGE_KEY, JSON.stringify(mask));
  } catch {
    // ignore storage errors
  }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function applyObjectDiff(
  targetObj: Record<string, unknown>,
  prevObj: Record<string, unknown>,
  nextObj: Record<string, unknown>,
  skipKeys?: Set<string>
): boolean {
  let changed = false;
  const allKeys = new Set([...Object.keys(prevObj), ...Object.keys(nextObj)]);
  for (const key of allKeys) {
    if (skipKeys?.has(key)) continue;
    const prevVal = prevObj[key];
    const nextVal = nextObj[key];
    if (Object.is(prevVal, nextVal)) continue;

    if (isPlainObject(prevVal) && isPlainObject(nextVal)) {
      const existingTarget = isPlainObject(targetObj[key])
        ? { ...(targetObj[key] as Record<string, unknown>) }
        : deepClone(prevVal);
      if (applyObjectDiff(existingTarget, prevVal, nextVal)) {
        targetObj[key] = existingTarget;
        changed = true;
      }
    } else if (Array.isArray(prevVal) || Array.isArray(nextVal)) {
      if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
        targetObj[key] = nextVal === undefined ? undefined : deepClone(nextVal);
        changed = true;
      }
    } else if (isPlainObject(nextVal)) {
      if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
        targetObj[key] = deepClone(nextVal);
        changed = true;
      }
    } else {
      targetObj[key] = nextVal;
      changed = true;
    }
  }
  return changed;
}

const LOCAL_AUTO_SYNC_EXCLUDED_KEYS = new Set(["masks", "healSpots"]);

/**
 * Lightroom Classic-style Auto Sync diff patcher:
 * Computes only the changed properties between prevSource and nextSource,
 * and applies those exact changes onto target without overwriting target's
 * independent WB, Exposure, Crop, or Local Masks.
 * Returns null if no syncable properties changed.
 */
export function applyRecipeDiff(
  target: EditRecipe,
  prevSource: EditRecipe,
  nextSource: EditRecipe,
  options?: { excludeLocal?: boolean }
): EditRecipe | null {
  const excludeLocal = options?.excludeLocal ?? true;
  const clonedTarget = deepClone(target) as unknown as Record<string, unknown>;
  const changed = applyObjectDiff(
    clonedTarget,
    prevSource as unknown as Record<string, unknown>,
    nextSource as unknown as Record<string, unknown>,
    excludeLocal ? LOCAL_AUTO_SYNC_EXCLUDED_KEYS : undefined
  );
  return changed ? (clonedTarget as unknown as EditRecipe) : null;
}
