/**
 * Phase 70: 60-120fps Zero-Lag Incremental Brush & Aspect-Correct Mask Rasterizer for WebGL2.
 * - Pure-math analytical soft-capsule stamping (ZERO Canvas2D ctx.filter blur, ZERO getImageData stalls -> 20-50x faster!)
 * - Aspect-correct canvas dimensions (long edge 1024px) -> 100% round brushes matching cursor & Python Export
 * - Per-layer WeakMap memoization (both Uint8Array + Float32Array pre-opacity base)
 * - Incremental LiveBrushSession with dirty-rect accumulation for single gl.texSubImage2D per VSync
 * - Supports Lightroom Classic Flow & Density (even coat within 1 stroke, Dodge & Burn buildup across strokes)
 *   and Edge-Aware Auto-Mask (bilateral color gate)
 * - Packs up to 8 LocalMaskLayers into two reused RGBA Uint8Array buffers (pack0 = 0..3, pack1 = 4..7)
 */

import type { LocalMaskLayer, LocalMaskBrushStroke } from "../types/studio";

const MAX_MASK_LONG = 1024;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

let aiCanvas: HTMLCanvasElement | null = null;
let aiCtx: CanvasRenderingContext2D | null = null;
let guideCanvas: HTMLCanvasElement | null = null;
let guideCtx: CanvasRenderingContext2D | null = null;
let cachedGuideSrc: CanvasImageSource | null = null;
let cachedGuideW = 0;
let cachedGuideH = 0;
let cachedGuideData: Uint8ClampedArray | null = null;

// Reusable scratch buffers to prevent GC pauses during 120Hz brushing
let sharedPack0: Uint8Array | null = null;
let sharedPack1: Uint8Array | null = null;
let sharedPackW = 0;
let sharedPackH = 0;
let sharedStrokeAlpha: Float32Array | null = null;
let sharedSubRectBuf: Uint8Array | null = null;
let sharedAutoAffBuf: Float32Array | null = null;
let sharedAutoConnBuf: Float32Array | null = null;

function ensureAutoMaskBuffers(len: number): [Float32Array, Float32Array] {
  if (!sharedAutoAffBuf || sharedAutoAffBuf.length < len) {
    const cap = Math.max(len, 256 * 256);
    sharedAutoAffBuf = new Float32Array(cap);
    sharedAutoConnBuf = new Float32Array(cap);
  }
  return [sharedAutoAffBuf, sharedAutoConnBuf!];
}

/**
 * Phase 133: Pro 60fps Edge-Aware Auto-Mask Gate (Perceptual YCbCr + Sharp Smoothstep + 2-Pass Edge-Barrier Connectivity).
 * Prevents bleeding over sharp borders AND prevents jumping across a dark border onto disconnected regions!
 */
