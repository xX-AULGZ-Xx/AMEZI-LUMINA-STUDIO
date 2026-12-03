/**
 * Phase 68: Lightroom / Capture One-grade Bradford LMS Chromatic Adaptation White Balance Engine.
 *
 * 100% bit-identical math shared with backend/app/pipeline/white_balance.py:
 * - CIE Planckian / Daylight Locus xy chromaticity via Mired scale (2100K .. 25000K)
 * - Perpendicular Duv Green <-> Magenta tint shift
 * - Bradford LMS cone adaptation matrix with Rec.709 luminance-preserving normalization
 * - Exact 1-click Inverse WB Eyedropper solver & Neutral-Weighted Auto WB estimator
 */

const REF_KELVIN = 5500.0;
const REF_MIRED = 1_000_000.0 / REF_KELVIN; // 181.81818...

type Mat3 = [
  number, number, number,
  number, number, number,
  number, number, number
];

// Row-major 3x3 helpers
const M_SRGB_TO_XYZ: Mat3 = [
  0.4124564, 0.3575761, 0.1804375,
  0.2126729, 0.7151522, 0.0721750,
  0.0193339, 0.1191920, 0.9503041,
];

const M_XYZ_TO_SRGB: Mat3 = [
  3.2404542, -1.5371385, -0.4985314,
  -0.9692660, 1.8760108, 0.0415560,
  0.0556434, -0.2040259, 1.0572252,
];

const M_BRADFORD: Mat3 = [
  0.8951000, 0.2664000, -0.1614000,
  -0.7502000, 1.7135000, 0.0367000,
  0.0389000, -0.0685000, 1.0296000,
];

const M_BRADFORD_INV: Mat3 = [
  0.9869929, -0.1470543, 0.1599627,
  0.4323053, 0.5183603, 0.0492912,
  -0.0085287, 0.0400428, 0.9684867,
];

function mulMat3(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9) as Mat3;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] =
        a[r * 3 + 0] * b[0 * 3 + c] +
        a[r * 3 + 1] * b[1 * 3 + c] +
        a[r * 3 + 2] * b[2 * 3 + c];
    }
  }
  return out;
}

function mulMat3Vec(m: Mat3, v: [number, number, number]): [number, number, number] {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

function invertMat3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const H = -(a * f - c * d);
  const I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-10) {
    return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  }
  const invDet = 1 / det;
  return [
    A * invDet, D * invDet, G * invDet,
    B * invDet, E * invDet, H * invDet,
    C * invDet, F * invDet, I * invDet,
  ];
}

const M_SRGB_TO_LMS = mulMat3(M_BRADFORD, M_SRGB_TO_XYZ);
const M_LMS_TO_SRGB = mulMat3(M_XYZ_TO_SRGB, M_BRADFORD_INV);

function kelvinToCieXy(kelvin: number): [number, number] {
  const t = Math.max(1667, Math.min(25000, kelvin));
  const invT = 1000 / t;
  const invT2 = invT * invT;
  const invT3 = invT2 * invT;

  const x =
    t <= 4000
      ? -0.2661239 * invT3 - 0.2343589 * invT2 + 0.8776956 * invT + 0.17991
      : -3.0258469 * invT3 + 2.1070379 * invT2 + 0.2226347 * invT + 0.24039;

  const x2 = x * x;
  const x3 = x2 * x;
  const y =
    t <= 2222
      ? -1.1063814 * x3 - 1.3481102 * x2 + 2.18555832 * x - 0.20219683
      : t <= 4000
        ? -0.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - 0.16748867
        : 3.081758 * x3 - 5.8733867 * x2 + 3.75112997 * x - 0.37001483;

  return [x, y];
}

function xyToXyz(x: number, y: number): [number, number, number] {
  const ys = Math.max(y, 1e-4);
  return [x / ys, 1.0, (1.0 - x - ys) / ys];
}

const [REF_X, REF_Y] = kelvinToCieXy(REF_KELVIN);
const REF_LMS = mulMat3Vec(M_BRADFORD, xyToXyz(REF_X, REF_Y));

/**
 * Perceptually uniform Mired Kelvin display scale (2100K .. 25000K, 0 -> 5500K).
 * Fine precision around 4000K-7000K just like Lightroom Classic & Capture One.
 */
export function tempSliderToKelvin(temp: number): number {
  const t = Math.max(-100, Math.min(100, temp)) / 100;
  const mired = t >= 0 ? REF_MIRED - t * 141.818 : REF_MIRED - t * 294.372;
  return Math.round(1_000_000 / Math.max(40, Math.min(476.2, mired)));
}

