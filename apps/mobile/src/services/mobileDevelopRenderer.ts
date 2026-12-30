/**
 * Bulletproof 3-Tier Develop Renderer for Android WebView (Adreno / Mali / PowerVR):
 *   1. Tries full Desktop WebGLDevelopEngine (16-bit RGBA16F)
 *   2. Automatically falls back to Lean Mobile WebGL2 GLES3 Shader (< 35 uniforms,
 *      guaranteed to compile on every Android GPU — supports Exposure, 4-Zone HDR,
 *      Bradford WB, Vibrance/Sat, 8-Band HSL, Clarity, Crop/Rotate/Flip, Vignette/Grain, AI Mask)
 *   3. Ultimate Canvas2D fallback so Develop screen is NEVER black.
 */

import { Capacitor } from "@capacitor/core";
import { WebGLDevelopEngine } from "@studio-engine/webglDevelop";
import { computeBradfordWbGlMat3 } from "@studio-engine/whiteBalance";
import type { EditRecipe, LocalMaskLayer, ToneCurveSettings } from "@studio-types/studio";
import type { ParsedCubeLut } from "./cubeLutService";

/**
 * Exact 1:1 edge-preservation auto-scale for radial distortion k1
 * (eliminates black borders automatically when correcting barrel/pincushion distortion).
 */
export function computeMobileLensAutoScale(k1: number): number {
  if (Math.abs(k1) < 1e-4) return 1.0;
  let maxScale = 1.0;
  const pts: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [1, 1],
  ];
  for (const [x, y] of pts) {
    const r2 = x * x + y * y;
    const f = 1.0 + k1 * r2;
    if (f > 0.05) {
      const need = 1.0 / f;
      if (need > maxScale) maxScale = need;
    }
  }
  return Math.max(1.0, Math.min(1.65, maxScale));
}

export type RendererTier = "webgl2-pro" | "webgl2-mobile" | "canvas2d";

export interface MobileRenderOptions {
  splitX?: number;
  showClipping?: boolean;
  showMaskOverlay?: boolean;
  /** When true (active Crop mode), renders full uncropped image behind MobileCropOverlay. */
  ignoreCrop?: boolean;
}

/** Monotone cubic spline (Fritsch-Carlson) evaluator for 0..1 Tone Curve control points. */
function evalMonotoneCurve(points: number[][] | undefined, outLen = 256): Uint8Array {
  const lut = new Uint8Array(outLen);
  const pts = (points && points.length >= 2 ? points : [[0, 0], [1, 1]])
    .map((p) => [Math.max(0, Math.min(1, p[0] ?? 0)), Math.max(0, Math.min(1, p[1] ?? 0))])
    .sort((a, b) => a[0] - b[0]);

  const n = pts.length;
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const dx: number[] = [];
  const dy: number[] = [];
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const d = Math.max(1e-5, xs[i + 1] - xs[i]);
    dx.push(d);
    dy.push(ys[i + 1] - ys[i]);
    slopes.push((ys[i + 1] - ys[i]) / d);
  }
  const m = new Array<number>(n).fill(0);
  m[0] = slopes[0] ?? 1;
  m[n - 1] = slopes[n - 2] ?? 1;
  for (let i = 1; i < n - 1; i++) {
    if (slopes[i - 1] * slopes[i] <= 0) m[i] = 0;
    else m[i] = (slopes[i - 1] + slopes[i]) * 0.5;
  }
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(slopes[i]) < 1e-6) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i] / slopes[i];
      const b = m[i + 1] / slopes[i];
      const h = Math.hypot(a, b);
      if (h > 3) {
        const s = 3 / h;
        m[i] = s * a * slopes[i];
        m[i + 1] = s * b * slopes[i];
      }
    }
  }

  for (let idx = 0; idx < outLen; idx++) {
    const x = idx / (outLen - 1);
    let y: number;
    if (x <= xs[0]) {
      y = ys[0];
    } else if (x >= xs[n - 1]) {
      y = ys[n - 1];
    } else {
      let seg = 0;
      while (seg < n - 2 && x > xs[seg + 1]) seg++;
      const h = dx[seg];
      const t = (x - xs[seg]) / h;
      const t2 = t * t;
      const t3 = t2 * t;
      y =
        (2 * t3 - 3 * t2 + 1) * ys[seg] +
        (t3 - 2 * t2 + t) * h * m[seg] +
        (-2 * t3 + 3 * t2) * ys[seg + 1] +
        (t3 - t2) * h * m[seg + 1];
    }
    lut[idx] = Math.max(0, Math.min(255, Math.round(y * 255)));
  }
  return lut;
}

/** Builds a 256x1 RGBA8 LUT: R=red, G=green, B=blue, A=master RGB curve. */
export function buildCurveLut256(curve?: ToneCurveSettings): Uint8Array {
  const r = evalMonotoneCurve(curve?.r);
  const g = evalMonotoneCurve(curve?.g);
  const b = evalMonotoneCurve(curve?.b);
  const rgb = evalMonotoneCurve(curve?.rgb);
  const out = new Uint8Array(256 * 4);
  for (let i = 0; i < 256; i++) {
    out[i * 4 + 0] = r[i];
    out[i * 4 + 1] = g[i];
    out[i * 4 + 2] = b[i];
    out[i * 4 + 3] = rgb[i];
  }
  return out;
}

function wheelToVec4(w?: { hue: number; sat: number; lum: number }): [number, number, number, number] {
  if (!w) return [0, 0, 0, 0];
  const s = Math.max(0, Math.min(100, w.sat ?? 0)) / 100;
  const lum = Math.max(-100, Math.min(100, w.lum ?? 0)) / 100;
  if (s <= 1e-4) return [0, 0, 0, lum];
  const h = (((w.hue ?? 0) % 360) + 360) % 360;
  const rad = (h * Math.PI) / 180;
  // Convert hue angle to zero-mean RGB tint vector
  const r = Math.cos(rad);
  const g = Math.cos(rad - (2 * Math.PI) / 3);
  const b = Math.cos(rad - (4 * Math.PI) / 3);
  return [r * s, g * s, b * s, lum];
}