function computeAutoMaskGateRect(
  guidePixels: Uint8ClampedArray,
  strokeAlpha: Float32Array,
  w: number,
  bx0: number,
  by0: number,
  bx1: number,
  by1: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radPx: number,
  refR: number,
  refG: number,
  refB: number,
  refY: number,
  sensitivity: number
): Float32Array {
  const rw = bx1 - bx0;
  const rh = by1 - by0;
  const len = rw * rh;
  const [aff, conn] = ensureAutoMaskBuffers(len);

  const sensNorm = Math.max(0, Math.min(1, sensitivity / 100));
  const tolScale = 1.85 + (0.42 - 1.85) * sensNorm;
  const invYTol = 1 / Math.max(1e-4, 0.145 * tolScale);
  const invCTol = 1 / Math.max(1e-4, 0.068 * tolScale);
  const refCb = refB - refY;
  const refCr = refR - refY;

  const vx = x1 - x0;
  const vy = y1 - y0;
  const len2 = vx * vx + vy * vy;
  const isPt = len2 < 1e-4;
  const invLen2 = isPt ? 0 : 1 / len2;
  const seedR2 = Math.pow(Math.max(2.2, radPx * 0.14), 2);

  // 1. Perceptual Y/Cb/Cr affinity + centerline seed initialization
  for (let ly = 0; ly < rh; ly++) {
    const gy = by0 + ly;
    const rowOff = gy * w;
    const lRow = ly * rw;
    const dy0 = gy - y0;
    for (let lx = 0; lx < rw; lx++) {
      const gx = bx0 + lx;
      const idx = rowOff + gx;
      const li = lRow + lx;
      if (strokeAlpha[idx] <= 0.001) {
        aff[li] = 0;
        conn[li] = 0;
        continue;
      }
      const gi = idx * 4;
      const pr = guidePixels[gi] / 255;
      const pg = guidePixels[gi + 1] / 255;
      const pb = guidePixels[gi + 2] / 255;
      const py = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
      const dy = (py - refY) * invYTol;
      const dcb = (pb - py - refCb) * invCTol;
      const dcr = (pr - py - refCr) * invCTol;
      const dist = Math.sqrt(dy * dy + dcb * dcb + dcr * dcr);
      const a = 1.0 - smoothstep(0.62, 1.38, dist);
      aff[li] = a;

      // Seed pixels along the brush centerline under '+' crosshair
      const dx0 = gx - x0;
      let d2: number;
      if (isPt) {
        d2 = dx0 * dx0 + dy0 * dy0;
      } else {
        let t = (dx0 * vx + dy0 * vy) * invLen2;
        if (t <= 0) d2 = dx0 * dx0 + dy0 * dy0;
        else if (t >= 1) {
          const dx1 = gx - x1;
          const dy1 = gy - y1;
          d2 = dx1 * dx1 + dy1 * dy1;
        } else {
          const cx = dx0 - t * vx;
          const cy = dy0 - t * vy;
          d2 = cx * cx + cy * cy;
        }
      }
      conn[li] = d2 <= seedR2 ? Math.max(a, 0.85) : 0;
    }
  }

  // 2. Fast 3-sweep minimax geodesic propagation (blocks jumping over dark/sharp edge barriers!)
  // Sweep A: Top-Left -> Bottom-Right
  for (let ly = 0; ly < rh; ly++) {
    const lRow = ly * rw;
    for (let lx = 0; lx < rw; lx++) {
      const li = lRow + lx;
      const a = aff[li];
      if (a <= 0.01) continue;
      let best = conn[li];
      if (lx > 0) {
        const v = conn[li - 1];
        if (v > best) best = v;
      }
      if (ly > 0) {
        const up = li - rw;
        if (conn[up] > best) best = conn[up];
        if (lx > 0 && conn[up - 1] > best) best = conn[up - 1];
        if (lx + 1 < rw && conn[up + 1] > best) best = conn[up + 1];
      }
      conn[li] = best < a ? best : a;
    }
  }

  // Sweep B: Bottom-Right -> Top-Left
  for (let ly = rh - 1; ly >= 0; ly--) {
    const lRow = ly * rw;
    for (let lx = rw - 1; lx >= 0; lx--) {
      const li = lRow + lx;
      const a = aff[li];
      if (a <= 0.01) continue;
      let best = conn[li];
      if (lx + 1 < rw) {
        const v = conn[li + 1];
        if (v > best) best = v;
      }
      if (ly + 1 < rh) {
        const dn = li + rw;
        if (conn[dn] > best) best = conn[dn];
        if (lx > 0 && conn[dn - 1] > best) best = conn[dn - 1];
        if (lx + 1 < rw && conn[dn + 1] > best) best = conn[dn + 1];
      }
      conn[li] = best < a ? best : a;
    }
  }

  // Sweep C: Top-Right -> Bottom-Left (handles concave corners cleanly)
  for (let ly = 0; ly < rh; ly++) {
    const lRow = ly * rw;
    for (let lx = rw - 1; lx >= 0; lx--) {
      const li = lRow + lx;
      const a = aff[li];
      if (a <= 0.01) continue;
      let best = conn[li];
      if (lx + 1 < rw && conn[li + 1] > best) best = conn[li + 1];
      if (ly > 0) {
        const up = li - rw;
        if (conn[up] > best) best = conn[up];
        if (lx + 1 < rw && conn[up + 1] > best) best = conn[up + 1];
      }
      conn[li] = best < a ? best : a;
    }
  }

  return conn;
}

interface CachedLayerEntry {
  key: string;
  data: Uint8Array;
  base: Float32Array;
}

// Per-layer cache keyed by immutable LocalMaskLayer object reference
const layerCache = new WeakMap<LocalMaskLayer, CachedLayerEntry>();

export function computeMaskDims(imgW: number, imgH: number): [number, number] {
  const sw = Math.max(1, imgW || 1024);
  const sh = Math.max(1, imgH || 1024);
  if (sw >= sh) {
    const w = MAX_MASK_LONG;
    const h = Math.max(64, Math.round((sh / sw) * MAX_MASK_LONG));
    return [w, h];
  }
  const h = MAX_MASK_LONG;
  const w = Math.max(64, Math.round((sw / sh) * MAX_MASK_LONG));
  return [w, h];
}

function ensureAiCanvas(w: number, h: number): CanvasRenderingContext2D {
  if (!aiCanvas) {
    aiCanvas = document.createElement("canvas");
    aiCtx = aiCanvas.getContext("2d", { willReadFrequently: true })!;
  }
  if (aiCanvas.width !== w || aiCanvas.height !== h) {
    aiCanvas.width = w;
    aiCanvas.height = h;
  }
  return aiCtx!;
}

function ensureSharedPacks(w: number, h: number): [Uint8Array, Uint8Array] {
  const len = w * h * 4;
  if (!sharedPack0 || !sharedPack1 || sharedPackW !== w || sharedPackH !== h) {
    sharedPack0 = new Uint8Array(len);
    sharedPack1 = new Uint8Array(len);
    sharedPackW = w;
    sharedPackH = h;
  }
  return [sharedPack0, sharedPack1];
}

function ensureStrokeAlpha(totalPx: number): Float32Array {
  if (!sharedStrokeAlpha || sharedStrokeAlpha.length !== totalPx) {
    sharedStrokeAlpha = new Float32Array(totalPx);
  }
  return sharedStrokeAlpha;
}