/** Inverse Mired mapping for calibrated WB presets (Daylight / Cloudy / Shade / Tungsten / etc.). */
export function kelvinToTempSlider(kelvin: number): number {
  const k = Math.max(2100, Math.min(25000, kelvin));
  const mired = 1_000_000 / k;
  const raw = mired <= REF_MIRED ? (REF_MIRED - mired) / 141.818 : (REF_MIRED - mired) / 294.372;
  return Math.round(Math.max(-100, Math.min(100, raw * 100)) * 10) / 10;
}

/**
 * Given a RAW photo's true in-camera As-Shot Kelvin and a relative Mired slider offset [-100..+100]
 * (where 0 = As Shot and 1 unit = 1.25 Mired), return the resulting displayed absolute Kelvin.
 */
export function offsetToDisplayKelvin(offset: number, asShotKelvin: number): number {
  const baseK = Math.max(2000, Math.min(25000, asShotKelvin));
  if (Math.abs(offset) < 1e-4) return Math.round(baseK);
  const mired = 1_000_000 / baseK - offset * 1.25;
  const clamped = Math.max(40, Math.min(500, mired));
  return Math.round(1_000_000 / clamped);
}

/**
 * Compute the relative Mired offset [-100..+100] needed to shift a RAW photo
 * from its in-camera As-Shot Kelvin to a desired target Kelvin.
 */
export function kelvinOffsetBetween(targetKelvin: number, asShotKelvin: number): number {
  const baseK = Math.max(2000, Math.min(25000, asShotKelvin));
  const tgtK = Math.max(2000, Math.min(25000, targetKelvin));
  const deltaMired = 1_000_000 / baseK - 1_000_000 / tgtK;
  return Math.max(-100, Math.min(100, deltaMired / 1.25));
}

/** Compute row-major 3x3 Bradford WB matrix (identical to Python compute_bradford_wb_matrix). */
export function computeBradfordWbRowMajor(temperature: number, tint: number): Mat3 {
  if (Math.abs(temperature) < 1e-4 && Math.abs(tint) < 1e-4) {
    return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  }

  const t = Math.max(-100, Math.min(100, temperature)) / 100;
  const ti = Math.max(-100, Math.min(100, tint)) / 100;

  const srcMired = Math.max(45, Math.min(460, REF_MIRED - t * 125.0));
  const srcKelvin = 1_000_000 / srcMired;

  let [sx, sy] = kelvinToCieXy(srcKelvin);
  const [sx2, sy2] = kelvinToCieXy(Math.min(25000, srcKelvin * 1.05));
  const tx = sx2 - sx;
  const ty = sy2 - sy;
  const tLen = Math.hypot(tx, ty);
  let nx = 0;
  let ny = 1;
  if (tLen > 1e-7) {
    nx = -ty / tLen;
    ny = tx / tLen;
    if (ny < 0) {
      nx = -nx;
      ny = -ny;
    }
  }

  const duv = ti * 0.032;
  sx = Math.max(0.14, Math.min(0.65, sx + nx * duv));
  sy = Math.max(0.14, Math.min(0.65, sy + ny * duv));

  const srcLms = mulMat3Vec(M_BRADFORD, xyToXyz(sx, sy));
  const g0 = REF_LMS[0] / Math.max(srcLms[0], 1e-5);
  const g1 = REF_LMS[1] / Math.max(srcLms[1], 1e-5);
  const g2 = REF_LMS[2] / Math.max(srcLms[2], 1e-5);

  const diag: Mat3 = [g0, 0, 0, 0, g1, 0, 0, 0, g2];
  const mat = mulMat3(mulMat3(M_LMS_TO_SRGB, diag), M_SRGB_TO_LMS);

  // Rec.709 luminance-preserving normalization
  const wOut = mulMat3Vec(mat, [1, 1, 1]);
  const luma = 0.2126 * wOut[0] + 0.7152 * wOut[1] + 0.0722 * wOut[2];
  if (luma > 1e-4) {
    for (let i = 0; i < 9; i++) mat[i] /= luma;
  }
  return mat;
}

/** Column-major Float32Array(9) ready for WebGL2 gl.uniformMatrix3fv(..., false, mat). */
export function computeBradfordWbGlMat3(temperature: number, tint: number): Float32Array {
  const m = computeBradfordWbRowMajor(temperature, tint);
  return new Float32Array([
    m[0], m[3], m[6],
    m[1], m[4], m[7],
    m[2], m[5], m[8],
  ]);
}

/**
 * Exact 1-Click Inverse WB Eyedropper Solver:
 * Given an sRGB sample [r, g, b] (0..1) from the current viewport and the active (curTemp, curTint),
 * removes current WB and solves for the exact (temperature, tint) whose Bradford matrix
 * neutralizes the sampled patch (R == G == B) via 2D Gauss-Newton (8 iterations, <0.1ms).
 */
