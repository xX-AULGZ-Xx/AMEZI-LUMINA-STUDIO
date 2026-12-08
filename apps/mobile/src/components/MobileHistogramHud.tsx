import React, { useEffect, useRef } from "react";
import type { MobilePhoto } from "../types/mobile";

export type HudMode = "histogram" | "exif" | "hidden";

interface MobileHistogramHudProps {
  mode: HudMode;
  onCycleMode: () => void;
  sourceCanvas: HTMLCanvasElement | null;
  renderTick: number;
  photo: MobilePhoto;
  showClipping: boolean;
  onToggleClipping: () => void;
}

export const MobileHistogramHud: React.FC<MobileHistogramHudProps> = ({
  mode,
  onCycleMode,
  sourceCanvas,
  renderTick,
  photo,
  showClipping,
  onToggleClipping,
}) => {
  const histRef = useRef<HTMLCanvasElement | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (mode !== "histogram" || !sourceCanvas || !histRef.current) return;
    const timer = window.setTimeout(() => {
      const dst = histRef.current;
      if (!dst || !sourceCanvas || sourceCanvas.width === 0 || sourceCanvas.height === 0) return;

      if (!sampleCanvasRef.current) {
        sampleCanvasRef.current = document.createElement("canvas");
        sampleCanvasRef.current.width = 96;
        sampleCanvasRef.current.height = 64;
      }
      const smp = sampleCanvasRef.current;
      const sctx = smp.getContext("2d", { willReadFrequently: true });
      if (!sctx) return;

      try {
        sctx.drawImage(sourceCanvas, 0, 0, 96, 64);
        const data = sctx.getImageData(0, 0, 96, 64).data;
        const rBins = new Uint32Array(64);
        const gBins = new Uint32Array(64);
        const bBins = new Uint32Array(64);
        let maxCount = 1;
        for (let i = 0; i < data.length; i += 4) {
          const ri = data[i] >> 2;
          const gi = data[i + 1] >> 2;
          const bi = data[i + 2] >> 2;
          rBins[ri]++;
          gBins[gi]++;
          bBins[bi]++;
        }
        // Ignore extreme 0 and 63 spikes when scaling height so midtones stay readable
        for (let i = 1; i < 63; i++) {
          if (rBins[i] > maxCount) maxCount = rBins[i];
          if (gBins[i] > maxCount) maxCount = gBins[i];
          if (bBins[i] > maxCount) maxCount = bBins[i];
        }

        const ctx = dst.getContext("2d");
        if (!ctx) return;
        const w = dst.width;
        const h = dst.height;
        ctx.clearRect(0, 0, w, h);

        // Subtle Lightroom 25%/50%/75% zone gridlines
        ctx.strokeStyle = "rgba(255,255,255,0.08)";
        ctx.lineWidth = 1;
        for (const frac of [0.25, 0.5, 0.75]) {
          const gx = Math.round(w * frac) + 0.5;
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, h);
          ctx.stroke();
        }

        const drawChannel = (bins: Uint32Array, fill: string) => {
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let i = 0; i < 64; i++) {
            const x = (i / 63) * w;
            const norm = Math.min(1, bins[i] / maxCount);
            const y = h - norm * (h - 2);
            ctx.lineTo(x, y);
          }
          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
        };

        ctx.globalCompositeOperation = "lighter";
        drawChannel(rBins, "rgba(239, 68, 68, 0.55)");
        drawChannel(gBins, "rgba(34, 197, 94, 0.55)");
        drawChannel(bBins, "rgba(56, 189, 248, 0.55)");
        ctx.globalCompositeOperation = "source-over";
      } catch {
        // ignore tainted canvas edge case
      }
    }, 65);
    return () => window.clearTimeout(timer);
  }, [mode, sourceCanvas, renderTick]);

  if (mode === "hidden") return null;

  return (
    <div
      style={{
        position: "absolute",
        top: 8,
        left: 8,
        zIndex: 8,
        display: "flex",
        flexDirection: "column",
        gap: 4,
        pointerEvents: "auto",
      }}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      {mode === "histogram" ? (
        <div
          style={{
            background: "rgba(18, 20, 24, 0.78)",
            border: "1px solid rgba(255,255,255,0.14)",
            borderRadius: 6,
            padding: "4px 6px",
            display: "flex",
            flexDirection: "column",
            gap: 3,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <span
              onClick={onCycleMode}
              style={{
                fontSize: 9,
                fontWeight: 700,
                color: "var(--text-2)",
                letterSpacing: "0.05em",
                cursor: "pointer",
              }}
              title="Tap to switch to EXIF Info"
            >
              HISTOGRAM
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleClipping();
              }}
              style={{
                background: showClipping ? "rgba(239, 68, 68, 0.28)" : "rgba(255,255,255,0.08)",
                border: `1px solid ${showClipping ? "#ef4444" : "rgba(255,255,255,0.16)"}`,
                color: showClipping ? "#fca5a5" : "var(--text-1)",
                borderRadius: 4,
                padding: "1px 5px",
                fontSize: 9,
                fontWeight: 700,
                cursor: "pointer",
              }}
              title="Toggle Highlight/Shadow Clipping Warning"
            >
              ▲ Clip
            </button>
          </div>
          <canvas
            ref={histRef}
            width={132}
            height={44}
            onClick={onCycleMode}
            style={{ width: 132, height: 44, display: "block", cursor: "pointer" }}
          />
        </div>
      ) : (
        <div
          onClick={onCycleMode}
          style={{
            background: "rgba(18, 20, 24, 0.84)",
            border: "1px solid rgba(255,255,255,0.14)",
            borderRadius: 6,
            padding: "6px 8px",
            fontSize: 10.5,
            lineHeight: 1.45,
            color: "var(--text-0)",
            fontVariantNumeric: "tabular-nums",
            maxWidth: 210,
            cursor: "pointer",
          }}
          title="Tap to hide overlay"
        >
          <div style={{ fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {photo.fileName}
          </div>
          <div style={{ color: "var(--text-1)", fontSize: 10 }}>
            {photo.width > 0 ? `${photo.width} × ${photo.height}` : "Preview"} ·{" "}
            {photo.isRaw ? `RAW (${photo.rawSource || "embedded"})` : "JPEG/IMG"}
          </div>
          {photo.cameraModel && (
            <div style={{ color: "var(--text-2)", fontSize: 9.5 }}>{photo.cameraModel}</div>
          )}
          {photo.exifSummary && (
            <div style={{ color: "var(--text-2)", fontSize: 9.5 }}>{photo.exifSummary}</div>
          )}
        </div>
      )}
    </div>
  );
};
