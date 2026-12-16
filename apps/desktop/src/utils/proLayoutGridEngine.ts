/**
 * Phase 140: Pro Layout Studio v2.0 — Smart Grid Generator, Align & Distribute, Auto-Fit Photo Ratio.
 */

import type { CatalogItem } from "../types/studio";
import {
  makeLayoutId,
  type ProLayoutElement,
  type ProLayoutPhotoElement,
} from "../types/proLayoutTypes";

export interface GridSlotRect {
  x: number; // 0..1 inside the inner margin box
  y: number;
  w: number;
  h: number;
  colSpan?: number;
  rowSpan?: number;
}

export interface SmartGridVariation {
  id: string;
  label: string;
  /** Returns slot boxes in inner-area normalized [0..1] space given gap ratio g */
  build: (gapX: number, gapY: number) => GridSlotRect[];
}

function makeUniformGrid(cols: number, rows: number, gapX: number, gapY: number, count?: number): GridSlotRect[] {
  const w = (1 - gapX * (cols - 1)) / cols;
  const h = (1 - gapY * (rows - 1)) / rows;
  const slots: GridSlotRect[] = [];
  const limit = count ?? cols * rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (slots.length >= limit) break;
      slots.push({
        x: c * (w + gapX),
        y: r * (h + gapY),
        w,
        h,
      });
    }
  }
  return slots;
}

