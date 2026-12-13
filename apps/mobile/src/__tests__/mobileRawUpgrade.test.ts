import { describe, expect, it } from "vitest";
import {
  convertAdobeRgbPixelsToSrgb,
  isAdobeRgbRawPreview,
} from "../services/rawPreviewJs";
import { parseXmpPreset, serializeRecipeToXmp } from "../services/xmpParser";
import { computeWatermarkRect } from "../services/watermarkService";

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

describe("Phase 114 — Mobile Adobe RGB RAW & Detail NR XMP", () => {
  it("detects Adobe RGB via ICC header, Interop R03, and DCF 2.0 filename while respecting sRGB", () => {
    const plain = asciiBytes("JFIF plain preview bytes 0123456789");
    const adobeIcc = asciiBytes("ICC_PROFILE Adobe RGB (1998) header");
    const srgbIcc = asciiBytes("ICC_PROFILE sRGB IEC61966-2.1 header");
    const r03 = asciiBytes("EXIF Interop R03 AdobeRGB tag");
    const r98 = asciiBytes("EXIF Interop R98 sRGB tag");

    expect(isAdobeRgbRawPreview(adobeIcc, "IMG_2471.CR2")).toBe(true);
    expect(isAdobeRgbRawPreview(srgbIcc, "_MG_2471.CR2")).toBe(false);
    expect(isAdobeRgbRawPreview(r03, "IMG_2471.CR2")).toBe(true);
    expect(isAdobeRgbRawPreview(r98, "_MG_2471.CR2")).toBe(false);
    expect(isAdobeRgbRawPreview(plain, "_MG_2471.CR2")).toBe(true);
    expect(isAdobeRgbRawPreview(plain, "_DSC0123.ARW")).toBe(true);
    expect(isAdobeRgbRawPreview(plain, "IMG_2471.CR2")).toBe(false);
  });

  it("converts Adobe RGB pixels to sRGB preserving neutral grays and boosting primaries", () => {
    // Pixel 0: neutral gray (128,128,128)
    // Pixel 1: Adobe RGB red (191,51,51) -> expands in sRGB R channel
    // Pixel 2: Adobe RGB saturated green (26,217,26) -> smooth gamut compression without wrap
    const rgba = new Uint8ClampedArray([
      128, 128, 128, 255,
      191, 51, 51, 255,
      26, 217, 26, 255,
    ]);
    convertAdobeRgbPixelsToSrgb(rgba);

    // Neutral gray stays strictly gray (R === G === B) and close to 128
    expect(rgba[0]).toBe(rgba[1]);
    expect(rgba[1]).toBe(rgba[2]);
    expect(Math.abs(rgba[0] - 128)).toBeLessThanOrEqual(3);
    expect(rgba[3]).toBe(255);

    // Red primary expands visibly in sRGB
    expect(rgba[4]).toBeGreaterThan(210);
    // Green primary stays vivid and within valid 0..255
    expect(rgba[9]).toBeGreaterThan(212);
    expect(rgba[8]).toBeGreaterThanOrEqual(0);
  });

  it("parses and serializes Luminance NR, Luminance Detail, and Color NR in XMP presets", () => {
    const xml = serializeRecipeToXmp("Night Clean", {
      detail: {
        sharpening: 0,
        sharpeningRadius: 1.0,
        sharpeningThreshold: 12,
        haloSuppression: 35,
        noiseReduction: 42,
        noiseReductionDetail: 68,
        colorNoiseReduction: 35,
      },
    });
    expect(xml).toContain('crs:LuminanceSmoothing="42"');
    expect(xml).toContain('crs:LuminanceNoiseReductionDetail="68"');
    expect(xml).toContain('crs:ColorNoiseReduction="35"');

    const parsed = parseXmpPreset(xml, "Night_Clean.xmp");
    expect(parsed.recipePatch.detail?.noiseReduction).toBe(42);
    expect(parsed.recipePatch.detail?.noiseReductionDetail).toBe(68);
    expect(parsed.recipePatch.detail?.colorNoiseReduction).toBe(35);
  });

  it("shifts watermark rect by X/Y percentage offsets and clamps cleanly within bounds", () => {
    const base = computeWatermarkRect(1000, 800, 200, 50, "center", 3, 0, 0);
    expect(base).toEqual({ x: 400, y: 375, w: 200, h: 50 });

    const shifted = computeWatermarkRect(1000, 800, 200, 50, "center", 3, 10, -15);
    expect(shifted.x).toBe(500);
    expect(shifted.y).toBe(255);

    // Extreme offsets stay clamped inside [0 .. imgW - boxW] and [0 .. imgH - boxH]
    const clampedPos = computeWatermarkRect(1000, 800, 200, 50, "bottom-right", 3, 50, 50);
    expect(clampedPos.x).toBe(800);
    expect(clampedPos.y).toBe(750);

    const clampedNeg = computeWatermarkRect(1000, 800, 200, 50, "top-left", 3, -50, -50);
    expect(clampedNeg.x).toBe(0);
    expect(clampedNeg.y).toBe(0);
  });
});