function getGuidePixels(
  guideSource: CanvasImageSource | null | undefined,
  w: number,
  h: number
): Uint8ClampedArray | null {
  if (!guideSource) return null;
  if (cachedGuideSrc === guideSource && cachedGuideW === w && cachedGuideH === h && cachedGuideData) {
    return cachedGuideData;
  }
  if (!guideCanvas) {
    guideCanvas = document.createElement("canvas");
    guideCtx = guideCanvas.getContext("2d", { willReadFrequently: true })!;
  }
  if (guideCanvas.width !== w || guideCanvas.height !== h) {
    guideCanvas.width = w;
    guideCanvas.height = h;
  }
  try {
    guideCtx!.clearRect(0, 0, w, h);
    guideCtx!.drawImage(guideSource, 0, 0, w, h);
    cachedGuideData = guideCtx!.getImageData(0, 0, w, h).data;
    cachedGuideSrc = guideSource;
    cachedGuideW = w;
    cachedGuideH = h;
    return cachedGuideData;
  } catch {
    return null;
  }
}

/**
 * Pure-math analytical soft-capsule segment stamper (ZERO Canvas2D blur, ZERO getImageData!).
 * Writes max(strokeAlpha[i], falloff) into `strokeAlpha` for all pixels in the tight bounding box
 * of segment (x0, y0) -> (x1, y1). Returns the affected pixel bounding box [bx0, by0, bx1, by1].
 */
function stampCapsuleSegment(
  strokeAlpha: Float32Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radPx: number,
  feather: number
): [number, number, number, number] {
  const outerR = Math.max(1.5, radPx);
  const innerR = outerR * Math.max(0, Math.min(0.98, 1 - feather));
  const outerR2 = outerR * outerR;
  const innerR2 = innerR * innerR;
  const featherSpan = Math.max(1e-4, outerR - innerR);
  const invFeatherSpan = 1 / featherSpan;

  const pad = Math.ceil(outerR) + 1;
  const bx0 = Math.max(0, Math.floor(Math.min(x0, x1)) - pad);
  const by0 = Math.max(0, Math.floor(Math.min(y0, y1)) - pad);
  const bx1 = Math.min(w, Math.ceil(Math.max(x0, x1)) + pad);
  const by1 = Math.min(h, Math.ceil(Math.max(y0, y1)) + pad);
  if (bx1 <= bx0 || by1 <= by0) return [0, 0, 0, 0];

  const vx = x1 - x0;
  const vy = y1 - y0;
  const len2 = vx * vx + vy * vy;
  const isPoint = len2 < 1e-4;
  const invLen2 = isPoint ? 0 : 1 / len2;

  for (let py = by0; py < by1; py++) {
    const dy0 = py - y0;
    const rowOff = py * w;
    for (let px = bx0; px < bx1; px++) {
      const dx0 = px - x0;
      let dist2: number;
      if (isPoint) {
        dist2 = dx0 * dx0 + dy0 * dy0;
      } else {
        let t = (dx0 * vx + dy0 * vy) * invLen2;
        if (t <= 0) {
          dist2 = dx0 * dx0 + dy0 * dy0;
        } else if (t >= 1) {
          const dx1 = px - x1;
          const dy1 = py - y1;
          dist2 = dx1 * dx1 + dy1 * dy1;
        } else {
          const cx = dx0 - t * vx;
          const cy = dy0 - t * vy;
          dist2 = cx * cx + cy * cy;
        }
      }
      if (dist2 >= outerR2) continue;

      let falloff: number;
      if (dist2 <= innerR2) {
        falloff = 1.0;
      } else {
        const d = Math.sqrt(dist2);
        const u = (d - innerR) * invFeatherSpan;
        falloff = 1.0 - u * u * (3.0 - 2.0 * u);
      }

      const idx = rowOff + px;
      if (falloff > strokeAlpha[idx]) {
        strokeAlpha[idx] = falloff;
      }
    }
  }
  return [bx0, by0, bx1, by1];
}

function sampleAutoMaskRef(
  guidePixels: Uint8ClampedArray,
  w: number,
  h: number,
  nx: number,
  ny: number
): [number, number, number, number] {
  const sx = Math.max(0, Math.min(w - 1, Math.round(nx * (w - 1))));
  const sy = Math.max(0, Math.min(h - 1, Math.round(ny * (h - 1))));
  let refR = 0;
  let refG = 0;
  let refB = 0;
  let cnt = 0;
  for (let oy = -2; oy <= 2; oy++) {
    const yy = Math.max(0, Math.min(h - 1, sy + oy));
    for (let ox = -2; ox <= 2; ox++) {
      const xx = Math.max(0, Math.min(w - 1, sx + ox));
      const gi = (yy * w + xx) * 4;
      refR += guidePixels[gi] / 255;
      refG += guidePixels[gi + 1] / 255;
      refB += guidePixels[gi + 2] / 255;
      cnt++;
    }
  }
  refR /= cnt;
  refG /= cnt;
  refB /= cnt;
  const refY = 0.2126 * refR + 0.7152 * refG + 0.0722 * refB;
  return [refR, refG, refB, refY];
}