export const SMART_GRID_VARIATIONS: Record<number, SmartGridVariation[]> = {
  1: [
    { id: "1_full", label: "Full Frame", build: () => [{ x: 0, y: 0, w: 1, h: 1 }] },
    { id: "1_center", label: "Gallery Center", build: () => [{ x: 0.1, y: 0.08, w: 0.8, h: 0.84 }] },
    { id: "1_wide", label: "Cinema Band", build: () => [{ x: 0, y: 0.18, w: 1, h: 0.64 }] },
  ],
  2: [
    { id: "2_side", label: "Side by Side", build: (gx, gy) => makeUniformGrid(2, 1, gx, gy) },
    { id: "2_stack", label: "Top & Bottom", build: (gx, gy) => makeUniformGrid(1, 2, gx, gy) },
    {
      id: "2_hero_l",
      label: "Hero Left (2:1)",
      build: (gx) => [
        { x: 0, y: 0, w: (1 - gx) * 0.64, h: 1 },
        { x: (1 - gx) * 0.64 + gx, y: 0, w: (1 - gx) * 0.36, h: 1 },
      ],
    },
    {
      id: "2_hero_t",
      label: "Hero Top (2:1)",
      build: (_, gy) => [
        { x: 0, y: 0, w: 1, h: (1 - gy) * 0.65 },
        { x: 0, y: (1 - gy) * 0.65 + gy, w: 1, h: (1 - gy) * 0.35 },
      ],
    },
  ],
  3: [
    {
      id: "3_hero_l",
      label: "Hero Left + 2",
      build: (gx, gy) => {
        const lw = (1 - gx) * 0.58;
        const rw = 1 - gx - lw;
        const rh = (1 - gy) * 0.5;
        return [
          { x: 0, y: 0, w: lw, h: 1 },
          { x: lw + gx, y: 0, w: rw, h: rh },
          { x: lw + gx, y: rh + gy, w: rw, h: rh },
        ];
      },
    },
    {
      id: "3_hero_t",
      label: "Hero Top + 2",
      build: (gx, gy) => {
        const th = (1 - gy) * 0.58;
        const bh = 1 - gy - th;
        const bw = (1 - gx) * 0.5;
        return [
          { x: 0, y: 0, w: 1, h: th },
          { x: 0, y: th + gy, w: bw, h: bh },
          { x: bw + gx, y: th + gy, w: bw, h: bh },
        ];
      },
    },
    { id: "3_cols", label: "3 Columns", build: (gx, gy) => makeUniformGrid(3, 1, gx, gy) },
    { id: "3_rows", label: "3 Film Strips", build: (gx, gy) => makeUniformGrid(1, 3, gx, gy) },
  ],
  4: [
    { id: "4_grid", label: "2×2 Classic", build: (gx, gy) => makeUniformGrid(2, 2, gx, gy) },
    {
      id: "4_hero_l",
      label: "Hero Left + 3",
      build: (gx, gy) => {
        const lw = (1 - gx) * 0.6;
        const rw = 1 - gx - lw;
        const rh = (1 - gy * 2) / 3;
        return [
          { x: 0, y: 0, w: lw, h: 1 },
          { x: lw + gx, y: 0, w: rw, h: rh },
          { x: lw + gx, y: rh + gy, w: rw, h: rh },
          { x: lw + gx, y: (rh + gy) * 2, w: rw, h: rh },
        ];
      },
    },
    {
      id: "4_hero_t",
      label: "Hero Top + 3",
      build: (gx, gy) => {
        const th = (1 - gy) * 0.6;
        const bh = 1 - gy - th;
        const bw = (1 - gx * 2) / 3;
        return [
          { x: 0, y: 0, w: 1, h: th },
          { x: 0, y: th + gy, w: bw, h: bh },
          { x: bw + gx, y: th + gy, w: bw, h: bh },
          { x: (bw + gx) * 2, y: th + gy, w: bw, h: bh },
        ];
      },
    },
    {
      id: "4_mosaic",
      label: "Editorial Mosaic",
      build: (gx, gy) => {
        const topH = (1 - gy) * 0.56;
        const botH = 1 - gy - topH;
        const wA = (1 - gx) * 0.62;
        const wB = 1 - gx - wA;
        return [
          { x: 0, y: 0, w: wA, h: topH },
          { x: wA + gx, y: 0, w: wB, h: topH },
          { x: 0, y: topH + gy, w: wB, h: botH },
          { x: wB + gx, y: topH + gy, w: wA, h: botH },
        ];
      },
    },
  ],
  5: [
    {
      id: "5_top2_bot3",
      label: "2 Top + 3 Bottom",
      build: (gx, gy) => {
        const th = (1 - gy) * 0.54;
        const bh = 1 - gy - th;
        const w2 = (1 - gx) / 2;
        const w3 = (1 - gx * 2) / 3;
        return [
          { x: 0, y: 0, w: w2, h: th },
          { x: w2 + gx, y: 0, w: w2, h: th },
          { x: 0, y: th + gy, w: w3, h: bh },
          { x: w3 + gx, y: th + gy, w: w3, h: bh },
          { x: (w3 + gx) * 2, y: th + gy, w: w3, h: bh },
        ];
      },
    },
    {
      id: "5_hero_c",
      label: "Hero Left + 2×2",
      build: (gx, gy) => {
        const lw = (1 - gx) * 0.46;
        const rw = (1 - gx - lw - gx) / 2;
        const rh = (1 - gy) / 2;
        return [
          { x: 0, y: 0, w: lw, h: 1 },
          { x: lw + gx, y: 0, w: rw, h: rh },
          { x: lw + gx + rw + gx, y: 0, w: rw, h: rh },
          { x: lw + gx, y: rh + gy, w: rw, h: rh },
          { x: lw + gx + rw + gx, y: rh + gy, w: rw, h: rh },
        ];
      },
    },
  ],
  6: [
    { id: "6_3x2", label: "3×2 Storyboard", build: (gx, gy) => makeUniformGrid(3, 2, gx, gy) },
    { id: "6_2x3", label: "2×3 Vertical", build: (gx, gy) => makeUniformGrid(2, 3, gx, gy) },
    {
      id: "6_hero_t",
      label: "Hero Top + 5",
      build: (gx, gy) => {
        const th = (1 - gy) * 0.56;
        const bh = (1 - gy - th - gy) / 2;
        const w2 = (1 - gx) / 2;
        const w3 = (1 - gx * 2) / 3;
        return [
          { x: 0, y: 0, w: 1, h: th },
          { x: 0, y: th + gy, w: w2, h: bh },
          { x: w2 + gx, y: th + gy, w: w2, h: bh },
          { x: 0, y: th + gy + bh + gy, w: w3, h: bh },
          { x: w3 + gx, y: th + gy + bh + gy, w: w3, h: bh },
          { x: (w3 + gx) * 2, y: th + gy + bh + gy, w: w3, h: bh },
        ];
      },
    },
  ],
  7: [
    {
      id: "7_editorial",
      label: "1 Hero + 6",
      build: (gx, gy) => {
        const th = (1 - gy) * 0.45;
        const bh = (1 - gy - th - gy) / 2;
        const w3 = (1 - gx * 2) / 3;
        return [
          { x: 0, y: 0, w: 1, h: th },
          { x: 0, y: th + gy, w: w3, h: bh },
          { x: w3 + gx, y: th + gy, w: w3, h: bh },
          { x: (w3 + gx) * 2, y: th + gy, w: w3, h: bh },
          { x: 0, y: th + gy + bh + gy, w: w3, h: bh },
          { x: w3 + gx, y: th + gy + bh + gy, w: w3, h: bh },
          { x: (w3 + gx) * 2, y: th + gy + bh + gy, w: w3, h: bh },
        ];
      },
    },
  ],
  8: [
    { id: "8_4x2", label: "4×2 Spread", build: (gx, gy) => makeUniformGrid(4, 2, gx, gy) },
    { id: "8_2x4", label: "2×4 Portrait", build: (gx, gy) => makeUniformGrid(2, 4, gx, gy) },
  ],
  9: [
    { id: "9_3x3", label: "3×3 Gallery", build: (gx, gy) => makeUniformGrid(3, 3, gx, gy) },
  ],
};

