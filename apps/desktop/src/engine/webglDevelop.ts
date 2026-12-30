/**
 * WebGL2 60fps 16-bit HDR (RGBA16F) Real-Time Develop Shader Engine for AMEZI Lumina Studio.
 * - True 16-bit Half-Float (RGBA16F) RAW buffer upload + 8-bit image upload
 * - Camera Profiles (Standard, Portrait, Neutral, Flat)
 * - Filmic Highlight/Shadow Roll-off (smoothstep tonal zones + soft highlight knee)
 * - Monotone Cubic Spline (Fritsch-Carlson) RGB + R/G/B Tone Curves via 256x1 GPU LUT
 * - Saturation & Highlight-Gated 8-Band HSL (keeps neutral white/grey backdrops clean)
 * - 3-Way Color Grading & WB Eyedropper Pixel Sampler
 */

import type { CalibrationSettings, EditRecipe, HSLChannels } from "../types/studio";
import { computeBradfordWbGlMat3 } from "./whiteBalance";

function rotatePrimaryVec(
  base: [number, number, number],
  hue: number,
  sat: number
): [number, number, number] {
  const angle = ((hue / 100) * 32 * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const invSqrt3 = 1 / Math.sqrt(3);
  const kx = invSqrt3;
  const ky = invSqrt3;
  const kz = invSqrt3;
  const kDotV = kx * base[0] + ky * base[1] + kz * base[2];
  // k x base
  const cx = ky * base[2] - kz * base[1];
  const cy = kz * base[0] - kx * base[2];
  const cz = kx * base[1] - ky * base[0];
  const vx = base[0] * c + cx * s + kx * kDotV * (1 - c);
  const vy = base[1] * c + cy * s + ky * kDotV * (1 - c);
  const vz = base[2] * c + cz * s + kz * kDotV * (1 - c);
  const y = 0.2126 * vx + 0.7152 * vy + 0.0722 * vz;
  const satScale = 1 + (sat / 100) * 0.65;
  return [
    y + (vx - y) * satScale,
    y + (vy - y) * satScale,
    y + (vz - y) * satScale,
  ];
}

const _f32View = new Float32Array(1);
const _u32View = new Uint32Array(_f32View.buffer);

/** Fast IEEE-754 float32 -> float16 bit-packing for RGBA16F LUT uploads (zero 8-bit quantization). */
function float32ToFloat16(val: number): number {
  _f32View[0] = val;
  const x = _u32View[0];
  const sign = (x >> 16) & 0x8000;
  let exp = ((x >> 23) & 0xff) - 127 + 15;
  let mant = (x >> 13) & 0x03ff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x0400) >> (1 - exp);
    return sign | mant;
  }
  if (exp >= 31) return sign | 0x7c00;
  return sign | (exp << 10) | mant;
}

export interface DisplayOutputCapabilities {
  activeSpace: "srgb" | "display-p3";
  activeBitDepth: 8 | 10;
  fbo16Bit: boolean;
  lut16Bit: boolean;
  monitorP3: boolean;
  supports10BitBuffer: boolean;
}

function buildCalibrationMatrix(cal: CalibrationSettings): Float32Array {
  const rVec = rotatePrimaryVec([1, 0, 0], cal.redHue, cal.redSat);
  const gVec = rotatePrimaryVec([0, 1, 0], cal.greenHue, cal.greenSat);
  const bVec = rotatePrimaryVec([0, 0, 1], cal.blueHue, cal.blueSat);
  // Row-major entries m[row][col] where columns are [rVec, gVec, bVec]
  let m00 = rVec[0], m01 = gVec[0], m02 = bVec[0];
  let m10 = rVec[1], m11 = gVec[1], m12 = bVec[1];
  let m20 = rVec[2], m21 = gVec[2], m22 = bVec[2];
  const s0 = Math.abs(m00 + m01 + m02) > 1e-4 ? m00 + m01 + m02 : 1;
  const s1 = Math.abs(m10 + m11 + m12) > 1e-4 ? m10 + m11 + m12 : 1;
  const s2 = Math.abs(m20 + m21 + m22) > 1e-4 ? m20 + m21 + m22 : 1;
  m00 /= s0; m01 /= s0; m02 /= s0;
  m10 /= s1; m11 /= s1; m12 /= s1;
  m20 /= s2; m21 /= s2; m22 /= s2;
  // WebGL mat3 is column-major
  return new Float32Array([m00, m10, m20, m01, m11, m21, m02, m12, m22]);
}

export interface CameraProfileParams {
  profileId: string;
  matrix: number[][];
  gamma: number;
  contrast: number;
  sCurve: number;
  saturation: number;
  offset: number;
  scale: number;
  lut256: number[][] | null;
  lut3d?: number[] | null;
  lut3dSize?: number;
}

const VERT_SRC = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
precision highp sampler3D;

uniform sampler2D u_tex;
uniform sampler2D u_curveLut;
uniform sampler2D u_profileLut;
uniform sampler2D u_origTex;
uniform sampler2D u_beforeMatchLut;
uniform sampler2D u_maskTex0;
uniform sampler2D u_maskTex1;
uniform sampler3D u_lut3d;
uniform sampler3D u_profileLut3d;
uniform sampler2D u_tileTex;
uniform int u_tileMode;
uniform vec4 u_tileViewRect;
uniform vec4 u_tileSrcRect;
uniform int u_hasLut3d;
uniform int u_hasProfileLut3d;
uniform float u_profileLut3dSize;
uniform float u_lutIntensity;
uniform float u_lutSize;
uniform vec3 u_lutDomainMin;
uniform vec3 u_lutDomainMax;
uniform int u_isLinear;
uniform int u_processVersion;
uniform int u_rawSharpMode;
uniform float u_rawIso;
uniform int u_origIsLinear;
uniform int u_hasProfileLut;
uniform int u_hasBeforeMatchLut;
uniform int u_maskCount;
uniform int u_maskOverlayIdx;
uniform int u_maskOverlayMode;
uniform vec4 u_maskAdjA[8];
uniform vec4 u_maskAdjB[8];
uniform vec4 u_maskAdjC[8]; // whites, blacks, clarity, sharpness
uniform vec4 u_maskAdjD[8]; // texture, 0, 0, 0
uniform mat3 u_maskWbMat[8]; // Phase 68: Per-mask Bradford LMS WB matrix
uniform vec4 u_maskRangeA[8]; // mode (0=off,1=luma,2=color), lumaMin, lumaMax, lumaSmooth
uniform vec4 u_maskRangeB[8]; // colorHue (0..360), colorSat, colorTolerance, colorSmooth
uniform mat3 u_profileMat;
uniform float u_profileGamma;
uniform float u_profileContrast;
uniform float u_profileSCurve;
uniform float u_profileSat;
uniform float u_profileOffset;
uniform float u_profileScale;
uniform float u_profileAmount;
uniform int u_baseCurveMode; // Phase 125: 0=film_standard, 1=film_high_contrast, 2=film_extra_shadow, 3=linear/off
uniform mat3 u_wbMat; // Phase 68: Luminance-preserving Bradford LMS WB matrix
uniform float u_exposure;
uniform float u_contrast;
uniform float u_brightness;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_whites;
uniform float u_blacks;
uniform float u_dehaze;
uniform float u_vibrance;
uniform float u_saturation;
uniform float u_split;
uniform int u_compare;
uniform vec4 u_cropRect;
uniform float u_angleRad;
uniform float u_aspect;
uniform int u_rotate90;
uniform int u_flipH;
uniform int u_flipV;
uniform int u_cropEditing;
uniform vec3 u_gradeShadows;
uniform vec3 u_gradeMidtones;
uniform vec3 u_gradeHighlights;
uniform vec3 u_gradeGlobal;
uniform float u_gradeBlending;
uniform float u_gradeBalance;
uniform float u_hslHue[8];
uniform float u_hslSat[8];
uniform float u_hslLum[8];
uniform vec4 u_vigParams;   // amount, midpoint, roundness, feather
uniform vec3 u_grainParams; // amount, size, roughness
uniform int u_grainStyle;   // 0=fine, 1=silver_rich, 2=soft, 3=cubic, 4=harsh, 5=color_negative
uniform float u_grainColor; // 0..100 RGB dye-cloud chroma
uniform vec2 u_canvasSize;
uniform int u_isFinalPass;         // Phase 144: 1=screen output, 0=RGBA16F FBO intermediate
uniform int u_displayColorSpace;   // Phase 144: 0=sRGB, 1=Display P3
uniform float u_ditherStep;        // Phase 144: 1/255 (8-bit) or 1/1023 (10-bit/16F)
uniform int u_hasCalibration;
uniform mat3 u_calMat;
uniform float u_calShadowsTint;
uniform int u_clipShadow;
uniform int u_clipHighlight;
uniform vec4 u_lensParams;    // distortion, vertical, horizontal, aspect
uniform vec2 u_lensScaleVig;  // scale, vignetteFix
uniform vec4 u_lensProfParams; // profK1, profK2, profV1, profV2
uniform int u_pcCount;
uniform vec4 u_pcSrc[4];      // srcHue, srcSat, srcLum, range
uniform vec4 u_pcShift[4];    // hueShift, satShift, lumShift, enabled
uniform int u_pcVisIdx;       // -1 = off, 0..3 = Visualize Range mask

in vec2 v_uv;
out vec4 outColor;

const float HSL_CENTERS[8] = float[8](0.0, 30.0, 60.0, 120.0, 180.0, 240.0, 285.0, 330.0);
const float HSL_LEFT_SPANS[8] = float[8](30.0, 30.0, 30.0, 60.0, 60.0, 60.0, 45.0, 45.0);
const float HSL_RIGHT_SPANS[8] = float[8](30.0, 30.0, 60.0, 60.0, 60.0, 45.0, 45.0, 30.0);

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(i);
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float pivotedPowerSCurve(float x, float p, float k) {
  float xc = clamp(x, 0.0, 1.0);
  if (xc <= p) {
    return p * pow(max(xc / p, 0.0), k);
  }
  return 1.0 - (1.0 - p) * pow(max((1.0 - xc) / (1.0 - p), 0.0), k);
}

vec3 pivotedPowerSCurve3(vec3 c, float p, float k) {
  return vec3(
    pivotedPowerSCurve(c.r, p, k),
    pivotedPowerSCurve(c.g, p, k),
    pivotedPowerSCurve(c.b, p, k)
  );
}

vec3 filmicToSrgb(vec3 lin) {
  float knee = (u_processVersion == 5) ? 0.80 : (u_processVersion == 6 ? 0.74 : 0.66);
  float s0 = (u_processVersion == 5) ? 1.60 : (u_processVersion == 6 ? 1.40 : 1.15);
  float s1 = (u_processVersion == 5) ? 4.00 : (u_processVersion == 6 ? 3.80 : 3.20);
  float span = 1.0 - knee;
  vec3 linPos = max(lin, vec3(0.0));
  vec3 overC = max(linPos - vec3(knee), vec3(0.0));
  vec3 rgbChan = mix(linPos, vec3(knee) + span * (overC / (overC + vec3(span))), step(vec3(knee), linPos));

  // Phase 122c + 157: Hue-Exact Max-Channel Filmic Shoulder + Soft Specular White Rolloff
  float maxCh = max(max(linPos.r, max(linPos.g, linPos.b)), 1e-6);
  float overM = max(maxCh - knee, 0.0);
  float mMapped = (maxCh > knee) ? (knee + span * (overM / (overM + span))) : maxCh;
  vec3 rgbHueExact = linPos * (mMapped / maxCh);

  float wSpec = clamp(smoothstep(s0, s1, maxCh), 0.0, 1.0);
  vec3 mapped = mix(rgbHueExact, rgbChan, wSpec);
  return pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / 2.2));
}