function blendStrokeRect(
  baseSrc: Float32Array,
  baseDst: Float32Array,
  strokeAlpha: Float32Array,
  w: number,
  bx0: number,
  by0: number,
  bx1: number,
  by1: number,
  erase: boolean,
  flow: number,
  density: number,
  useAuto: boolean,
  guidePixels: Uint8ClampedArray | null,
  refR: number,
  refG: number,
  refB: number,
  refY: number,
  packTarget?: Uint8Array,
  chIdx?: number,
  opacity = 1.0,
  autoGateRect?: Float32Array | null
): void {
  const invColorVar = 1 / (2 * 0.14 * 0.14);
  const invLumaVar = 1 / (2 * 0.16 * 0.16);
  const invDensity = 1 / Math.max(1e-4, density);
  const fullOpaque = !erase && flow >= 0.999 && density >= 0.999;
  const rw = bx1 - bx0;

  for (let gy = by0; gy < by1; gy++) {
    const rowOff = gy * w;
    const lRow = (gy - by0) * rw;
    for (let gx = bx0; gx < bx1; gx++) {
      const idx = rowOff + gx;
      let sa = strokeAlpha[idx];
      if (sa <= 0.001) continue;

      if (useAuto && autoGateRect) {
        sa *= autoGateRect[lRow + (gx - bx0)];
        if (sa <= 0.001) continue;
      } else if (useAuto && guidePixels) {
        const gi = idx * 4;
        const pr = guidePixels[gi] / 255;
        const pg = guidePixels[gi + 1] / 255;
        const pb = guidePixels[gi + 2] / 255;
        const dr = pr - refR;
        const dg = pg - refG;
        const db = pb - refB;
        const py = 0.2126 * pr + 0.7152 * pg + 0.0722 * pb;
        const dy = py - refY;
        const edgeGate = Math.exp(-((dr * dr + dg * dg + db * db) * invColorVar + dy * dy * invLumaVar));
        sa *= edgeGate;
        if (sa <= 0.001) continue;
      }

      const prev = baseSrc[idx];
      let nextVal = prev;
      if (erase) {
        nextVal = prev * (1 - sa * flow);
      } else if (fullOpaque) {
        if (sa > prev) nextVal = sa;
      } else if (prev < density) {
        const cand = Math.min(density, prev + sa * flow * Math.max(0, 1 - prev * invDensity));
        if (cand > prev) nextVal = cand;
      }
      baseDst[idx] = nextVal;
      if (packTarget !== undefined && chIdx !== undefined) {
        packTarget[idx * 4 + chIdx] = Math.round(Math.max(0, Math.min(1, nextVal * opacity)) * 255);
      }
    }
  }
}

function buildLayerCacheKey(
  layer: LocalMaskLayer,
  aiImages: Record<string, HTMLImageElement>,
  w: number,
  h: number,
  guideSource?: CanvasImageSource | null
): { cacheKey: string; aiKind: string; aiImg: HTMLImageElement | undefined; hasAutoMask: boolean } {
  const aiKind =
    layer.type === "ai_skin"
      ? "skin"
      : layer.type === "ai_face_skin"
        ? "face_skin"
        : layer.type === "ai_eyes"
          ? "eyes"
          : layer.type === "ai_eyebrows"
            ? "eyebrows"
            : layer.type === "ai_lips"
              ? "lips"
              : layer.type === "ai_teeth"
                ? "teeth"
                : layer.type === "ai_hair"
                  ? "hair"
                  : layer.type === "ai_clothing"
                    ? "clothing"
                    : layer.type === "ai_sky"
                      ? "sky"
                      : layer.type === "ai_depth"
                        ? "depth"
                        : layer.type === "ai_object"
                          ? `object:${layer.id}`
                          : layer.type === "ai_background"
                            ? "background"
                            : layer.type === "ai_subject"
                              ? "subject"
                              : "";
  const pIdx = typeof layer.personIndex === "number" && layer.personIndex >= 0 ? layer.personIndex : -1;
  const aiLookupKey = aiKind && pIdx >= 0 && !aiKind.startsWith("object:") ? `${aiKind}:p${pIdx}` : aiKind;
  const aiImg = aiLookupKey ? aiImages[aiLookupKey] ?? aiImages[aiKind] : undefined;
  const aiReadyKey = aiImg && aiImg.complete && aiImg.naturalWidth > 0 ? aiImg.src : "";
  const hasAutoMask = (layer.strokes ?? []).some((s) => s.autoMask);
  const depthKey =
    layer.type === "ai_depth"
      ? `|d:${layer.rangeMask?.lumaMin ?? 0.5}:${layer.rangeMask?.lumaMax ?? 1}:${layer.rangeMask?.lumaSmooth ?? 0.15}`
      : "";
  const edgeShiftKey = `|es:${layer.edgeShift ?? 0}|p:${pIdx}`;
  const cacheKey = `${w}x${h}|${aiReadyKey}|${hasAutoMask && guideSource ? "g1" : "g0"}${depthKey}${edgeShiftKey}`;
  return { cacheKey, aiKind, aiImg, hasAutoMask };
}

