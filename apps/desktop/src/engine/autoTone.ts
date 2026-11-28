import type { BasicSettings } from "../types/studio";

/**
 * Fast (<10ms) Portrait-Safe Auto Tone Analyzer:
 * Samples a 128x128 luminance histogram from the canvas and computes balanced
 * Lightroom-style Basic Tone adjustments while protecting bright studio backdrops
 * and skin highlights from clipping.
 */
export function computePortraitAutoTone(
  sourceCanvas: HTMLCanvasElement,
  currentBasic: BasicSettings
): Partial<BasicSettings> {
  const sampleSize = 128;
  const off = document.createElement("canvas");
  off.width = sampleSize;
  off.height = sampleSize;
  const ctx = off.getContext("2d", { willReadFrequently: true });
  if (!ctx) return {};

  ctx.drawImage(sourceCanvas, 0, 0, sampleSize, sampleSize);
  const data = ctx.getImageData(0, 0, sampleSize, sampleSize).data;

  const hist = new Uint32Array(256);
  // Also track center-weighted subject histogram (middle 60% of frame) so white studio backdrops don't fool exposure!
  const centerHist = new Uint32Array(256);
  let total = 0;
  let centerTotal = 0;
  let satSum = 0;

  const cMin = Math.floor(sampleSize * 0.2);
  const cMax = Math.ceil(sampleSize * 0.8);

  for (let y = 0; y < sampleSize; y++) {
    for (let x = 0; x < sampleSize; x++) {
      const idx = (y * sampleSize + x) * 4;
      const r = data[idx] / 255;
      const g = data[idx + 1] / 255;
      const b = data[idx + 2] / 255;
      const luma = Math.max(0, Math.min(1, 0.2126 * r + 0.7152 * g + 0.0722 * b));
      const bin = Math.min(255, Math.floor(luma * 255));
      hist[bin]++;
      total++;
      if (x >= cMin && x <= cMax && y >= cMin && y <= cMax) {
        centerHist[bin]++;
        centerTotal++;
        satSum += Math.max(r, g, b) - Math.min(r, g, b);
      }
    }
  }

  const percentile = (h: Uint32Array, n: number, p: number): number => {
    const target = n * p;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += h[i];
      if (acc >= target) return i / 255;
    }
    return 1;
  };

  const p02 = percentile(hist, total, 0.02);
  const p10 = percentile(hist, total, 0.10);
  const p50Subject = percentile(centerHist, Math.max(1, centerTotal), 0.50);
  const p92 = percentile(hist, total, 0.92);
  const p98 = percentile(hist, total, 0.98);
  const avgSubjectSat = satSum / Math.max(1, centerTotal);

  // 1. Portrait-Safe Exposure: gently target subject midtone around ~0.52 without over-darkening high-key studio shots
  const targetMid = 0.52;
  const rawExp = Math.log2(targetMid / Math.max(0.12, p50Subject)) * 0.48;
  const exposure = Number(Math.max(-0.85, Math.min(1.1, rawExp)).toFixed(2));

  // 2. Highlights: protect bright highlights & skin speculars cleanly
  const highlights =
    p92 > 0.86 ? Math.round(Math.max(-55, -(p92 - 0.82) * 240)) : Math.round(Math.min(15, (0.78 - p92) * 60));

  // 3. Shadows: lift crushed dark hair/clothing gently
  const shadows =
    p10 < 0.16 ? Math.round(Math.min(48, (0.20 - p10) * 240)) : Math.round(Math.max(-12, (0.22 - p10) * 60));

  // 4. Whites & Blacks: expand dynamic range gently without clipping
  const whites =
    p98 < 0.92 ? Math.round(Math.min(28, (0.95 - p98) * 180)) : Math.round(Math.max(-20, (0.96 - p98) * 220));
  const blacks =
    p02 > 0.06 ? Math.round(Math.max(-32, -(p02 - 0.04) * 200)) : Math.round(Math.min(12, (0.04 - p02) * 160));

  // 5. Natural Contrast & Vibrance pop
  const dynamicSpan = p92 - p10;
  const contrast = Math.round(Math.max(6, Math.min(24, (0.85 - dynamicSpan) * 45 + 10)));
  const vibrance = avgSubjectSat < 0.22 ? Math.round(Math.min(20, (0.26 - avgSubjectSat) * 90)) : 8;

  return {
    ...currentBasic,
    exposure,
    contrast,
    highlights,
    shadows,
    whites,
    blacks,
    vibrance,
  };
}