vec3 sampleBeforeColor(vec2 uv) {
  vec3 rawOrig = texture(u_origTex, uv).rgb;
  vec3 beforeCol = (u_origIsLinear == 1) ? filmicToSrgb(max(rawOrig, vec3(0.0))) : clamp(rawOrig, 0.0, 1.0);
  if (u_hasBeforeMatchLut == 1) {
    float rx = (clamp(beforeCol.r, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
    float gx = (clamp(beforeCol.g, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
    float bx = (clamp(beforeCol.b, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
    beforeCol = vec3(
      texture(u_beforeMatchLut, vec2(rx, 0.5)).r,
      texture(u_beforeMatchLut, vec2(gx, 0.5)).g,
      texture(u_beforeMatchLut, vec2(bx, 0.5)).b
    );
  }
  return clamp(beforeCol, 0.0, 1.0);
}

vec2 transformGeoUv(vec2 uvIn) {
  // 1. Inverse Crop (skip while user is actively editing Crop Overlay)
  vec2 uv = (u_cropEditing == 1) ? uvIn : (u_cropRect.xy + uvIn * u_cropRect.zw);

  // 1b. Inverse Lens Profile + Manual Distortion & Upright Perspective Transform (100% parity with geometry.py)
  if (
    abs(u_lensProfParams.x) > 0.00001 ||
    abs(u_lensProfParams.y) > 0.00001 ||
    abs(u_lensParams.x) > 0.001 ||
    abs(u_lensParams.y) > 0.001 ||
    abs(u_lensParams.z) > 0.001 ||
    abs(u_lensParams.w) > 0.001 ||
    abs(u_lensScaleVig.x - 100.0) > 0.001
  ) {
    vec2 p = (uv - 0.5) * 2.0;
    float sc = clamp(u_lensScaleVig.x / 100.0, 0.5, 1.8);
    p /= sc;
    float asp = u_lensParams.w / 100.0;
    p.x *= (1.0 + asp * 0.25);
    p.y *= (1.0 - asp * 0.25);
    float vTilt = (u_lensParams.y / 100.0) * 0.35;
    float hTilt = (u_lensParams.z / 100.0) * 0.35;
    float denom = max(0.35, 1.0 + p.y * vTilt + p.x * hTilt);
    p /= denom;
    float k1 = (u_lensParams.x / 100.0) * 0.28 + u_lensProfParams.x;
    float k2 = u_lensProfParams.y;
    float r2 = dot(p, p);
    p *= (1.0 + k1 * r2 + k2 * r2 * r2);
    uv = p * 0.5 + 0.5;
  }

  // 2. Inverse Fine Straighten (exact inverse of OpenCV getRotationMatrix2D)
  if (abs(u_angleRad) > 0.0001) {
    float ca = cos(u_angleRad);
    float sa = sin(u_angleRad);
    float dx = (uv.x - 0.5) * u_aspect;
    float dy = uv.y - 0.5;
    float rx = dx * ca - dy * sa;
    float ry = dx * sa + dy * ca;
    uv = vec2(rx / u_aspect + 0.5, ry + 0.5);
  }

  // 3. Inverse Flip H / V
  if (u_flipH == 1) uv.x = 1.0 - uv.x;
  if (u_flipV == 1) uv.y = 1.0 - uv.y;

  // 4. Inverse 90-deg CW rotations
  if (u_rotate90 == 1) {
    uv = vec2(uv.y, 1.0 - uv.x);
  } else if (u_rotate90 == 2) {
    uv = vec2(1.0 - uv.x, 1.0 - uv.y);
  } else if (u_rotate90 == 3) {
    uv = vec2(1.0 - uv.y, uv.x);
  }
  return uv;
}

// Phase 123: Capture One / Lightroom Hybrid Filmic Exposure (Natural & Balanced)
// +EV: Black-Toe Anchored (<1.5% linear stays deep, zero night haze) + Highlight Headroom Taper + Midtone Chroma Preserve
// -EV: Full Highlight Recovery + Shadow-Toe Cushion + Deep-Shadow Chroma Guard
vec3 applyHybridFilmicExposure(vec3 lin, float ev) {
  if (abs(ev) < 0.0001) return lin;
  float y0 = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
  if (ev > 0.0) {
    // Phase 146: Smooth C2 black-toe anchor (eliminates crush banding when lifting dark scenes +EV & +Shadows)
    float toeKeep = smoothstep(0.0002, 0.024, y0);
    float anchorAmt = 0.44 * min(ev / 2.0, 1.0);
    float hiTaper = smoothstep(0.26, 1.20, y0) * 0.24 * min(ev / 2.5, 1.0);
    float effEv = ev * mix(1.0 - anchorAmt, 1.0, toeKeep) * (1.0 - hiTaper);
    vec3 outLin = lin * pow(2.0, effEv);
    float y1 = max(dot(outLin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    float midW = smoothstep(0.03, 0.18, y1) * (1.0 - smoothstep(0.65, 1.25, y1));
    float satGain = 1.0 + 0.07 * min(ev / 2.0, 1.0) * midW;
    return max(vec3(y1) + (outLin - vec3(y1)) * satGain, vec3(0.0));
  } else {
    float shCushion = 1.0 - 0.30 * min(-ev / 2.5, 1.0) * (1.0 - smoothstep(0.002, 0.030, y0));
    vec3 outLin = lin * pow(2.0, ev * shCushion);
    float y1 = max(dot(outLin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    float shDesat = 0.06 * min(-ev / 2.5, 1.0) * (1.0 - smoothstep(0.002, 0.025, y1));
    return max(mix(outLin, vec3(y1), shDesat), vec3(0.0));
  }
}

// Phase 60: Fast 8-tap radial bilateral illumination sampler (~1.2% radius, sigmaRange=0.14)
// Preserves crisp edges & local micro-contrast during Capture One Highlights/Shadows recovery.
float sampleEdgeAwareBaseLuma(vec2 uv, float centerPLuma, mat3 wbMat, float ev) {
  float sumW = 1.0;
  float sumP = centerPLuma;
  const float inv2Sigma2 = 1.0 / (2.0 * 0.14 * 0.14);
  const float r1 = 0.008;
  const float r2 = 0.016;
  vec2 offsets[8];
  offsets[0] = vec2( r1, 0.0);
  offsets[1] = vec2(-r1, 0.0);
  offsets[2] = vec2(0.0,  r1);
  offsets[3] = vec2(0.0, -r1);
  offsets[4] = vec2( r2 * 0.7071,  r2 * 0.7071);
  offsets[5] = vec2(-r2 * 0.7071,  r2 * 0.7071);
  offsets[6] = vec2( r2 * 0.7071, -r2 * 0.7071);
  offsets[7] = vec2(-r2 * 0.7071, -r2 * 0.7071);
  for (int i = 0; i < 8; i++) {
    vec2 suv = clamp(uv + offsets[i], vec2(0.001), vec2(0.999));
    vec3 sOrig = texture(u_tex, suv).rgb;
    vec3 sLin = (u_isLinear == 1) ? max(sOrig, vec3(0.0)) : pow(clamp(sOrig, 0.0, 1.0), vec3(2.2));
    sLin = applyHybridFilmicExposure(max(wbMat * sLin, vec3(0.0)), ev);
    float sY = max(dot(sLin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    float sP = sY / (sY + 0.5);
    float diff = sP - centerPLuma;
    float spatialW = (i < 4) ? 0.85 : 0.55;
    float w = spatialW * exp(-(diff * diff) * inv2Sigma2);
    sumP += sP * w;
    sumW += w;
  }
  return sumP / max(sumW, 1e-4);
}

// Phase 127: Fast 5-tap GPU Catmull-Rom cubic sampler for razor-sharp 100%-800% chunk magnification
// Eliminates blurry bilinear upscaling while clamping negative ringing to prevent backlit hair halos.
vec3 sampleCatmullRom(sampler2D tex, vec2 uv) {
  vec2 texSize = vec2(textureSize(tex, 0));
  vec2 samplePos = uv * texSize;
  vec2 texPos1 = floor(samplePos - 0.5) + 0.5;
  vec2 f = samplePos - texPos1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 offset12 = w2 / max(w12, vec2(1e-5));
  vec2 texPos0 = (texPos1 - 1.0) / texSize;
  vec2 texPos3 = (texPos1 + 2.0) / texSize;
  vec2 texPos12 = (texPos1 + offset12) / texSize;
  vec3 c1 = texture(tex, clamp(vec2(texPos12.x, texPos0.y), 0.0, 1.0)).rgb;
  vec3 c2 = texture(tex, clamp(vec2(texPos0.x, texPos12.y), 0.0, 1.0)).rgb;
  vec3 c3 = texture(tex, clamp(vec2(texPos12.x, texPos12.y), 0.0, 1.0)).rgb;
  vec3 c4 = texture(tex, clamp(vec2(texPos3.x, texPos12.y), 0.0, 1.0)).rgb;
  vec3 c5 = texture(tex, clamp(vec2(texPos12.x, texPos3.y), 0.0, 1.0)).rgb;
  vec3 res =
    c1 * (w12.x * w0.y) +
    c2 * (w0.x * w12.y) +
    c3 * (w12.x * w12.y) +
    c4 * (w3.x * w12.y) +
    c5 * (w12.x * w3.y);
  float wSum = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  res /= max(wSum, 1e-5);
  // Anti-ringing clamp against local 5-tap neighborhood prevents dark/bright halos on high-contrast edges
  vec3 lo = min(c3, min(min(c1, c2), min(c4, c5)));
  vec3 hi = max(c3, max(max(c1, c2), max(c4, c5)));
  return clamp(res, max(lo, vec3(0.0)), hi);
}

// Phase 128: Capture One-Grade Dual-Radius OLPF Deconvolution (1:1 parity with Python color_tone.py)
// - Radius 1 (8-neighbor isotropic 1px kernel): restores DSLR/mirrorless AA-filter softness in all directions
// - Radius 2 (2px micro-contrast ring): adds Capture One-style 3D bite without halos
// - ISO-Adaptive Threshold: maximum micro-detail at ISO 100-400, protects shadow grain at ISO 800-6400+
// - Asymmetric Anti-Halo Clamp + Backlit Highlight Guard (prevents bright hair halo fringing)
vec3 applyRawCaptureSharpen(sampler2D tex, vec2 uv, vec3 centerRgb) {
  if (u_rawSharpMode <= 0) return centerRgb;
  float r1Gain = (u_rawSharpMode == 1) ? 0.45 : (u_rawSharpMode == 3) ? 1.12 : 0.82;
  float r2Gain = (u_rawSharpMode == 1) ? 0.14 : (u_rawSharpMode == 3) ? 0.38 : 0.26;
  float maxNeg = (u_rawSharpMode == 1) ? 0.052 : (u_rawSharpMode == 3) ? 0.105 : 0.080;
  float maxPos = (u_rawSharpMode == 1) ? 0.038 : (u_rawSharpMode == 3) ? 0.076 : 0.058;

  vec2 px = 1.0 / max(vec2(textureSize(tex, 0)), vec2(1.0));
  const vec3 LW = vec3(0.2126, 0.7152, 0.0722);
  float lc = sqrt(max(dot(max(centerRgb, vec3(0.0)), LW), 0.0));

  // Radius 1: 8-neighbor isotropic 1px ring (4 cardinal * 0.15 + 4 diagonal * 0.10)
  float lN  = sqrt(max(dot(max(texture(tex, clamp(uv + vec2( 0.0, -px.y), 0.0, 1.0)).rgb, vec3(0.0)), LW), 0.0));
  float lS  = sqrt(max(dot(max(texture(tex, clamp(uv + vec2( 0.0,  px.y), 0.0, 1.0)).rgb, vec3(0.0)), LW), 0.0));
  float lE  = sqrt(max(dot(max(texture(tex, clamp(uv + vec2( px.x,  0.0), 0.0, 1.0)).rgb, vec3(0.0)), LW), 0.0));
  float lW  = sqrt(max(dot(max(texture(tex, clamp(uv + vec2(-px.x,  0.0), 0.0, 1.0)).rgb, vec3(0.0)), LW), 0.0));
  float lNE = sqrt(max(dot(max(texture(tex, clamp(uv + vec2( px.x, -px.y), 0.0, 1.0)).rgb, vec3(0.0)), LW), 0.0));
  float lNW = sqrt(max(dot(max(texture(tex, clamp(uv + vec2(-px.x, -px.y), 0.0, 1.0)).rgb, vec3(0.0)), LW), 0.0));
  float lSE = sqrt(max(dot(max(texture(tex, clamp(uv + vec2( px.x,  px.y), 0.0, 1.0)).rgb, vec3(0.0)), LW), 0.0));
  float lSW = sqrt(max(dot(max(texture(tex, clamp(uv + vec2(-px.x,  px.y), 0.0, 1.0)).rgb, vec3(0.0)), LW), 0.0));
  float avg1 = 0.15 * (lN + lS + lE + lW) + 0.10 * (lNE + lNW + lSE + lSW);
  float d1 = lc - avg1;

  // Radius 2: 2px 4-cardinal micro-contrast ring
  vec2 px2 = px * 2.0;
  float lN2 = sqrt(max(dot(max(texture(tex, clamp(uv + vec2(  0.0, -px2.y), 0.0, 1.0)).rgb, vec3(0.0)), LW), 0.0));
  float lS2 = sqrt(max(dot(max(texture(tex, clamp(uv + vec2(  0.0,  px2.y), 0.0, 1.0)).rgb, vec3(0.0)), LW), 0.0));
  float lE2 = sqrt(max(dot(max(texture(tex, clamp(uv + vec2( px2.x,   0.0), 0.0, 1.0)).rgb, vec3(0.0)), LW), 0.0));
  float lW2 = sqrt(max(dot(max(texture(tex, clamp(uv + vec2(-px2.x,   0.0), 0.0, 1.0)).rgb, vec3(0.0)), LW), 0.0));
  float d2 = lc - 0.25 * (lN2 + lS2 + lE2 + lW2);

  // ISO-Adaptive Threshold: 1.0x at ISO <= 200..400, up to 2.8x at ISO 6400+
  float isoT = clamp(log2(max(u_rawIso, 200.0) / 200.0) / 5.0, 0.0, 1.0);
  float isoMult = 1.0 + 1.8 * isoT;
  float edgeGate = smoothstep(0.0025 * isoMult, 0.0115 * isoMult, abs(d1));

  // Backlit highlight guard protects bright hair edges (>0.84..1.18 sqrt-luma)
  float hiGuard = 1.0 - smoothstep(0.84, 1.18, max(lc, avg1));
  float delta = clamp((d1 * r1Gain + d2 * r2Gain) * edgeGate * hiGuard, -maxNeg, maxPos);
  float lNew = max(lc + delta, 0.0);
  float ratio = (lc > 1e-4) ? (lNew / lc) : 1.0;
  return max(centerRgb * (ratio * ratio), vec3(0.0));
}

void main() {
  vec2 tileLocalUv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec2 screenUv = (u_tileMode == 1) ? (u_tileViewRect.xy + tileLocalUv * u_tileViewRect.zw) : v_uv;
  vec2 geoUv = transformGeoUv(screenUv);

  // Out-of-bounds area during interactive straighten shows clean dark backdrop
  if (geoUv.x < 0.0 || geoUv.x > 1.0 || geoUv.y < 0.0 || geoUv.y > 1.0) {
    outColor = vec4(0.08, 0.08, 0.08, 1.0);
    return;
  }

  // u_compare: 0 = After, 1 = Split Wipe (left = Before), 2 = Full-Screen Before
  if (u_compare == 2 || (u_compare == 1 && screenUv.x < u_split)) {
    outColor = vec4(sampleBeforeColor(geoUv), 1.0);
    return;
  }

  vec3 orig;
  if (
    u_tileMode == 1 &&
    geoUv.x >= u_tileSrcRect.x &&
    geoUv.x <= (u_tileSrcRect.x + u_tileSrcRect.z) &&
    geoUv.y >= u_tileSrcRect.y &&
    geoUv.y <= (u_tileSrcRect.y + u_tileSrcRect.w)
  ) {
    vec2 tileUv = clamp((geoUv - u_tileSrcRect.xy) / max(u_tileSrcRect.zw, vec2(1e-5)), 0.0, 1.0);
    orig = sampleCatmullRom(u_tileTex, tileUv);
    if (u_rawSharpMode > 0) {
      orig = applyRawCaptureSharpen(u_tileTex, tileUv, orig);
    }
  } else {
    orig = texture(u_tex, geoUv).rgb;
    if (u_rawSharpMode > 0) {
      orig = applyRawCaptureSharpen(u_tex, geoUv, orig);
    }
  }

  // 1-4. TRUE SCENE-REFERRED LINEAR BASIC CONTROLS (BEFORE display clipping or camera profile!)
  // When u_isLinear == 1, orig holds unclipped Linear RAW [0.0 .. 4.0+] so pulling
  // Exposure / Highlights recovers genuine sensor highlight detail instead of flat grey!
  vec3 lin = (u_isLinear == 1) ? max(orig, vec3(0.0)) : pow(clamp(orig, 0.0, 1.0), vec3(2.2));

  // Phase 146 + 147: Capture Pre-Exposure sensor values + Stage 1A Partial-Channel Highlight Reconstruction
  vec3 rawLin = max(u_wbMat * lin, vec3(0.0));
  float rawLuma = max(dot(rawLin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
  float rawMinCh = min(rawLin.r, min(rawLin.g, rawLin.b));
  float rawMaxCh = max(rawLin.r, max(rawLin.g, rawLin.b));
  float rawMidCh = rawLin.r + rawLin.g + rawLin.b - rawMinCh - rawMaxCh;
  float rawAchrom = 1.0 - smoothstep(0.04, 0.22, (rawMaxCh - rawMinCh) / max(rawLuma, 1e-4));
  float rawClipW = ((u_isLinear == 1)
    ? smoothstep(1.45, 2.80, rawMinCh)
    : smoothstep(0.92, 0.995, rawMinCh)) * rawAchrom;

  // Stage 1A: Partial-Channel Skin / Warm Lamp / Sky Reconstruction (prevents single-channel flat blobs)
  if (u_isLinear == 1 && (u_highlights < -1.0 || u_whites < -1.0)) {
    float partGate = smoothstep(0.85, 1.45, rawMaxCh) * (1.0 - smoothstep(0.95, 1.45, rawMinCh));
    float recAmt = clamp(max(-u_highlights, -u_whites) / 100.0, 0.0, 1.0) * partGate;
    if (recAmt > 0.001) {
      float softCap = rawMidCh * 1.45 + 0.25;
      vec3 recon = min(rawLin, max(rawLin * 0.82, vec3(softCap)));
      rawLin = mix(rawLin, recon, 0.45 * recAmt);
    }
  }

  // Phase 156/157: Process v7 Capture One Natural -0.75 EV Linear Baseline + Shadow-Toe Protection
  if (u_isLinear == 1 && u_processVersion >= 7) {
    float yBase = max(dot(rawLin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    float baseShCushion = 1.0 - 0.28 * (1.0 - smoothstep(0.002, 0.035, yBase));
    rawLin *= pow(2.0, -0.75 * baseShCushion);
  }

  // Phase 68 + Phase 123 + Phase 146: Luminance-Preserving Bradford LMS WB + Smooth Hybrid Filmic Exposure
  lin = applyHybridFilmicExposure(rawLin, u_exposure);

  // Stage 1B: Capture One / Lightroom Dual-Stage HDR Engine v3.0 (Deep Scene-Linear Pull + Whites Partner)
  if (abs(u_highlights) > 0.001 || abs(u_shadows) > 0.001 || abs(u_whites) > 0.001 || abs(u_blacks) > 0.001 || (u_isLinear == 1 && u_exposure > 0.6)) {
    float linLuma = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
    float pLuma = linLuma / (linLuma + 0.5);
    float pBase = pLuma;
    if (abs(u_highlights) > 0.001 || abs(u_shadows) > 0.001) {
      pBase = sampleEdgeAwareBaseLuma(geoUv, pLuma, u_wbMat, u_exposure);
    }
    float pGuide = mix(pLuma, pBase, 0.72);
    float detail = pLuma - pBase;

    float evDelta = 0.0;

    // Zone 1: Capture One Classic Highlight (-100..+100) — Strictly Monotonic C1 Rational Shoulder
    // g'(x) = 1 / (1 + a*x)^2 > 0 EVERYWHERE: ZERO inversion, ZERO grey spike, ZERO edge halo, clean luminous whites!
    if (u_highlights < -0.001 || u_whites < -0.001) {
      float y0 = max(linLuma, 1e-6);
      float yCur = y0;
      if (u_highlights < -0.001) {
        float hAmt = clamp(-u_highlights / 100.0, 0.0, 1.0);
        float evBonus = (u_isLinear == 1 && u_exposure > 0.25) ? min(0.55, (u_exposure - 0.25) * 0.25) : 0.0;
        float xh = max(0.0, yCur - 0.20);
        float ah = ((u_isLinear == 1) ? (1.10 + evBonus) : 0.90) * hAmt;
        yCur = min(yCur, 0.20) + xh / (1.0 + ah * xh);
      }
      if (u_whites < -0.001) {
        // Zone 2: Stronger Smooth Monotonic White Ceiling Pull (tames heavy overexposure cleanly)
        float wAmt = clamp(-u_whites / 100.0, 0.0, 1.0);
        float xw = max(0.0, yCur - 0.12);
        yCur = min(yCur, 0.12) + xw * (1.0 - 0.44 * wAmt) / (1.0 + 0.42 * wAmt * xw);
      }
      lin *= (yCur / y0);
      linLuma = yCur;
      pLuma = linLuma / (linLuma + 0.5);
    }
    if (u_highlights > 0.001) {
      float c1HiW = smoothstep(0.30, 0.82, pLuma);
      evDelta += (u_highlights / 100.0) * 1.35 * c1HiW;
    }
    if (u_whites > 0.001) {
      float whW = smoothstep(0.38, 0.82, pLuma);
      evDelta += (u_whites / 100.0) * 1.40 * whW;
    }

    // Zone 3: Shadows (-100..+100) — Filmic Black-Toe Anchored + Local Contrast
    if (abs(u_shadows) > 0.001) {
      float blackAnchor = (u_shadows > 0.0)
        ? (0.03 + 0.97 * smoothstep(0.002, 0.025, pLuma))
        : (0.14 + 0.86 * smoothstep(0.0005, 0.008, pLuma));
      float shW = (1.0 - smoothstep(0.05, 0.38, pGuide)) * blackAnchor;
      float shGain = (u_shadows > 0.0) ? ((u_isLinear == 1) ? 2.25 : 1.95) : 1.45;
      evDelta += (u_shadows / 100.0) * shGain * shW;
      if (u_shadows > 0.0) {
        evDelta += (u_shadows / 100.0) * 0.35 * shW * clamp(detail, -0.20, 0.20);
      }
    }

    // Zone 4: Blacks (-100..+100) — Toe EV + True Linear Black-Point Pivot
    if (abs(u_blacks) > 0.001) {
      float blW = 1.0 - smoothstep(0.0, 0.14, pLuma);
      evDelta += (u_blacks / 100.0) * 1.35 * blW;
    }

    lin *= pow(2.0, evDelta);

    if (abs(u_blacks) > 0.001) {
      if (u_blacks < 0.0) {
        float toeCut = (-u_blacks / 100.0) * 0.018 * (1.0 - smoothstep(0.0, 0.24, pLuma));
        lin = max(lin - vec3(toeCut), vec3(0.0));
      } else {
        float toeLift = (u_blacks / 100.0) * 0.014 * (1.0 - smoothstep(0.0, 0.22, pLuma));
        lin += vec3(toeLift);
      }
    }

    // Phase 148: Delicate Chroma-Gated Highlight Saturation (Capture One cerulean skies, pure white dresses)
    if (u_highlights < -5.0 || u_whites < -15.0) {
      float recStr = clamp(max(-u_highlights - 5.0, (-u_whites - 15.0) * 0.7) / 95.0, 0.0, 1.0);
      float hiChW = smoothstep(0.36, 0.78, pLuma) * (1.0 - 0.65 * smoothstep(0.84, 0.96, pLuma));
      float linY2 = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
      float maxC = max(lin.r, max(lin.g, lin.b));
      float minC = min(lin.r, min(lin.g, lin.b));
      float chromaSpan = (maxC - minC) / max(linY2, 1e-4);
      float chromaGate = smoothstep(0.06, 0.28, chromaSpan);
      float satBoost = 1.0 + 0.16 * recStr * hiChW * chromaGate;
      lin = max(vec3(linY2) + (lin - vec3(linY2)) * satBoost, vec3(0.0));
    }

    // Phase 146: Deep-shadow chroma stabilization when lifting strong +Shadows OR pushing +Exposure in dark scenes
    float shNoiseStr = max(
      u_shadows > 10.0 ? min(1.0, (u_shadows - 10.0) / 90.0) : 0.0,
      (u_isLinear == 1 && u_exposure > 0.6) ? min(0.75, (u_exposure - 0.6) / 2.4) : 0.0
    );
    if (shNoiseStr > 0.001) {
      float shChW = 1.0 - smoothstep(0.002, 0.055, pLuma);
      float linYs = max(dot(lin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
      lin = mix(lin, vec3(linYs), 0.26 * shNoiseStr * shChW);
    }
  }

  // Filmic highlight shoulder + sRGB OETF
  vec3 col = filmicToSrgb(lin);
  float hiRelax = clamp(max(-u_highlights, -u_whites) / 100.0, 0.0, 1.0);

  // Phase 125 + 147: Capture One Base Curve (skipped when Camera Match LUT is active; auto-relaxes upward boost on -Hi/-Wh)
  if (u_isLinear == 1 && u_hasProfileLut == 0 && u_baseCurveMode != 3 && u_profileAmount > 0.0001) {
    vec3 bc = clamp(col, 0.0, 1.0);
    if (u_baseCurveMode == 1) {
      bc = pow(bc, vec3(0.90));
      bc = clamp(bc + 0.115 * sin(3.14159265 * (2.0 * bc - 1.0)) * (bc * (1.0 - bc) * 4.0), 0.0, 1.0);
    } else if (u_baseCurveMode == 2) {
      bc = pow(bc, vec3(0.84));
      vec3 shW = smoothstep(0.01, 0.12, bc) * (1.0 - smoothstep(0.18, 0.52, bc));
      bc = clamp(bc + 0.075 * shW, 0.0, 1.0);
      bc = clamp(bc + 0.030 * sin(3.14159265 * (2.0 * bc - 1.0)) * (bc * (1.0 - bc) * 4.0), 0.0, 1.0);
    } else {
      bc = pow(bc, vec3(0.88));
      bc = clamp(bc + 0.055 * sin(3.14159265 * (2.0 * bc - 1.0)) * (bc * (1.0 - bc) * 4.0), 0.0, 1.0);
    }
    if (hiRelax > 0.001) {
      vec3 bcUp = max(bc - col, vec3(0.0));
      bc -= bcUp * (0.60 * hiRelax * smoothstep(vec3(0.52), vec3(0.88), col));
    }
    col = bc;
  }

  // Camera Profile applied AFTER linear highlight recovery & Base Curve (with Phase 147 Highlight Auto-Relaxation)
  if (u_profileAmount > 0.0001) {
    vec3 profCol = clamp(u_profileMat * col, 0.0, 1.0);
    if (abs(u_profileGamma - 1.0) > 0.0001) {
      profCol = pow(clamp(profCol, 0.0, 1.0), vec3(u_profileGamma));
    }
    if (abs(u_profileOffset) > 0.0001 || abs(u_profileScale - 1.0) > 0.0001) {
      profCol = clamp(vec3(u_profileOffset) + profCol * u_profileScale, 0.0, 1.0);
    }
    if (abs(u_profileSCurve) > 0.0001) {
      profCol = clamp(
        profCol + u_profileSCurve * sin(3.14159265 * (2.0 * profCol - 1.0)) * (profCol * (1.0 - profCol) * 4.0),
        0.0,
        1.0
      );
    }
    if (abs(u_profileContrast - 1.0) > 0.0001) {
      profCol = clamp(vec3(0.5) + (profCol - vec3(0.5)) * u_profileContrast, 0.0, 1.0);
    }
    if (abs(u_profileSat - 1.0) > 0.0001) {
      float pl = dot(profCol, vec3(0.2126, 0.7152, 0.0722));
      profCol = clamp(mix(vec3(pl), profCol, u_profileSat), 0.0, 1.0);
    }
    if (u_hasProfileLut == 1) {
      float rx = (clamp(profCol.r, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
      float gx = (clamp(profCol.g, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
      float bx = (clamp(profCol.b, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
      profCol = vec3(
        texture(u_profileLut, vec2(rx, 0.5)).r,
        texture(u_profileLut, vec2(gx, 0.5)).g,
        texture(u_profileLut, vec2(bx, 0.5)).b
      );
    }
    if (u_hasProfileLut3d == 1) {
      float pScale = (u_profileLut3dSize - 1.0) / max(u_profileLut3dSize, 2.0);
      float pOff = 0.5 / max(u_profileLut3dSize, 2.0);
      vec3 pCoord = clamp(profCol, 0.0, 1.0) * pScale + pOff;
      profCol = texture(u_profileLut3d, pCoord.bgr).rgb;
    }
    if (hiRelax > 0.001) {
      vec3 profUp = max(profCol - col, vec3(0.0));
      profCol -= profUp * (0.60 * hiRelax * smoothstep(vec3(0.52), vec3(0.88), col));
    }
    col = clamp(col + (profCol - col) * u_profileAmount, 0.0, 1.0);
  }

  // Camera Calibration (3x3 white-balance-preserving linear RGB primary matrix + Shadows Tint)
  if (u_hasCalibration == 1) {
    vec3 calLin = pow(clamp(col, 0.0, 1.0), vec3(2.2));
    calLin = clamp(u_calMat * calLin, 0.0, 1.0);
    col = pow(calLin, vec3(1.0 / 2.2));
  }
  if (abs(u_calShadowsTint) > 0.0001) {
    float ct = clamp(u_calShadowsTint / 100.0, -1.0, 1.0);
    float cLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float cShW = (1.0 - smoothstep(0.05, 0.45, cLuma)) * smoothstep(0.005, 0.06, cLuma);
    col = clamp(col + vec3(0.14 * ct, -0.18 * ct, 0.14 * ct) * cShW, 0.0, 1.0);
  }

  // Phase 33: Capture One Pro Brightness (smooth midtone power curve pinned strictly at 0.0 & 1.0!)
  if (abs(u_brightness) > 0.001) {
    float bn = clamp(u_brightness / 100.0, -1.0, 1.0);
    float bGamma = pow(2.0, -bn * 0.72);
    float by = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float byNew = pow(clamp(by, 0.0, 1.0), bGamma);
    vec3 bRgb = pow(clamp(col, 0.0, 1.0), vec3(bGamma));
    vec3 bLumCol = clamp(col * (byNew / max(by, 1.0e-4)), 0.0, 1.0);
    float bLw = 0.85 * smoothstep(0.004, 0.03, by);
    col = clamp(mix(bRgb, bLumCol, bLw), 0.0, 1.0);
  }

  // Capture One Film-Standard 18% Middle-Grey (0.46) Power S-Curve Contrast
  // 90% Luminance-Preserving (keeps skin hues natural) + Studio White / Deep Black protection
  if (abs(u_contrast) > 0.001) {
    float cVal = clamp(u_contrast / 100.0, -1.0, 1.0);
    float pivot = 0.46;
    float k = pow(2.0, cVal * 0.90);
    float y = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float yNew = pivotedPowerSCurve(y, pivot, k);
    vec3 rgbCol = pivotedPowerSCurve3(col, pivot, k);
    float lumScale = yNew / max(y, 1.0e-4);
    vec3 lumCol = clamp(col * lumScale, 0.0, 1.0);
    float lumWeight = 0.90 * smoothstep(0.004, 0.025, y);
    vec3 contrastCol = mix(rgbCol, lumCol, lumWeight);
    float protect = smoothstep(0.012, 0.07, y) * (1.0 - smoothstep(0.92, 0.99, y));
    col = clamp(mix(col, contrastCol, 0.28 + 0.72 * protect), 0.0, 1.0);
  }

  // 5. Dehaze
  float dh = u_dehaze / 100.0;
  col = clamp((col - dh * 0.08) * (1.0 + dh * 0.22), 0.0, 1.0);

  // 6. Vibrance & Saturation
  float l2 = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float maxC = max(col.r, max(col.g, col.b));
  float minC = min(col.r, min(col.g, col.b));
  float curSat = maxC - minC;
  float vib = (u_vibrance / 100.0) * (1.0 - curSat);
  col = clamp(mix(vec3(l2), col, 1.0 + vib), 0.0, 1.0);
  col = clamp(mix(vec3(l2), col, 1.0 + (u_saturation / 100.0)), 0.0, 1.0);

  // 7. Monotone Cubic Spline Tone Curve (256x1 RGBA LUT: .a = Chroma-Preserving Luma, .rgb = RGB+R/G/B)
  float tcY = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float tcYNew = texture(u_curveLut, vec2((clamp(tcY, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5)).a;
  if (abs(tcYNew - tcY) > 0.0005) {
    float tcRatio = tcYNew / max(tcY, 1.0e-4);
    vec3 tcScaled = col * tcRatio;
    float tcMaxS = max(tcScaled.r, max(tcScaled.g, tcScaled.b));
    float tcOver = max(tcMaxS - 1.0, 0.0);
    float tcHiBlend = tcOver / (tcOver + 0.35);
    vec3 tcColRatio = clamp(mix(tcScaled, vec3(tcYNew), tcHiBlend), 0.0, 1.0);
    vec3 tcColAdd = clamp(col + vec3(tcYNew - tcY), 0.0, 1.0);
    float tcWBlack = smoothstep(0.005, 0.04, tcY);
    col = clamp(mix(tcColAdd, tcColRatio, tcWBlack), 0.0, 1.0);
  }
  col.r = texture(u_curveLut, vec2((clamp(col.r, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5)).r;
  col.g = texture(u_curveLut, vec2((clamp(col.g, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5)).g;
  col.b = texture(u_curveLut, vec2((clamp(col.b, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5)).b;

  // 8. Phase 118: Partition-of-Unity Asymmetric Neighbor-to-Neighbor 8-Band HSL / Color Mixer
  // Exact 1:1 parity with Python ColorToneStage (zero Red/Yellow bleed, true -100% desat, perceptual Lum)
  float origYHsl = dot(col, vec3(0.2126, 0.7152, 0.0722));
  vec3 hsv = rgb2hsv(clamp(col, 0.0, 1.0));
  float satGate = smoothstep(0.035, 0.16, hsv.y);
  float hiGate = 1.0 - smoothstep(0.92, 0.996, hsv.z);
  float hslGate = satGate * hiGate;

  float hDeg = hsv.x * 360.0;
  float dhSum = 0.0;
  float dsNorm = 0.0;
  float dlNorm = 0.0;
  for (int i = 0; i < 8; i++) {
    float dSigned = mod(hDeg - HSL_CENTERS[i] + 180.0, 360.0) - 180.0;
    float span = (dSigned < 0.0) ? HSL_LEFT_SPANS[i] : HSL_RIGHT_SPANS[i];
    float uNorm = clamp(abs(dSigned) / span, 0.0, 1.0);
    float w = 0.5 * (1.0 + cos(3.14159265 * uNorm)) * hslGate;
    float hShiftSpan = min(38.0, ((u_hslHue[i] < 0.0) ? HSL_LEFT_SPANS[i] : HSL_RIGHT_SPANS[i]) * 0.72);
    dhSum += w * (u_hslHue[i] / 100.0) * hShiftSpan;
    dsNorm += w * (u_hslSat[i] / 100.0);
    dlNorm += w * (u_hslLum[i] / 100.0);
  }
  if (abs(dhSum) > 0.0001 || abs(dsNorm) > 0.0001 || abs(dlNorm) > 0.0001) {
    hsv.x = fract((hDeg + dhSum) / 360.0);
    float sNeg = hsv.y * clamp(1.0 + dsNorm, 0.0, 1.0);
    float sPos = hsv.y + (1.0 - hsv.y) * clamp(dsNorm, 0.0, 1.0) * 0.75 * smoothstep(0.0, 0.22, hsv.y);
    hsv.y = clamp((dsNorm < 0.0) ? sNeg : sPos, 0.0, 1.0);
    vec3 rgbHsl = clamp(hsv2rgb(hsv), 0.0, 1.0);
    float newYHsl = dot(rgbHsl, vec3(0.2126, 0.7152, 0.0722));
    float lumMult = (dlNorm < 0.0) ? pow(2.0, dlNorm * 1.15) : (1.0 + dlNorm * 0.58);
    float targetY = clamp(origYHsl * lumMult, 0.0, 1.0);
    float lumaRatio = clamp(targetY / max(newYHsl, 1e-4), 0.35, 1.85);
    float lockW = 0.55 + 0.35 * clamp(abs(dlNorm) * 2.0, 0.0, 1.0);
    col = clamp(rgbHsl * ((1.0 - lockW) + lockW * lumaRatio), 0.0, 1.0);
  }

  // 8b. Point Color (Lightroom 2024+ Targeted 3D Hue/Sat/Lum Swatches + Visualize Range)
  float pcVisWeight = -1.0;
  if (u_pcCount > 0) {
    vec3 pcHsv = rgb2hsv(clamp(col, 0.0, 1.0));
    float phDeg = pcHsv.x * 360.0;
    float dhPc = 0.0;
    float dsPc = 0.0;
    float dlPc = 0.0;
    for (int i = 0; i < 4; i++) {
      if (i >= u_pcCount) break;
      vec4 src = u_pcSrc[i];
      vec4 shf = u_pcShift[i];
      if (shf.w < 0.5) continue;
      float rScale = 0.4 + (src.w / 100.0) * 1.2;
      float distH = abs(mod(phDeg - src.x + 180.0, 360.0) - 180.0) / (28.0 * rScale);
      float distS = abs(pcHsv.y - src.y) / (0.35 * rScale);
      float distL = abs(pcHsv.z - src.z) / (0.38 * rScale);
      float d3 = sqrt(distH * distH + distS * distS + distL * distL);
      float w = 1.0 - smoothstep(0.35, 1.25, d3);
      if (src.y > 0.08) {
        w *= smoothstep(0.03, 0.14, pcHsv.y);
      }
      if (i == u_pcVisIdx) {
        pcVisWeight = w;
      }
      dhPc += w * (shf.x / 100.0) * 45.0;
      dsPc += w * (shf.y / 100.0) * 0.75;
      dlPc += w * (shf.z / 100.0) * 0.45;
    }
    pcHsv.x = fract((phDeg + dhPc) / 360.0);
    pcHsv.y = clamp(pcHsv.y * (1.0 + dsPc), 0.0, 1.0);
    pcHsv.z = clamp(pcHsv.z * (1.0 + dlPc), 0.0, 1.0);
    col = clamp(hsv2rgb(pcHsv), 0.0, 1.0);
  }

  // 8c. Lens Profile Vignette Compensation + Manual Lens Vignette Correction
  if (abs(u_lensProfParams.z) > 0.00001 || abs(u_lensProfParams.w) > 0.00001 || abs(u_lensScaleVig.y) > 0.001) {
    vec2 lp = (v_uv - 0.5) * 2.0;
    float lr2 = clamp(dot(lp, lp) * 0.5, 0.0, 1.0);
    vec3 llin = pow(clamp(col, 0.0, 1.0), vec3(2.2));
    if (abs(u_lensProfParams.z) > 0.00001 || abs(u_lensProfParams.w) > 0.00001) {
      float falloff = max(0.25, 1.0 + u_lensProfParams.z * lr2 + u_lensProfParams.w * lr2 * lr2);
      llin /= falloff;
    }
    if (abs(u_lensScaleVig.y) > 0.001) {
      float lev = (u_lensScaleVig.y / 100.0) * 1.15 * lr2;
      llin *= pow(2.0, lev);
    }
    col = pow(clamp(llin, 0.0, 1.0), vec3(1.0 / 2.2));
  }

  // 9. Phase 117: DaVinci / Capture One Linear-Space Lift-Gamma-Gain 3-Way + Global Color Grading
  if (
    u_gradeShadows.y > 0.001 || abs(u_gradeShadows.z) > 0.001 ||
    u_gradeMidtones.y > 0.001 || abs(u_gradeMidtones.z) > 0.001 ||
    u_gradeHighlights.y > 0.001 || abs(u_gradeHighlights.z) > 0.001 ||
    u_gradeGlobal.y > 0.001 || abs(u_gradeGlobal.z) > 0.001
  ) {
    float l3 = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float pivot = 0.5 - (u_gradeBalance / 100.0) * 0.25;
    float gWidth = 0.15 + (u_gradeBlending / 100.0) * 0.45;
    float wSh = 1.0 - smoothstep(max(0.0, pivot - gWidth), min(1.0, pivot + gWidth * 0.4), l3);
    float wHi = smoothstep(max(0.0, pivot - gWidth * 0.4), min(1.0, pivot + gWidth), l3);
    float wMid = clamp(1.0 - wSh - wHi + (u_gradeBlending / 100.0) * 0.35 * (4.0 * l3 * (1.0 - l3)), 0.0, 1.0);
    float chromaEnv = smoothstep(0.012, 0.10, l3) * (1.0 - smoothstep(0.92, 0.996, l3));

    vec3 linCg = pow(clamp(col, 0.0, 1.0), vec3(2.2));

    // Shadows (Lift — pivoted at white 1.0)
    if (u_gradeShadows.y > 0.001 || abs(u_gradeShadows.z) > 0.001) {
      vec3 shTint = vec3(0.0);
      if (u_gradeShadows.y > 0.001) {
        vec3 p = hsv2rgb(vec3(u_gradeShadows.x / 360.0, 1.0, 1.0));
        shTint = (p - vec3(dot(p, vec3(0.2126, 0.7152, 0.0722)))) * (u_gradeShadows.y / 100.0);
      }
      vec3 liftC = shTint * 0.26 + vec3((u_gradeShadows.z / 100.0) * 0.14);
      linCg = max(linCg + (wSh * chromaEnv) * liftC * (vec3(1.0) - linCg), vec3(0.0));
    }

    // Midtones (Gamma — power curve preserving pure black 0 and pure white 1)
    if (u_gradeMidtones.y > 0.001 || abs(u_gradeMidtones.z) > 0.001) {
      vec3 midTint = vec3(0.0);
      if (u_gradeMidtones.y > 0.001) {
        vec3 p = hsv2rgb(vec3(u_gradeMidtones.x / 360.0, 1.0, 1.0));
        midTint = (p - vec3(dot(p, vec3(0.2126, 0.7152, 0.0722)))) * (u_gradeMidtones.y / 100.0);
      }
      vec3 gammaC = midTint * 0.42 + vec3((u_gradeMidtones.z / 100.0) * 0.24);
      vec3 expV = vec3(1.0) / max(vec3(0.35), vec3(1.0) + (wMid * chromaEnv) * gammaC);
      linCg = mix(vec3(0.0), pow(max(linCg, vec3(1e-6)), expV), step(vec3(1e-6), linCg));
    }

    // Highlights (Gain — multiplicative pivoted at black 0.0)
    if (u_gradeHighlights.y > 0.001 || abs(u_gradeHighlights.z) > 0.001) {
      vec3 hiTint = vec3(0.0);
      if (u_gradeHighlights.y > 0.001) {
        vec3 p = hsv2rgb(vec3(u_gradeHighlights.x / 360.0, 1.0, 1.0));
        hiTint = (p - vec3(dot(p, vec3(0.2126, 0.7152, 0.0722)))) * (u_gradeHighlights.y / 100.0);
      }
      vec3 gainC = hiTint * 0.34 + vec3((u_gradeHighlights.z / 100.0) * 0.22);
      linCg = max(linCg * (vec3(1.0) + (wHi * chromaEnv) * gainC), vec3(0.0));
    }

    // Global (Balanced Gain)
    if (u_gradeGlobal.y > 0.001 || abs(u_gradeGlobal.z) > 0.001) {
      vec3 glbTint = vec3(0.0);
      if (u_gradeGlobal.y > 0.001) {
        vec3 p = hsv2rgb(vec3(u_gradeGlobal.x / 360.0, 1.0, 1.0));
        glbTint = (p - vec3(dot(p, vec3(0.2126, 0.7152, 0.0722)))) * (u_gradeGlobal.y / 100.0);
      }
      vec3 glbC = glbTint * 0.24 + vec3((u_gradeGlobal.z / 100.0) * 0.16);
      linCg = max(linCg * (vec3(1.0) + chromaEnv * glbC), vec3(0.0));
    }

    col = pow(clamp(linCg, 0.0, 1.0), vec3(1.0 / 2.2));
  }

  // 9b. Cinema 3D .cube LUT (Hardware WebGL2 sampler3D + DOMAIN_MIN/MAX, Post-Grade)
  if (u_hasLut3d == 1 && u_lutIntensity > 0.0001) {
    vec3 lutNorm = clamp((col - u_lutDomainMin) / max(u_lutDomainMax - u_lutDomainMin, vec3(1.0e-4)), 0.0, 1.0);
    vec3 lutCoord = (lutNorm * (u_lutSize - 1.0) + 0.5) / u_lutSize;
    vec3 lutCol = texture(u_lut3d, lutCoord).rgb;
    col = clamp(mix(col, lutCol, u_lutIntensity), 0.0, 1.0);
  }

  // 10. Local Masking & AI Selective Adjustments (up to 8 stacked layers packed in 2 RGBA textures)
  if (u_maskCount > 0) {
    vec4 mPack0 = texture(u_maskTex0, geoUv);
    vec4 mPack1 = texture(u_maskTex1, geoUv);
    float mAlpha[8] = float[8](
      mPack0.r, mPack0.g, mPack0.b, mPack0.a,
      mPack1.r, mPack1.g, mPack1.b, mPack1.a
    );

    float mEffAlpha[8];
    for (int i = 0; i < 8; i++) {
      mEffAlpha[i] = 0.0;
      if (i >= u_maskCount) break;
      float a = mAlpha[i];
      if (a <= 0.001) continue;

      // Phase 53: Intersect Range Masking (Luminance / Color) on GPU — matches local_masks.py 100%
      vec4 rngA = u_maskRangeA[i];
      if (rngA.x > 0.5 && rngA.x < 1.5) {
        // Luminance Range
        float ry = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float rsm = max(0.01, rngA.w);
        float loW = rngA.y <= 0.001 ? 1.0 : smoothstep(rngA.y - rsm, rngA.y, ry);
        float hiW = rngA.z >= 0.999 ? 1.0 : (1.0 - smoothstep(rngA.z, rngA.z + rsm, ry));
        a *= clamp(loW * hiW, 0.0, 1.0);
      } else if (rngA.x >= 1.5) {
        // Color Range
        vec4 rngB = u_maskRangeB[i];
        vec3 rhsv = rgb2hsv(clamp(col, 0.0, 1.0));
        float dh = abs(mod(rhsv.x * 360.0 - rngB.x + 180.0, 360.0) - 180.0) / 180.0;
        float ds = abs(rhsv.y - rngB.y);
        float rdist = sqrt((dh * 1.45) * (dh * 1.45) + (ds * 0.65) * (ds * 0.65));
        float rtol = rngB.z * 0.55;
        float rsm = max(0.02, rngB.w * 0.45);
        float cw = (1.0 - smoothstep(rtol, rtol + rsm, rdist)) * smoothstep(0.03, 0.14, rhsv.y);
        a *= clamp(cw, 0.0, 1.0);
      }
      mEffAlpha[i] = a;
      if (a <= 0.001) continue;

      vec4 adjA = u_maskAdjA[i]; // exposure, contrast, highlights, shadows
      vec4 adjB = u_maskAdjB[i]; // temp, tint, saturation, dehaze
      vec4 adjC = u_maskAdjC[i]; // whites, blacks, clarity, sharpness
      vec4 adjD = u_maskAdjD[i]; // texture, 0, 0, 0

      vec3 mc = col;
      if (
        abs(adjA.x) > 0.0005 ||
        abs(adjA.z) > 0.0005 ||
        abs(adjA.w) > 0.0005 ||
        abs(adjB.x) > 0.0005 ||
        abs(adjB.y) > 0.0005 ||
        abs(adjC.x) > 0.0005 ||
        abs(adjC.y) > 0.0005
      ) {
        vec3 mlin = pow(clamp(mc, 0.0, 1.0), vec3(2.2));
        if (abs(adjB.x) > 0.0005 || abs(adjB.y) > 0.0005) {
          mlin = max(u_maskWbMat[i] * mlin, vec3(0.0));
        }
        mlin *= pow(2.0, adjA.x);
        if (abs(adjA.z) > 0.0005 || abs(adjA.w) > 0.0005 || abs(adjC.x) > 0.0005 || abs(adjC.y) > 0.0005) {
          // Phase 60: Capture One Pro 4-Zone HDR in Local Masks (100% parity with local_masks.py)
          float ml = max(dot(mlin, vec3(0.2126, 0.7152, 0.0722)), 0.0);
          float mp = ml / (ml + 0.5);
          float mev = 0.0;
          if (abs(adjA.z) > 0.0005) {
            float mHiW = smoothstep(0.30, 0.82, mp);
            mev += (adjA.z / 100.0) * ((adjA.z < 0.0) ? 1.85 : 1.35) * mHiW;
          }
          if (abs(adjA.w) > 0.0005) {
            float mAnchor = (adjA.w > 0.0)
              ? (0.04 + 0.96 * smoothstep(0.002, 0.025, mp))
              : (0.14 + 0.86 * smoothstep(0.0005, 0.008, mp));
            float mShW = (1.0 - smoothstep(0.05, 0.38, mp)) * mAnchor;
            mev += (adjA.w / 100.0) * ((adjA.w > 0.0) ? 1.55 : 1.25) * mShW;
          }
          if (abs(adjC.x) > 0.0005) {
            float mWhGain = (adjC.x > 0.0) ? 1.35 : 1.85;
            mev += (adjC.x / 100.0) * mWhGain * smoothstep(0.38, 0.82, mp);
          }
          if (abs(adjC.y) > 0.0005) {
            mev += (adjC.y / 100.0) * 1.20 * (1.0 - smoothstep(0.0, 0.14, mp));
          }
          mlin *= pow(2.0, mev);
          if (abs(adjC.y) > 0.0005) {
            if (adjC.y < 0.0) {
              float mToeCut = (-adjC.y / 100.0) * 0.016 * (1.0 - smoothstep(0.0, 0.24, mp));
              mlin = max(mlin - vec3(mToeCut), vec3(0.0));
            } else {
              float mToeLift = (adjC.y / 100.0) * 0.012 * (1.0 - smoothstep(0.0, 0.22, mp));
              mlin += vec3(mToeLift);
            }
          }
        }
        float mknee = 0.82;
        vec3 mover = max(mlin - vec3(mknee), vec3(0.0));
        vec3 msoft = vec3(mknee) + (1.0 - mknee) * (1.0 - exp(-mover / (1.0 - mknee)));
        mlin = mix(mlin, msoft, step(vec3(mknee), mlin));
        mc = pow(clamp(mlin, 0.0, 1.0), vec3(1.0 / 2.2));
      }

      if (abs(adjA.y) > 0.001) {
        float mcVal = clamp(adjA.y / 100.0, -1.0, 1.0);
        mc = pivotedPowerSCurve3(mc, 0.46, pow(2.0, mcVal * 0.80));
      }

      if (abs(adjB.w) > 0.001) {
        float mdh = adjB.w / 100.0;
        mc = clamp((mc - mdh * 0.07) * (1.0 + mdh * 0.20), 0.0, 1.0);
      }

      if (abs(adjB.z) > 0.001) {
        float ml2 = dot(mc, vec3(0.2126, 0.7152, 0.0722));
        mc = clamp(mix(vec3(ml2), mc, 1.0 + adjB.z / 100.0), 0.0, 1.0);
      }

      // Local Clarity, Texture & Sharpness (luminance-only fast local highpass)
      if (abs(adjC.z) > 0.001 || abs(adjC.w) > 0.001 || abs(adjD.x) > 0.001) {
        vec2 mPx = 1.0 / max(vec2(1.0), vec2(textureSize(u_tex, 0)));
        float curY = dot(mc, vec3(0.2126, 0.7152, 0.0722));
        float srcY = dot(clamp(texture(u_tex, geoUv).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722));
        float deltaY = 0.0;
        if (abs(adjC.w) > 0.001) {
          float nbS = (
            dot(clamp(texture(u_tex, geoUv + vec2(mPx.x, 0.0)).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722)) +
            dot(clamp(texture(u_tex, geoUv - vec2(mPx.x, 0.0)).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722)) +
            dot(clamp(texture(u_tex, geoUv + vec2(0.0, mPx.y)).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722)) +
            dot(clamp(texture(u_tex, geoUv - vec2(0.0, mPx.y)).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722))
          ) * 0.25;
          deltaY += (srcY - nbS) * (adjC.w / 100.0) * 0.65;
        }
        if (abs(adjD.x) > 0.001) {
          vec2 tStep = mPx * 2.5;
          float nbT = (
            dot(clamp(texture(u_tex, geoUv + vec2(tStep.x, 0.0)).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722)) +
            dot(clamp(texture(u_tex, geoUv - vec2(tStep.x, 0.0)).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722)) +
            dot(clamp(texture(u_tex, geoUv + vec2(0.0, tStep.y)).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722)) +
            dot(clamp(texture(u_tex, geoUv - vec2(0.0, tStep.y)).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722))
          ) * 0.25;
          deltaY += (srcY - nbT) * (adjD.x / 100.0) * 0.45;
        }
        if (abs(adjC.z) > 0.001) {
          vec2 cStep = mPx * 7.0;
          float nbC = (
            dot(clamp(texture(u_tex, geoUv + vec2(cStep.x, 0.0)).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722)) +
            dot(clamp(texture(u_tex, geoUv - vec2(cStep.x, 0.0)).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722)) +
            dot(clamp(texture(u_tex, geoUv + vec2(0.0, cStep.y)).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722)) +
            dot(clamp(texture(u_tex, geoUv - vec2(0.0, cStep.y)).rgb, 0.0, 1.0), vec3(0.2126, 0.7152, 0.0722))
          ) * 0.25;
          float midW = smoothstep(0.06, 0.28, curY) * (1.0 - smoothstep(0.72, 0.94, curY));
          deltaY += (srcY - nbC) * (adjC.z / 100.0) * 0.55 * midW;
        }
        mc = clamp(mc + vec3(deltaY), 0.0, 1.0);
      }

      col = clamp(mix(col, mc, a), 0.0, 1.0);
    }

    // Mask Overlay for currently selected mask (O key) — reflects Intersect Range Mask live!
    if (u_maskOverlayIdx >= 0 && u_maskOverlayIdx < u_maskCount) {
      float ov = mEffAlpha[u_maskOverlayIdx];
      if (u_maskOverlayMode == 1) {
        col = vec3(ov);
      } else {
        col = mix(col, vec3(0.95, 0.16, 0.16), ov * 0.48);
      }
    }
  }

  // 11. Highlight-Priority Post-Crop Vignette (centered on post-crop frame v_uv!)
  if (abs(u_vigParams.x) > 0.001) {
    vec2 vp = (v_uv - vec2(0.5)) * 2.0;
    float rNorm = clamp(u_vigParams.z / 100.0, -1.0, 1.0);
    float cAspect = u_canvasSize.x / max(1.0, u_canvasSize.y);
    float vDist;
    if (rNorm > 0.0) {
      vec2 vpc = vp;
      if (cAspect > 1.0) vpc.x *= 1.0 + rNorm * (cAspect - 1.0);
      else vpc.y *= 1.0 + rNorm * (1.0 / cAspect - 1.0);
      vDist = length(vpc);
    } else {
      float pExp = 2.0 + (-rNorm) * 3.0;
      vDist = pow(pow(abs(vp.x), pExp) + pow(abs(vp.y), pExp), 1.0 / pExp);
    }
    float vMid = 0.25 + (u_vigParams.y / 100.0) * 0.95;
    float vFeath = max(0.06, (u_vigParams.w / 100.0) * 0.85);
    float vig = smoothstep(vMid - vFeath * 0.5, vMid + vFeath * 0.65, vDist);
    float vAmt = u_vigParams.x / 100.0;
    if (vAmt < 0.0) {
      float vl = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float hiProt = smoothstep(0.76, 0.98, vl);
      vec3 vlin = pow(clamp(col, 0.0, 1.0), vec3(2.2));
      float vev = vAmt * 3.6 * vig * (1.0 - 0.50 * hiProt);
      col = pow(clamp(vlin * pow(2.0, vev), 0.0, 1.0), vec3(1.0 / 2.2));
    } else {
      col = clamp(col + (vec3(1.0) - col) * (vAmt * 0.95 * vig), 0.0, 1.0);
    }
  }

  // 12. Phase 37: 6-Style Capture One Pro & Color Negative Film Grain
  if (u_grainParams.x > 0.001) {
    float gResScale = clamp(max(u_canvasSize.x, u_canvasSize.y) / 2048.0, 0.75, 2.5);
    float basePx = max(1.0, (1.0 + (u_grainParams.y / 100.0) * 3.5) * gResScale);
    float styleScale = (u_grainStyle == 0) ? 0.65
      : (u_grainStyle == 1) ? 1.12
      : (u_grainStyle == 2) ? 1.25
      : (u_grainStyle == 4) ? 1.45
      : (u_grainStyle == 5) ? 1.05
      : 1.0;
    float gSize = max(1.0, basePx * styleScale);
    vec2 pxCoord = v_uv * u_canvasSize;
    float coarse = (valueNoise(pxCoord / gSize) - 0.5) * 2.4;
    float midOct = (valueNoise(pxCoord / max(1.0, gSize * 0.52) + vec2(31.7, 12.4)) - 0.5) * 2.3;
    float fine = (hash12(floor(pxCoord) + vec2(17.3, 41.7)) - 0.5) * 2.2;
    float rough = u_grainParams.z / 100.0;
    float gl = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float midBell = clamp(4.0 * gl * (1.0 - gl), 0.0, 1.0);

    float gNoise = 0.0;
    float gEnv = 0.14 + 0.86 * midBell;
    float styleMult = 1.0;

    if (u_grainStyle == 0) {
      // Fine Grain
      gNoise = coarse * (0.45 - rough * 0.25) + fine * (0.55 + rough * 0.25);
      gEnv = 0.10 + 0.90 * midBell;
      styleMult = 0.82;
    } else if (u_grainStyle == 1) {
      // Silver Rich
      float rawN = mix(coarse, fine, rough * 0.45);
      gNoise = sign(rawN) * pow(abs(rawN), 0.78) - 0.08 * max(-rawN, 0.0);
      float shBoost = (1.0 - smoothstep(0.45, 0.92, gl)) * smoothstep(0.02, 0.14, gl);
      gEnv = 0.16 + 0.68 * midBell + 0.26 * shBoost;
      styleMult = 1.18;
    } else if (u_grainStyle == 2) {
      // Soft Grain
      float rawN = coarse * (0.86 - rough * 0.20) + fine * (0.14 + rough * 0.20);
      float tS = clamp(rawN * 0.75, -4.0, 4.0);
      float e2s = exp(2.0 * tS);
      gNoise = ((e2s - 1.0) / (e2s + 1.0)) / 0.75;
      gEnv = 0.08 + 0.92 * pow(midBell, 1.15);
      styleMult = 0.78;
    } else if (u_grainStyle == 4) {
      // Harsh Pushed (ISO 1600-3200)
      float rawN = coarse * 0.52 + midOct * 0.30 + fine * (0.18 + rough * 0.42);
      gNoise = sign(rawN) * pow(abs(rawN), 0.82);
      float hiFade = 1.0 - smoothstep(0.84, 0.99, gl);
      gEnv = (0.34 + 0.66 * pow(clamp(1.0 - gl, 0.0, 1.0), 0.80)) * hiFade * smoothstep(0.005, 0.04, gl);
      styleMult = 1.45;
    } else {
      // Cubic 35mm & Color Negative base luma
      gNoise = coarse * (0.55 - rough * 0.25) + midOct * 0.28 + fine * (0.17 + rough * 0.35);
      gEnv = 0.14 + 0.86 * midBell;
      styleMult = 1.0;
    }

    float gStrength = (u_grainParams.x / 100.0) * 0.22 * styleMult;
    float gChroma = clamp(u_grainColor / 100.0, 0.0, 1.0);
    if (gChroma > 0.001) {
      vec2 cCoord = pxCoord / max(1.0, gSize * 1.15);
      vec3 rgbCloud = vec3(
        (valueNoise(cCoord + vec2(11.3, 5.7)) - 0.5) * 2.4,
        (valueNoise(cCoord + vec2(47.9, 23.1)) - 0.5) * 2.4,
        (valueNoise(cCoord + vec2(83.5, 61.9)) - 0.5) * 2.4
      );
      vec3 grainRgb = vec3(gNoise) * (1.0 - gChroma * 0.55) + rgbCloud * (gChroma * 0.78);
      col = clamp(col + grainRgb * (gEnv * gStrength), 0.0, 1.0);
    } else {
      col = clamp(col + vec3(gNoise * gEnv * gStrength), 0.0, 1.0);
    }
  }

  // Point Color Visualize Range overlay (desaturate non-matching pixels cleanly)
  if (pcVisWeight >= 0.0) {
    float vl = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(vl * 0.45), col, clamp(pcVisWeight, 0.0, 1.0));
  }

  // Histogram Clipping Warnings (J key): Shadow = Electric Blue, Highlight = Vivid Red
  if (u_clipShadow == 1 && min(col.r, min(col.g, col.b)) <= 0.002) {
    col = vec3(0.10, 0.45, 1.0);
  } else if (u_clipHighlight == 1 && max(col.r, max(col.g, col.b)) >= 0.996) {
    col = vec3(1.0, 0.14, 0.14);
  }

  // Phase 144: Only apply display color space & output dithering on the final screen pass
  // (keep intermediate RGBA16F optical FBO strictly unquantized sRGB float16!)
  if (u_isFinalPass == 1) {
    if (u_displayColorSpace == 1) {
      vec3 cClamped = clamp(col, 0.0, 1.0);
      vec3 lin = mix(cClamped / 12.92, pow((cClamped + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), cClamped));
      const mat3 M_SRGB_TO_P3 = mat3(
        0.822462, 0.033194, 0.017083,
        0.177538, 0.966806, 0.072397,
        0.000000, 0.000000, 0.910520
      );
      vec3 p3Lin = clamp(M_SRGB_TO_P3 * lin, 0.0, 1.0);
      col = mix(p3Lin * 12.92, 1.055 * pow(p3Lin, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), p3Lin));
    }
    float ign1 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float ign2 = fract(52.9829189 * fract(dot(gl_FragCoord.xy + vec2(17.0, 31.0), vec2(0.06711056, 0.00583715))));
    float tpdf = (ign1 + ign2 - 1.0) * (0.5 * u_ditherStep);
    vec3 dMask = step(vec3(0.002), col) * step(col, vec3(0.998));
    outColor = vec4(clamp(col + tpdf * dMask, 0.0, 1.0), 1.0);
  } else {
    outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
}
`;

// Post-processing shaders for 60fps Multi-Pass Optical Film Lab (Glow, Halation & Lens Flare)
const HI_EXTRACT_FRAG_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform float u_threshold;
uniform float u_softness;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec3 c = texture(u_src, v_uv).rgb;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float m = smoothstep(max(0.0, u_threshold - u_softness), min(1.0, u_threshold + u_softness), luma);
  outColor = vec4(c * m, m);
}
`;

const BLUR_FRAG_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform vec2 u_dir;
in vec2 v_uv;
out vec4 outColor;
void main() {
  vec4 sum = texture(u_src, v_uv) * 0.227027;
  sum += texture(u_src, v_uv + u_dir * 1.384615) * 0.316216;
  sum += texture(u_src, v_uv - u_dir * 1.384615) * 0.316216;
  sum += texture(u_src, v_uv + u_dir * 3.230769) * 0.070270;
  sum += texture(u_src, v_uv - u_dir * 3.230769) * 0.070270;
  outColor = sum;
}
`;

const OPTICAL_COMP_FRAG_SRC = `#version 300 es
precision highp float;
uniform sampler2D u_mainTex;
uniform sampler2D u_glowTex;
uniform sampler2D u_halTex;
uniform float u_glowAmount;
uniform int u_glowStyle;      // 0=bloom, 1=diffusion, 2=gentle_aura, 3=cinematic_glow, 4=directional
uniform vec3 u_glowTint;
uniform float u_halAmount;
uniform float u_halHue;
uniform int u_flareStyle;   // 0=sunburst, 1=anamorphic, 2=backlight
uniform float u_flareAmount;
uniform float u_flareSize;
uniform float u_flareAngle;
uniform float u_flareWarmth;
uniform vec2 u_flarePos;    // top-left normalized [0..1]
uniform vec2 u_canvasSize;
uniform int u_compare;
uniform float u_split;
uniform vec4 u_sharpParams;     // amount(0..100), radius(0.5..3.0), threshold(0..100), haloSuppress(0..100)
uniform vec3 u_presenceParams;  // texture(-100..100), structure(-100..100), clarity(-100..100)
uniform vec3 u_denoiseParams;   // luminanceNR(0..100), luminanceDetail(0..100), colorNR(0..100)
uniform int u_displayColorSpace; // Phase 144: 0=sRGB, 1=Display P3
uniform float u_ditherStep;      // Phase 144: 1/255 (8-bit) or 1/1023 (10-bit/16F)
in vec2 v_uv;
out vec4 outColor;

float sampleLuma(vec2 uv) {
  vec3 c = texture(u_mainTex, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float ringAvgLuma(vec2 uv, vec2 stepUv) {
  float s = 0.0;
  s += sampleLuma(uv + vec2( stepUv.x,  0.0)) * 0.16;
  s += sampleLuma(uv + vec2(-stepUv.x,  0.0)) * 0.16;
  s += sampleLuma(uv + vec2( 0.0,  stepUv.y)) * 0.16;
  s += sampleLuma(uv + vec2( 0.0, -stepUv.y)) * 0.16;
  s += sampleLuma(uv + vec2( stepUv.x,  stepUv.y) * 0.707) * 0.09;
  s += sampleLuma(uv + vec2(-stepUv.x,  stepUv.y) * 0.707) * 0.09;
  s += sampleLuma(uv + vec2( stepUv.x, -stepUv.y) * 0.707) * 0.09;
  s += sampleLuma(uv + vec2(-stepUv.x, -stepUv.y) * 0.707) * 0.09;
  return s;
}

void main() {
  vec3 col = texture(u_mainTex, v_uv).rgb;
  // v_uv.y=1 is top of screen in FBO coords; convert to top-left [0..1]
  vec2 uvTop = vec2(v_uv.x, 1.0 - v_uv.y);
  if (u_compare == 2 || (u_compare == 1 && uvTop.x < u_split)) {
    outColor = vec4(col, 1.0);
    return;
  }

  // 0a. Phase 113: Real-Time 60fps BT.709 YCbCr Detail Noise Reduction (1:1 parity with Python float32)
  vec2 texel = 1.0 / max(u_canvasSize, vec2(1.0));
  float resScale = clamp(max(u_canvasSize.x, u_canvasSize.y) / 2048.0, 0.65, 2.5);
  if (u_denoiseParams.x > 0.001 || u_denoiseParams.z > 0.001) {
    float yC = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float crC = col.r - yC;
    float cbC = col.b - yC;

    // Color NR (Cb/Cr only — wider 2-ring chroma bilateral, zero luminance sharpness loss)
    if (u_denoiseParams.z > 0.001) {
      float cStr = clamp(u_denoiseParams.z, 0.0, 100.0) / 100.0;
      float sigmaC = 0.05 + 0.22 * cStr;
      float inv2SigC2 = 1.0 / (2.0 * sigmaC * sigmaC);
      float rScaleC = min(resScale, 1.5);
      vec2 step1 = texel * ((1.5 + 1.4 * cStr) * rScaleC);
      vec2 step2 = texel * ((3.1 + 2.4 * cStr) * rScaleC);
      float sumCr = crC;
      float sumCb = cbC;
      float sumW = 1.0;

      vec2 dirs[8];
      dirs[0] = vec2( 1.0,  0.0);
      dirs[1] = vec2(-1.0,  0.0);
      dirs[2] = vec2( 0.0,  1.0);
      dirs[3] = vec2( 0.0, -1.0);
      dirs[4] = vec2( 0.7071,  0.7071);
      dirs[5] = vec2(-0.7071,  0.7071);
      dirs[6] = vec2( 0.7071, -0.7071);
      dirs[7] = vec2(-0.7071, -0.7071);

      for (int i = 0; i < 8; i++) {
        vec3 s1 = texture(u_mainTex, clamp(v_uv + dirs[i] * step1, vec2(0.0), vec2(1.0))).rgb;
        float y1 = dot(s1, vec3(0.2126, 0.7152, 0.0722));
        float cr1 = s1.r - y1;
        float cb1 = s1.b - y1;
        float d1 = (cr1 - crC) * (cr1 - crC) + (cb1 - cbC) * (cb1 - cbC);
        float w1 = exp(-d1 * inv2SigC2) * 0.78;
        sumCr += cr1 * w1;
        sumCb += cb1 * w1;
        sumW += w1;

        vec3 s2 = texture(u_mainTex, clamp(v_uv + dirs[i] * step2, vec2(0.0), vec2(1.0))).rgb;
        float y2 = dot(s2, vec3(0.2126, 0.7152, 0.0722));
        float cr2 = s2.r - y2;
        float cb2 = s2.b - y2;
        float d2 = (cr2 - crC) * (cr2 - crC) + (cb2 - cbC) * (cb2 - cbC);
        float w2 = exp(-d2 * inv2SigC2) * 0.48;
        sumCr += cr2 * w2;
        sumCb += cb2 * w2;
        sumW += w2;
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
      float rScaleY = min(resScale, 1.6);
      vec2 step1 = texel * ((1.1 + 1.0 * lStr) * rScaleY);
      vec2 step2 = texel * ((2.2 + 1.8 * lStr) * rScaleY);
      float sumY = yC;
      float sumWY = 1.0;

      vec2 dirs[8];
      dirs[0] = vec2( 1.0,  0.0);
      dirs[1] = vec2(-1.0,  0.0);
      dirs[2] = vec2( 0.0,  1.0);
      dirs[3] = vec2( 0.0, -1.0);
      dirs[4] = vec2( 0.7071,  0.7071);
      dirs[5] = vec2(-0.7071,  0.7071);
      dirs[6] = vec2( 0.7071, -0.7071);
      dirs[7] = vec2(-0.7071, -0.7071);

      float yL = 0.0;
      float yR = 0.0;
      float yU = 0.0;
      float yD = 0.0;
      for (int i = 0; i < 8; i++) {
        float y1 = sampleLuma(v_uv + dirs[i] * step1);
        if (i == 0) yR = y1;
        else if (i == 1) yL = y1;
        else if (i == 2) yU = y1;
        else if (i == 3) yD = y1;
        float dy1 = y1 - yC;
        float w1 = exp(-(dy1 * dy1) * inv2SigY2) * 0.80;
        sumY += y1 * w1;
        sumWY += w1;

        float y2 = sampleLuma(v_uv + dirs[i] * step2);
        float dy2 = y2 - yC;
        float w2 = exp(-(dy2 * dy2) * inv2SigY2) * 0.45;
        sumY += y2 * w2;
        sumWY += w2;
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

  // 0. Phase 34: Real-Time 60fps Capture One Pro Presence (Texture / Structure / Clarity)
  //    & Luminance-Only Halo-Suppressed Sharpening
  float y0 = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float deltaY = 0.0;

  if (abs(u_presenceParams.x) > 0.001 || abs(u_presenceParams.y) > 0.001 || abs(u_presenceParams.z) > 0.001) {
    float midEnv = 0.20 + 0.80 * clamp(4.0 * y0 * (1.0 - y0), 0.0, 1.0);
    if (abs(u_presenceParams.z) > 0.001) {
      float blurC = (ringAvgLuma(v_uv, texel * (6.0 * resScale)) + ringAvgLuma(v_uv, texel * (13.0 * resScale))) * 0.5;
      deltaY += (y0 - blurC) * (u_presenceParams.z / 100.0) * 0.52 * midEnv;
    }
    if (abs(u_presenceParams.y) > 0.001) {
      float blurS = ringAvgLuma(v_uv, texel * (3.6 * resScale));
      float diffS = y0 - blurS;
      float tS = clamp(diffS / 0.14, -4.0, 4.0);
      float e2s = exp(2.0 * tS);
      diffS = ((e2s - 1.0) / (e2s + 1.0)) * 0.14;
      deltaY += diffS * (u_presenceParams.y / 100.0) * 0.62 * (0.35 + 0.65 * midEnv);
    }
    if (abs(u_presenceParams.x) > 0.001) {
      float blurT = ringAvgLuma(v_uv, texel * (1.8 * resScale));
      deltaY += (y0 - blurT) * (u_presenceParams.x / 100.0) * 0.45 * (0.30 + 0.70 * midEnv);
    }
  }

  if (u_sharpParams.x > 0.001) {
    float amt = clamp(u_sharpParams.x, 0.0, 100.0) / 100.0;
    float sigma = clamp(u_sharpParams.y, 0.5, 3.0) * resScale;
    float blurY = y0 * 0.22 + ringAvgLuma(v_uv, texel * (sigma * 1.35)) * 0.78;
    float diff = y0 - blurY;
    float thrNorm = clamp(u_sharpParams.z, 0.0, 100.0) / 100.0;
    float edgeW = 1.0;
    if (thrNorm > 0.0001) {
      float thr = thrNorm * 0.055;
      edgeW = smoothstep(thr * 0.35, thr * 1.45, abs(diff));
    }
    float haloNorm = clamp(u_sharpParams.w, 0.0, 100.0) / 100.0;
    float rawDelta = diff * (amt * 1.55) * edgeW;
    float maxDelta = mix(0.28, 0.068, haloNorm);
    float tH = clamp(rawDelta / maxDelta, -4.0, 4.0);
    float e2h = exp(2.0 * tH);
    float sharpDelta = ((e2h - 1.0) / (e2h + 1.0)) * maxDelta;
    float toneEnv = smoothstep(0.008, 0.04, y0) * (1.0 - 0.55 * smoothstep(0.92, 0.995, y0));
    deltaY += sharpDelta * toneEnv;
  }

  if (abs(deltaY) > 0.00001) {
    col = clamp(col + vec3(deltaY), 0.0, 1.0);
  }

  // 1. Creative Glow (Lightroom 2027: Bloom / Diffusion / Gentle Aura / Cinematic / Directional)
  if (u_glowAmount > 0.001) {
    float gScale = (u_glowStyle == 4) ? 2.85 : 2.25;
    vec3 glowRaw = max(texture(u_glowTex, v_uv).rgb * (u_glowAmount / 100.0) * gScale * u_glowTint, vec3(0.0));
    vec3 glow = clamp(vec3(1.0) - exp(-glowRaw), 0.0, 1.0);
    if (u_glowStyle == 1) {
      // Diffusion (Black Pro-Mist): lush screen bloom + rich shadow veil protecting pure black
      col = clamp(vec3(1.0) - (vec3(1.0) - col) * (vec3(1.0) - glow), 0.0, 1.0);
      float gl = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float veil = (u_glowAmount / 100.0) * 0.11 * smoothstep(0.01, 0.16, gl);
      col = clamp(col + veil * u_glowTint, 0.0, 1.0);
    } else if (u_glowStyle == 2) {
      // Gentle Aura (Orton dreamy halo preserving micro-contrast)
      vec3 screened = vec3(1.0) - (vec3(1.0) - col) * (vec3(1.0) - glow * 0.94);
      col = clamp(mix(col, screened, 0.88), 0.0, 1.0);
    } else if (u_glowStyle == 3) {
      // Cinematic Glow: luminous screen + cinema midtone contrast punch
      vec3 screened = vec3(1.0) - (vec3(1.0) - col) * (vec3(1.0) - glow);
      float cMix = (u_glowAmount / 100.0) * 0.22;
      vec3 punch = clamp((screened - 0.45) * (1.0 + cMix * 0.75) + 0.45, 0.0, 1.0);
      col = clamp(mix(screened, punch, cMix), 0.0, 1.0);
    } else {
      // Bloom & Directional Streak
      col = clamp(vec3(1.0) - (vec3(1.0) - col) * (vec3(1.0) - glow), 0.0, 1.0);
    }
  }

  // 2. CineStill 35mm Halation (Red-Orange Edge Halo)
  if (u_halAmount > 0.001) {
    float hMask = texture(u_halTex, v_uv).a;
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float coreAtt = 1.0 - 0.65 * smoothstep(0.92, 0.995, luma);
    float hs = u_halHue / 30.0;
    vec3 tint = vec3(
      1.0,
      clamp(0.24 + hs * 0.18, 0.04, 0.58),
      clamp(0.05 - hs * 0.03, 0.01, 0.18)
    );
    vec3 halRaw = max(tint * (hMask * coreAtt * (u_halAmount / 100.0) * 2.25), vec3(0.0));
    vec3 hal = clamp(vec3(1.0) - exp(-halRaw), 0.0, 1.0);
    col = clamp(vec3(1.0) - (vec3(1.0) - col) * (vec3(1.0) - hal), 0.0, 1.0);
  }

  // 3. Optical Lens Flare (Warm Sunburst / Anamorphic Streak / Studio Backlight)
  if (u_flareAmount > 0.001) {
    float aspect = u_canvasSize.x / max(1.0, u_canvasSize.y);
    vec2 d = vec2((uvTop.x - u_flarePos.x) * aspect, uvTop.y - u_flarePos.y);
    float dist = length(d);
    float ang = atan(d.y, d.x);
    float fSize = 0.25 + (u_flareSize / 100.0) * 0.95;
    float fAmt = (u_flareAmount / 100.0) * 1.45;
    float warm = u_flareWarmth / 100.0;
    vec3 baseTint = vec3(
      clamp(1.0 + warm * 0.15, 0.72, 1.15),
      clamp(0.86 + warm * 0.02, 0.70, 0.98),
      clamp(0.68 - warm * 0.35, 0.28, 1.05)
    );
    vec3 flareRgb = vec3(0.0);
    float rotRad = radians(u_flareAngle);

    if (u_flareStyle == 1) {
      // Anamorphic Streak
      float ca = cos(rotRad);
      float sa = sin(rotRad);
      vec2 r = vec2(d.x * ca + d.y * sa, -d.x * sa + d.y * ca);
      float core = exp(-dist * (5.2 / fSize));
      float streak = exp(-abs(r.y) * (34.0 / fSize)) * exp(-abs(r.x) * (1.6 / fSize));
      vec3 anamTint = vec3(
        clamp(0.75 + warm * 0.35, 0.35, 1.1),
        clamp(0.88 + warm * 0.05, 0.65, 1.0),
        clamp(1.0 - warm * 0.35, 0.45, 1.15)
      );
      flareRgb += core * baseTint + streak * 0.85 * anamTint;
    } else if (u_flareStyle == 2) {
      // Studio Backlight
      float wash = exp(-dist * (1.65 / fSize));
      float core = exp(-dist * (4.0 / fSize)) * 0.55;
      flareRgb += (wash * 0.68 + core) * baseTint;
    } else {
      // Warm Sunburst + 3 optical-axis chromatic ghosts
      float core = exp(-dist * (4.5 / fSize));
      float halo = exp(-dist * (1.8 / fSize)) * 0.42;
      float rays = (
        pow(max(0.0, cos((ang - rotRad) * 6.0)), 6.0) * 0.55 +
        pow(max(0.0, cos((ang - rotRad) * 10.0 + 0.6)), 8.0) * 0.35
      ) * exp(-dist * (2.6 / fSize));
      flareRgb += (core + halo + rays) * baseTint;

      float gPos[3] = float[3](-0.35, -0.75, -1.15);
      float gRad[3] = float[3](0.07 * fSize, 0.11 * fSize, 0.05 * fSize);
      vec3 gCol[3] = vec3[3](
        vec3(1.0, 0.72, 0.42),
        vec3(0.65, 0.92, 0.82),
        vec3(0.85, 0.62, 1.0)
      );
      for (int i = 0; i < 3; i++) {
        vec2 gp = vec2(0.5) + (u_flarePos - vec2(0.5)) * gPos[i];
        float gd = length(vec2((uvTop.x - gp.x) * aspect, uvTop.y - gp.y));
        float ring = exp(-pow(gd - gRad[i] * 0.65, 2.0) / max(0.00001, pow(gRad[i] * 0.38, 2.0))) * 0.38;
        flareRgb += ring * gCol[i];
      }
    }

    vec3 fl = clamp(vec3(1.0) - exp(-max(flareRgb * fAmt, vec3(0.0))), 0.0, 1.0);
    col = clamp(vec3(1.0) - (vec3(1.0) - col) * (vec3(1.0) - fl), 0.0, 1.0);
  }

  // Phase 144: Display P3 transform + bit-depth-aware 1-LSB IGN TPDF Dithering
  if (u_displayColorSpace == 1) {
    vec3 cClamped = clamp(col, 0.0, 1.0);
    vec3 lin = mix(cClamped / 12.92, pow((cClamped + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), cClamped));
    const mat3 M_SRGB_TO_P3 = mat3(
      0.822462, 0.033194, 0.017083,
      0.177538, 0.966806, 0.072397,
      0.000000, 0.000000, 0.910520
    );
    vec3 p3Lin = clamp(M_SRGB_TO_P3 * lin, 0.0, 1.0);
    col = mix(p3Lin * 12.92, 1.055 * pow(p3Lin, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), p3Lin));
  }
  float ign1 = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float ign2 = fract(52.9829189 * fract(dot(gl_FragCoord.xy + vec2(17.0, 31.0), vec2(0.06711056, 0.00583715))));
  float tpdf = (ign1 + ign2 - 1.0) * (0.5 * u_ditherStep);
  vec3 dMask = step(vec3(0.002), col) * step(col, vec3(0.998));
  outColor = vec4(clamp(col + tpdf * dMask, 0.0, 1.0), 1.0);
}
`;

/** Fritsch-Carlson Monotone Cubic Spline evaluator (shared with ToneCurveEditor). */
export function buildMonotoneSplineEvaluator(points: [number, number][]): (x: number) => number {
  const pts = [...(points ?? [[0, 0], [1, 1]])].sort((a, b) => a[0] - b[0]);
  const n = pts.length;
  if (n < 2) return (x) => x;
  if (n === 2) {
    const [x0, y0] = pts[0];
    const [x1, y1] = pts[1];
    return (x) => {
      if (x <= x0) return y0;
      if (x >= x1) return y1;
      const t = x1 > x0 ? (x - x0) / (x1 - x0) : 0;
      return Math.max(0, Math.min(1, y0 + (y1 - y0) * t));
    };
  }

  const dx: number[] = [];
  const sec: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const d = Math.max(1e-6, pts[i + 1][0] - pts[i][0]);
    dx.push(d);
    sec.push((pts[i + 1][1] - pts[i][1]) / d);
  }

  const m: number[] = new Array(n).fill(0);
  m[0] = sec[0];
  m[n - 1] = sec[n - 2];
  for (let i = 1; i < n - 1; i++) {
    m[i] = sec[i - 1] * sec[i] <= 0 ? 0 : 0.5 * (sec[i - 1] + sec[i]);
  }

  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(sec[i]) < 1e-6) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i] / sec[i];
      const b = m[i + 1] / sec[i];
      const s = a * a + b * b;
      if (s > 9) {
        const tau = 3 / Math.sqrt(s);
        m[i] = tau * a * sec[i];
        m[i + 1] = tau * b * sec[i];
      }
    }
  }

  return (x: number) => {
    if (x <= pts[0][0]) return Math.max(0, Math.min(1, pts[0][1]));
    if (x >= pts[n - 1][0]) return Math.max(0, Math.min(1, pts[n - 1][1]));
    let seg = 0;
    for (let i = 0; i < n - 1; i++) {
      if (x >= pts[i][0] && x <= pts[i + 1][0]) {
        seg = i;
        break;
      }
    }
    const h = dx[seg];
    const t = (x - pts[seg][0]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const val =
      (2 * t3 - 3 * t2 + 1) * pts[seg][1] +
      (t3 - 2 * t2 + t) * h * m[seg] +
      (-2 * t3 + 3 * t2) * pts[seg + 1][1] +
      (t3 - t2) * h * m[seg + 1];
    return Math.max(0, Math.min(1, val));
  };
}

function hslToArray(ch: HSLChannels): Float32Array {
  return new Float32Array([
    ch.red,
    ch.orange,
    ch.yellow,
    ch.green,
    ch.aqua,
    ch.blue,
    ch.purple,
    ch.magenta,
  ]);
}

export class WebGLDevelopEngine {
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private extractProg: WebGLProgram;
  private blurProg: WebGLProgram;
  private opticalProg: WebGLProgram;
  private texture: WebGLTexture;
  private origTexture: WebGLTexture;
  private curveTex: WebGLTexture;
  private profileTex: WebGLTexture;
  private beforeMatchTex: WebGLTexture;
  private maskTex0: WebGLTexture;
  private maskTex1: WebGLTexture;
  private lut3dTex: WebGLTexture;
  private profileLut3dTex: WebGLTexture;
  private tileTex: WebGLTexture;
  private tileFbo: WebGLFramebuffer;
  private tileFboTex: WebGLTexture;
  private tileW = 0;
  private tileH = 0;
  private tileFboW = 0;
  private tileFboH = 0;
  private tileSrcRect: [number, number, number, number] = [0, 0, 1, 1];
  private hasTile = false;
  private tileImageData: ImageData | null = null;
  // Phase 127: GPU Texture LRU Pool (max 16 chunks = ~32MB VRAM; older chunks hit 2ms Disk Cache)
  // Kept compact so Windows D3D11 Skia UI compositor never experiences VRAM pressure!
  private chunkPool: Map<
    string,
    {
      tex: WebGLTexture;
      width: number;
      height: number;
      srcRect: [number, number, number, number];
      source: "disk" | "aahd" | "dht" | "local";
    }
  > = new Map();
  private readonly maxChunkPoolSize = 16;
  private photoIso = 200;
  private hasLut3d = false;
  private hasProfileLut3d = false;
  private profileLut3dSize = 17;
  private lut3dSize = 2;
  private lutDomainMin: [number, number, number] = [0, 0, 0];
  private lutDomainMax: [number, number, number] = [1, 1, 1];
  private vao: WebGLVertexArrayObject;
  private postVao: WebGLVertexArrayObject;
  private fboMain: WebGLFramebuffer;
  private fboMainTex: WebGLTexture;
  private fboBloomA: WebGLFramebuffer;
  private fboBloomATex: WebGLTexture;
  private fboBloomB: WebGLFramebuffer;
  private fboBloomBTex: WebGLTexture;
  private fboHalA: WebGLFramebuffer;
  private fboHalATex: WebGLTexture;
  private fboWidth = 0;
  private fboHeight = 0;
  private maskAdjABuf = new Float32Array(32);
  private maskAdjBBuf = new Float32Array(32);
  private maskAdjCBuf = new Float32Array(32);
  private maskAdjDBuf = new Float32Array(32);
  private maskRangeABuf = new Float32Array(32);
  private maskRangeBBuf = new Float32Array(32);
  private maskWbMatBuf = new Float32Array(8 * 9);
  private pcSrcBuf = new Float32Array(16);
  private pcShiftBuf = new Float32Array(16);
  private pcVisIdx = -1;
  private clipShadow = false;
  private clipHighlight = false;
  private lensProfK1 = 0;
  private lensProfK2 = 0;
  private lensProfV1 = 0;
  private lensProfV2 = 0;
  private maskOverlayIdx = -1;
  private maskOverlayMode: "red" | "bw" = "red";
  private curveBuffer = new Uint16Array(1024 * 4);
  private profileLutBuffer = new Uint16Array(256 * 4);
  private beforeMatchLutBuffer = new Uint16Array(256 * 4);
  private supportsFloatFbo = false;
  private displayColorSpace: "srgb" | "display-p3" = "srgb";
  private displayBitDepth: 8 | 10 = 8;
  private requestedDisplaySpace: "auto" | "srgb" | "display-p3" = "auto";
  private requestedBitDepth: "auto" | "10bit" | "8bit" = "auto";
  private monitorP3 = false;
  private supports10BitBuffer = false;
  private profileMat = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  private profileGamma = 1.0;
  private profileContrast = 1.0;
  private profileSCurve = 0.0;
  private profileSat = 1.0;
  private profileOffset = 0.0;
  private profileScale = 1.0;
  private hasProfileLut = false;
  private hasBeforeMatchLut = false;
  private autoRawCaptureSharpening = true;

  setAutoRawCaptureSharpening(enabled: boolean): void {
    this.autoRawCaptureSharpening = enabled;
  }
  private hasAiTexture = false;
  public is16Bit = false;
  public isLinear = false;
  private origIsLinear = false;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("WebGL2 not supported");
    this.gl = gl;

    const vs = this.compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = this.compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) ?? "WebGL link error");
    }
    this.program = prog;
    this.extractProg = this.linkProgram(vs, HI_EXTRACT_FRAG_SRC);
    this.blurProg = this.linkProgram(vs, BLUR_FRAG_SRC);
    this.opticalProg = this.linkProgram(vs, OPTICAL_COMP_FRAG_SRC);

    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    const quad = new Float32Array([
      -1, -1, 0, 1,
      1, -1, 1, 1,
      -1, 1, 0, 0,
      1, 1, 1, 0,
    ]);
    const buf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);

    const posLoc = gl.getAttribLocation(prog, "a_pos");
    const uvLoc = gl.getAttribLocation(prog, "a_uv");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(uvLoc);
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);
    this.vao = vao;

    // Upright FBO post-processing quad: (-1,-1)->(0,0), (1,1)->(1,1)
    const pVao = gl.createVertexArray()!;
    gl.bindVertexArray(pVao);
    const pQuad = new Float32Array([
      -1, -1, 0, 0,
      1, -1, 1, 0,
      -1, 1, 0, 1,
      1, 1, 1, 1,
    ]);
    const pBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, pBuf);
    gl.bufferData(gl.ARRAY_BUFFER, pQuad, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    this.postVao = pVao;

    // Phase 144: Probe 16-bit float render target support for Optical FBOs (zero 8-bit Glow/Halation clipping)
    const hasExtFloat = Boolean(
      gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float")
    );
    const probeFbo = (useF16: boolean): boolean => {
      if (!useF16) return false;
      const f = gl.createFramebuffer()!;
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 2, 2, 0, gl.RGBA, gl.HALF_FLOAT, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(f);
      gl.deleteTexture(t);
      return ok;
    };
    this.supportsFloatFbo = probeFbo(hasExtFloat);
    this.monitorP3 =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(color-gamut: p3)").matches;
    this.supports10BitBuffer = typeof (gl as unknown as { drawingBufferStorage?: unknown }).drawingBufferStorage === "function";

    const fboIntFmt = this.supportsFloatFbo ? gl.RGBA16F : gl.RGBA;
    const fboPxType = this.supportsFloatFbo ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    const mkFbo = (): [WebGLFramebuffer, WebGLTexture] => {
      const fbo = gl.createFramebuffer()!;
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, fboIntFmt, 2, 2, 0, gl.RGBA, fboPxType, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return [fbo, tex];
    };
    [this.fboMain, this.fboMainTex] = mkFbo();
    [this.fboBloomA, this.fboBloomATex] = mkFbo();
    [this.fboBloomB, this.fboBloomBTex] = mkFbo();
    [this.fboHalA, this.fboHalATex] = mkFbo();

    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.texture = tex;

    const ctex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, ctex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.curveTex = ctex;

    const ptex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, ptex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const hOne = float32ToFloat16(1.0);
    for (let i = 0; i < 256; i++) {
      const hv = float32ToFloat16(i / 255);
      this.profileLutBuffer[i * 4 + 0] = hv;
      this.profileLutBuffer[i * 4 + 1] = hv;
      this.profileLutBuffer[i * 4 + 2] = hv;
      this.profileLutBuffer[i * 4 + 3] = hOne;
      this.beforeMatchLutBuffer[i * 4 + 0] = hv;
      this.beforeMatchLutBuffer[i * 4 + 1] = hv;
      this.beforeMatchLutBuffer[i * 4 + 2] = hv;
      this.beforeMatchLutBuffer[i * 4 + 3] = hOne;
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 256, 1, 0, gl.RGBA, gl.HALF_FLOAT, this.profileLutBuffer);
    this.profileTex = ptex;

    const otex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, otex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    this.origTexture = otex;

    const bmtex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, bmtex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 256, 1, 0, gl.RGBA, gl.HALF_FLOAT, this.beforeMatchLutBuffer);
    this.beforeMatchTex = bmtex;

    const emptyMask = new Uint8Array([0, 0, 0, 0]);
    const mkMaskTex = () => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, emptyMask);
      return t;
    };
    this.maskTex0 = mkMaskTex();
    this.maskTex1 = mkMaskTex();

    // Hardware 3D LUT texture (TEXTURE7) initialized to 2x2x2 identity cube
    const l3tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, l3tex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const idCube = new Uint8Array([
      0, 0, 0, 255,   255, 0, 0, 255,
      0, 255, 0, 255, 255, 255, 0, 255,
      0, 0, 255, 255, 255, 0, 255, 255,
      0, 255, 255, 255, 255, 255, 255, 255,
    ]);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, 2, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, idCube);
    this.lut3dTex = l3tex;

    // Phase 119: Dedicated 3D Profile LUT texture (TEXTURE8) for .dcp / .icc / .icm profiles
    const p3tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, p3tex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, 2, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, idCube);
    this.profileLut3dTex = p3tex;

    // Phase 126: Dedicated 1:1 Native Viewport Tile texture (TEXTURE9) + offscreen FBO
    const tTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    this.tileTex = tTex;

    const tfTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tfTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const tfbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, tfbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tfTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.tileFboTex = tfTex;
    this.tileFbo = tfbo;
  }

  /** Phase 126: Upload a native 1:1 RGB16F ROI tile onto TEXTURE9 without touching the main 2048px canvas. */
  uploadTileFloat16(
    data: Uint16Array,
    width: number,
    height: number,
    srcRect: [number, number, number, number]
  ): void {
    if (width <= 0 || height <= 0 || data.length !== width * height * 3) return;
    const gl = this.gl;
    while (gl.getError() !== gl.NO_ERROR) {}
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D, this.tileTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, width, height, 0, gl.RGB, gl.HALF_FLOAT, data);
    gl.activeTexture(gl.TEXTURE0);
    this.tileW = width;
    this.tileH = height;
    this.tileSrcRect = srcRect;
    this.hasTile = true;
  }

  clearTile(): void {
    this.hasTile = false;
    this.tileW = 0;
    this.tileH = 0;
    this.tileImageData = null;
    // Shrink tileFboTex back to 1x1 on TEXTURE10 when returning to Fit so zero FBO VRAM stays pinned
    if (this.tileFboW > 1 || this.tileFboH > 1) {
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE10);
      gl.bindTexture(gl.TEXTURE_2D, this.tileFboTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.activeTexture(gl.TEXTURE0);
      this.tileFboW = 1;
      this.tileFboH = 1;
    }
  }

  /** Phase 126 + 129: Render 1:1 native tile (or physical-pixel Fit pass from u_tex) into a 2D overlay canvas. */
  renderTileTo2DCanvas(
    targetCanvas: HTMLCanvasElement,
    viewRect: [number, number, number, number],
    outW?: number,
    outH?: number
  ): void {
    const w = outW && outW > 1 ? Math.round(outW) : this.tileW;
    const h = outH && outH > 1 ? Math.round(outH) : this.tileH;
    if (w <= 0 || h <= 0) return;
    const gl = this.gl;
    if (this.tileFboW !== w || this.tileFboH !== h) {
      // Bind tileFboTex on TEXTURE10 so we NEVER overwrite TEXTURE0..TEXTURE9 (prevents WebGL2 feedback loop!)
      gl.activeTexture(gl.TEXTURE10);
      gl.bindTexture(gl.TEXTURE_2D, this.tileFboTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      this.tileFboW = w;
      this.tileFboH = h;
    }
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    // Explicitly bind all texture units so tile pass is 100% self-contained even after optical FBO passes
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.hasAiTexture ? this.texture : this.origTexture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.profileTex);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.origTexture);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.beforeMatchTex);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex0);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex1);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_3D, this.lut3dTex);
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_3D, this.profileLut3dTex);
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D, this.tileTex);

    const u = (name: string) => gl.getUniformLocation(this.program, name);
    gl.uniform1i(u("u_tileTex"), 9);
    gl.uniform1i(u("u_tileMode"), 1);
    gl.uniform4f(u("u_tileViewRect"), viewRect[0], viewRect[1], viewRect[2], viewRect[3]);
    if (this.hasTile && this.tileW > 0 && this.tileH > 0) {
      gl.uniform4f(u("u_tileSrcRect"), this.tileSrcRect[0], this.tileSrcRect[1], this.tileSrcRect[2], this.tileSrcRect[3]);
    } else {
      // Sample base u_tex at exact physical-pixel resolution (zero CSS scale blur on Fit!)
      gl.uniform4f(u("u_tileSrcRect"), -2.0, -2.0, 0.0, 0.0);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.tileFbo);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    if (!this.tileImageData || this.tileImageData.width !== w || this.tileImageData.height !== h) {
      this.tileImageData = new ImageData(w, h);
    }
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.tileImageData.data);

    // Restore normal main canvas state
    gl.uniform1i(u("u_tileMode"), 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.activeTexture(gl.TEXTURE0);

    if (targetCanvas.width !== w || targetCanvas.height !== h) {
      targetCanvas.width = w;
      targetCanvas.height = h;
    }
    const ctx2d = targetCanvas.getContext("2d");
    if (ctx2d) {
      ctx2d.putImageData(this.tileImageData, 0, 0);
    }
  }

  /** Phase 127: Check whether a chunk key is already resident in the GPU Texture LRU Pool (0ms hit). */
  hasChunk(key: string): boolean {
    const entry = this.chunkPool.get(key);
    if (!entry) return false;
    // Refresh LRU recency
    this.chunkPool.delete(key);
    this.chunkPool.set(key, entry);
    return true;
  }

  setPhotoIso(iso: number | null | undefined): void {
    this.photoIso = iso && iso > 0 ? iso : 200;
  }

  getChunkSource(key: string): "disk" | "aahd" | "dht" | "local" | null {
    return this.chunkPool.get(key)?.source ?? null;
  }

  /** Phase 127: Upload a 512px/768px RGB16F chunk into the GPU Texture LRU Pool (max 16 textures). */
  uploadChunkFloat16(
    key: string,
    data: Uint16Array,
    width: number,
    height: number,
    srcRect: [number, number, number, number],
    source: "disk" | "aahd" | "dht" | "local" = "local"
  ): void {
    if (width <= 0 || height <= 0 || data.length !== width * height * 3) return;
    const gl = this.gl;
    let entry = this.chunkPool.get(key);
    if (entry) {
      this.chunkPool.delete(key);
    } else {
      const tex = gl.createTexture();
      if (!tex) return;
      entry = { tex, width, height, srcRect, source };
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D, entry.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB16F, width, height, 0, gl.RGB, gl.HALF_FLOAT, data);
    gl.activeTexture(gl.TEXTURE0);

    entry.width = width;
    entry.height = height;
    entry.srcRect = srcRect;
    entry.source = source;
    this.chunkPool.set(key, entry);

    while (this.chunkPool.size > this.maxChunkPoolSize) {
      const oldestKey = this.chunkPool.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.chunkPool.get(oldestKey);
      if (oldest) gl.deleteTexture(oldest.tex);
      this.chunkPool.delete(oldestKey);
    }
  }

  /** Phase 127: Release all cached GPU chunk textures (called when switching photos or force RAW re-decode). */
  clearChunks(): void {
    const gl = this.gl;
    for (const entry of this.chunkPool.values()) {
      gl.deleteTexture(entry.tex);
    }
    this.chunkPool.clear();
  }

  /**
   * Phase 127: Composite all currently-resident visible chunks into targetCanvas in a single GPU pass.
   * Missing chunks stay transparent so the sharp 2048px base canvas shows seamlessly underneath (zero flicker!).
   */
  renderChunksTo2DCanvas(
    targetCanvas: HTMLCanvasElement,
    viewRect: [number, number, number, number],
    outW: number,
    outH: number,
    visibleChunks: Array<{ key: string; screenRect: [number, number, number, number] }>
  ): number {
    const w = Math.max(2, Math.round(outW));
    const h = Math.max(2, Math.round(outH));
    const ready: Array<{
      tex: WebGLTexture;
      srcRect: [number, number, number, number];
      screenRect: [number, number, number, number];
    }> = [];
    for (const item of visibleChunks) {
      const entry = this.chunkPool.get(item.key);
      if (entry) {
        ready.push({ tex: entry.tex, srcRect: entry.srcRect, screenRect: item.screenRect });
      }
    }
    if (ready.length === 0) return 0;

    const gl = this.gl;
    if (this.tileFboW !== w || this.tileFboH !== h) {
      gl.activeTexture(gl.TEXTURE10);
      gl.bindTexture(gl.TEXTURE_2D, this.tileFboTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindTexture(gl.TEXTURE_2D, null);
      this.tileFboW = w;
      this.tileFboH = h;
    }

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.hasAiTexture ? this.texture : this.origTexture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.profileTex);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.origTexture);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.beforeMatchTex);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex0);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex1);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_3D, this.lut3dTex);
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_3D, this.profileLut3dTex);

    const u = (name: string) => gl.getUniformLocation(this.program, name);
    gl.uniform1i(u("u_tileTex"), 9);
    gl.uniform1i(u("u_tileMode"), 1);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.tileFbo);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const [vx, vy, vw, vh] = viewRect;
    const vx1 = vx + vw;
    const vy1 = vy + vh;

    let drawn = 0;
    for (const chunk of ready) {
      const [sx, sy, sw, sh] = chunk.screenRect;
      const ix0 = Math.max(vx, sx);
      const iy0 = Math.max(vy, sy);
      const ix1 = Math.min(vx1, sx + sw);
      const iy1 = Math.min(vy1, sy + sh);
      if (ix1 - ix0 <= 1e-5 || iy1 - iy0 <= 1e-5) continue;

      const px0 = Math.max(0, Math.floor(((ix0 - vx) / vw) * w));
      const py0 = Math.max(0, Math.floor(((iy0 - vy) / vh) * h));
      const px1 = Math.min(w, Math.ceil(((ix1 - vx) / vw) * w));
      const py1 = Math.min(h, Math.ceil(((iy1 - vy) / vh) * h));
      const pw = px1 - px0;
      const ph = py1 - py0;
      if (pw <= 0 || ph <= 0) continue;

      // Align sub-rect uniforms to the exact integer pixel boundaries of gl.viewport so chunks seam with 0px gap!
      const ux0 = vx + (px0 / w) * vw;
      const uy0 = vy + (py0 / h) * vh;
      const uw = (pw / w) * vw;
      const uh = (ph / h) * vh;

      gl.activeTexture(gl.TEXTURE9);
      gl.bindTexture(gl.TEXTURE_2D, chunk.tex);
      gl.uniform4f(u("u_tileViewRect"), ux0, uy0, uw, uh);
      gl.uniform4f(
        u("u_tileSrcRect"),
        chunk.srcRect[0],
        chunk.srcRect[1],
        chunk.srcRect[2],
        chunk.srcRect[3]
      );
      gl.viewport(px0, py0, pw, ph);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      drawn += 1;
    }

    if (drawn > 0) {
      if (!this.tileImageData || this.tileImageData.width !== w || this.tileImageData.height !== h) {
        this.tileImageData = new ImageData(w, h);
      }
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this.tileImageData.data);
    }

    gl.uniform1i(u("u_tileMode"), 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.activeTexture(gl.TEXTURE0);

    if (drawn > 0) {
      if (targetCanvas.width !== w || targetCanvas.height !== h) {
        targetCanvas.width = w;
        targetCanvas.height = h;
      }
      const ctx2d = targetCanvas.getContext("2d");
      if (ctx2d && this.tileImageData) {
        ctx2d.putImageData(this.tileImageData, 0, 0);
      }
    }
    return drawn;
  }

  uploadLut3D(
    size: number,
    rgbaBytes: Uint8Array | null,
    domainMin: [number, number, number] = [0, 0, 0],
    domainMax: [number, number, number] = [1, 1, 1]
  ): void {
    if (!rgbaBytes || size < 2) {
      this.hasLut3d = false;
      return;
    }
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_3D, this.lut3dTex);
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_3D, this.profileLut3dTex);
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D, this.tileTex);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, size, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgbaBytes);
    this.lut3dSize = size;
    this.lutDomainMin = domainMin;
    this.lutDomainMax = domainMax;
    this.hasLut3d = true;
  }

  private maskTexW = 0;
  private maskTexH = 0;

  uploadMaskPacks(
    pack0: Uint8Array,
    pack1: Uint8Array,
    width: number,
    height: number
  ): void {
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pack0);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pack1);
    this.maskTexW = width;
    this.maskTexH = height;
  }

  uploadMaskSubRect(
    packIndex: 0 | 1,
    x: number,
    y: number,
    w: number,
    h: number,
    subRgba: Uint8Array
  ): void {
    if (w <= 0 || h <= 0 || this.maskTexW <= 0 || this.maskTexH <= 0) return;
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(packIndex === 0 ? gl.TEXTURE5 : gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, packIndex === 0 ? this.maskTex0 : this.maskTex1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, subRgba);
  }

  setMaskOverlayIndex(idx: number): void {
    this.maskOverlayIdx = idx;
  }

  setMaskOverlayMode(mode: "red" | "bw"): void {
    this.maskOverlayMode = mode;
  }

  setClippingOverlay(shadow: boolean, highlight: boolean): void {
    this.clipShadow = shadow;
    this.clipHighlight = highlight;
  }

  setPointColorVisualizeIdx(idx: number): void {
    this.pcVisIdx = idx;
  }

  setLensProfileParams(k1: number, k2: number, v1: number, v2: number): void {
    this.lensProfK1 = k1;
    this.lensProfK2 = k2;
    this.lensProfV1 = v1;
    this.lensProfV2 = v2;
  }

  setBeforeCameraMatchLut(lut256: number[][] | null): void {
    if (lut256 && lut256.length === 256) {
      const hOne = float32ToFloat16(1.0);
      for (let i = 0; i < 256; i++) {
        this.beforeMatchLutBuffer[i * 4 + 0] = float32ToFloat16(Math.max(0, Math.min(1, lut256[i][0])));
        this.beforeMatchLutBuffer[i * 4 + 1] = float32ToFloat16(Math.max(0, Math.min(1, lut256[i][1])));
        this.beforeMatchLutBuffer[i * 4 + 2] = float32ToFloat16(Math.max(0, Math.min(1, lut256[i][2])));
        this.beforeMatchLutBuffer[i * 4 + 3] = hOne;
      }
      const gl = this.gl;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, this.beforeMatchTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 256, 1, 0, gl.RGBA, gl.HALF_FLOAT, this.beforeMatchLutBuffer);
      this.hasBeforeMatchLut = true;
    } else {
      this.hasBeforeMatchLut = false;
    }
  }

  setProfileParams(params: CameraProfileParams | null): void {
    if (!params) {
      this.profileMat.set([1, 0, 0, 0, 1, 0, 0, 0, 1]);
      this.profileGamma = 1.0;
      this.profileContrast = 1.0;
      this.profileSCurve = 0.0;
      this.profileSat = 1.0;
      this.profileOffset = 0.0;
      this.profileScale = 1.0;
      this.hasProfileLut = false;
      this.hasProfileLut3d = false;
      return;
    }
    const m = params.matrix;
    // Column-major order for GLSL mat3 so (u_profileMat * v) == (v @ m.T)
    this.profileMat.set([
      m[0][0], m[1][0], m[2][0],
      m[0][1], m[1][1], m[2][1],
      m[0][2], m[1][2], m[2][2],
    ]);
    this.profileGamma = params.gamma ?? 1.0;
    this.profileContrast = params.contrast ?? 1.0;
    this.profileSCurve = params.sCurve ?? 0.0;
    this.profileSat = params.saturation ?? 1.0;
    this.profileOffset = params.offset ?? 0.0;
    this.profileScale = params.scale ?? 1.0;

    if (params.lut256 && params.lut256.length === 256) {
      const hOne = float32ToFloat16(1.0);
      for (let i = 0; i < 256; i++) {
        this.profileLutBuffer[i * 4 + 0] = float32ToFloat16(Math.max(0, Math.min(1, params.lut256[i][0])));
        this.profileLutBuffer[i * 4 + 1] = float32ToFloat16(Math.max(0, Math.min(1, params.lut256[i][1])));
        this.profileLutBuffer[i * 4 + 2] = float32ToFloat16(Math.max(0, Math.min(1, params.lut256[i][2])));
        this.profileLutBuffer[i * 4 + 3] = hOne;
      }
      const gl = this.gl;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.profileTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 256, 1, 0, gl.RGBA, gl.HALF_FLOAT, this.profileLutBuffer);
      this.hasProfileLut = true;
    } else {
      this.hasProfileLut = false;
    }

    // Phase 119: Upload baked 17x17x17 3D Profile LUT (.dcp HueSatMap/LookTable/ToneCurve or .icc/.icm)
    const n3 = params.lut3dSize ?? 17;
    if (params.lut3d && params.lut3d.length === n3 * n3 * n3 * 3) {
      const count = n3 * n3 * n3;
      const rgba = new Uint8Array(count * 4);
      const src = params.lut3d;
      for (let i = 0; i < count; i++) {
        rgba[i * 4 + 0] = Math.round(Math.max(0, Math.min(1, src[i * 3 + 0])) * 255);
        rgba[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, src[i * 3 + 1])) * 255);
        rgba[i * 4 + 2] = Math.round(Math.max(0, Math.min(1, src[i * 3 + 2])) * 255);
        rgba[i * 4 + 3] = 255;
      }
      const gl = this.gl;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.activeTexture(gl.TEXTURE8);
      gl.bindTexture(gl.TEXTURE_3D, this.profileLut3dTex);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, n3, n3, n3, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      this.profileLut3dSize = n3;
      this.hasProfileLut3d = true;
    } else {
      this.hasProfileLut3d = false;
    }
  }

  private linkProgram(vs: WebGLShader, fragSrc: string): WebGLProgram {
    const gl = this.gl;
    const fs = this.compile(gl.FRAGMENT_SHADER, fragSrc);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, "a_pos");
    gl.bindAttribLocation(prog, 1, "a_uv");
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) ?? "Post shader link error");
    }
    return prog;
  }

  private ensureOpticalFbos(w: number, h: number): void {
    if (this.fboWidth === w && this.fboHeight === h) return;
    const gl = this.gl;
    this.fboWidth = w;
    this.fboHeight = h;
    const bw = Math.max(8, Math.round(w / 4));
    const bh = Math.max(8, Math.round(h / 4));
    const intFmt = this.supportsFloatFbo ? gl.RGBA16F : gl.RGBA;
    const pxType = this.supportsFloatFbo ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    const resizeTex = (tex: WebGLTexture, tw: number, th: number) => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, intFmt, tw, th, 0, gl.RGBA, pxType, null);
    };
    resizeTex(this.fboMainTex, w, h);
    resizeTex(this.fboBloomATex, bw, bh);
    resizeTex(this.fboBloomBTex, bw, bh);
    resizeTex(this.fboHalATex, bw, bh);
  }

  /** Phase 75 + 144: Shrink optical FBO textures back to 2x2 when unused to return GPU VRAM immediately. */
  releaseOpticalFbos(): void {
    if (this.fboWidth <= 2 && this.fboHeight <= 2) return;
    const gl = this.gl;
    this.fboWidth = 2;
    this.fboHeight = 2;
    const intFmt = this.supportsFloatFbo ? gl.RGBA16F : gl.RGBA;
    const pxType = this.supportsFloatFbo ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    const shrink = (tex: WebGLTexture) => {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, intFmt, 2, 2, 0, gl.RGBA, pxType, null);
    };
    shrink(this.fboMainTex);
    shrink(this.fboBloomATex);
    shrink(this.fboBloomBTex);
    shrink(this.fboHalATex);
  }

  /** Phase 144: Configure 10-bit Float Backbuffer & Display P3 output safely with automatic hardware fallback. */
  configureDisplayOutput(
    space: "auto" | "srgb" | "display-p3" = "auto",
    bitDepth: "auto" | "10bit" | "8bit" = "auto"
  ): DisplayOutputCapabilities {
    this.requestedDisplaySpace = space;
    this.requestedBitDepth = bitDepth;
    const gl = this.gl as WebGL2RenderingContext & {
      drawingBufferColorSpace?: string;
      drawingBufferStorage?: (sizedFormat: number, width: number, height: number) => void;
    };

    const wantP3 = space === "display-p3" || (space === "auto" && this.monitorP3);
    let activeSpace: "srgb" | "display-p3" = "srgb";
    if (wantP3 && "drawingBufferColorSpace" in gl) {
      try {
        gl.drawingBufferColorSpace = "display-p3";
        if (gl.drawingBufferColorSpace === "display-p3") {
          activeSpace = "display-p3";
        }
      } catch {
        activeSpace = "srgb";
      }
    } else if ("drawingBufferColorSpace" in gl) {
      try {
        gl.drawingBufferColorSpace = "srgb";
      } catch {
        // ignore
      }
    }
    this.displayColorSpace = activeSpace;

    const want10Bit =
      bitDepth === "10bit" &&
      this.supports10BitBuffer &&
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(dynamic-range: high)").matches;
    let activeBitDepth: 8 | 10 = 8;
    const w = Math.max(1, gl.canvas.width || 2);
    const h = Math.max(1, gl.canvas.height || 2);
    if (want10Bit && typeof gl.drawingBufferStorage === "function") {
      try {
        while (gl.getError() !== gl.NO_ERROR) {}
        gl.drawingBufferStorage(gl.RGBA16F, w, h);
        if (gl.getError() === gl.NO_ERROR) {
          activeBitDepth = 10;
        } else {
          gl.drawingBufferStorage(gl.RGBA8, w, h);
          while (gl.getError() !== gl.NO_ERROR) {}
          activeBitDepth = 8;
        }
      } catch {
        activeBitDepth = 8;
      }
    }
    this.displayBitDepth = activeBitDepth;
    return this.getPipelineCapabilities();
  }

  getPipelineCapabilities(): DisplayOutputCapabilities {
    return {
      activeSpace: this.displayColorSpace,
      activeBitDepth: this.displayBitDepth,
      fbo16Bit: this.supportsFloatFbo,
      lut16Bit: true,
      monitorP3: this.monitorP3,
      supports10BitBuffer: this.supports10BitBuffer,
    };
  }

  /** Phase 75: Shrink local mask textures back to 1x1 when a photo has no active local masks. */
  clearMaskTextures(): void {
    if (this.maskTexW <= 1 && this.maskTexH <= 1) return;
    const gl = this.gl;
    const empty = new Uint8Array([0, 0, 0, 0]);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, empty);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, empty);
    this.maskTexW = 1;
    this.maskTexH = 1;
  }

  private runSeparableBlur(
    srcTex: WebGLTexture,
    dstFbo: WebGLFramebuffer,
    dstTex: WebGLTexture,
    bw: number,
    bh: number,
    radiusNorm: number,
    passes: number
  ): void {
    const gl = this.gl;
    gl.useProgram(this.blurProg);
    gl.bindVertexArray(this.postVao);
    gl.viewport(0, 0, bw, bh);
    const uSrc = gl.getUniformLocation(this.blurProg, "u_src");
    const uDir = gl.getUniformLocation(this.blurProg, "u_dir");
    gl.uniform1i(uSrc, 0);

    const resScale = Math.max(bw, bh) / 512.0;
    let readTex = srcTex;
    for (let p = 0; p < passes; p++) {
      const spread = (1.0 + radiusNorm * 3.8) * (1.0 + p * 0.75) * resScale;
      // Horizontal -> fboBloomB
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBloomB);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, readTex);
      gl.uniform2f(uDir, spread / bw, 0.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Vertical -> dstFbo
      gl.bindFramebuffer(gl.FRAMEBUFFER, dstFbo);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fboBloomBTex);
      gl.uniform2f(uDir, 0.0, spread / bh);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      readTex = dstTex;
    }
  }

  private runDirectionalBlur(
    srcTex: WebGLTexture,
    dstFbo: WebGLFramebuffer,
    dstTex: WebGLTexture,
    bw: number,
    bh: number,
    radiusNorm: number,
    angleDeg: number
  ): void {
    const gl = this.gl;
    gl.useProgram(this.blurProg);
    gl.bindVertexArray(this.postVao);
    gl.viewport(0, 0, bw, bh);
    const uSrc = gl.getUniformLocation(this.blurProg, "u_src");
    const uDir = gl.getUniformLocation(this.blurProg, "u_dir");
    gl.uniform1i(uSrc, 0);

    const rad = (angleDeg * Math.PI) / 180.0;
    const ca = Math.cos(rad);
    const sa = -Math.sin(rad); // flip Y for WebGL FBO bottom-up coords
    const resScale = Math.max(bw, bh) / 512.0;
    let readTex = srcTex;
    for (let p = 0; p < 4; p++) {
      const spread = (2.0 + radiusNorm * 8.2) * (1.0 + p * 0.95) * resScale;
      // Pass A -> fboBloomB along direction
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBloomB);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, readTex);
      gl.uniform2f(uDir, (ca * spread) / bw, (sa * spread) / bh);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Pass B -> dstFbo continuing along direction
      gl.bindFramebuffer(gl.FRAMEBUFFER, dstFbo);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fboBloomBTex);
      gl.uniform2f(uDir, (ca * spread * 1.15) / bw, (sa * spread * 1.15) / bh);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      readTex = dstTex;
    }
  }

  private compile(type: number, src: string): WebGLShader {
    const shader = this.gl.createShader(type)!;
    this.gl.shaderSource(shader, src);
    this.gl.compileShader(shader);
    if (!this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS)) {
      throw new Error(this.gl.getShaderInfoLog(shader) ?? "Shader compile error");
    }
    return shader;
  }

  clearAiTexture(): void {
    if (this.hasAiTexture) {
      const gl = this.gl;
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    }
    this.hasAiTexture = false;
    this.isLinear = this.origIsLinear;
  }

  uploadImage(img: HTMLImageElement, isOriginal = true): void {
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    if (isOriginal) {
      gl.bindTexture(gl.TEXTURE_2D, this.origTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      this.origIsLinear = false;
      this.hasAiTexture = false;
      this.is16Bit = false;
      this.isLinear = false;
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      this.hasAiTexture = true;
      this.is16Bit = false;
      this.isLinear = false;
    }
  }

  uploadFloat16Buffer(
    data: Uint16Array,
    width: number,
    height: number,
    isLinear = false,
    isOriginal = true,
    channels: 3 | 4 = 4
  ): void {
    const ch = channels === 3 ? 3 : 4;
    if (width <= 0 || height <= 0 || data.length !== width * height * ch) {
      throw new Error(
        `Invalid ${ch === 3 ? "RGB16F" : "RGBA16F"} buffer: ${width}x${height}, got ${data.length} uint16s`
      );
    }
    const gl = this.gl;
    while (gl.getError() !== gl.NO_ERROR) {}
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
    const targetTex = isOriginal ? this.origTexture : this.texture;
    gl.bindTexture(gl.TEXTURE_2D, targetTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      ch === 3 ? gl.RGB16F : gl.RGBA16F,
      width,
      height,
      0,
      ch === 3 ? gl.RGB : gl.RGBA,
      gl.HALF_FLOAT,
      data
    );
    const err = gl.getError();
    if (err !== gl.NO_ERROR) {
      throw new Error(`WebGL2 ${ch === 3 ? "RGB16F" : "RGBA16F"} texImage2D error: 0x${err.toString(16)}`);
    }
    this.is16Bit = true;
    this.isLinear = isLinear;
    if (isOriginal) {
      this.origIsLinear = isLinear;
      this.hasAiTexture = false;
    } else {
      this.hasAiTexture = true;
    }
  }

  private updateCurveLut(recipe: EditRecipe): void {
    const tc = recipe.toneCurve;
    const evalLuma = buildMonotoneSplineEvaluator(tc.luma ?? [[0, 0], [1, 1]]);
    const evalRgb = buildMonotoneSplineEvaluator(tc.rgb);
    const evalR = buildMonotoneSplineEvaluator(tc.r);
    const evalG = buildMonotoneSplineEvaluator(tc.g);
    const evalB = buildMonotoneSplineEvaluator(tc.b);

    const hOne = float32ToFloat16(1.0);
    for (let i = 0; i < 1024; i++) {
      const x = i / 1023;
      const m = evalRgb(x);
      this.curveBuffer[i * 4 + 0] = float32ToFloat16(Math.max(0, Math.min(1, evalR(m))));
      this.curveBuffer[i * 4 + 1] = float32ToFloat16(Math.max(0, Math.min(1, evalG(m))));
      this.curveBuffer[i * 4 + 2] = float32ToFloat16(Math.max(0, Math.min(1, evalB(m))));
      this.curveBuffer[i * 4 + 3] = float32ToFloat16(Math.max(0, Math.min(1, evalLuma(x))));
    }
    const gl = this.gl;
    while (gl.getError() !== gl.NO_ERROR) {}
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 1024, 1, 0, gl.RGBA, gl.HALF_FLOAT, this.curveBuffer);
    void hOne;
  }

  samplePixel(nx: number, ny: number): [number, number, number] {
    const gl = this.gl;
    const x = Math.max(0, Math.min(gl.canvas.width - 1, Math.round(nx * gl.canvas.width)));
    const y = Math.max(0, Math.min(gl.canvas.height - 1, Math.round((1 - ny) * gl.canvas.height)));
    const px = new Uint8Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return [px[0] / 255, px[1] / 255, px[2] / 255];
  }

  samplePatch5x5(nx: number, ny: number): [number, number, number] {
    const gl = this.gl;
    const w = gl.canvas.width;
    const h = gl.canvas.height;
    if (w <= 0 || h <= 0) return [0.5, 0.5, 0.5];
    const cx = Math.max(0, Math.min(w - 1, Math.round(nx * w)));
    const cy = Math.max(0, Math.min(h - 1, Math.round((1 - ny) * h)));
    const x0 = Math.max(0, cx - 2);
    const y0 = Math.max(0, cy - 2);
    const pw = Math.min(5, w - x0);
    const ph = Math.min(5, h - y0);
    const px = new Uint8Array(pw * ph * 4);
    gl.readPixels(x0, y0, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    const count = pw * ph;
    for (let i = 0; i < count; i++) {
      rSum += px[i * 4 + 0];
      gSum += px[i * 4 + 1];
      bSum += px[i * 4 + 2];
    }
    const denom = Math.max(1, count * 255);
    return [rSum / denom, gSum / denom, bSum / denom];
  }

  render(
    recipe: EditRecipe,
    compareMode: "off" | "split" | "before",
    split: number,
    cropEditing = false,
    sourceAspect = 1.0,
    fastInteractive = false
  ): void {
    const gl = this.gl;
    this.updateCurveLut(recipe);

    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.hasAiTexture ? this.texture : this.origTexture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.profileTex);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.origTexture);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.beforeMatchTex);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex0);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex1);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_3D, this.lut3dTex);
    gl.activeTexture(gl.TEXTURE8);
    gl.bindTexture(gl.TEXTURE_3D, this.profileLut3dTex);
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D, this.tileTex);

    const u = (name: string) => gl.getUniformLocation(this.program, name);
    const b = recipe.basic;
    const cg = recipe.colorGrading;
    const crop = recipe.crop;
    const masks = (recipe.masks ?? []).slice(0, 8);
    this.maskAdjABuf.fill(0);
    this.maskAdjBBuf.fill(0);
    this.maskAdjCBuf.fill(0);
    this.maskAdjDBuf.fill(0);
    this.maskRangeABuf.fill(0);
    this.maskRangeBBuf.fill(0);
    this.maskWbMatBuf.fill(0);
    for (let i = 0; i < 8; i++) {
      this.maskWbMatBuf[i * 9 + 0] = 1;
      this.maskWbMatBuf[i * 9 + 4] = 1;
      this.maskWbMatBuf[i * 9 + 8] = 1;
    }
    for (let i = 0; i < masks.length; i++) {
      const m = masks[i];
      if (!m.enabled) continue;
      const adj = m.adjustments;
      this.maskAdjABuf[i * 4 + 0] = adj.exposure ?? 0;
      this.maskAdjABuf[i * 4 + 1] = adj.contrast ?? 0;
      this.maskAdjABuf[i * 4 + 2] = adj.highlights ?? 0;
      this.maskAdjABuf[i * 4 + 3] = adj.shadows ?? 0;
      this.maskAdjBBuf[i * 4 + 0] = adj.temperature ?? 0;
      this.maskAdjBBuf[i * 4 + 1] = adj.tint ?? 0;
      if (Math.abs(adj.temperature ?? 0) > 1e-4 || Math.abs(adj.tint ?? 0) > 1e-4) {
        this.maskWbMatBuf.set(
          computeBradfordWbGlMat3(adj.temperature ?? 0, adj.tint ?? 0),
          i * 9
        );
      }
      this.maskAdjBBuf[i * 4 + 2] = adj.saturation ?? 0;
      this.maskAdjBBuf[i * 4 + 3] = adj.dehaze ?? 0;
      this.maskAdjCBuf[i * 4 + 0] = adj.whites ?? 0;
      this.maskAdjCBuf[i * 4 + 1] = adj.blacks ?? 0;
      this.maskAdjCBuf[i * 4 + 2] = adj.clarity ?? 0;
      this.maskAdjCBuf[i * 4 + 3] = adj.sharpness ?? 0;
      this.maskAdjDBuf[i * 4 + 0] = adj.texture ?? 0;
      const rm = m.rangeMask;
      if (rm && rm.mode !== "off" && m.type !== "ai_depth") {
        this.maskRangeABuf[i * 4 + 0] = rm.mode === "luminance" ? 1 : 2;
        this.maskRangeABuf[i * 4 + 1] = rm.lumaMin ?? 0;
        this.maskRangeABuf[i * 4 + 2] = rm.lumaMax ?? 1;
        this.maskRangeABuf[i * 4 + 3] = rm.lumaSmooth ?? 0.15;
        this.maskRangeBBuf[i * 4 + 0] = rm.colorHue ?? 30;
        this.maskRangeBBuf[i * 4 + 1] = rm.colorSat ?? 0.5;
        this.maskRangeBBuf[i * 4 + 2] = rm.colorTolerance ?? 0.35;
        this.maskRangeBBuf[i * 4 + 3] = rm.colorSmooth ?? 0.2;
      }
    }

    const rot90 = ((crop.rotate90 ?? 0) % 4 + 4) % 4;
    const postRotAspect = rot90 % 2 === 1 ? 1.0 / Math.max(1e-4, sourceAspect) : Math.max(1e-4, sourceAspect);
    const cmpInt = compareMode === "before" ? 2 : compareMode === "split" ? 1 : 0;

    gl.uniform1i(u("u_tex"), 0);
    gl.uniform1i(u("u_curveLut"), 1);
    gl.uniform1i(u("u_profileLut"), 2);
    gl.uniform1i(u("u_origTex"), 3);
    gl.uniform1i(u("u_beforeMatchLut"), 4);
    gl.uniform1i(u("u_maskTex0"), 5);
    gl.uniform1i(u("u_maskTex1"), 6);
    gl.uniform1i(u("u_lut3d"), 7);
    gl.uniform1i(u("u_profileLut3d"), 8);
    gl.uniform1i(u("u_tileTex"), 9);
    gl.uniform1i(u("u_tileMode"), 0);
    gl.uniform4f(u("u_tileViewRect"), 0, 0, 1, 1);
    gl.uniform4f(u("u_tileSrcRect"), 0, 0, 1, 1);
    gl.uniform1i(u("u_hasProfileLut3d"), this.hasProfileLut3d ? 1 : 0);
    gl.uniform1f(u("u_profileLut3dSize"), this.profileLut3dSize);
    const lutActive = this.hasLut3d && Boolean(recipe.lut?.path) && (recipe.lut?.intensity ?? 0) > 1e-4;
    gl.uniform1i(u("u_hasLut3d"), lutActive ? 1 : 0);
    gl.uniform1f(u("u_lutIntensity"), recipe.lut?.intensity ?? 1.0);
    gl.uniform1f(u("u_lutSize"), this.lut3dSize);
    gl.uniform3f(u("u_lutDomainMin"), this.lutDomainMin[0], this.lutDomainMin[1], this.lutDomainMin[2]);
    gl.uniform3f(u("u_lutDomainMax"), this.lutDomainMax[0], this.lutDomainMax[1], this.lutDomainMax[2]);
    gl.uniform1i(u("u_maskCount"), masks.length);
    gl.uniform1i(u("u_maskOverlayIdx"), this.maskOverlayIdx);
    gl.uniform1i(u("u_maskOverlayMode"), this.maskOverlayMode === "bw" ? 1 : 0);
    gl.uniform4fv(u("u_maskAdjA"), this.maskAdjABuf);
    gl.uniform4fv(u("u_maskAdjB"), this.maskAdjBBuf);
    gl.uniform4fv(u("u_maskAdjC"), this.maskAdjCBuf);
    gl.uniform4fv(u("u_maskAdjD"), this.maskAdjDBuf);
    gl.uniform4fv(u("u_maskRangeA"), this.maskRangeABuf);
    gl.uniform4fv(u("u_maskRangeB"), this.maskRangeBBuf);
    gl.uniformMatrix3fv(u("u_maskWbMat"), false, this.maskWbMatBuf);
    const isLinearActive = this.hasAiTexture ? this.isLinear : this.origIsLinear;
    const capSharpRaw = recipe.raw?.captureSharpening ?? "capture_one";
    const rawSharpModeInt =
      !isLinearActive || !this.autoRawCaptureSharpening || capSharpRaw === "off"
        ? 0
        : capSharpRaw === "natural"
          ? 1
          : capSharpRaw === "crisp"
            ? 3
            : 2;
    gl.uniform1i(u("u_isLinear"), isLinearActive ? 1 : 0);
    const pvStr = recipe.raw?.processVersion ?? "v7";
    const pvInt = pvStr === "v5" ? 5 : pvStr === "v6" ? 6 : 7;
    gl.uniform1i(u("u_processVersion"), pvInt);
    gl.uniform1i(u("u_rawSharpMode"), rawSharpModeInt);
    gl.uniform1f(u("u_rawIso"), this.photoIso);
    gl.uniform1i(u("u_origIsLinear"), this.origIsLinear ? 1 : 0);
    // Camera Match 256-entry LUT maps dark Linear RAW -> Camera JPEG tone; never double-apply onto 8-bit sRGB proxy8!
    gl.uniform1i(u("u_hasProfileLut"), isLinearActive && this.hasProfileLut ? 1 : 0);
    gl.uniform1i(u("u_hasBeforeMatchLut"), this.origIsLinear && this.hasBeforeMatchLut ? 1 : 0);
    gl.uniformMatrix3fv(u("u_profileMat"), false, this.profileMat);
    gl.uniform1f(u("u_profileGamma"), this.profileGamma);
    gl.uniform1f(u("u_profileContrast"), this.profileContrast);
    gl.uniform1f(u("u_profileSCurve"), this.profileSCurve);
    gl.uniform1f(u("u_profileSat"), this.profileSat);
    gl.uniform1f(u("u_profileOffset"), this.profileOffset);
    gl.uniform1f(u("u_profileScale"), this.profileScale);
    gl.uniform1f(u("u_profileAmount"), recipe.raw?.profileAmount ?? 1.0);
    const rawProf = recipe.raw?.profile ?? "pro_standard";
    const bcStr = recipe.raw?.baseCurve ?? "film_standard";
    const bcMode =
      rawProf === "camera_match" || bcStr === "linear"
        ? 3
        : bcStr === "film_high_contrast"
          ? 1
          : bcStr === "film_extra_shadow"
            ? 2
            : 0;
    gl.uniform1i(u("u_baseCurveMode"), bcMode);
    const cal = recipe.calibration;
    const hasCalPrimaries = Boolean(
      cal &&
        (Math.abs(cal.redHue) > 1e-4 ||
          Math.abs(cal.redSat) > 1e-4 ||
          Math.abs(cal.greenHue) > 1e-4 ||
          Math.abs(cal.greenSat) > 1e-4 ||
          Math.abs(cal.blueHue) > 1e-4 ||
          Math.abs(cal.blueSat) > 1e-4)
    );
    gl.uniform1i(u("u_hasCalibration"), hasCalPrimaries ? 1 : 0);
    if (hasCalPrimaries && cal) {
      gl.uniformMatrix3fv(u("u_calMat"), false, buildCalibrationMatrix(cal));
    }
    gl.uniform1f(u("u_calShadowsTint"), cal?.shadowsTint ?? 0);
    gl.uniform1i(u("u_clipShadow"), this.clipShadow ? 1 : 0);
    gl.uniform1i(u("u_clipHighlight"), this.clipHighlight ? 1 : 0);
    const lt = recipe.lensTransform;
    gl.uniform4f(
      u("u_lensParams"),
      lt?.distortion ?? 0,
      lt?.vertical ?? 0,
      lt?.horizontal ?? 0,
      lt?.aspect ?? 0
    );
    const lpEnabled = Boolean(lt?.profileEnabled);
    const lpDistMult = (lt?.profileDistortion ?? 100) / 100.0;
    const lpVigMult = (lt?.profileVignette ?? 100) / 100.0;
    const effProfK1 = lpEnabled ? this.lensProfK1 * lpDistMult : 0;
    const effProfK2 = lpEnabled ? this.lensProfK2 * lpDistMult : 0;

    // Auto-crop/scale to compensate for black edges introduced by Lens Profile radial distortion
    let lensAutoScale = 1.0;
    if (lpEnabled && (Math.abs(effProfK1) > 1e-5 || Math.abs(effProfK2) > 1e-5)) {
      const maxExtent = (sc: number) => {
        const inv = 1.0 / sc;
        let m = 0;
        for (let i = 0; i <= 8; i++) {
          const y = i / 8.0;
          const r2 = (1.0 + y * y) * inv * inv;
          const ext = inv * Math.abs(1.0 + effProfK1 * r2 + effProfK2 * r2 * r2);
          if (ext > m) m = ext;
        }
        return m;
      };
      if (maxExtent(1.0) > 1.0) {
        let lo = 1.0;
        let hi = 1.6;
        for (let iter = 0; iter < 16; iter++) {
          const mid = 0.5 * (lo + hi);
          if (maxExtent(mid) > 1.0) lo = mid;
          else hi = mid;
        }
        lensAutoScale = Math.min(1.6, hi * 1.003);
      }
    }

    gl.uniform2f(u("u_lensScaleVig"), (lt?.scale ?? 100) * lensAutoScale, lt?.vignetteFix ?? 0);
    gl.uniform4f(
      u("u_lensProfParams"),
      effProfK1,
      effProfK2,
      lpEnabled ? this.lensProfV1 * lpVigMult : 0,
      lpEnabled ? this.lensProfV2 * lpVigMult : 0
    );
    const pcs = (recipe.pointColor ?? []).slice(0, 4);
    this.pcSrcBuf.fill(0);
    this.pcShiftBuf.fill(0);
    for (let i = 0; i < pcs.length; i++) {
      const s = pcs[i];
      this.pcSrcBuf[i * 4 + 0] = s.srcHue;
      this.pcSrcBuf[i * 4 + 1] = s.srcSat;
      this.pcSrcBuf[i * 4 + 2] = s.srcLum;
      this.pcSrcBuf[i * 4 + 3] = s.range;
      this.pcShiftBuf[i * 4 + 0] = s.hueShift;
      this.pcShiftBuf[i * 4 + 1] = s.satShift;
      this.pcShiftBuf[i * 4 + 2] = s.lumShift;
      this.pcShiftBuf[i * 4 + 3] = s.enabled ? 1 : 0;
    }
    gl.uniform1i(u("u_pcCount"), pcs.length);
    gl.uniform4fv(u("u_pcSrc"), this.pcSrcBuf);
    gl.uniform4fv(u("u_pcShift"), this.pcShiftBuf);
    gl.uniform1i(u("u_pcVisIdx"), this.pcVisIdx);
    gl.uniformMatrix3fv(u("u_wbMat"), false, computeBradfordWbGlMat3(b.temperature, b.tint));
    gl.uniform1f(u("u_exposure"), b.exposure);
    gl.uniform1f(u("u_contrast"), b.contrast);
    gl.uniform1f(u("u_brightness"), b.brightness ?? 0);
    gl.uniform1f(u("u_highlights"), b.highlights);
    gl.uniform1f(u("u_shadows"), b.shadows);
    gl.uniform1f(u("u_whites"), b.whites);
    gl.uniform1f(u("u_blacks"), b.blacks);
    gl.uniform1f(u("u_dehaze"), b.dehaze);
    gl.uniform1f(u("u_vibrance"), b.vibrance);
    gl.uniform1f(u("u_saturation"), b.saturation);
    gl.uniform1f(u("u_split"), split);
    gl.uniform1i(u("u_compare"), cmpInt);
    gl.uniform4f(u("u_cropRect"), crop.x, crop.y, crop.w, crop.h);
    gl.uniform1f(u("u_angleRad"), (crop.angleDeg * Math.PI) / 180.0);
    gl.uniform1f(u("u_aspect"), postRotAspect);
    gl.uniform1i(u("u_rotate90"), rot90);
    gl.uniform1i(u("u_flipH"), crop.flipH ? 1 : 0);
    gl.uniform1i(u("u_flipV"), crop.flipV ? 1 : 0);
    gl.uniform1i(u("u_cropEditing"), cropEditing ? 1 : 0);
    const glb = cg.globalWheel ?? { hue: 0, sat: 0, lum: 0 };
    gl.uniform3f(u("u_gradeShadows"), cg.shadows.hue, cg.shadows.sat, cg.shadows.lum);
    gl.uniform3f(u("u_gradeMidtones"), cg.midtones.hue, cg.midtones.sat, cg.midtones.lum);
    gl.uniform3f(u("u_gradeHighlights"), cg.highlights.hue, cg.highlights.sat, cg.highlights.lum);
    gl.uniform3f(u("u_gradeGlobal"), glb.hue, glb.sat, glb.lum);
    gl.uniform1f(u("u_gradeBlending"), cg.blending ?? 50);
    gl.uniform1f(u("u_gradeBalance"), cg.balance ?? 0);
    gl.uniform1fv(u("u_hslHue"), hslToArray(recipe.hsl.hue));
    gl.uniform1fv(u("u_hslSat"), hslToArray(recipe.hsl.saturation));
    gl.uniform1fv(u("u_hslLum"), hslToArray(recipe.hsl.luminance));
    const fx = recipe.effects;
    const glowAmt = fx?.glowAmount ?? 0;
    const halAmt = fx?.halationAmount ?? 0;
    const flareAmt = fx?.flareAmount ?? 0;
    const det = recipe.detail;
    const userSharp = det?.sharpening ?? 0;
    const activeIsLinear = this.hasAiTexture ? this.isLinear : this.origIsLinear;
    // Phase 128: Dual-Radius RAW Capture Sharpening runs uniformly on both Fit & 1:1 Chunks in Pass 1;
    // optical post-pass runs strictly when user raises the Detail Sharpening slider (zero double-sharpening!).
    const effSharpAmt = userSharp;
    const effSharpRad = det?.sharpeningRadius ?? 1.0;
    const effSharpThr = det?.sharpeningThreshold ?? 12.0;
    const effHaloSup = det?.haloSuppression ?? 35.0;
    const texVal = b.texture ?? 0;
    const structVal = b.structure ?? 0;
    const clarVal = b.clarity ?? 0;
    const lumaNr = det?.noiseReduction ?? 0;
    const lumaNrDetail = det?.noiseReductionDetail ?? 50;
    const colorNr = det?.colorNoiseReduction ?? 0;
    const needDetail =
      effSharpAmt > 0.001 ||
      lumaNr > 0.001 ||
      colorNr > 0.001 ||
      Math.abs(texVal) > 0.001 ||
      Math.abs(structVal) > 0.001 ||
      Math.abs(clarVal) > 0.001;
    const needOptical =
      !cropEditing &&
      !fastInteractive &&
      (glowAmt > 0.001 || halAmt > 0.001 || flareAmt > 0.001 || needDetail);

    gl.uniform4f(
      u("u_vigParams"),
      fx?.vignetteAmount ?? 0,
      fx?.vignetteMidpoint ?? 50,
      fx?.vignetteRoundness ?? 0,
      fx?.vignetteFeather ?? 50
    );
    const gStyleName = fx?.grainStyle ?? "cubic";
    const gStyleIdx =
      gStyleName === "fine"
        ? 0
        : gStyleName === "silver_rich"
          ? 1
          : gStyleName === "soft"
            ? 2
            : gStyleName === "harsh"
              ? 4
              : gStyleName === "color_negative"
                ? 5
                : 3;
    gl.uniform3f(
      u("u_grainParams"),
      fx?.grainAmount ?? 0,
      fx?.grainSize ?? 25,
      fx?.grainRoughness ?? 50
    );
    gl.uniform1i(u("u_grainStyle"), gStyleIdx);
    gl.uniform1f(u("u_grainColor"), fx?.grainColor ?? 0);
    gl.uniform2f(u("u_canvasSize"), Math.max(1, gl.canvas.width), Math.max(1, gl.canvas.height));
    const dispSpaceInt = this.displayColorSpace === "display-p3" ? 1 : 0;
    const ditherStep = this.displayBitDepth === 10 ? 1.0 / 1023.0 : 1.0 / 255.0;
    gl.uniform1i(u("u_displayColorSpace"), dispSpaceInt);
    gl.uniform1f(u("u_ditherStep"), ditherStep);

    if (!needOptical) {
      if (!fastInteractive && !cropEditing && this.fboWidth > 2) {
        this.releaseOpticalFbos();
      }
      gl.uniform1i(u("u_isFinalPass"), 1);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return;
    }

    // Pass 1: Render main Develop image into RGBA16F fboMain (unquantized intermediate)
    gl.uniform1i(u("u_isFinalPass"), 0);
    const w = Math.max(1, gl.canvas.width);
    const h = Math.max(1, gl.canvas.height);
    const bw = Math.max(8, Math.round(w / 4));
    const bh = Math.max(8, Math.round(h / 4));
    this.ensureOpticalFbos(w, h);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboMain);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // Pass 2 & 3: Creative Glow 2027 (1/4 res highlight extract + isotropic or directional blur)
    const glowStyle = fx?.glowStyle ?? "bloom";
    const glowStyleIdx =
      glowStyle === "diffusion"
        ? 1
        : glowStyle === "gentle_aura"
          ? 2
          : glowStyle === "cinematic_glow"
            ? 3
            : glowStyle === "directional"
              ? 4
              : 0;
    if (glowAmt > 0.001) {
      const baseThr = (fx?.glowThreshold ?? 65) / 100;
      const effThr =
        glowStyle === "gentle_aura"
          ? Math.max(0.08, baseThr - 0.22)
          : glowStyle === "diffusion"
            ? Math.max(0.1, baseThr - 0.14)
            : baseThr;
      const effSoft = glowStyle === "gentle_aura" ? 0.22 : glowStyle === "diffusion" ? 0.18 : 0.14;

      gl.useProgram(this.extractProg);
      gl.bindVertexArray(this.postVao);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBloomA);
      gl.viewport(0, 0, bw, bh);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fboMainTex);
      gl.uniform1i(gl.getUniformLocation(this.extractProg, "u_src"), 0);
      gl.uniform1f(gl.getUniformLocation(this.extractProg, "u_threshold"), effThr);
      gl.uniform1f(gl.getUniformLocation(this.extractProg, "u_softness"), effSoft);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      if (glowStyle === "directional") {
        this.runDirectionalBlur(
          this.fboBloomATex,
          this.fboBloomA,
          this.fboBloomATex,
          bw,
          bh,
          (fx?.glowRadius ?? 50) / 100,
          fx?.glowDirection ?? 0
        );
      } else {
        this.runSeparableBlur(
          this.fboBloomATex,
          this.fboBloomA,
          this.fboBloomATex,
          bw,
          bh,
          ((fx?.glowRadius ?? 50) / 100) * (glowStyle === "diffusion" ? 1.2 : 1.0),
          2
        );
      }
    }

    // Pass 4: CineStill Halation (1/4 res high-threshold extract + separable blur)
    if (halAmt > 0.001) {
      gl.useProgram(this.extractProg);
      gl.bindVertexArray(this.postVao);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboHalA);
      gl.viewport(0, 0, bw, bh);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.fboMainTex);
      gl.uniform1i(gl.getUniformLocation(this.extractProg, "u_src"), 0);
      gl.uniform1f(gl.getUniformLocation(this.extractProg, "u_threshold"), (fx?.halationThreshold ?? 78) / 100);
      gl.uniform1f(gl.getUniformLocation(this.extractProg, "u_softness"), 0.10);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      this.runSeparableBlur(
        this.fboHalATex,
        this.fboHalA,
        this.fboHalATex,
        bw,
        bh,
        ((fx?.halationSpread ?? 45) / 100) * 0.8,
        2
      );
    }

    // Pass 5: Final Optical Composite -> Screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.opticalProg);
    gl.bindVertexArray(this.postVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fboMainTex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.fboBloomATex);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.fboHalATex);

    const ou = (name: string) => gl.getUniformLocation(this.opticalProg, name);
    const fStyleIdx =
      fx?.flareStyle === "anamorphic" ? 1 : fx?.flareStyle === "backlight" ? 2 : 0;
    const gSat = Math.max(0, Math.min(1, (fx?.glowSat ?? 0) / 100));
    const gHue = (((fx?.glowHue ?? 38) % 360) + 360) % 360;
    const hSect = gHue / 60;
    const hX = 1 - Math.abs((hSect % 2) - 1);
    let tr = 1, tg = 1, tb = 1;
    if (hSect < 1) { tr = 1; tg = hX; tb = 0; }
    else if (hSect < 2) { tr = hX; tg = 1; tb = 0; }
    else if (hSect < 3) { tr = 0; tg = 1; tb = hX; }
    else if (hSect < 4) { tr = 0; tg = hX; tb = 1; }
    else if (hSect < 5) { tr = hX; tg = 0; tb = 1; }
    else { tr = 1; tg = 0; tb = hX; }
    const tintR = 1 - gSat + gSat * tr;
    const tintG = 1 - gSat + gSat * tg;
    const tintB = 1 - gSat + gSat * tb;

    gl.uniform1i(ou("u_mainTex"), 0);
    gl.uniform1i(ou("u_glowTex"), 1);
    gl.uniform1i(ou("u_halTex"), 2);
    gl.uniform1f(ou("u_glowAmount"), glowAmt);
    gl.uniform1i(ou("u_glowStyle"), glowStyleIdx);
    gl.uniform3f(ou("u_glowTint"), tintR, tintG, tintB);
    gl.uniform1f(ou("u_halAmount"), halAmt);
    gl.uniform1f(ou("u_halHue"), fx?.halationHue ?? 0);
    gl.uniform1i(ou("u_flareStyle"), fStyleIdx);
    gl.uniform1f(ou("u_flareAmount"), flareAmt);
    gl.uniform1f(ou("u_flareSize"), fx?.flareSize ?? 55);
    gl.uniform1f(ou("u_flareAngle"), fx?.flareAngle ?? 0);
    gl.uniform1f(ou("u_flareWarmth"), fx?.flareWarmth ?? 25);
    gl.uniform2f(ou("u_flarePos"), fx?.flareX ?? 0.82, fx?.flareY ?? 0.18);
    gl.uniform2f(ou("u_canvasSize"), w, h);
    gl.uniform1i(ou("u_compare"), cmpInt);
    gl.uniform1f(ou("u_split"), split);
    gl.uniform4f(
      ou("u_sharpParams"),
      effSharpAmt,
      effSharpRad,
      effSharpThr,
      effHaloSup
    );
    gl.uniform3f(ou("u_denoiseParams"), lumaNr, lumaNrDetail, colorNr);
    gl.uniform3f(
      ou("u_presenceParams"),
      texVal,
      structVal,
      clarVal
    );
    gl.uniform1i(ou("u_displayColorSpace"), dispSpaceInt);
    gl.uniform1f(ou("u_ditherStep"), ditherStep);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Return GPU's safe max texture edge for 1:1 progressive zoom (clamped 2048..8192). */
  getMaxTextureSize(): number {
    const raw = Number(this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) || 4096);
    return Math.max(2048, Math.min(8192, raw));
  }

  /** Phase 75: Release all GPU textures, FBOs, programs & WebGL2 context on unmount. */
  dispose(): void {
    const gl = this.gl;
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindVertexArray(null);
      gl.useProgram(null);
      this.clearChunks();
      for (const tex of [
        this.texture,
        this.origTexture,
        this.curveTex,
        this.profileTex,
        this.beforeMatchTex,
        this.maskTex0,
        this.maskTex1,
        this.lut3dTex,
        this.profileLut3dTex,
        this.tileTex,
        this.tileFboTex,
        this.fboMainTex,
        this.fboBloomATex,
        this.fboBloomBTex,
        this.fboHalATex,
      ]) {
        if (tex) gl.deleteTexture(tex);
      }
      for (const fbo of [this.fboMain, this.fboBloomA, this.fboBloomB, this.fboHalA, this.tileFbo]) {
        if (fbo) gl.deleteFramebuffer(fbo);
      }
      if (this.vao) gl.deleteVertexArray(this.vao);
      if (this.postVao) gl.deleteVertexArray(this.postVao);
      for (const prog of [this.program, this.extractProg, this.blurProg, this.opticalProg]) {
        if (prog) gl.deleteProgram(prog);
      }
      // Avoid synchronous gl.flush() stall during React unmount so Chromium D3D11
      // compositor never evicts sibling UI tiles when switching away from Develop.
    } catch {
      // ignore cleanup errors if context is already lost
    }
  }
}