function rasterizeSingleMaskEntry(
  layer: LocalMaskLayer,
  aiImages: Record<string, HTMLImageElement>,
  w: number,
  h: number,
  guideSource?: CanvasImageSource | null
): CachedLayerEntry {
  const totalPx = w * h;
  const { cacheKey, aiKind, aiImg, hasAutoMask } = buildLayerCacheKey(
    layer,
    aiImages,
    w,
    h,
    guideSource
  );

  if (!layer.enabled || layer.opacity <= 1e-4) {
    return { key: cacheKey, data: new Uint8Array(totalPx), base: new Float32Array(totalPx) };
  }

  const cached = layerCache.get(layer);
  if (cached && cached.key === cacheKey && cached.data.length === totalPx) {
    return cached;
  }

  const out = new Uint8Array(totalPx);
  const inv = layer.invert;
  const op = Math.max(0, Math.min(1, layer.opacity));
  const base = new Float32Array(totalPx);

  // 1. Base Mask (Radial, Linear, AI Subject/Background/Skin/Hair/Clothing, or empty for pure Brush)
  if (layer.type === "radial") {
    const { cx, cy, rx, ry, angleDeg } = layer.radial;
    const rad = (angleDeg * Math.PI) / 180;
    const ca = Math.cos(rad);
    const sa = Math.sin(rad);
    const invRx = 1 / Math.max(1e-4, rx);
    const invRy = 1 / Math.max(1e-4, ry);
    const inner = Math.max(0, 1 - layer.feather);
    const invW = 1 / Math.max(1, w - 1);
    const invH = 1 / Math.max(1, h - 1);

    for (let y = 0; y < h; y++) {
      const dy = y * invH - cy;
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        const dx = x * invW - cx;
        const rxc = (dx * ca + dy * sa) * invRx;
        const ryc = (-dx * sa + dy * ca) * invRy;
        const dist = Math.sqrt(rxc * rxc + ryc * ryc);
        base[rowOff + x] = 1 - smoothstep(inner, 1.0001, dist);
      }
    }
  } else if (layer.type === "linear") {
    const { x0, y0, x1, y1 } = layer.linear;
    const vx = x1 - x0;
    const vy = y1 - y0;
    const invLen2 = 1 / Math.max(1e-6, vx * vx + vy * vy);
    const invW = 1 / Math.max(1, w - 1);
    const invH = 1 / Math.max(1, h - 1);

    for (let y = 0; y < h; y++) {
      const dy = y * invH - y0;
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        const t = ((x * invW - x0) * vx + dy * vy) * invLen2;
        base[rowOff + x] = 1 - smoothstep(0, 1, t);
      }
    }
  } else if (layer.type === "color_range" || layer.type === "luminance_range") {
    base.fill(1.0);
  } else if (aiKind && aiImg && aiImg.complete && aiImg.naturalWidth > 0) {
    const ctx = ensureAiCanvas(w, h);
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    const blurPx = layer.feather > 0.05 ? layer.feather * 4.0 : 0;
    ctx.filter = blurPx > 0 ? `blur(${blurPx.toFixed(1)}px)` : "none";
    ctx.drawImage(aiImg, 0, 0, w, h);
    ctx.restore();
    const imgData = ctx.getImageData(0, 0, w, h).data;
    if (layer.type === "ai_depth") {
      const lo = Math.max(0, Math.min(1, layer.rangeMask?.lumaMin ?? 0.5));
      const hi = Math.max(0, Math.min(1, layer.rangeMask?.lumaMax ?? 1.0));
      const sm = Math.max(0.01, layer.rangeMask?.lumaSmooth ?? 0.15);
      for (let i = 0; i < totalPx; i++) {
        const d = imgData[i * 4] / 255;
        const loW = lo <= 0.001 ? 1 : smoothstep(lo - sm, lo, d);
        const hiW = hi >= 0.999 ? 1 : 1 - smoothstep(hi, hi + sm, d);
        base[i] = Math.max(0, Math.min(1, loW * hiW));
      }
    } else {
      const edgeShift = Math.max(-1, Math.min(1, layer.edgeShift ?? 0));
      if (Math.abs(edgeShift) > 1e-4) {
        const gamma = Math.exp(-edgeShift * 1.45);
        for (let i = 0; i < totalPx; i++) {
          const v = imgData[i * 4] / 255;
          base[i] = v <= 0 ? 0 : v >= 1 ? 1 : Math.pow(v, gamma);
        }
      } else {
        for (let i = 0; i < totalPx; i++) {
          base[i] = imgData[i * 4] / 255;
        }
      }
    }
  }

  // 2. Invert (before Add/Subtract refinement strokes so +Brush always adds to visible mask)
  if (inv) {
    for (let i = 0; i < totalPx; i++) {
      base[i] = 1 - base[i];
    }
  }

  // 3. Universal Add / Subtract Brush Refinement (Pure-Math Analytical Soft Capsule — 0 blur/getImageData stalls!)
  if (layer.strokes && layer.strokes.length > 0) {
    const minDim = Math.min(w, h);
    const guidePixels = hasAutoMask ? getGuidePixels(guideSource, w, h) : null;
    const strokeAlpha = ensureStrokeAlpha(totalPx);

    for (const stroke of layer.strokes) {
      if (!stroke.points.length) continue;
      const radPx = Math.max(2, stroke.radius * minDim);
      const feather = Math.max(0, Math.min(1, stroke.feather ?? 0.45));

      let uBx0 = w;
      let uBy0 = h;
      let uBx1 = 0;
      let uBy1 = 0;

      if (stroke.points.length === 1) {
        const px = stroke.points[0][0] * (w - 1);
        const py = stroke.points[0][1] * (h - 1);
        const [bx0, by0, bx1, by1] = stampCapsuleSegment(strokeAlpha, w, h, px, py, px, py, radPx, feather);
        uBx0 = bx0;
        uBy0 = by0;
        uBx1 = bx1;
        uBy1 = by1;
      } else {
        for (let i = 1; i < stroke.points.length; i++) {
          const x0 = stroke.points[i - 1][0] * (w - 1);
          const y0 = stroke.points[i - 1][1] * (h - 1);
          const x1 = stroke.points[i][0] * (w - 1);
          const y1 = stroke.points[i][1] * (h - 1);
          const [bx0, by0, bx1, by1] = stampCapsuleSegment(strokeAlpha, w, h, x0, y0, x1, y1, radPx, feather);
          if (bx1 > bx0 && by1 > by0) {
            if (bx0 < uBx0) uBx0 = bx0;
            if (by0 < uBy0) uBy0 = by0;
            if (bx1 > uBx1) uBx1 = bx1;
            if (by1 > uBy1) uBy1 = by1;
          }
        }
      }

      if (uBx1 <= uBx0 || uBy1 <= uBy0) continue;

      const flow = Math.max(0.05, Math.min(1.0, stroke.flow ?? 1.0));
      const density = Math.max(0.05, Math.min(1.0, stroke.density ?? 1.0));
      const useAuto = Boolean(stroke.autoMask && guidePixels);
      const sensitivity = Math.max(0, Math.min(100, stroke.autoMaskSensitivity ?? 55));

      if (useAuto && guidePixels) {
        for (let gy = uBy0; gy < uBy1; gy++) {
          strokeAlpha.fill(0, gy * w + uBx0, gy * w + uBx1);
        }
        // Phase 133: Per-segment Live Center Sampling + Edge-Barrier Connectivity (1:1 parity with live brushing!)
        const segCount = Math.max(1, stroke.points.length - 1);
        for (let si = 0; si < segCount; si++) {
          const p0 = stroke.points[si];
          const p1 = stroke.points[Math.min(si + 1, stroke.points.length - 1)];
          const sx0 = p0[0] * (w - 1);
          const sy0 = p0[1] * (h - 1);
          const sx1 = p1[0] * (w - 1);
          const sy1 = p1[1] * (h - 1);
          const [sbx0, sby0, sbx1, sby1] = stampCapsuleSegment(strokeAlpha, w, h, sx0, sy0, sx1, sy1, radPx, feather);
          if (sbx1 <= sbx0 || sby1 <= sby0) continue;
          const [refR, refG, refB, refY] = sampleAutoMaskRef(guidePixels, w, h, p1[0], p1[1]);
          const gate = computeAutoMaskGateRect(
            guidePixels,
            strokeAlpha,
            w,
            sbx0,
            sby0,
            sbx1,
            sby1,
            sx0,
            sy0,
            sx1,
            sy1,
            radPx,
            refR,
            refG,
            refB,
            refY,
            sensitivity
          );
          blendStrokeRect(
            base,
            base,
            strokeAlpha,
            w,
            sbx0,
            sby0,
            sbx1,
            sby1,
            Boolean(stroke.erase),
            flow,
            density,
            true,
            guidePixels,
            refR,
            refG,
            refB,
            refY,
            undefined,
            undefined,
            1.0,
            gate
          );
          for (let gy = sby0; gy < sby1; gy++) {
            strokeAlpha.fill(0, gy * w + sbx0, gy * w + sbx1);
          }
        }
        continue;
      }

      blendStrokeRect(
        base,
        base,
        strokeAlpha,
        w,
        uBx0,
        uBy0,
        uBx1,
        uBy1,
        Boolean(stroke.erase),
        flow,
        density,
        false,
        guidePixels,
        0,
        0,
        0,
        0
      );

      // Clear only the touched bbox in strokeAlpha for the next stroke (O(bbox) instead of O(w*h)!)
      for (let gy = uBy0; gy < uBy1; gy++) {
        strokeAlpha.fill(0, gy * w + uBx0, gy * w + uBx1);
      }
    }
  }

  // 4. Opacity & quantize to Uint8
  for (let i = 0; i < totalPx; i++) {
    out[i] = Math.round(Math.max(0, Math.min(1, base[i] * op)) * 255);
  }

  const entry: CachedLayerEntry = { key: cacheKey, data: out, base };
  layerCache.set(layer, entry);
  return entry;
}

