import type { BasicSettings } from "@studio-types/studio";

export interface AutoToneResult {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  temperature: number;
  tint: number;
}

/**
 * Zero-download on-device Auto Tone & Bradford Auto WB analyzer.
 * Computes 2nd/98th luminance percentiles and midtone neutral balance from RGBA pixel data.
 */
export function computeAutoToneFromRgba(rgba: Uint8ClampedArray): AutoToneResult {
  const count = Math.floor(rgba.length / 4);
  if (count === 0) {
    return { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temperature: 0, tint: 0 };
  }

  const hist = new Uint32Array(256);
  let sumL = 0;
  let rMid = 0;
  let gMid = 0;
  let bMid = 0;
  let midCount = 0;

  for (let i = 0; i < count; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const lum = Math.min(255, Math.max(0, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
    hist[lum]++;
    sumL += lum;
    if (lum >= 45 && lum <= 215) {
      rMid += r;
      gMid += g;
      bMid += b;
      midCount++;
    }
  }

  const percentile = (p: number): number => {
    const target = count * p;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= target) return i / 255;
    }
    return 1;
  };

  const p02 = percentile(0.02);
  const p98 = percentile(0.98);
  const meanL = sumL / (count * 255);

  // Exposure targets ~0.48 mean luma, clamped safely
  const rawExp = (0.48 - meanL) * 2.1;
  const exposure = Number(Math.max(-1.2, Math.min(1.3, rawExp)).toFixed(2));

  // Highlight / shadow recovery based on dynamic range spread
  const highlights = p98 > 0.88 ? Math.round(-Math.min(48, (p98 - 0.85) * 260)) : 0;
  const shadows = p02 < 0.14 ? Math.round(Math.min(45, (0.16 - p02) * 220)) : 12;
  const contrast = p98 - p02 < 0.65 ? Math.round(Math.min(24, (0.7 - (p98 - p02)) * 50)) : 6;
  const whites = p98 < 0.84 ? Math.round(Math.min(22, (0.88 - p98) * 80)) : 0;
  const blacks = p02 > 0.08 ? Math.round(-Math.min(18, (p02 - 0.05) * 90)) : 0;

  // Gentle gray-world midtone WB correction (capped at +/-28 so sunsets/skin stay natural)
  let temperature = 0;
  let tint = 0;
  if (midCount > 0) {
    const rm = rMid / midCount;
    const gm = gMid / midCount;
    const bm = bMid / midCount;
    const avg = (rm + gm + bm) / 3 || 1;
    temperature = Math.round(Math.max(-28, Math.min(28, ((bm - rm) / avg) * 42)));
    tint = Math.round(Math.max(-18, Math.min(18, ((gm - (rm + bm) * 0.5) / avg) * -32)));
  }

  return { exposure, contrast, highlights, shadows, whites, blacks, temperature, tint };
}

export function analyzeImageAutoTone(img: HTMLImageElement): Partial<BasicSettings> {
  const size = 160;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (!ctx) return {};
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  return computeAutoToneFromRgba(data);
}