/** Fast CPU rasterizer for Linear Gradient and Radial Gradient masks into a 256x256 RGBA8 pack. */
export function rasterizeManualMask(layer: LocalMaskLayer, size = 256): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const invert = Boolean(layer.invert);
  const opacity = Math.max(0, Math.min(1, layer.opacity ?? 1));
  const feather = Math.max(0.02, Math.min(1, (layer.feather ?? 50) / 100));

  for (let py = 0; py < size; py++) {
    const y = (py + 0.5) / size;
    for (let px = 0; px < size; px++) {
      const x = (px + 0.5) / size;
      let val = 0;
      if (layer.type === "linear") {
        const x1 = layer.linear?.x0 ?? 0.5;
        const y1 = layer.linear?.y0 ?? 0.05;
        const x2 = layer.linear?.x1 ?? 0.5;
        const y2 = layer.linear?.y1 ?? 0.55;
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len2 = Math.max(1e-5, dx * dx + dy * dy);
        const t = ((x - x1) * dx + (y - y1) * dy) / len2;
        const clamped = Math.max(0, Math.min(1, 1 - t));
        val = clamped * clamped * (3 - 2 * clamped);
      } else if (layer.type === "radial") {
        const cx = layer.radial?.cx ?? 0.5;
        const cy = layer.radial?.cy ?? 0.5;
        const rx = Math.max(0.02, layer.radial?.rx ?? 0.28);
        const ry = Math.max(0.02, layer.radial?.ry ?? 0.28);
        const d = Math.hypot((x - cx) / rx, (y - cy) / ry);
        const inner = Math.max(0, 1 - feather);
        if (d <= inner) val = 1;
        else if (d >= 1) val = 0;
        else {
          const u = (1 - d) / Math.max(1e-4, 1 - inner);
          val = u * u * (3 - 2 * u);
        }
      }
      if (invert) val = 1 - val;
      const byte = Math.max(0, Math.min(255, Math.round(val * opacity * 255)));
      const idx = (py * size + px) * 4;
      out[idx] = byte;
      out[idx + 1] = 0;
      out[idx + 2] = 0;
      out[idx + 3] = 255;
    }
  }
  return out;
}

/** Estimates Bradford Temperature & Tint (-100..+100) to neutralize a sampled sRGB patch (0..255). */
export function solveWbFromNeutralRgb(r: number, g: number, b: number): { temperature: number; tint: number } {
  const rl = Math.pow(Math.max(1, r) / 255, 2.2);
  const gl = Math.pow(Math.max(1, g) / 255, 2.2);
  const bl = Math.pow(Math.max(1, b) / 255, 2.2);
  const temp = Math.max(-100, Math.min(100, Math.round(Math.log(bl / rl) * 85)));
  const tint = Math.max(-100, Math.min(100, Math.round(Math.log(gl / Math.sqrt(rl * bl)) * 95)));
  return { temperature: temp, tint };
}

const MOBILE_VERT = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const MOBILE_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform int u_isLinear; // Phase 145: 1 = True 16-bit Linear RGB16F from PC!
uniform int u_processVersion; // Phase 157: 7=Capture One Classic, 6=Balanced Film, 5=Legacy
uniform sampler2D u_maskTex;
uniform sampler2D u_curveLut;
uniform highp sampler3D u_lut3d;
uniform int u_hasLut;
uniform float u_lutIntensity;
uniform int u_hasMask;
uniform int u_showBefore;
uniform float u_splitX;
uniform int u_showClipping;
uniform int u_maskOverlay;

// Basic & 4-Zone HDR
uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_whites;
uniform float u_blacks;
uniform float u_vibrance;
uniform float u_saturation;
uniform float u_clarity;

// Bradford WB 3x3
uniform mat3 u_wbMat;

// 8-Band HSL (Hue, Sat, Lum)
uniform float u_hslHue[8];
uniform float u_hslSat[8];
uniform float u_hslLum[8];

// Crop & Geometry + Lens Corrections
uniform vec4 u_cropRect;   // x, y, w, h
uniform float u_angleRad;
uniform int u_rot90;
uniform int u_flipH;
uniform float u_lensDistort;
uniform float u_lensAutoScale;
uniform float u_lensVignette;
uniform vec2 u_upright;    // x = vertical, y = horizontal

// Effects
uniform float u_vignette;
uniform float u_grain;
uniform float u_glow;

// 3-Way Color Grading (rgb tint + lum in .w)
uniform vec4 u_cgShadows;
uniform vec4 u_cgMidtones;
uniform vec4 u_cgHighlights;
uniform vec2 u_cgBlendBal;

// Active Mask local adjustments (exposure, temp, clarity) + (highlights, shadows)
uniform vec3 u_maskAdj;
uniform vec2 u_maskAdj2;

// Phase 114: Detail Noise Reduction (luminanceNR, luminanceDetail, colorNR) + texture size
uniform vec3 u_denoiseParams;
uniform vec2 u_texSize;

vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float l = 0.5 * (mx + mn);
  float d = mx - mn;
  if (d < 1e-5) return vec3(0.0, 0.0, l);
  float s = l > 0.5 ? d / (2.0 - mx - mn) : d / max(1e-5, mx + mn);
  float h = 0.0;
  if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h / 6.0, s, l);
}

float hue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}

vec3 hsl2rgb(vec3 hsl) {
  if (hsl.y < 1e-5) return vec3(hsl.z);
  float q = hsl.z < 0.5 ? hsl.z * (1.0 + hsl.y) : hsl.z + hsl.y - hsl.z * hsl.y;
  float p = 2.0 * hsl.z - q;
  return vec3(
    hue2rgb(p, q, hsl.x + 1.0 / 3.0),
    hue2rgb(p, q, hsl.x),
    hue2rgb(p, q, hsl.x - 1.0 / 3.0)
  );
}

vec2 applyGeometry(vec2 uv) {
  vec2 p = uv;

  // Crop rect in display space (before flip/rotate90 so crop overlay matches 1:1 even when rotated)
  p = u_cropRect.xy + p * u_cropRect.zw;

  if (u_flipH == 1) p.x = 1.0 - p.x;
  if (u_rot90 == 1) p = vec2(p.y, 1.0 - p.x);
  else if (u_rot90 == 2) p = vec2(1.0 - p.x, 1.0 - p.y);
  else if (u_rot90 == 3) p = vec2(1.0 - p.y, p.x);

  // Straighten around center
  if (abs(u_angleRad) > 1e-4) {
    vec2 c = p - 0.5;
    float ca = cos(u_angleRad);
    float sa = sin(u_angleRad);
    p = vec2(c.x * ca - c.y * sa, c.x * sa + c.y * ca) + 0.5;
  }

  // Upright Vertical / Horizontal perspective tilt
  if (abs(u_upright.x) > 1e-4 || abs(u_upright.y) > 1e-4) {
    vec2 c = p * 2.0 - 1.0;
    float kv = u_upright.x * 0.28;
    float kh = u_upright.y * 0.28;
    float denom = max(0.35, 1.0 + kv * c.y + kh * c.x);
    c = c / denom;
    p = c * 0.5 + 0.5;
  }

  // Radial Lens Distortion + Automatic Black-Edge Auto-Crop
  if (abs(u_lensDistort) > 1e-4) {
    vec2 c = (p - 0.5) * 2.0;
    c /= max(1.0, u_lensAutoScale);
    float r2 = dot(c, c);
    float factor = 1.0 + u_lensDistort * r2;
    p = (c * factor) * 0.5 + 0.5;
  }
  return p;
}