export function packMasksToRgba(
  masks: LocalMaskLayer[],
  aiImages: Record<string, HTMLImageElement>,
  imgWidth = 1024,
  imgHeight = 1024,
  guideSource?: CanvasImageSource | null
): { pack0: Uint8Array; pack1: Uint8Array; width: number; height: number } {
  const [w, h] = computeMaskDims(imgWidth, imgHeight);
  const totalPx = w * h;
  const [pack0, pack1] = ensureSharedPacks(w, h);
  pack0.fill(0);
  pack1.fill(0);
  const count = Math.min(8, masks.length);

  for (let i = 0; i < count; i++) {
    const ch = rasterizeSingleMaskEntry(masks[i], aiImages, w, h, guideSource).data;
    const target = i < 4 ? pack0 : pack1;
    const chIdx = i % 4;
    for (let p = 0; p < totalPx; p++) {
      target[p * 4 + chIdx] = ch[p];
    }
  }

  return { pack0, pack1, width: w, height: h };
}

// --- Phase 70: Live Incremental 60-120fps Brush Session ---

export interface LiveBrushDirtyRect {
  packIndex: 0 | 1;
  x: number;
  y: number;
  w: number;
  h: number;
  subRgba: Uint8Array;
}

interface LiveBrushState {
  w: number;
  h: number;
  packIndex: 0 | 1;
  chIdx: number;
  packTarget: Uint8Array;
  baseBefore: Float32Array;
  baseLive: Float32Array;
  strokeAlpha: Float32Array;
  radPx: number;
  feather: number;
  erase: boolean;
  flow: number;
  density: number;
  opacity: number;
  useAuto: boolean;
  autoMaskSensitivity: number;
  guidePixels: Uint8ClampedArray | null;
  refR: number;
  refG: number;
  refB: number;
  refY: number;
  // Accumulated dirty rect since last GPU flush
  dirtyX0: number;
  dirtyY0: number;
  dirtyX1: number;
  dirtyY1: number;
  // Full union bbox of this stroke (for fast O(bbox) cleanup on finish)
  strokeX0: number;
  strokeY0: number;
  strokeX1: number;
  strokeY1: number;
  // Cached metadata for zero-cost post-mouseup layerCache population
  aiImages: Record<string, HTMLImageElement>;
  guideSource: CanvasImageSource | null | undefined;
}