export function generateSmartGridElements(
  count: number,
  variantIndex: number,
  marginPct: number,
  gapPct: number,
  existingPhotos: ProLayoutPhotoElement[],
  sourceItems: CatalogItem[]
): ProLayoutPhotoElement[] {
  const clampedCount = Math.max(1, Math.min(9, Math.round(count)));
  const variations = SMART_GRID_VARIATIONS[clampedCount] ?? SMART_GRID_VARIATIONS[4];
  const chosen = variations[variantIndex % variations.length];

  const m = Math.max(0, Math.min(0.2, marginPct / 100));
  const innerW = Math.max(0.2, 1 - m * 2);
  const innerH = Math.max(0.2, 1 - m * 2);
  const gNorm = Math.max(0, Math.min(0.12, gapPct / 100));
  const gapX = gNorm / innerW;
  const gapY = gNorm / innerH;

  const rects = chosen.build(gapX, gapY);
  return rects.map((r, idx) => {
    const prev = existingPhotos[idx];
    const fallbackItem = sourceItems.length > 0 ? sourceItems[idx % sourceItems.length].id : null;
    return {
      id: prev?.id ?? makeLayoutId("ph"),
      name: `Grid Photo ${idx + 1}`,
      type: "photo",
      x: Number((m + r.x * innerW).toFixed(4)),
      y: Number((m + r.y * innerH).toFixed(4)),
      w: Number((r.w * innerW).toFixed(4)),
      h: Number((r.h * innerH).toFixed(4)),
      rotationDeg: 0,
      opacity: prev?.opacity ?? 1,
      locked: false,
      hidden: false,
      zIndex: idx + 1,
      itemId: prev?.itemId ?? fallbackItem,
      panX: prev?.panX ?? 0,
      panY: prev?.panY ?? 0,
      zoom: prev?.zoom ?? 1,
      maskShape: prev?.maskShape ?? "rect",
      radiusPx: prev?.radiusPx ?? 0,
      borderWidth: prev?.borderWidth ?? 0,
      borderColor: prev?.borderColor ?? "#ffffff",
      shadow: prev?.shadow ?? false,
    };
  });
}

export type AlignMode = "left" | "centerH" | "right" | "top" | "centerV" | "bottom";
export type DistributeAxis = "horizontal" | "vertical";

