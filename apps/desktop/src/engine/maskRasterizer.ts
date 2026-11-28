/**
 * Fast Client-Side 512px Mask Rasterizer & RGBA Channel Packer for WebGL2.
 * Packs up to 8 LocalMaskLayers (Radial, Linear, Brush Paint/Erase, AI Subject/Background/Skin)
 * into two 512x512 RGBA Uint8Array buffers (pack0 = masks 0..3, pack1 = masks 4..7).
 */

import type { LocalMaskLayer } from "../types/studio";

const MASK_RES = 1024;

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

let sharedCanvas: HTMLCanvasElement | null = null;
let sharedCtx: CanvasRenderingContext2D | null = null;
let strokeCanvas: HTMLCanvasElement | null = null;
let strokeCtx: CanvasRenderingContext2D | null = null;

function ensureCanvases(): [CanvasRenderingContext2D, CanvasRenderingContext2D] {
  if (!sharedCanvas) {
    sharedCanvas = document.createElement("canvas");
    sharedCanvas.width = MASK_RES;
    sharedCanvas.height = MASK_RES;
    sharedCtx = sharedCanvas.getContext("2d", { willReadFrequently: true })!;
  }
  if (!strokeCanvas) {
    strokeCanvas = document.createElement("canvas");
    strokeCanvas.width = MASK_RES;
    strokeCanvas.height = MASK_RES;
    strokeCtx = strokeCanvas.getContext("2d", { willReadFrequently: true })!;
  }
  return [sharedCtx!, strokeCtx!];
}