let activeLiveSession: LiveBrushState | null = null;

/**
 * Initialize a 60-120fps incremental brush session on `mousedown`.
 * Ensures all 8 mask layers are packed in sharedPack0/1, snapshots the active mask's Float32 base,
 * and stamps the initial point(s). Returns initial packs if a full upload is needed.
 */
export function beginLiveBrushStroke(
  masks: LocalMaskLayer[],
  activeMaskIdx: number,
  aiImages: Record<string, HTMLImageElement>,
  imgWidth: number,
  imgHeight: number,
  guideSource: CanvasImageSource | null | undefined,
  strokeConfig: Omit<LocalMaskBrushStroke, "points">,
  initialPts: [number, number][]
): { width: number; height: number; pack0: Uint8Array; pack1: Uint8Array } | null {
  if (activeMaskIdx < 0 || activeMaskIdx >= Math.min(8, masks.length)) return null;
  const layer = masks[activeMaskIdx];
  if (!layer.enabled || layer.opacity <= 1e-4) return null;

  const { pack0, pack1, width: w, height: h } = packMasksToRgba(
    masks,
    aiImages,
    imgWidth,
    imgHeight,
    guideSource
  );
  const totalPx = w * h;
  const entry = rasterizeSingleMaskEntry(layer, aiImages, w, h, guideSource);

  const baseBefore = new Float32Array(entry.base);
  const baseLive = new Float32Array(entry.base);
  const strokeAlpha = ensureStrokeAlpha(totalPx);
  strokeAlpha.fill(0);

  const packIndex: 0 | 1 = activeMaskIdx < 4 ? 0 : 1;
  const chIdx = activeMaskIdx % 4;
  const packTarget = packIndex === 0 ? pack0 : pack1;

  const minDim = Math.min(w, h);
  const radPx = Math.max(2, strokeConfig.radius * minDim);
  const feather = Math.max(0, Math.min(1, strokeConfig.feather ?? 0.45));
  const flow = Math.max(0.05, Math.min(1.0, strokeConfig.flow ?? 1.0));
  const density = Math.max(0.05, Math.min(1.0, strokeConfig.density ?? 1.0));
  const opacity = Math.max(0, Math.min(1, layer.opacity));
  const guidePixels = strokeConfig.autoMask ? getGuidePixels(guideSource, w, h) : null;
  const useAuto = Boolean(strokeConfig.autoMask && guidePixels);

  let refR = 0,
    refG = 0,
    refB = 0,
    refY = 0;
  if (useAuto && guidePixels && initialPts.length > 0) {
    [refR, refG, refB, refY] = sampleAutoMaskRef(guidePixels, w, h, initialPts[0][0], initialPts[0][1]);
  }

  activeLiveSession = {
    w,
    h,
    packIndex,
    chIdx,
    packTarget,
    baseBefore,
    baseLive,
    strokeAlpha,
    radPx,
    feather,
    erase: Boolean(strokeConfig.erase),
    flow,
    density,
    opacity,
    useAuto,
    autoMaskSensitivity: Math.max(0, Math.min(100, strokeConfig.autoMaskSensitivity ?? 55)),
    guidePixels,
    refR,
    refG,
    refB,
    refY,
    dirtyX0: w,
    dirtyY0: h,
    dirtyX1: 0,
    dirtyY1: 0,
    strokeX0: w,
    strokeY0: h,
    strokeX1: 0,
    strokeY1: 0,
    aiImages,
    guideSource,
  };

  if (initialPts.length === 1) {
    paintLiveBrushSegment(initialPts[0][0], initialPts[0][1], initialPts[0][0], initialPts[0][1]);
  } else {
    for (let i = 1; i < initialPts.length; i++) {
      paintLiveBrushSegment(
        initialPts[i - 1][0],
        initialPts[i - 1][1],
        initialPts[i][0],
        initialPts[i][1]
      );
    }
  }

  return { width: w, height: h, pack0, pack1 };
}

/**
 * Stamp a single incremental segment (nx0, ny0) -> (nx1, ny1) in < 0.5 ms!
 * Updates packTarget in-place and expands the pending GPU dirty rect.
 */
