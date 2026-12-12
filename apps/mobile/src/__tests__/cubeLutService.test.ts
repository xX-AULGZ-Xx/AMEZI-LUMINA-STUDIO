import { describe, expect, it } from "vitest";
import { parseCubeText } from "../services/cubeLutService";
import { computeMobileLensAutoScale } from "../services/mobileDevelopRenderer";

describe("cubeLutService & mobile lens auto-crop", () => {
  it("parses a valid 2x2x2 3D .cube LUT with TITLE and DOMAIN bounds", () => {
    const cube = [
      "# Test identity 2^3 LUT",
      'TITLE "Fuji Classic Test"',
      "LUT_3D_SIZE 2",
      "DOMAIN_MIN 0.0 0.0 0.0",
      "DOMAIN_MAX 1.0 1.0 1.0",
      "0.0 0.0 0.0",
      "1.0 0.0 0.0",
      "0.0 1.0 0.0",
      "1.0 1.0 0.0",
      "0.0 0.0 1.0",
      "1.0 0.0 1.0",
      "0.0 1.0 1.0",
      "1.0 1.0 1.0",
    ].join("\n");

    const parsed = parseCubeText(cube, "fallback.cube");
    expect(parsed.name).toBe("Fuji Classic Test");
    expect(parsed.size).toBe(2);
    expect(parsed.data.length).toBe(2 * 2 * 2 * 3);
    expect(parsed.data[0]).toBe(0);
    expect(parsed.data[parsed.data.length - 1]).toBe(1);
  });

  it("rejects truncated or malformed .cube text", () => {
    expect(() => parseCubeText("LUT_3D_SIZE 17\n0 0 0\n1 1 1\n")).toThrow(/Incomplete/i);
  });

  it("computes >= 1.0 auto-crop scale for radial distortion k1", () => {
    expect(computeMobileLensAutoScale(0)).toBe(1.0);
    expect(computeMobileLensAutoScale(-0.18)).toBeGreaterThan(1.05);
    expect(computeMobileLensAutoScale(0.15)).toBe(1.0);
  });
});
