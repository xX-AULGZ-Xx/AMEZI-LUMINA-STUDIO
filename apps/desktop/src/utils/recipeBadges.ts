import type { EditRecipe } from "../types/studio";

export interface RecipeEditStatus {
  hasDevelop: boolean;
  hasCrop: boolean;
  hasMaskOrAi: boolean;
  anyEdited: boolean;
  summary: string;
}

const EPS = 1e-3;
const _EMPTY_STATUS: RecipeEditStatus = {
  hasDevelop: false,
  hasCrop: false,
  hasMaskOrAi: false,
  anyEdited: false,
  summary: "",
};
const _RECIPE_BADGE_CACHE = new WeakMap<EditRecipe, RecipeEditStatus>();
const _RECIPE_SIG_CACHE = new WeakMap<EditRecipe, string>();

/**
 * WeakMap-cached compact deterministic signature for an EditRecipe (O(1) on repeat renders).
 * Used to cache-bust WYSIWYG edited preview URLs across Library Loupe, Survey & Print.
 */
export function getRecipeSignature(recipe: EditRecipe | undefined | null): string {
  if (!recipe) return "0";
  const cached = _RECIPE_SIG_CACHE.get(recipe);
  if (cached) return cached;
  const s = JSON.stringify(recipe);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const sig = (h >>> 0).toString(36);
  _RECIPE_SIG_CACHE.set(recipe, sig);
  return sig;
}

function isCurveEdited(pts: [number, number][] | undefined): boolean {
  if (!pts || pts.length === 0) return false;
  if (pts.length !== 2) return true;
  return (
    Math.abs(pts[0][0]) > EPS ||
    Math.abs(pts[0][1]) > EPS ||
    Math.abs(pts[1][0] - 1) > EPS ||
    Math.abs(pts[1][1] - 1) > EPS
  );
}

function anyNonZero(obj: Record<string, unknown> | undefined | null): boolean {
  if (!obj) return false;
  for (const val of Object.values(obj)) {
    if (typeof val === "number" && Math.abs(val) > EPS) return true;
  }
  return false;
}

/**
 * Fast field-level check returning Lightroom Classic-style edit status badges
 * (± Develop, Crop, Mask/AI) and a concise tooltip summary.
 */
