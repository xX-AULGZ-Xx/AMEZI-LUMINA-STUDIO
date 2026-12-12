import { describe, expect, it, beforeEach } from "vitest";
import { computeExportDimensions } from "../services/exportService";
import {
  clampDeckHeightVh,
  DEFAULT_DECK_HEIGHT_VH,
  DEFAULT_TOOL_ORDER,
  loadToolDeckPrefs,
  MAX_DECK_HEIGHT_VH,
  MIN_DECK_HEIGHT_VH,
  normalizeToolDeckPrefs,
  resetToolDeckPrefs,
  saveToolDeckPrefs,
} from "../services/toolDeckPrefs";

describe("Phase 107 — True Cropped Export Dimensions", () => {
  it("computes exact 4:5 portrait dimensions from a 3:2 landscape photo", () => {
    // 3:2 source (6000x4000), 4:5 crop => w = (4/5)/1.5 = 0.533333, h = 1.0
    const res = computeExportDimensions(6000, 4000, 2048, 0, {
      w: (4 / 5) / 1.5,
      h: 1,
    });
    expect(res.h).toBe(2048);
    expect(res.w).toBe(Math.round(2048 * (4 / 5)));
  });

  it("computes exact 1:1 square dimensions from a 3:2 landscape photo", () => {
    const res = computeExportDimensions(5616, 3744, 2048, 0, {
      w: 1 / 1.5,
      h: 1,
    });
    expect(res.w).toBe(2048);
    expect(res.h).toBe(2048);
  });

  it("combines 90-degree rotation with crop correctly without stretching", () => {
    // 3000x2000 rotated 90 deg => 2000x3000; crop half height => 2000x1500 (4:3)
    const res = computeExportDimensions(3000, 2000, 1200, 90, { w: 1, h: 0.5 });
    expect(res.w).toBe(1200);
    expect(res.h).toBe(900);
  });

  it("defaults to uncropped dimensions when crop is omitted", () => {
    const res = computeExportDimensions(3000, 2000, 1500, 0);
    expect(res).toEqual({ w: 1500, h: 1000 });
  });
});

describe("Phase 107 — Adjustable & Customizable Tool Deck Preferences", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => {
          store.set(k, String(v));
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => {
          store.clear();
        },
      },
    });
  });

  it("clamps deck height to valid portrait bounds", () => {
    expect(clampDeckHeightVh(5)).toBe(MIN_DECK_HEIGHT_VH);
    expect(clampDeckHeightVh(95)).toBe(MAX_DECK_HEIGHT_VH);
    expect(clampDeckHeightVh(44.4)).toBe(44);
    expect(clampDeckHeightVh(Number.NaN)).toBe(DEFAULT_DECK_HEIGHT_VH);
  });

  it("prevents hiding all tool tabs", () => {
    const norm = normalizeToolDeckPrefs({
      hiddenTabs: [...DEFAULT_TOOL_ORDER],
    });
    const visible = norm.tabOrder.filter((t) => !norm.hiddenTabs.includes(t));
    expect(visible.length).toBeGreaterThanOrEqual(1);
    expect(visible).toContain("light");
  });

  it("persists and restores custom tab order, hidden tabs, height and collapsed state", () => {
    saveToolDeckPrefs({
      deckHeightVh: 52,
      deckCollapsed: true,
      tabOrder: ["crop", "light", "presets"],
      hiddenTabs: ["fx", "grading"],
    });

    const loaded = loadToolDeckPrefs();
    expect(loaded.deckHeightVh).toBe(52);
    expect(loaded.deckCollapsed).toBe(true);
    expect(loaded.tabOrder.slice(0, 3)).toEqual(["crop", "light", "presets"]);
    expect(loaded.tabOrder.length).toBe(DEFAULT_TOOL_ORDER.length);
    expect(loaded.hiddenTabs).toEqual(["fx", "grading"]);

    const reset = resetToolDeckPrefs();
    expect(reset.deckHeightVh).toBe(DEFAULT_DECK_HEIGHT_VH);
    expect(reset.deckCollapsed).toBe(false);
    expect(reset.hiddenTabs).toEqual([]);
  });
});