export function solveWbFromSrgbSample(
  srgb: [number, number, number],
  curTemp: number,
  curTint: number
): { temperature: number; tint: number } {
  // Convert sRGB sample to linear RGB
  const curLin: [number, number, number] = [
    Math.pow(Math.max(srgb[0], 1e-4), 2.2),
    Math.pow(Math.max(srgb[1], 1e-4), 2.2),
    Math.pow(Math.max(srgb[2], 1e-4), 2.2),
  ];

  // Undo current WB to recover the neutral-baseline sample color
  const invCur = invertMat3(computeBradfordWbRowMajor(curTemp, curTint));
  const baseLin = mulMat3Vec(invCur, curLin);
  const bSafe: [number, number, number] = [
    Math.max(baseLin[0], 1e-5),
    Math.max(baseLin[1], 1e-5),
    Math.max(baseLin[2], 1e-5),
  ];

  const residual = (temp: number, tint: number): [number, number] => {
    const out = mulMat3Vec(computeBradfordWbRowMajor(temp, tint), bSafe);
    const r = Math.max(out[0], 1e-6);
    const g = Math.max(out[1], 1e-6);
    const b = Math.max(out[2], 1e-6);
    // Log-ratio chromaticity errors: 0 when R == G == B
    return [Math.log(r / b), Math.log(g / Math.sqrt(r * b))];
  };

  let temp = curTemp;
  let tint = curTint;
  const eps = 0.5;

  for (let iter = 0; iter < 8; iter++) {
    const [e0, e1] = residual(temp, tint);
    if (Math.hypot(e0, e1) < 1e-4) break;

    const [et0, et1] = residual(temp + eps, tint);
    const [ei0, ei1] = residual(temp, tint + eps);
    const j00 = (et0 - e0) / eps;
    const j10 = (et1 - e1) / eps;
    const j01 = (ei0 - e0) / eps;
    const j11 = (ei1 - e1) / eps;

    const det = j00 * j11 - j01 * j10;
    if (Math.abs(det) < 1e-8) break;

    const dTemp = -(j11 * e0 - j01 * e1) / det;
    const dTint = -(-j10 * e0 + j00 * e1) / det;

    temp = Math.max(-100, Math.min(100, temp + Math.max(-35, Math.min(35, dTemp))));
    tint = Math.max(-100, Math.min(100, tint + Math.max(-35, Math.min(35, dTint))));
  }

  return {
    temperature: Math.round(temp * 10) / 10,
    tint: Math.round(tint * 10) / 10,
  };
}

/**
 * Neutral-Weighted Auto WB estimator (Lightroom / Capture One style):
 * Samples the rendered WebGL canvas on a fast grid, rejecting deep shadows (<0.05),
 * clipped highlights (>0.92), and highly saturated objects, then solves for balanced (temp, tint).
 */
export function computeAutoWbFromCanvas(
  canvas: HTMLCanvasElement,
  curTemp: number,
  curTint: number
): { temperature: number; tint: number } | null {
  const gl = canvas.getContext("webgl2");
  if (!gl || canvas.width < 8 || canvas.height < 8) return null;

  const w = canvas.width;
  const h = canvas.height;
  // Read a downsampled 48x48 grid via 2D offscreen canvas (fast & avoids huge readPixels!)
  const off = document.createElement("canvas");
  off.width = 48;
  off.height = 48;
  const ctx = off.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(canvas, 0, 0, w, h, 0, 0, 48, 48);
  const imgData = ctx.getImageData(0, 0, 48, 48).data;

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumW = 0;

  for (let i = 0; i < imgData.length; i += 4) {
    const r = imgData[i] / 255;
    const g = imgData[i + 1] / 255;
    const b = imgData[i + 2] / 255;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // Reject crushed shadows and blown highlights
    if (luma < 0.05 || maxC > 0.92) continue;
    const sat = maxC > 1e-4 ? (maxC - minC) / maxC : 0;
    // Prefer near-neutral greys/whites while still considering mild casts
    if (sat > 0.48) continue;
    const weight = Math.pow(1 - sat / 0.5, 2) * (0.4 + 0.6 * luma);
    sumR += r * weight;
    sumG += g * weight;
    sumB += b * weight;
    sumW += weight;
  }

  if (sumW < 1e-3) return null;
  const solved = solveWbFromSrgbSample([sumR / sumW, sumG / sumW, sumB / sumW], curTemp, curTint);
  // Apply 82% of full neutral correction so natural warm/cool scene ambiance isn't over-sterilized
  return {
    temperature: Math.round((curTemp + (solved.temperature - curTemp) * 0.82) * 10) / 10,
    tint: Math.round((curTint + (solved.tint - curTint) * 0.82) * 10) / 10,
  };
}