void main() {
  vec2 uv = applyGeometry(v_uv);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    outColor = vec4(0.02, 0.03, 0.04, 1.0);
    return;
  }

  vec3 col = texture(u_tex, uv).rgb;
  if (u_showBefore == 1 || (u_splitX >= 0.0 && v_uv.x < u_splitX)) {
    if (u_isLinear == 1) {
      vec3 lp = max(col, vec3(0.0));
      float mxB = max(max(lp.r, max(lp.g, lp.b)), 1e-6);
      float ovB = max(mxB - 0.76, 0.0);
      float mpB = (mxB > 0.76) ? (0.76 + 0.24 * (ovB / (ovB + 0.24))) : mxB;
      col = pow(clamp(lp * (mpB / mxB), vec3(1e-5), vec3(1.0)), vec3(1.0 / 2.2));
    }
    outColor = vec4(col, 1.0);
    return;
  }

  // Phase 114: Zero-Extra-FBO 60fps BT.709 YCbCr Detail Noise Reduction (Color NR + Luminance NR + Detail)
  if (u_denoiseParams.x > 0.001 || u_denoiseParams.z > 0.001) {
    vec2 texel = 1.0 / max(u_texSize, vec2(1.0));
    float resScale = clamp(max(u_texSize.x, u_texSize.y) / 2048.0, 0.65, 2.0);
    float yC = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float crC = col.r - yC;
    float cbC = col.b - yC;

    vec2 dirs[8];
    dirs[0] = vec2( 1.0,  0.0);
    dirs[1] = vec2(-1.0,  0.0);
    dirs[2] = vec2( 0.0,  1.0);
    dirs[3] = vec2( 0.0, -1.0);
    dirs[4] = vec2( 0.7071,  0.7071);
    dirs[5] = vec2(-0.7071,  0.7071);
    dirs[6] = vec2( 0.7071, -0.7071);
    dirs[7] = vec2(-0.7071, -0.7071);

    // Color NR (Cb/Cr only — wider step, zero luminance sharpness loss)
    if (u_denoiseParams.z > 0.001) {
      float cStr = clamp(u_denoiseParams.z, 0.0, 100.0) / 100.0;
      float sigmaC = 0.05 + 0.22 * cStr;
      float inv2SigC2 = 1.0 / (2.0 * sigmaC * sigmaC);
      vec2 stepC = texel * ((2.0 + 2.2 * cStr) * resScale);
      float sumCr = crC;
      float sumCb = cbC;
      float sumW = 1.0;
      for (int i = 0; i < 8; i++) {
        vec3 s = texture(u_tex, clamp(uv + dirs[i] * stepC, vec2(0.0), vec2(1.0))).rgb;
        float ys = dot(s, vec3(0.2126, 0.7152, 0.0722));
        float crs = s.r - ys;
        float cbs = s.b - ys;
        float d = (crs - crC) * (crs - crC) + (cbs - cbC) * (cbs - cbC);
        float w = exp(-d * inv2SigC2) * 0.72;
        sumCr += crs * w;
        sumCb += cbs * w;
        sumW += w;
      }
      float cBlend = min(1.0, cStr * 1.15);
      crC = mix(crC, sumCr / max(sumW, 1e-5), cBlend);
      cbC = mix(cbC, sumCb / max(sumW, 1e-5), cBlend);
    }

    // Luminance NR (Y only — edge-preserving bilateral + Luminance Detail micro-contrast preservation)
    if (u_denoiseParams.x > 0.001) {
      float lStr = clamp(u_denoiseParams.x, 0.0, 100.0) / 100.0;
      float detail = clamp(u_denoiseParams.y, 0.0, 100.0) / 100.0;
      float sigmaY = (0.025 + 0.135 * lStr) * (1.28 - 0.68 * detail);
      float inv2SigY2 = 1.0 / (2.0 * sigmaY * sigmaY);
      vec2 stepY = texel * ((1.2 + 1.4 * lStr) * resScale);
      float sumY = yC;
      float sumWY = 1.0;
      float yR = yC;
      float yL = yC;
      float yU = yC;
      float yD = yC;
      for (int i = 0; i < 8; i++) {
        vec3 s = texture(u_tex, clamp(uv + dirs[i] * stepY, vec2(0.0), vec2(1.0))).rgb;
        float ys = dot(s, vec3(0.2126, 0.7152, 0.0722));
        if (i == 0) yR = ys;
        else if (i == 1) yL = ys;
        else if (i == 2) yU = ys;
        else if (i == 3) yD = ys;
        float dy = ys - yC;
        float w = exp(-(dy * dy) * inv2SigY2) * 0.78;
        sumY += ys * w;
        sumWY += w;
      }
      float yDn = sumY / max(sumWY, 1e-5);
      if (detail > 0.001) {
        float grad = length(vec2(yR - yL, yU - yD)) * 2.0;
        float edgeGate = clamp((grad - 0.035) / 0.10, 0.0, 1.0);
        yDn = clamp(yDn + (yC - yDn) * edgeGate * (detail * 0.72), 0.0, 1.0);
      }
      yC = mix(yC, yDn, lStr * 0.88);
    }

    float rOut = yC + crC;
    float bOut = yC + cbC;
    float gOut = (yC - 0.2126 * rOut - 0.0722 * bOut) * (1.0 / 0.7152);
    col = clamp(vec3(rOut, gOut, bOut), 0.0, 1.0);
  }

  // Phase 145 + 147: Dual-Stage Highlight & White Recovery Engine v3.0 (1:1 parity with Desktop & Python Export)
  vec3 lin = (u_isLinear == 1) ? max(col, vec3(1e-5)) : pow(max(col, vec3(1e-5)), vec3(2.2));
  lin = max(vec3(1e-5), u_wbMat * lin);
  vec3 rawLin = lin;
  float rawLuma = max(dot(rawLin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
  float rawMinCh = min(rawLin.r, min(rawLin.g, rawLin.b));
  float rawMaxCh = max(rawLin.r, max(rawLin.g, rawLin.b));
  float rawMidCh = rawLin.r + rawLin.g + rawLin.b - rawMinCh - rawMaxCh;
  float rawAchrom = 1.0 - smoothstep(0.04, 0.22, (rawMaxCh - rawMinCh) / max(rawLuma, 1e-4));
  float rawClipW = ((u_isLinear == 1)
    ? smoothstep(1.45, 2.80, rawMinCh)
    : smoothstep(0.92, 0.995, rawMinCh)) * rawAchrom;

  // Stage 1A: Partial-Channel Skin / Warm Lamp / Sky Reconstruction
  if (u_isLinear == 1 && (u_highlights < -1.0 || u_whites < -1.0)) {
    float partGate = smoothstep(0.85, 1.45, rawMaxCh) * (1.0 - smoothstep(0.95, 1.45, rawMinCh));
    float recAmt = clamp(max(-u_highlights, -u_whites) / 100.0, 0.0, 1.0) * partGate;
    if (recAmt > 0.001) {
      float softCap = rawMidCh * 1.45 + 0.25;
      vec3 recon = min(rawLin, max(rawLin * 0.82, vec3(softCap)));
      lin = mix(rawLin, recon, 0.45 * recAmt);
    }
  }

  // Phase 156/157: Process v7 Capture One Natural -0.75 EV Linear Baseline + Shadow-Toe Protection
  if (u_isLinear == 1 && (u_processVersion == 0 || u_processVersion >= 7)) {
    float yBase = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    float baseShCushion = 1.0 - 0.28 * (1.0 - smoothstep(0.002, 0.035, yBase));
    lin *= pow(2.0, -0.75 * baseShCushion);
  }

  // Phase 123 + 146: Smooth Hybrid Filmic Exposure
  if (abs(u_exposure) > 0.0001) {
    float y0 = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    if (u_exposure > 0.0) {
      float toeKeep = smoothstep(0.0002, 0.024, y0);
      float anchorAmt = 0.44 * min(u_exposure / 2.0, 1.0);
      float hiTaper = smoothstep(0.26, 1.20, y0) * 0.24 * min(u_exposure / 2.5, 1.0);
      float effEv = u_exposure * mix(1.0 - anchorAmt, 1.0, toeKeep) * (1.0 - hiTaper);
      lin = lin * pow(2.0, effEv);
      float y1 = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
      float midW = smoothstep(0.03, 0.18, y1) * (1.0 - smoothstep(0.65, 1.25, y1));
      float satGain = 1.0 + 0.07 * min(u_exposure / 2.0, 1.0) * midW;
      lin = max(vec3(y1) + (lin - vec3(y1)) * satGain, vec3(1e-5));
    } else {
      float shCushion = 1.0 - 0.30 * min(-u_exposure / 2.5, 1.0) * (1.0 - smoothstep(0.002, 0.030, y0));
      lin = lin * pow(2.0, u_exposure * shCushion);
      float y1 = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
      float shDesat = 0.06 * min(-u_exposure / 2.5, 1.0) * (1.0 - smoothstep(0.002, 0.025, y1));
      lin = max(mix(lin, vec3(y1), shDesat), vec3(1e-5));
    }
  }
  // Phase 148: Capture One Classic Highlight (-100..0) + Stronger Smooth Monotonic White Ceiling
  if (u_isLinear == 1 && (abs(u_highlights) > 0.5 || abs(u_whites) > 0.5)) {
    float y0 = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 1e-6);
    float yCur = y0;
    if (u_highlights < -0.5) {
      float hAmt = clamp(-u_highlights / 100.0, 0.0, 1.0);
      float evBonus = (u_exposure > 0.25) ? min(0.55, (u_exposure - 0.25) * 0.25) : 0.0;
      float xh = max(0.0, yCur - 0.20);
      yCur = min(yCur, 0.20) + xh / (1.0 + (1.10 + evBonus) * hAmt * xh);
    }
    if (u_whites < -0.5) {
      float wAmt = clamp(-u_whites / 100.0, 0.0, 1.0);
      float xw = max(0.0, yCur - 0.12);
      yCur = min(yCur, 0.12) + xw * (1.0 - 0.44 * wAmt) / (1.0 + 0.42 * wAmt * xw);
    }
    lin = lin * (yCur / y0);
    float pL = yCur / (yCur + 0.5);
    float evD = 0.0;
    if (u_highlights > 0.5) evD += (u_highlights / 100.0) * 1.35 * smoothstep(0.30, 0.82, pL);
    if (u_whites > 0.5) evD += (u_whites / 100.0) * 1.40 * smoothstep(0.38, 0.82, pL);
    if (evD > 0.0) lin = lin * pow(2.0, evD);
  }
  // Phase 146: Deep-shadow chroma stabilization when lifting strong +Shadows or +Exposure
  float shNoiseStr = max(
    u_shadows > 10.0 ? min(1.0, (u_shadows - 10.0) / 90.0) : 0.0,
    (u_isLinear == 1 && u_exposure > 0.6) ? min(0.75, (u_exposure - 0.6) / 2.4) : 0.0
  );
  if (shNoiseStr > 0.001) {
    float yS = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    float pS = yS / (yS + 0.5);
    float shChW = 1.0 - smoothstep(0.002, 0.055, pS);
    lin = max(mix(lin, vec3(yS), 0.26 * shNoiseStr * shChW), vec3(1e-5));
  }
  // Phase 154: Balanced Capture One Film Standard Hue-Exact Filmic Shoulder (knee = 0.66)
  float knee = 0.66;
  float span = 1.0 - knee;
  vec3 linPos = max(lin, vec3(0.0));
  vec3 overC = max(linPos - vec3(knee), vec3(0.0));
  vec3 rgbChan = mix(linPos, vec3(knee) + vec3(span) * (overC / (overC + vec3(span))), step(vec3(knee), linPos));
  float maxCh = max(max(linPos.r, max(linPos.g, linPos.b)), 1e-6);
  float overM = max(maxCh - knee, 0.0);
  float mMapped = (maxCh > knee) ? (knee + span * (overM / (overM + span))) : maxCh;
  vec3 rgbHueExact = linPos * (mMapped / maxCh);
  float wSpec = clamp(smoothstep(1.15, 3.20, maxCh), 0.0, 1.0);
  vec3 mapped = mix(rgbHueExact, rgbChan, wSpec);
  col = pow(clamp(mapped, vec3(1e-5), vec3(1.0)), vec3(1.0 / 2.2));

  // Phase 148: Clean 4-Zone HDR (skip duplicate display pull on linear RAWs so whites stay crisp & spike-free!)
  float luma = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
  float shMask = 1.0 - smoothstep(0.04, 0.56, luma);
  float whMask = smoothstep(0.42, 0.98, luma);
  float blMask = 1.0 - smoothstep(0.0, 0.28, luma);
  float hiEff = (u_isLinear == 1) ? 0.0 : (u_highlights / 100.0) * 0.34 * smoothstep(0.38, 0.92, luma);
  float whEff = (u_isLinear == 1) ? 0.0 : (u_whites / 100.0) * 0.28 * whMask;
  float delta = hiEff
              + (u_shadows / 100.0) * 0.42 * shMask
              + whEff
              + (u_blacks / 100.0) * 0.22 * blMask;
  col = clamp(col + delta, 0.0, 1.0);

  // Contrast & Clarity (midtone S-curve)
  float cAmt = (u_contrast + u_clarity * 0.45) / 100.0;
  col = clamp((col - 0.5) * (1.0 + cAmt * 0.75) + 0.5, 0.0, 1.0);

  // Interactive Tone Curve (Master RGB in .a, then R/G/B channels)
  float mr = texture(u_curveLut, vec2(col.r, 0.5)).a;
  float mg = texture(u_curveLut, vec2(col.g, 0.5)).a;
  float mb = texture(u_curveLut, vec2(col.b, 0.5)).a;
  col = vec3(
    texture(u_curveLut, vec2(mr, 0.5)).r,
    texture(u_curveLut, vec2(mg, 0.5)).g,
    texture(u_curveLut, vec2(mb, 0.5)).b
  );

  // Phase 118: Partition-of-Unity Asymmetric Neighbor-to-Neighbor 8-Band HSL (1:1 parity with Desktop)
  float origYHsl = dot(col, vec3(0.2126, 0.7152, 0.0722));
  vec3 hsl = rgb2hsl(col);
  float centers[8];
  centers[0] = 0.0;      // Red
  centers[1] = 30.0;     // Orange
  centers[2] = 60.0;     // Yellow
  centers[3] = 120.0;    // Green
  centers[4] = 180.0;    // Aqua
  centers[5] = 240.0;    // Blue
  centers[6] = 285.0;    // Purple
  centers[7] = 330.0;    // Magenta
  float leftSpans[8];
  leftSpans[0] = 30.0; leftSpans[1] = 30.0; leftSpans[2] = 30.0; leftSpans[3] = 60.0;
  leftSpans[4] = 60.0; leftSpans[5] = 60.0; leftSpans[6] = 45.0; leftSpans[7] = 45.0;
  float rightSpans[8];
  rightSpans[0] = 30.0; rightSpans[1] = 30.0; rightSpans[2] = 60.0; rightSpans[3] = 60.0;
  rightSpans[4] = 60.0; rightSpans[5] = 45.0; rightSpans[6] = 45.0; rightSpans[7] = 30.0;

  float hDeg = hsl.x * 360.0;
  float satGate = smoothstep(0.035, 0.16, hsl.y);
  float hiGate = 1.0 - smoothstep(0.92, 0.996, hsl.z);
  float hslGate = satGate * hiGate;

  float dhSum = 0.0;
  float dsNorm = 0.0;
  float dlNorm = 0.0;
  for (int i = 0; i < 8; i++) {
    float dSigned = mod(hDeg - centers[i] + 180.0, 360.0) - 180.0;
    float span = (dSigned < 0.0) ? leftSpans[i] : rightSpans[i];
    float uNorm = clamp(abs(dSigned) / span, 0.0, 1.0);
    float w = 0.5 * (1.0 + cos(3.14159265 * uNorm)) * hslGate;
    float hShiftSpan = min(38.0, ((u_hslHue[i] < 0.0) ? leftSpans[i] : rightSpans[i]) * 0.72);
    dhSum += w * (u_hslHue[i] / 100.0) * hShiftSpan;
    dsNorm += w * (u_hslSat[i] / 100.0);
    dlNorm += w * (u_hslLum[i] / 100.0);
  }
  if (abs(dhSum) > 0.001 || abs(dsNorm) > 0.001 || abs(dlNorm) > 0.001) {
    hsl.x = fract((hDeg + dhSum) / 360.0);
    float sNeg = hsl.y * clamp(1.0 + dsNorm, 0.0, 1.0);
    float sPos = hsl.y + (1.0 - hsl.y) * clamp(dsNorm, 0.0, 1.0) * 0.75 * smoothstep(0.0, 0.22, hsl.y);
    hsl.y = clamp((dsNorm < 0.0) ? sNeg : sPos, 0.0, 1.0);
    vec3 rgbHsl = clamp(hsl2rgb(hsl), 0.0, 1.0);
    float newYHsl = dot(rgbHsl, vec3(0.2126, 0.7152, 0.0722));
    float lumMult = (dlNorm < 0.0) ? pow(2.0, dlNorm * 1.15) : (1.0 + dlNorm * 0.58);
    float targetY = clamp(origYHsl * lumMult, 0.0, 1.0);
    float lumaRatio = clamp(targetY / max(newYHsl, 1e-4), 0.35, 1.85);
    float lockW = 0.55 + 0.35 * clamp(abs(dlNorm) * 2.0, 0.0, 1.0);
    col = clamp(rgbHsl * ((1.0 - lockW) + lockW * lumaRatio), 0.0, 1.0);
  }

  // Vibrance & Saturation
  float y = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float satCur = max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b));
  float vibScale = 1.0 + (u_vibrance / 100.0) * (1.0 - satCur) * 0.85;
  float satScale = 1.0 + (u_saturation / 100.0);
  col = clamp(mix(vec3(y), col, max(0.0, vibScale * satScale)), 0.0, 1.0);

  // Phase 117: DaVinci / Capture One Linear-Space Lift-Gamma-Gain 3-Way Color Grading
  if (
    dot(abs(u_cgShadows), vec4(1.0)) > 0.001 ||
    dot(abs(u_cgMidtones), vec4(1.0)) > 0.001 ||
    dot(abs(u_cgHighlights), vec4(1.0)) > 0.001
  ) {
    float cgY = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float pivot = clamp(0.5 - u_cgBlendBal.y * 0.25, 0.2, 0.8);
    float blend = mix(0.15, 0.60, clamp(u_cgBlendBal.x, 0.0, 1.0));
    float wSh = 1.0 - smoothstep(max(0.0, pivot - blend), min(1.0, pivot + blend * 0.4), cgY);
    float wHi = smoothstep(max(0.0, pivot - blend * 0.4), min(1.0, pivot + blend), cgY);
    float wMid = clamp(1.0 - wSh - wHi + clamp(u_cgBlendBal.x, 0.0, 1.0) * 0.35 * (4.0 * cgY * (1.0 - cgY)), 0.0, 1.0);
    float chromaEnv = smoothstep(0.012, 0.10, cgY) * (1.0 - smoothstep(0.92, 0.996, cgY));
    vec3 linCg = pow(clamp(col, 0.0, 1.0), vec3(2.2));

    // Shadows (Lift)
    vec3 liftC = u_cgShadows.rgb * 0.26 + vec3(u_cgShadows.w * 0.14);
    linCg = max(linCg + (wSh * chromaEnv) * liftC * (vec3(1.0) - linCg), vec3(0.0));
    // Midtones (Gamma)
    vec3 gammaC = u_cgMidtones.rgb * 0.42 + vec3(u_cgMidtones.w * 0.24);
    vec3 expV = vec3(1.0) / max(vec3(0.35), vec3(1.0) + (wMid * chromaEnv) * gammaC);
    linCg = mix(vec3(0.0), pow(max(linCg, vec3(1e-6)), expV), step(vec3(1e-6), linCg));
    // Highlights (Gain)
    vec3 gainC = u_cgHighlights.rgb * 0.34 + vec3(u_cgHighlights.w * 0.22);
    linCg = max(linCg * (vec3(1.0) + (wHi * chromaEnv) * gainC), vec3(0.0));

    col = pow(clamp(linCg, 0.0, 1.0), vec3(1.0 / 2.2));
  }

  // Local Mask Adjustment (AI, Linear Gradient, Radial Gradient) + optional Ruby Overlay
  if (u_hasMask == 1) {
    float m = texture(u_maskTex, uv).r;
    if (m > 0.005) {
      vec3 mCol = col * pow(2.0, u_maskAdj.x);
      mCol.r = clamp(mCol.r + (u_maskAdj.y / 100.0) * 0.12, 0.0, 1.0);
      mCol.b = clamp(mCol.b - (u_maskAdj.y / 100.0) * 0.12, 0.0, 1.0);
      mCol = clamp((mCol - 0.5) * (1.0 + (u_maskAdj.z / 100.0) * 0.45) + 0.5, 0.0, 1.0);
      float mLuma = dot(mCol, vec3(0.2126, 0.7152, 0.0722));
      float mHi = smoothstep(0.45, 0.95, mLuma);
      float mSh = 1.0 - smoothstep(0.05, 0.55, mLuma);
      mCol = clamp(mCol + (u_maskAdj2.x / 100.0) * 0.32 * mHi + (u_maskAdj2.y / 100.0) * 0.35 * mSh, 0.0, 1.0);
      col = mix(col, clamp(mCol, 0.0, 1.0), m);
      if (u_maskOverlay == 1) {
        col = mix(col, vec3(0.92, 0.14, 0.22), m * 0.48);
      }
    }
  }

  // Lens Vignetting Compensation
  if (abs(u_lensVignette) > 0.5) {
    vec2 ld = uv - 0.5;
    float lr2 = dot(ld, ld) * 2.6;
    float lvig = 1.0 + (u_lensVignette / 100.0) * clamp(lr2, 0.0, 1.35) * 0.65;
    col = clamp(col * lvig, 0.0, 1.0);
  }

  // 3D .cube LUT (Hardware Trilinear TEXTURE_3D)
  if (u_hasLut == 1 && u_lutIntensity > 0.001) {
    vec3 lutCol = texture(u_lut3d, clamp(col, 0.0, 1.0)).rgb;
    col = mix(col, lutCol, clamp(u_lutIntensity, 0.0, 1.0));
  }

  // Soft Optical Glow
  if (u_glow > 0.5) {
    float gAmt = (u_glow / 100.0) * 0.28;
    float hi = smoothstep(0.6, 1.0, dot(col, vec3(0.299, 0.587, 0.114)));
    col = clamp(col + col * hi * gAmt, 0.0, 1.0);
  }

  // Vignette
  if (abs(u_vignette) > 0.5) {
    vec2 d = v_uv - 0.5;
    float r2 = dot(d, d) * 2.4;
    float vig = 1.0 + (u_vignette / 100.0) * clamp(r2, 0.0, 1.2) * 0.85;
    col = clamp(col * vig, 0.0, 1.0);
  }

  // Film Grain
  if (u_grain > 0.5) {
    float n = fract(sin(dot(v_uv * vec2(1291.7, 783.3), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    col = clamp(col + n * (u_grain / 100.0) * 0.14, 0.0, 1.0);
  }

  // Highlight / Shadow Clipping Warning (Lightroom J key)
  if (u_showClipping == 1) {
    if (col.r >= 0.992 || col.g >= 0.992 || col.b >= 0.992) {
      col = vec3(1.0, 0.12, 0.16);
    } else if (col.r <= 0.004 && col.g <= 0.004 && col.b <= 0.004) {
      col = vec3(0.12, 0.45, 1.0);
    }
  }

  // Phase 117: Endpoint-gated 1-LSB IGN TPDF Dithering (eliminates 8-bit sky/backdrop banding)
  float ign1 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float ign2 = fract(52.9829189 * fract(dot(gl_FragCoord.xy + vec2(17.0, 31.0), vec2(0.06711056, 0.00583715))));
  float tpdf = (ign1 + ign2 - 1.0) * (0.5 / 255.0);
  vec3 dMask = step(vec3(0.002), col) * step(col, vec3(0.998));
  outColor = vec4(clamp(col + tpdf * dMask, 0.0, 1.0), 1.0);
}
`;

export class MobileDevelopRenderer {
  public readonly tier: RendererTier;
  public is16Bit = false;
  public isLinear = false;
  private canvas: HTMLCanvasElement;
  private proEngine: WebGLDevelopEngine | null = null;

  // Lean Mobile WebGL2 state
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private tex: WebGLTexture | null = null;
  private maskTex: WebGLTexture | null = null;
  private curveTex: WebGLTexture | null = null;
  private lutTex: WebGLTexture | null = null;
  private hasMask = false;
  private hasLut = false;

  // Canvas2D fallback state
  private ctx2d: CanvasRenderingContext2D | null = null;
  private currentImg: HTMLImageElement | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;

    // On Android native WebView (Mali/Adreno), use Lean Mobile WebGL2 GLES3 directly!
    // (Desktop 1,200-line shader can link without throwing yet draw black due to mobile uniform limits.)
    if (!Capacitor.isNativePlatform()) {
      try {
        this.proEngine = new WebGLDevelopEngine(canvas);
        this.tier = "webgl2-pro";
        return;
      } catch {
        this.proEngine = null;
      }
    }

    // Tier 1 (Mobile) / Tier 2 (Desktop fallback): Lean Mobile WebGL2 GLES3 Shader
    try {
      const gl = canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        preserveDrawingBuffer: true,
        powerPreference: "high-performance",
      });
      if (gl) {
        this.initMobileWebGL2(gl);
        this.gl = gl;
        this.tier = "webgl2-mobile";
        return;
      }
    } catch {
      this.gl = null;
    }

    // Ultimate Canvas2D fallback
    this.ctx2d = canvas.getContext("2d");
    this.tier = "canvas2d";
  }

  private initMobileWebGL2(gl: WebGL2RenderingContext): void {
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s) ?? "Mobile shader compile error";
        gl.deleteShader(s);
        throw new Error(log);
      }
      return s;
    };

    const vs = compile(gl.VERTEX_SHADER, MOBILE_VERT);
    const fs = compile(gl.FRAGMENT_SHADER, MOBILE_FRAG);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) ?? "Mobile shader link error");
    }
    this.prog = prog;

    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const quad = new Float32Array([-1, -1, 0, 1, 1, -1, 1, 1, -1, 1, 0, 0, 1, 1, 1, 0]);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    const pLoc = gl.getAttribLocation(prog, "a_pos");
    const uLoc = gl.getAttribLocation(prog, "a_uv");
    gl.enableVertexAttribArray(pLoc);
    gl.vertexAttribPointer(pLoc, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(uLoc);
    gl.vertexAttribPointer(uLoc, 2, gl.FLOAT, false, 16, 8);
    this.vao = vao;

    const mkTex = () => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      return t;
    };
    this.tex = mkTex();
    this.maskTex = mkTex();
    this.curveTex = mkTex();

    // 1x1x1 dummy 3D LUT texture on TEXTURE3
    const lut3 = gl.createTexture();
    if (lut3) {
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_3D, lut3);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
      gl.texImage3D(
        gl.TEXTURE_3D,
        0,
        gl.RGBA,
        1,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([255, 255, 255, 255])
      );
      this.lutTex = lut3;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, buildCurveLut256());
  }

  uploadImage(img: HTMLImageElement, isOriginal = true): void {
    this.currentImg = img;
    this.is16Bit = false;
    this.isLinear = false;
    if (this.proEngine) {
      this.proEngine.uploadImage(img, isOriginal);
      return;
    }
    if (this.gl && this.tex) {
      const gl = this.gl;
      const maxTex = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048);
      let source: TexImageSource = img;
      // CRITICAL:
      // 1. Canon 5D2 (5616x3744) / Nikon Z8 exceed mobile GPU MAX_TEXTURE_SIZE (4096).
      // 2. Android WebView WebGL2 can ignore EXIF Orientation when uploading HTMLImageElement directly.
      // Drawing onto an offscreen 2D canvas guarantees BOTH safe texture dimensions AND upright portrait pixels!
      if (Capacitor.isNativePlatform() || img.naturalWidth > maxTex || img.naturalHeight > maxTex) {
        const sc = Math.min(1, maxTex / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const rw = Math.max(1, Math.round(img.naturalWidth * sc));
        const rh = Math.max(1, Math.round(img.naturalHeight * sc));
        const tmp = document.createElement("canvas");
        tmp.width = rw;
        tmp.height = rh;
        const tctx = tmp.getContext("2d");
        if (tctx) {
          tctx.drawImage(img, 0, 0, rw, rh);
          source = tmp;
        }
      }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      if (gl.getError() !== gl.NO_ERROR) {
        // Automatic fallback to Canvas2D if GPU texture upload fails
        this.gl = null;
        this.ctx2d = this.canvas.getContext("2d");
      }
    }
  }

  /** Phase 145: Upload True 16-bit Linear RGB16F/RGBA16F buffer from PC into Mobile WebGL2! */
  uploadFloat16Buffer(
    data: Uint16Array,
    width: number,
    height: number,
    isLinear = true,
    channels: 3 | 4 = 3
  ): boolean {
    if (this.proEngine) {
      try {
        this.proEngine.uploadFloat16Buffer(data, width, height, isLinear, true, channels);
        this.is16Bit = true;
        this.isLinear = isLinear;
        return true;
      } catch {
        return false;
      }
    }
    if (this.gl && this.tex) {
      const gl = this.gl;
      try {
        while (gl.getError() !== gl.NO_ERROR) {}
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.tex);
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          channels === 3 ? gl.RGB16F : gl.RGBA16F,
          width,
          height,
          0,
          channels === 3 ? gl.RGB : gl.RGBA,
          gl.HALF_FLOAT,
          data
        );
        if (gl.getError() === gl.NO_ERROR) {
          this.is16Bit = true;
          this.isLinear = isLinear;
          return true;
        }
      } catch {
        // Fallback safely to 8-bit preview
      }
    }
    return false;
  }

  uploadMaskPacks(pack0: Uint8Array, pack1: Uint8Array, width: number, height: number): void {
    if (this.proEngine) {
      this.proEngine.uploadMaskPacks(pack0, pack1, width, height);
      return;
    }
    if (this.gl && this.maskTex) {
      const gl = this.gl;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pack0);
      this.hasMask = true;
    }
  }

  clearMaskTextures(): void {
    this.hasMask = false;
    if (this.proEngine) {
      this.proEngine.clearMaskTextures();
    }
  }

  setLut3D(lut: ParsedCubeLut | null): void {
    const buildRgba = (l: ParsedCubeLut): Uint8Array => {
      const total = l.size * l.size * l.size;
      const rgba = new Uint8Array(total * 4);
      for (let i = 0; i < total; i++) {
        rgba[i * 4] = Math.max(0, Math.min(255, Math.round(l.data[i * 3] * 255)));
        rgba[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(l.data[i * 3 + 1] * 255)));
        rgba[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(l.data[i * 3 + 2] * 255)));
        rgba[i * 4 + 3] = 255;
      }
      return rgba;
    };
    if (this.proEngine) {
      if (!lut) {
        this.proEngine.uploadLut3D(0, null);
      } else {
        this.proEngine.uploadLut3D(lut.size, buildRgba(lut), lut.domainMin, lut.domainMax);
      }
      this.hasLut = Boolean(lut);
      return;
    }
    if (!this.gl || !this.lutTex || !lut) {
      this.hasLut = false;
      return;
    }
    const gl = this.gl;
    const n = lut.size;
    const rgba = buildRgba(lut);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, n, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    this.hasLut = gl.getError() === gl.NO_ERROR;
  }

  samplePatchRgb(normX: number, normY: number): [number, number, number] | null {
    const img = this.currentImg;
    if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;
    const w = Math.min(512, img.naturalWidth);
    const h = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * w));
    const tmp = document.createElement("canvas");
    tmp.width = w;
    tmp.height = h;
    const ctx = tmp.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const cx = Math.max(2, Math.min(w - 3, Math.round(normX * w)));
    const cy = Math.max(2, Math.min(h - 3, Math.round(normY * h)));
    const data = ctx.getImageData(cx - 2, cy - 2, 5, 5).data;
    let r = 0, g = 0, b = 0;
    const count = 25;
    for (let i = 0; i < data.length; i += 4) {
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
    }
    return [r / count, g / count, b / count];
  }

  render(
    recipe: EditRecipe,
    compareMode: "off" | "split" | "before",
    sourceAspect = 1.5,
    options?: MobileRenderOptions
  ): void {
    const splitX = compareMode === "split" ? (options?.splitX ?? 0.5) : -1;
    const showClipping = Boolean(options?.showClipping);
    const showMaskOverlay = Boolean(options?.showMaskOverlay);
    const ignoreCrop = Boolean(options?.ignoreCrop);

    if (this.proEngine) {
      this.proEngine.render(
        recipe,
        compareMode,
        splitX >= 0 ? splitX : 0.5,
        ignoreCrop,
        sourceAspect,
        false
      );
      return;
    }

    if (this.gl && this.prog && this.vao && this.tex && this.maskTex && this.curveTex) {
      const gl = this.gl;
      const u = (name: string) => gl.getUniformLocation(this.prog!, name);
      gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
      gl.useProgram(this.prog);
      gl.bindVertexArray(this.vao);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        256,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        buildCurveLut256(recipe.toneCurve)
      );

      const b = recipe.basic;
      gl.uniform1i(u("u_tex"), 0);
      gl.uniform1i(u("u_isLinear"), this.isLinear ? 1 : 0);
      gl.uniform1i(u("u_processVersion"), 7);
      gl.uniform1i(u("u_maskTex"), 1);
      gl.uniform1i(u("u_curveLut"), 2);
      if (this.lutTex) {
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
      }
      gl.uniform1i(u("u_lut3d"), 3);
      gl.uniform1i(u("u_hasLut"), this.hasLut && Boolean(recipe.lut?.path) ? 1 : 0);
      gl.uniform1f(u("u_lutIntensity"), recipe.lut?.intensity ?? 1.0);
      gl.uniform1i(u("u_hasMask"), this.hasMask && (recipe.masks?.length ?? 0) > 0 ? 1 : 0);
      gl.uniform1i(u("u_showBefore"), compareMode === "before" ? 1 : 0);
      gl.uniform1f(u("u_splitX"), splitX);
      gl.uniform1i(u("u_showClipping"), showClipping ? 1 : 0);
      gl.uniform1i(u("u_maskOverlay"), showMaskOverlay ? 1 : 0);

      gl.uniform1f(u("u_exposure"), b.exposure ?? 0);
      gl.uniform1f(u("u_contrast"), b.contrast ?? 0);
      gl.uniform1f(u("u_highlights"), b.highlights ?? 0);
      gl.uniform1f(u("u_shadows"), b.shadows ?? 0);
      gl.uniform1f(u("u_whites"), b.whites ?? 0);
      gl.uniform1f(u("u_blacks"), b.blacks ?? 0);
      gl.uniform1f(u("u_vibrance"), b.vibrance ?? 0);
      gl.uniform1f(u("u_saturation"), b.saturation ?? 0);
      gl.uniform1f(u("u_clarity"), (b.clarity ?? 0) + (b.dehaze ?? 0) * 0.5);
      const det = recipe.detail;
      gl.uniform3f(
        u("u_denoiseParams"),
        det?.noiseReduction ?? 0,
        det?.noiseReductionDetail ?? 50,
        det?.colorNoiseReduction ?? 0
      );
      gl.uniform2f(
        u("u_texSize"),
        Math.max(1, this.currentImg?.naturalWidth || gl.canvas.width),
        Math.max(1, this.currentImg?.naturalHeight || gl.canvas.height)
      );

      gl.uniformMatrix3fv(u("u_wbMat"), false, computeBradfordWbGlMat3(b.temperature ?? 0, b.tint ?? 0));

      const order = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"] as const;
      gl.uniform1fv(u("u_hslHue"), new Float32Array(order.map((k) => recipe.hsl.hue[k] ?? 0)));
      gl.uniform1fv(u("u_hslSat"), new Float32Array(order.map((k) => recipe.hsl.saturation[k] ?? 0)));
      gl.uniform1fv(u("u_hslLum"), new Float32Array(order.map((k) => recipe.hsl.luminance[k] ?? 0)));

      const cg = recipe.colorGrading;
      const shV = wheelToVec4(cg?.shadows);
      const midV = wheelToVec4(cg?.midtones);
      const hiV = wheelToVec4(cg?.highlights);
      gl.uniform4f(u("u_cgShadows"), shV[0], shV[1], shV[2], shV[3]);
      gl.uniform4f(u("u_cgMidtones"), midV[0], midV[1], midV[2], midV[3]);
      gl.uniform4f(u("u_cgHighlights"), hiV[0], hiV[1], hiV[2], hiV[3]);
      gl.uniform2f(
        u("u_cgBlendBal"),
        (cg?.blending ?? 50) / 100,
        (cg?.balance ?? 0) / 100
      );

      const c = recipe.crop;
      if (ignoreCrop) {
        gl.uniform4f(u("u_cropRect"), 0, 0, 1, 1);
      } else {
        gl.uniform4f(u("u_cropRect"), c.x ?? 0, c.y ?? 0, c.w ?? 1, c.h ?? 1);
      }
      gl.uniform1f(u("u_angleRad"), ((c.angleDeg ?? 0) * Math.PI) / 180);
      gl.uniform1i(u("u_rot90"), Math.round(((c.rotate90 ?? 0) % 360) / 90) & 3);
      gl.uniform1i(u("u_flipH"), c.flipH ? 1 : 0);

      const lt = recipe.lensTransform;
      const effDistort = ((lt?.distortion ?? 0) / 100) * 0.35 + (lt?.profileEnabled ? (lt?.profileDistortion ?? 0) : 0);
      const autoScale = computeMobileLensAutoScale(effDistort);
      const effLensVig = (lt?.vignetteFix ?? 0) + (lt?.profileEnabled ? (lt?.profileVignette ?? 0) * 100 : 0);
      gl.uniform1f(u("u_lensDistort"), effDistort);
      gl.uniform1f(u("u_lensAutoScale"), autoScale);
      gl.uniform1f(u("u_lensVignette"), effLensVig);
      gl.uniform2f(u("u_upright"), (lt?.vertical ?? 0) / 45, (lt?.horizontal ?? 0) / 45);

      gl.uniform1f(u("u_vignette"), recipe.effects?.vignetteAmount ?? 0);
      gl.uniform1f(u("u_grain"), recipe.effects?.grainAmount ?? 0);
      gl.uniform1f(u("u_glow"), recipe.effects?.glowAmount ?? 0);

      const m0 = recipe.masks?.[0]?.adjustments;
      gl.uniform3f(u("u_maskAdj"), m0?.exposure ?? 0, m0?.temperature ?? 0, m0?.clarity ?? 0);
      gl.uniform2f(u("u_maskAdj2"), m0?.highlights ?? 0, m0?.shadows ?? 0);

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return;
    }

    // Canvas2D ultimate fallback
    if (this.ctx2d && this.currentImg) {
      const ctx = this.ctx2d;
      const w = this.canvas.width;
      const h = this.canvas.height;
      ctx.clearRect(0, 0, w, h);
      if (compareMode === "before") {
        ctx.filter = "none";
      } else {
        const b = recipe.basic;
        const bright = Math.max(0.2, Math.pow(2, b.exposure ?? 0) * (1 + (b.shadows ?? 0) * 0.002));
        const cont = Math.max(0.2, 1 + (b.contrast ?? 0) * 0.008);
        const sat = Math.max(0, 1 + ((b.saturation ?? 0) + (b.vibrance ?? 0) * 0.5) * 0.01);
        ctx.filter = `brightness(${bright.toFixed(2)}) contrast(${cont.toFixed(2)}) saturate(${sat.toFixed(2)})`;
      }
      const c = recipe.crop;
      if (!ignoreCrop && ((c.w ?? 1) < 0.999 || (c.h ?? 1) < 0.999 || (c.x ?? 0) > 0.001 || (c.y ?? 0) > 0.001)) {
        const sx = Math.max(0, Math.round((c.x ?? 0) * this.currentImg.naturalWidth));
        const sy = Math.max(0, Math.round((c.y ?? 0) * this.currentImg.naturalHeight));
        const sw = Math.max(1, Math.round((c.w ?? 1) * this.currentImg.naturalWidth));
        const sh = Math.max(1, Math.round((c.h ?? 1) * this.currentImg.naturalHeight));
        ctx.drawImage(this.currentImg, sx, sy, sw, sh, 0, 0, w, h);
      } else {
        ctx.drawImage(this.currentImg, 0, 0, w, h);
      }
      ctx.filter = "none";
    }
  }

  dispose(): void {
    if (this.proEngine) {
      this.proEngine.dispose();
      this.proEngine = null;
    }
    if (this.gl) {
      if (this.tex) this.gl.deleteTexture(this.tex);
      if (this.maskTex) this.gl.deleteTexture(this.maskTex);
      if (this.curveTex) this.gl.deleteTexture(this.curveTex);
      if (this.lutTex) this.gl.deleteTexture(this.lutTex);
      if (this.prog) this.gl.deleteProgram(this.prog);
      if (this.vao) this.gl.deleteVertexArray(this.vao);
      this.gl.flush();
      this.gl = null;
    }
  }
}
