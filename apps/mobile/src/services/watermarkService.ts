/**
 * Text & PNG Logo Watermark Compositor for AMEZI Lumina Mobile.
 * Supports 9-point anchor positioning, percentage scaling, opacity, and margin clamping.
 */

import type { WatermarkPosition, WatermarkSettings } from "../types/mobile";

export interface WatermarkRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function computeWatermarkRect(
  imgW: number,
  imgH: number,
  boxW: number,
  boxH: number,
  position: WatermarkPosition,
  marginPct: number,
  offsetXPct = 0,
  offsetYPct = 0
): WatermarkRect {
  const shortEdge = Math.min(imgW, imgH);
  const margin = Math.round((Math.max(0, Math.min(20, marginPct)) / 100) * shortEdge);

  const [vAlign, hAlign] = position === "center"
    ? ["mid", "center"]
    : (position.split("-") as [string, string]);

  let x = margin;
  if (hAlign === "center") x = Math.round((imgW - boxW) / 2);
  else if (hAlign === "right") x = Math.round(imgW - boxW - margin);

  let y = margin;
  if (vAlign === "mid") y = Math.round((imgH - boxH) / 2);
  else if (vAlign === "bottom") y = Math.round(imgH - boxH - margin);

  const dx = Math.round((Math.max(-50, Math.min(50, offsetXPct || 0)) / 100) * imgW);
  const dy = Math.round((Math.max(-50, Math.min(50, offsetYPct || 0)) / 100) * imgH);
  x += dx;
  y += dy;

  return {
    x: Math.max(0, Math.min(imgW - boxW, x)),
    y: Math.max(0, Math.min(imgH - boxH, y)),
    w: boxW,
    h: boxH,
  };
}

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load watermark logo"));
    img.src = src;
  });
}

export async function applyWatermarkToCanvas(
  canvas: HTMLCanvasElement,
  wm: WatermarkSettings
): Promise<void> {
  if (!wm || wm.mode === "off") return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const shortEdge = Math.min(w, h);
  const opacity = Math.max(0.05, Math.min(1, (wm.opacity ?? 75) / 100));

  ctx.save();
  ctx.globalAlpha = opacity;

  if (wm.mode === "text" && wm.text.trim()) {
    const fontPx = Math.max(14, Math.round(((wm.sizePct ?? 4) / 100) * shortEdge));
    ctx.font = `700 ${fontPx}px "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.textBaseline = "top";
    const metrics = ctx.measureText(wm.text.trim());
    const boxW = Math.ceil(metrics.width);
    const boxH = Math.ceil(fontPx * 1.15);
    const rect = computeWatermarkRect(
      w,
      h,
      boxW,
      boxH,
      wm.position,
      wm.marginPct ?? 3,
      wm.offsetXPct ?? 0,
      wm.offsetYPct ?? 0
    );

    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = Math.max(2, Math.round(fontPx * 0.16));
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = Math.max(1, Math.round(fontPx * 0.06));
    ctx.fillStyle = wm.textColor || "#ffffff";
    ctx.fillText(wm.text.trim(), rect.x, rect.y);
  } else if (wm.mode === "logo" && wm.logoDataUrl) {
    try {
      const logo = await loadImg(wm.logoDataUrl);
      const targetW = Math.max(24, Math.round(((wm.sizePct ?? 18) / 100) * w));
      const aspect = logo.naturalHeight > 0 ? logo.naturalWidth / logo.naturalHeight : 1;
      const boxW = targetW;
      const boxH = Math.max(16, Math.round(targetW / aspect));
      const rect = computeWatermarkRect(
      w,
      h,
      boxW,
      boxH,
      wm.position,
      wm.marginPct ?? 3,
      wm.offsetXPct ?? 0,
      wm.offsetYPct ?? 0
    );
      ctx.drawImage(logo, rect.x, rect.y, rect.w, rect.h);
    } catch {
      // ignore corrupted logo
    }
  }

  ctx.restore();
}