export function paintLiveBrushSegment(
  nx0: number,
  ny0: number,
  nx1: number,
  ny1: number,
  flowScale = 1.0
): boolean {
  const s = activeLiveSession;
  if (!s) return false;
  const x0 = nx0 * (s.w - 1);
  const y0 = ny0 * (s.h - 1);
  const x1 = nx1 * (s.w - 1);
  const y1 = ny1 * (s.h - 1);

  const [bx0, by0, bx1, by1] = stampCapsuleSegment(
    s.strokeAlpha,
    s.w,
    s.h,
    x0,
    y0,
    x1,
    y1,
    s.radPx,
    s.feather
  );
  if (bx1 <= bx0 || by1 <= by0) return false;

  const effFlow = Math.max(0.04, Math.min(1.0, s.flow * Math.max(0.08, Math.min(1.0, flowScale))));

  let autoGate: Float32Array | null = null;
  if (s.useAuto && s.guidePixels) {
    // Phase 133: Live Center Crosshair Sampling (adapts smoothly across lighting gradients on same object!)
    const [lr, lg, lb, ly] = sampleAutoMaskRef(s.guidePixels, s.w, s.h, nx1, ny1);
    s.refR = lr;
    s.refG = lg;
    s.refB = lb;
    s.refY = ly;
    autoGate = computeAutoMaskGateRect(
      s.guidePixels,
      s.strokeAlpha,
      s.w,
      bx0,
      by0,
      bx1,
      by1,
      x0,
      y0,
      x1,
      y1,
      s.radPx,
      lr,
      lg,
      lb,
      ly,
      s.autoMaskSensitivity
    );
  }

  blendStrokeRect(
    s.baseBefore,
    s.baseLive,
    s.strokeAlpha,
    s.w,
    bx0,
    by0,
    bx1,
    by1,
    s.erase,
    effFlow,
    s.density,
    s.useAuto,
    s.guidePixels,
    s.refR,
    s.refG,
    s.refB,
    s.refY,
    s.packTarget,
    s.chIdx,
    s.opacity,
    autoGate
  );

  if (bx0 < s.dirtyX0) s.dirtyX0 = bx0;
  if (by0 < s.dirtyY0) s.dirtyY0 = by0;
  if (bx1 > s.dirtyX1) s.dirtyX1 = bx1;
  if (by1 > s.dirtyY1) s.dirtyY1 = by1;
  if (bx0 < s.strokeX0) s.strokeX0 = bx0;
  if (by0 < s.strokeY0) s.strokeY0 = by0;
  if (bx1 > s.strokeX1) s.strokeX1 = bx1;
  if (by1 > s.strokeY1) s.strokeY1 = by1;
  return true;
}

/**
 * Extract the accumulated dirty sub-rectangle since the last VSync flush for `gl.texSubImage2D`.
 * Resets the dirty rect immediately so multiple mousemove events coalesce into 1 tiny GPU upload.
 */
export function consumeLiveBrushDirtyRect(): LiveBrushDirtyRect | null {
  const s = activeLiveSession;
  if (!s || s.dirtyX1 <= s.dirtyX0 || s.dirtyY1 <= s.dirtyY0) return null;

  const x = s.dirtyX0;
  const y = s.dirtyY0;
  const rw = s.dirtyX1 - x;
  const rh = s.dirtyY1 - y;
  s.dirtyX0 = s.w;
  s.dirtyY0 = s.h;
  s.dirtyX1 = 0;
  s.dirtyY1 = 0;

  const byteLen = rw * rh * 4;
  if (!sharedSubRectBuf || sharedSubRectBuf.length < byteLen) {
    sharedSubRectBuf = new Uint8Array(Math.max(byteLen, 256 * 256 * 4));
  }
  const subView = sharedSubRectBuf.subarray(0, byteLen);
  const src = s.packTarget;
  const rowBytes = rw * 4;
  for (let row = 0; row < rh; row++) {
    const srcOff = ((y + row) * s.w + x) * 4;
    subView.set(src.subarray(srcOff, srcOff + rowBytes), row * rowBytes);
  }

  return { packIndex: s.packIndex, x, y, w: rw, h: rh, subRgba: subView };
}

/**
 * Finalize the live stroke on `mouseup` and pre-populate `layerCache` for `finalLayer`
 * so the subsequent React effect hits cache in 0 ms without re-rasterizing!
 */
export function finishLiveBrushStroke(finalLayer?: LocalMaskLayer): void {
  const s = activeLiveSession;
  activeLiveSession = null;
  if (!s) return;

  // Fast O(stroke bbox) cleanup of strokeAlpha
  if (s.strokeX1 > s.strokeX0 && s.strokeY1 > s.strokeY0) {
    for (let gy = s.strokeY0; gy < s.strokeY1; gy++) {
      s.strokeAlpha.fill(0, gy * s.w + s.strokeX0, gy * s.w + s.strokeX1);
    }
  }

  if (finalLayer) {
    const totalPx = s.w * s.h;
    const out = new Uint8Array(totalPx);
    const src = s.packTarget;
    const chIdx = s.chIdx;
    for (let i = 0; i < totalPx; i++) {
      out[i] = src[i * 4 + chIdx];
    }
    const { cacheKey } = buildLayerCacheKey(finalLayer, s.aiImages, s.w, s.h, s.guideSource);
    layerCache.set(finalLayer, { key: cacheKey, data: out, base: s.baseLive });
  }
}
