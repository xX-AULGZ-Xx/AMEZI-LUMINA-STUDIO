import React, { useEffect, useRef } from "react";
import { loadHtmlImage } from "../services/exportService";
import { applyWatermarkToCanvas } from "../services/watermarkService";
import type { WatermarkSettings } from "../types/mobile";

interface WatermarkPreviewCanvasProps {
  previewUrl?: string;
  watermark: WatermarkSettings;
  maxHeight?: number;
  onOffsetChange?: (offsetXPct: number, offsetYPct: number) => void;
}

/**
 * Live WYSIWYG Watermark Preview Canvas.
 * Uses the exact same applyWatermarkToCanvas() renderer as ExportModal / exportService,
 * so position, size %, opacity %, margin %, drop shadow, and PNG logo match exported files 1:1.
 */
export const WatermarkPreviewCanvas: React.FC<WatermarkPreviewCanvasProps> = ({
  previewUrl,
  watermark,
  maxHeight = 190,
  onOffsetChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cachedImgRef = useRef<{ url: string; img: HTMLImageElement } | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origOffX: number;
    origOffY: number;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;

    const renderPreview = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      let img: HTMLImageElement | null = null;
      if (previewUrl) {
        if (cachedImgRef.current?.url === previewUrl) {
          img = cachedImgRef.current.img;
        } else {
          try {
            img = await loadHtmlImage(previewUrl);
            if (!cancelled) {
              cachedImgRef.current = { url: previewUrl, img };
            }
          } catch {
            img = null;
          }
        }
      }
      if (cancelled) return;

      const maxEdge = 720;
      let w = 600;
      let h = 400;
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const sc = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
        w = Math.max(1, Math.round(img.naturalWidth * sc));
        h = Math.max(1, Math.round(img.naturalHeight * sc));
      }

      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.clearRect(0, 0, w, h);
      if (img) {
        ctx.drawImage(img, 0, 0, w, h);
      } else {
        // Studio sample backdrop when Library has no photos yet
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, "#1c2536");
        grad.addColorStop(0.5, "#2b374d");
        grad.addColorStop(1, "#121722");
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        ctx.strokeStyle = "rgba(255,255,255,0.08)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(w / 3, 0); ctx.lineTo(w / 3, h);
        ctx.moveTo((2 * w) / 3, 0); ctx.lineTo((2 * w) / 3, h);
        ctx.moveTo(0, h / 3); ctx.lineTo(w, h / 3);
        ctx.moveTo(0, (2 * h) / 3); ctx.lineTo(w, (2 * h) / 3);
        ctx.stroke();

        ctx.fillStyle = "rgba(255,255,255,0.35)";
        ctx.font = "600 18px sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("LIVE WATERMARK PREVIEW", w / 2, h / 2);
      }

      if (watermark.mode !== "off") {
        await applyWatermarkToCanvas(canvas, watermark);
      }
    };

    void renderPreview();
    return () => {
      cancelled = true;
    };
  }, [
    previewUrl,
    watermark.mode,
    watermark.text,
    watermark.textColor,
    watermark.logoDataUrl,
    watermark.position,
    watermark.sizePct,
    watermark.opacity,
    watermark.marginPct,
    watermark.offsetXPct,
    watermark.offsetYPct,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!onOffsetChange || watermark.mode === "off") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      origOffX: watermark.offsetXPct ?? 0,
      origOffY: watermark.offsetYPct ?? 0,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !onOffsetChange) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dxPct = ((e.clientX - drag.startX) / rect.width) * 100;
    const dyPct = ((e.clientY - drag.startY) / rect.height) * 100;
    const nextX = Math.max(-50, Math.min(50, Math.round(drag.origOffX + dxPct)));
    const nextY = Math.max(-50, Math.min(50, Math.round(drag.origOffY + dyPct)));
    onOffsetChange(nextX, nextY);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
    }
  };

  const offX = Math.round(watermark.offsetXPct ?? 0);
  const offY = Math.round(watermark.offsetYPct ?? 0);

  return (
    <div
      style={{
        width: "100%",
        background: "#070a0f",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: 6,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 4,
      }}
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{
          width: "auto",
          height: "auto",
          maxWidth: "100%",
          maxHeight,
          borderRadius: 4,
          display: "block",
          touchAction: onOffsetChange ? "none" : "auto",
          cursor: onOffsetChange ? "grab" : "default",
        }}
      />
      <div style={{ fontSize: 10, color: "var(--text-2)" }}>
        Live Preview ({watermark.position}
        {offX !== 0 || offY !== 0 ? ` · X ${offX > 0 ? `+${offX}` : offX}%, Y ${offY > 0 ? `+${offY}` : offY}%` : ""}
        {" · "}
        {watermark.sizePct}% · {watermark.opacity}%{onOffsetChange ? " · Drag to move" : ""})
      </div>
    </div>
  );
};
