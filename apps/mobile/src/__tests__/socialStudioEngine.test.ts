import { describe, expect, it } from "vitest";
import {
  COLLAGE_TEMPLATES,
  computeCollageSlots,
  getAspectDimensions,
  parseMobilePhotoExif,
  type CollageAspectRatio,
} from "../services/socialStudioEngine";

describe("socialStudioEngine", () => {
  it("parses structured EXIF fields from MobilePhoto cameraModel & exifSummary", () => {
    const parsed = parseMobilePhotoExif({
      cameraModel: "Canon EOS 5D Mark II",
      exifSummary: "ISO 1250 · 165mm · f/2.8 · 1/125 sec · EF70-200mm f/2.8L",
    });
    expect(parsed.camera).toBe("Canon EOS 5D Mark II");
    expect(parsed.iso).toBe("ISO 1250");
    expect(parsed.focal).toBe("165mm");
    expect(parsed.aperture).toBe("f/2.8");
    expect(parsed.shutter).toBe("1/125s");
    expect(parsed.lens).toContain("EF70-200mm");
  });

  it("handles empty or missing EXIF gracefully", () => {
    const parsed = parseMobilePhotoExif(null);
    expect(parsed.camera).toBe("");
    expect(parsed.iso).toBe("");
    expect(parsed.aperture).toBe("");
  });

  it("computes valid in-bounds slots for all 12 templates across all 5 aspect ratios", () => {
    const ratios: CollageAspectRatio[] = ["4:5", "9:16", "1:1", "4:6", "6:4"];
    for (const ratio of ratios) {
      const { width, height } = getAspectDimensions(ratio, 2048);
      expect(Math.max(width, height)).toBe(2048);
      for (const tpl of COLLAGE_TEMPLATES) {
        const slots = computeCollageSlots(tpl.id, width, height, 16, 6, 120);
        expect(slots.length).toBe(tpl.slots);
        for (const s of slots) {
          expect(s.w).toBeGreaterThan(20);
          expect(s.h).toBeGreaterThan(20);
          expect(s.x).toBeGreaterThanOrEqual(0);
          expect(s.y).toBeGreaterThanOrEqual(0);
          expect(s.x + s.w).toBeLessThanOrEqual(width + 1);
          expect(s.y + s.h).toBeLessThanOrEqual(height + 1);
        }
      }
    }
  });
});