export function getRecipeEditStatus(recipe: EditRecipe | undefined | null): RecipeEditStatus {
  if (!recipe) {
    return _EMPTY_STATUS;
  }
  const cached = _RECIPE_BADGE_CACHE.get(recipe);
  if (cached) return cached;

  const parts: string[] = [];

  // 1. Develop (Color / Tone / Curves / HSL / Grading / LUT / Effects / Detail / Lens / RAW Profile)
  const b = recipe.basic;
  const basicEdited = Boolean(
    b &&
      (Math.abs(b.temperature) > EPS ||
        Math.abs(b.tint) > EPS ||
        Math.abs(b.exposure) > EPS ||
        Math.abs(b.contrast) > EPS ||
        Math.abs(b.brightness ?? 0) > EPS ||
        Math.abs(b.highlights) > EPS ||
        Math.abs(b.shadows) > EPS ||
        Math.abs(b.whites) > EPS ||
        Math.abs(b.blacks) > EPS ||
        Math.abs(b.dehaze) > EPS ||
        Math.abs(b.vibrance) > EPS ||
        Math.abs(b.saturation) > EPS ||
        Math.abs(b.clarity ?? 0) > EPS ||
        Math.abs(b.texture ?? 0) > EPS)
  );
  if (basicEdited) parts.push("Basic Tone");

  const raw = recipe.raw;
  const rawEdited = Boolean(
    raw &&
      ((raw.profile && raw.profile !== "standard" && raw.profile !== "camera_match") ||
        (raw.wbPreset && raw.wbPreset !== "as_shot"))
  );
  if (rawEdited) parts.push("RAW Profile");

  const tc = recipe.toneCurve;
  const curveEdited = Boolean(
    tc &&
      (isCurveEdited(tc.luma) ||
        isCurveEdited(tc.rgb) ||
        isCurveEdited(tc.r) ||
        isCurveEdited(tc.g) ||
        isCurveEdited(tc.b))
  );
  if (curveEdited) parts.push("Tone Curve");

  const hsl = recipe.hsl;
  const hslEdited = Boolean(
    hsl &&
      (anyNonZero(hsl.hue as unknown as Record<string, unknown>) ||
        anyNonZero(hsl.saturation as unknown as Record<string, unknown>) ||
        anyNonZero(hsl.luminance as unknown as Record<string, unknown>))
  );
  if (hslEdited) parts.push("HSL");

  const pcEdited = Boolean(recipe.pointColor && recipe.pointColor.some((s) => s.enabled !== false));
  if (pcEdited) parts.push("Point Color");

  const cg = recipe.colorGrading;
  const cgEdited = Boolean(
    cg &&
      (Math.abs(cg.shadows?.sat ?? 0) > EPS ||
        Math.abs(cg.shadows?.lum ?? 0) > EPS ||
        Math.abs(cg.midtones?.sat ?? 0) > EPS ||
        Math.abs(cg.midtones?.lum ?? 0) > EPS ||
        Math.abs(cg.highlights?.sat ?? 0) > EPS ||
        Math.abs(cg.highlights?.lum ?? 0) > EPS ||
        Math.abs(cg.globalWheel?.sat ?? 0) > EPS ||
        Math.abs(cg.globalWheel?.lum ?? 0) > EPS)
  );
  if (cgEdited) parts.push("Color Grading");

  const cal = recipe.calibration;
  const calEdited = Boolean(
    cal &&
      (Math.abs(cal.shadowsTint) > EPS ||
        Math.abs(cal.redHue) > EPS ||
        Math.abs(cal.redSat) > EPS ||
        Math.abs(cal.greenHue) > EPS ||
        Math.abs(cal.greenSat) > EPS ||
        Math.abs(cal.blueHue) > EPS ||
        Math.abs(cal.blueSat) > EPS)
  );
  if (calEdited) parts.push("Calibration");

  const lutEdited = Boolean(recipe.lut?.path && (recipe.lut.intensity ?? 0) > EPS);
  if (lutEdited) parts.push("3D LUT");

  const fx = recipe.effects;
  const fxEdited = Boolean(
    fx &&
      (Math.abs(fx.vignetteAmount) > EPS ||
        Math.abs(fx.grainAmount) > EPS ||
        Math.abs(fx.glowAmount) > EPS ||
        Math.abs(fx.halationAmount) > EPS ||
        Math.abs(fx.flareAmount) > EPS)
  );
  if (fxEdited) parts.push("Effects");

  const det = recipe.detail;
  const detEdited = Boolean(
    det &&
      (Math.abs(det.sharpening) > EPS ||
        Math.abs(det.noiseReduction) > EPS ||
        Math.abs(det.colorNoiseReduction) > EPS)
  );
  if (detEdited) parts.push("Detail");

  const lt = recipe.lensTransform;
  const ltEdited = Boolean(
    lt &&
      (lt.profileEnabled ||
        Math.abs(lt.distortion) > EPS ||
        Math.abs(lt.vignetteFix) > EPS ||
        Math.abs(lt.vertical) > EPS ||
        Math.abs(lt.horizontal) > EPS ||
        Math.abs(lt.aspect) > EPS)
  );
  if (ltEdited) parts.push("Lens");

  const hasDevelop =
    basicEdited ||
    rawEdited ||
    curveEdited ||
    hslEdited ||
    pcEdited ||
    cgEdited ||
    calEdited ||
    lutEdited ||
    fxEdited ||
    detEdited ||
    ltEdited;

  // 2. Crop / Rotate / Flip
  const cr = recipe.crop;
  const hasCrop = Boolean(
    cr &&
      (Math.abs(cr.x) > EPS ||
        Math.abs(cr.y) > EPS ||
        Math.abs(cr.w - 1) > EPS ||
        Math.abs(cr.h - 1) > EPS ||
        Math.abs(cr.angleDeg) > 0.05 ||
        ((cr.rotate90 ?? 0) % 4) !== 0 ||
        Boolean(cr.flipH) ||
        Boolean(cr.flipV))
  );
  if (hasCrop) parts.push("Crop/Rotate");

  // 3. Local Masks / Heal / AI Studio Modules
  const maskCount = recipe.masks?.length ?? 0;
  const healCount = recipe.healSpots?.length ?? 0;
  const aiEnabled = Boolean(
    recipe.retouch?.enabled ||
      recipe.faceReshape?.enabled ||
      recipe.makeup?.enabled ||
      recipe.bodyReshape?.enabled ||
      recipe.backdropReplace?.enabled ||
      recipe.aiDenoise?.enabled ||
      recipe.lensBlur?.enabled ||
      recipe.relighting?.enabled ||
      recipe.skyReplace?.enabled ||
      recipe.colorTransfer?.enabled
  );
  if (maskCount > 0) parts.push(`${maskCount} ${maskCount === 1 ? "Mask" : "Masks"}`);
  if (healCount > 0) parts.push(`${healCount} Heal`);
  if (aiEnabled) parts.push("AI Studio");

  const hasMaskOrAi = maskCount > 0 || healCount > 0 || aiEnabled;
  const anyEdited = hasDevelop || hasCrop || hasMaskOrAi;

  const res: RecipeEditStatus = {
    hasDevelop,
    hasCrop,
    hasMaskOrAi,
    anyEdited,
    summary: anyEdited ? `Edited: ${parts.join(", ")}` : "",
  };
  _RECIPE_BADGE_CACHE.set(recipe, res);
  return res;
}