function rasterizeSingleMask(
  layer: LocalMaskLayer,
  aiImages: Record<string, HTMLImageElement>
): Uint8Array {
  const out = new Uint8Array(MASK_RES * MASK_RES);
  if (!layer.enabled || layer.opacity <= 1e-4) return out;

  const inv = layer.invert;
  const op = Math.max(0, Math.min(1, layer.opacity));
  const base = new Float32Array(MASK_RES * MASK_RES);

  // 1. Base Mask (Radial, Linear, AI Subject/Background/Skin, or empty for pure Brush)
  if (layer.type === "radial") {
    const { cx, cy, rx, ry, angleDeg } = layer.radial;
    const rad = (angleDeg * Math.PI) / 180;
    const ca = Math.cos(rad);
    const sa = Math.sin(rad);
    const invRx = 1 / Math.max(1e-4, rx);
    const invRy = 1 / Math.max(1e-4, ry);
    const inner = Math.max(0, 1 - layer.feather);

    for (let y = 0; y < MASK_RES; y++) {
      const ny = y / (MASK_RES - 1);
      const dy = ny - cy;
      const rowOff = y * MASK_RES;
      for (let x = 0; x < MASK_RES; x++) {
        const nx = x / (MASK_RES - 1);
        const dx = nx - cx;
        const rxc = (dx * ca + dy * sa) * invRx;
        const ryc = (-dx * sa + dy * ca) * invRy;
        const dist = Math.sqrt(rxc * rxc + ryc * ryc);
        base[rowOff + x] = 1 - smoothstep(inner, 1.0001, dist);
      }
    }
  } else if (layer.type === "linear") {
    const { x0, y0, x1, y1 } = layer.linear;
    const vx = x1 - x0;
    const vy = y1 - y0;
    const invLen2 = 1 / Math.max(1e-6, vx * vx + vy * vy);

    for (let y = 0; y < MASK_RES; y++) {
      const ny = y / (MASK_RES - 1);
      const dy = ny - y0;
      const rowOff = y * MASK_RES;
      for (let x = 0; x < MASK_RES; x++) {
        const nx = x / (MASK_RES - 1);
        const t = ((nx - x0) * vx + dy * vy) * invLen2;
        base[rowOff + x] = 1 - smoothstep(0, 1, t);
      }
    }
  } else if (
    layer.type === "ai_subject" ||
    layer.type === "ai_background" ||
    layer.type === "ai_skin" ||
    layer.type === "ai_hair" ||
    layer.type === "ai_clothing"
  ) {
    const [ctx] = ensureCanvases();
    ctx.clearRect(0, 0, MASK_RES, MASK_RES);
    const kind =
      layer.type === "ai_skin"
        ? "skin"
        : layer.type === "ai_hair"
          ? "hair"
          : layer.type === "ai_clothing"
            ? "clothing"
            : layer.type === "ai_background"
              ? "background"
              : "subject";
    const aiImg = aiImages[kind];
    if (aiImg && aiImg.complete && aiImg.naturalWidth > 0) {
      ctx.save();
      const blurPx = layer.feather > 0.05 ? layer.feather * 4.0 : 0;
      ctx.filter = blurPx > 0 ? `blur(${blurPx.toFixed(1)}px)` : "none";
      ctx.drawImage(aiImg, 0, 0, MASK_RES, MASK_RES);
      ctx.restore();
      const imgData = ctx.getImageData(0, 0, MASK_RES, MASK_RES).data;
      for (let i = 0; i < MASK_RES * MASK_RES; i++) {
        base[i] = imgData[i * 4] / 255;
      }
    }
  }

  // 2. Invert (applied before Add/Subtract refinement strokes so +Brush always adds to visible mask)
  if (inv) {
    for (let i = 0; i < MASK_RES * MASK_RES; i++) {
      base[i] = 1 - base[i];
    }
  }

  // 3. Universal Add / Subtract Brush Refinement Strokes on ANY Mask Layer
  if (layer.strokes && layer.strokes.length > 0) {
    const [, sCtx] = ensureCanvases();
    for (const stroke of layer.strokes) {
      if (!stroke.points.length) continue;
      sCtx.clearRect(0, 0, MASK_RES, MASK_RES);
      const radPx = Math.max(2, stroke.radius * MASK_RES);
      const blurPx = stroke.feather > 0.05 ? Math.max(1, radPx * stroke.feather * 0.45) : 0;
      sCtx.save();
      sCtx.filter = blurPx > 0 ? `blur(${blurPx.toFixed(1)}px)` : "none";
      sCtx.strokeStyle = "#ffffff";
      sCtx.fillStyle = "#ffffff";
      sCtx.lineCap = "round";
      sCtx.lineJoin = "round";
      sCtx.lineWidth = radPx * 2;
      if (stroke.points.length === 1) {
        sCtx.beginPath();
        sCtx.arc(stroke.points[0][0] * MASK_RES, stroke.points[0][1] * MASK_RES, radPx, 0, Math.PI * 2);
        sCtx.fill();
      } else {
        sCtx.beginPath();
        sCtx.moveTo(stroke.points[0][0] * MASK_RES, stroke.points[0][1] * MASK_RES);
        for (let i = 1; i < stroke.points.length; i++) {
          sCtx.lineTo(stroke.points[i][0] * MASK_RES, stroke.points[i][1] * MASK_RES);
        }
        sCtx.stroke();
      }
      sCtx.restore();

      const sData = sCtx.getImageData(0, 0, MASK_RES, MASK_RES).data;
      if (stroke.erase) {
        for (let i = 0; i < MASK_RES * MASK_RES; i++) {
          const sa = sData[i * 4 + 3] / 255;
          if (sa > 0) base[i] = base[i] * (1 - sa);
        }
      } else {
        for (let i = 0; i < MASK_RES * MASK_RES; i++) {
          const sa = sData[i * 4 + 3] / 255;
          if (sa > base[i]) base[i] = sa;
        }
      }
    }
  }

  // 4. Opacity & quantize to Uint8
  for (let i = 0; i < MASK_RES * MASK_RES; i++) {
    out[i] = Math.round(Math.max(0, Math.min(1, base[i] * op)) * 255);
  }
  return out;
}

export function packMasksToRgba(
  masks: LocalMaskLayer[],
  aiImages: Record<string, HTMLImageElement>
): { pack0: Uint8Array; pack1: Uint8Array; width: number; height: number } {
  const pack0 = new Uint8Array(MASK_RES * MASK_RES * 4);
  const pack1 = new Uint8Array(MASK_RES * MASK_RES * 4);
  const count = Math.min(8, masks.length);

  for (let i = 0; i < count; i++) {
    const ch = rasterizeSingleMask(masks[i], aiImages);
    const target = i < 4 ? pack0 : pack1;
    const chIdx = i % 4;
    for (let p = 0; p < MASK_RES * MASK_RES; p++) {
      target[p * 4 + chIdx] = ch[p];
    }
  }

  return { pack0, pack1, width: MASK_RES, height: MASK_RES };
}