export function alignElements(
  elements: ProLayoutElement[],
  selectedIds: string[],
  mode: AlignMode
): ProLayoutElement[] {
  const targets = elements.filter((e) => selectedIds.includes(e.id) && !e.locked);
  if (targets.length === 0) return elements;

  // Single selection aligns to full canvas [0..1]; multi-selection aligns to selection bounding box
  const minX = targets.length === 1 ? 0 : Math.min(...targets.map((e) => e.x));
  const maxX = targets.length === 1 ? 1 : Math.max(...targets.map((e) => e.x + e.w));
  const minY = targets.length === 1 ? 0 : Math.min(...targets.map((e) => e.y));
  const maxY = targets.length === 1 ? 1 : Math.max(...targets.map((e) => e.y + e.h));
  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;

  const selSet = new Set(targets.map((e) => e.id));
  return elements.map((el) => {
    if (!selSet.has(el.id)) return el;
    if (mode === "left") return { ...el, x: minX };
    if (mode === "centerH") return { ...el, x: midX - el.w * 0.5 };
    if (mode === "right") return { ...el, x: maxX - el.w };
    if (mode === "top") return { ...el, y: minY };
    if (mode === "centerV") return { ...el, y: midY - el.h * 0.5 };
    return { ...el, y: maxY - el.h };
  });
}

export function distributeElements(
  elements: ProLayoutElement[],
  selectedIds: string[],
  axis: DistributeAxis
): ProLayoutElement[] {
  const targets = elements.filter((e) => selectedIds.includes(e.id) && !e.locked);
  if (targets.length < 3) return elements;

  const updates = new Map<string, { x?: number; y?: number }>();
  if (axis === "horizontal") {
    const sorted = [...targets].sort((a, b) => a.x - b.x);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalSpan = last.x + last.w - first.x;
    const sumW = sorted.reduce((acc, e) => acc + e.w, 0);
    const gap = (totalSpan - sumW) / (sorted.length - 1);
    let cursor = first.x;
    for (const el of sorted) {
      updates.set(el.id, { x: cursor });
      cursor += el.w + gap;
    }
  } else {
    const sorted = [...targets].sort((a, b) => a.y - b.y);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const totalSpan = last.y + last.h - first.y;
    const sumH = sorted.reduce((acc, e) => acc + e.h, 0);
    const gap = (totalSpan - sumH) / (sorted.length - 1);
    let cursor = first.y;
    for (const el of sorted) {
      updates.set(el.id, { y: cursor });
      cursor += el.h + gap;
    }
  }

  return elements.map((el) => {
    const patch = updates.get(el.id);
    return patch ? { ...el, ...patch } : el;
  });
}

export function autoFitPhotoFrameRatio(
  el: ProLayoutPhotoElement,
  item: CatalogItem | undefined,
  canvasWidthPx: number,
  canvasHeightPx: number
): ProLayoutPhotoElement {
  if (!item || !item.width || !item.height) return el;
  const photoRatio = item.width / item.height;
  const curPxW = el.w * canvasWidthPx;
  const curPxH = el.h * canvasHeightPx;
  const area = curPxW * curPxH;
  // Preserve visual area while snapping frame to photo's natural aspect ratio
  let newPxW = Math.sqrt(area * photoRatio);
  let newPxH = newPxW / photoRatio;
  if (newPxW > canvasWidthPx * 0.94) {
    newPxW = canvasWidthPx * 0.94;
    newPxH = newPxW / photoRatio;
  }
  if (newPxH > canvasHeightPx * 0.94) {
    newPxH = canvasHeightPx * 0.94;
    newPxW = newPxH * photoRatio;
  }
  const nw = Math.max(0.08, Math.min(0.96, newPxW / canvasWidthPx));
  const nh = Math.max(0.08, Math.min(0.96, newPxH / canvasHeightPx));
  const cx = el.x + el.w * 0.5;
  const cy = el.y + el.h * 0.5;
  return {
    ...el,
    w: Number(nw.toFixed(4)),
    h: Number(nh.toFixed(4)),
    x: Number(Math.max(0.01, Math.min(0.99 - nw, cx - nw * 0.5)).toFixed(4)),
    y: Number(Math.max(0.01, Math.min(0.99 - nh, cy - nh * 0.5)).toFixed(4)),
    panX: 0,
    panY: 0,
    zoom: 1,
  };
}
