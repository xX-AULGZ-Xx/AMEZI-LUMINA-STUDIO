import React, { useEffect, useRef, useState } from "react";

interface HistogramProps {
  sourceCanvas: HTMLCanvasElement | null;
  revision: number;
  clipShadow?: boolean;
  clipHighlight?: boolean;
  onToggleClipShadow?: () => void;
  onToggleClipHighlight?: () => void;
}

export const Histogram: React.FC<HistogramProps> = React.memo(({
  sourceCanvas,
  revision,
  clipShadow = false,
  clipHighlight = false,
  onToggleClipShadow,
  onToggleClipHighlight,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tmpCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [scopeMode, setScopeMode] = useState<"histogram" | "vectorscope">("histogram");
  const [hasShadowClip, setHasShadowClip] = useState(false);
  const [hasHighlightClip, setHasHighlightClip] = useState(false);

  const canvasH = scopeMode === "vectorscope" ? 164 : 84;

  useEffect(() => {
    const outCanvas = canvasRef.current;
    if (!outCanvas || !sourceCanvas || sourceCanvas.width === 0) return;

    // Debounce GPU->CPU getImageData readback so photo switching & slider drags never stall WebGL!
    const timer = window.setTimeout(() => {
      const ctx = outCanvas.getContext("2d");
      if (!ctx || !sourceCanvas || sourceCanvas.width === 0) return;

      if (!tmpCanvasRef.current) {
        tmpCanvasRef.current = document.createElement("canvas");
        tmpCanvasRef.current.width = 128;
        tmpCanvasRef.current.height = 128;
      }
      const tmp = tmpCanvasRef.current;
      const tctx = tmp.getContext("2d", { willReadFrequently: true });
      if (!tctx) return;
      tctx.drawImage(sourceCanvas, 0, 0, 128, 128);
      const data = tctx.getImageData(0, 0, 128, 128).data;

      const rBins = new Uint32Array(256);
      const gBins = new Uint32Array(256);
      const bBins = new Uint32Array(256);
      for (let i = 0; i < data.length; i += 4) {
        rBins[data[i]]++;
        gBins[data[i + 1]]++;
        bBins[data[i + 2]]++;
      }

      setHasShadowClip(rBins[0] + gBins[0] + bBins[0] > 40);
      setHasHighlightClip(rBins[255] + gBins[255] + bBins[255] > 40);

      const w = outCanvas.width;
      const h = outCanvas.height;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = "#0e1014";
      ctx.fillRect(0, 0, w, h);

      if (scopeMode === "histogram") {
        let maxBin = 1;
        for (let i = 1; i < 255; i++) {
          maxBin = Math.max(maxBin, rBins[i], gBins[i], bBins[i]);
        }
        const drawChannel = (bins: Uint32Array, color: string) => {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let i = 0; i < 256; i++) {
            const x = (i / 255) * w;
            const y = h - Math.min(1, bins[i] / maxBin) * (h - 6);
            ctx.lineTo(x, y);
          }
          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fill();
        };

        ctx.globalCompositeOperation = "screen";
        drawChannel(rBins, "rgba(239, 68, 68, 0.55)");
        drawChannel(gBins, "rgba(34, 197, 94, 0.55)");
        drawChannel(bBins, "rgba(56, 189, 248, 0.65)");
        ctx.globalCompositeOperation = "source-over";
        return;
      }

      // Phase 30: Real-Time Vectorscope (Lightroom 2027 / DaVinci style) with Skin Tone I-Line
      const cx = w / 2;
      const cy = h / 2 + 4;
      const radius = Math.min(w, h) * 0.43;

      ctx.strokeStyle = "rgba(255,255,255,0.09)";
      ctx.lineWidth = 1;
      for (const frac of [0.25, 0.5, 0.75, 1.0]) {
        ctx.beginPath();
        ctx.arc(cx, cy, radius * frac, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(cx - radius, cy);
      ctx.lineTo(cx + radius, cy);
      ctx.moveTo(cx, cy - radius);
      ctx.lineTo(cx, cy + radius);
      ctx.stroke();

      const iRad = (123 * Math.PI) / 180;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = "rgba(251, 191, 36, 0.75)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(iRad) * radius, cy - Math.sin(iRad) * radius);
      ctx.stroke();
      ctx.restore();

      const targets: { label: string; rgb: [number, number, number]; col: string }[] = [
        { label: "R", rgb: [1, 0, 0], col: "#f87171" },
        { label: "Mg", rgb: [1, 0, 1], col: "#e879f9" },
        { label: "B", rgb: [0, 0, 1], col: "#60a5fa" },
        { label: "Cy", rgb: [0, 1, 1], col: "#22d3ee" },
        { label: "G", rgb: [0, 1, 0], col: "#4ade80" },
        { label: "Yl", rgb: [1, 1, 0], col: "#facc15" },
      ];
      ctx.font = "9px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const t of targets) {
        const [tr, tg, tb] = t.rgb;
        const cb = -0.1146 * tr - 0.3854 * tg + 0.5 * tb;
        const cr = 0.5 * tr - 0.4542 * tg - 0.0458 * tb;
        const tx = cx + cb * 1.65 * radius;
        const ty = cy - cr * 1.65 * radius;
        ctx.strokeStyle = t.col;
        ctx.strokeRect(tx - 4, ty - 4, 8, 8);
        ctx.fillStyle = t.col;
        ctx.fillText(t.label, cx + cb * 1.92 * radius, cy - cr * 1.92 * radius);
      }

      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < data.length; i += 8) {
        const r = data[i] / 255;
        const g = data[i + 1] / 255;
        const b = data[i + 2] / 255;
        const cb = -0.1146 * r - 0.3854 * g + 0.5 * b;
        const cr = 0.5 * r - 0.4542 * g - 0.0458 * b;
        const px = cx + cb * 1.85 * radius;
        const py = cy - cr * 1.85 * radius;
        ctx.fillStyle = `rgba(${Math.max(40, data[i])}, ${Math.max(40, data[i + 1])}, ${Math.max(40, data[i + 2])}, 0.24)`;
        ctx.fillRect(px, py, 1.6, 1.6);
      }
      ctx.globalCompositeOperation = "source-over";
    }, 90);

    return () => window.clearTimeout(timer);
  }, [sourceCanvas, revision, scopeMode, canvasH]);

  return (
    <div style={{ position: "relative", width: "100%", height: canvasH }}>
      <canvas
        ref={canvasRef}
        width={270}
        height={canvasH}
        style={{
          width: "100%",
          height: canvasH,
          borderRadius: 4,
          border: "1px solid var(--border)",
          display: "block",
        }}
      />

      {/* Histogram | Vectorscope Switcher Pill */}
      <div
        style={{
          position: "absolute",
          top: 4,
          left: "50%",
          transform: "translateX(-50%)",
          display: "inline-flex",
          background: "rgba(10, 12, 16, 0.78)",
          border: "1px solid rgba(255,255,255,0.12)",
          borderRadius: 4,
          overflow: "hidden",
        }}
      >
        <button
          type="button"
          onClick={() => setScopeMode("histogram")}
          style={{
            border: "none",
            padding: "1px 6px",
            fontSize: 9,
            fontWeight: 600,
            cursor: "pointer",
            background: scopeMode === "histogram" ? "rgba(56,189,248,0.28)" : "transparent",
            color: scopeMode === "histogram" ? "#7dd3fc" : "var(--text-2)",
          }}
        >
          Hist
        </button>
        <button
          type="button"
          onClick={() => setScopeMode("vectorscope")}
          title="Lightroom 2027 Vectorscope with Skin Tone I-Line"
          style={{
            border: "none",
            padding: "1px 6px",
            fontSize: 9,
            fontWeight: 600,
            cursor: "pointer",
            background: scopeMode === "vectorscope" ? "rgba(251,191,36,0.26)" : "transparent",
            color: scopeMode === "vectorscope" ? "#fde047" : "var(--text-2)",
          }}
        >
          Vector
        </button>
      </div>

      {onToggleClipShadow && (
        <button
          type="button"
          onClick={onToggleClipShadow}
          title="Show Shadow Clipping (J) — Electric Blue"
          style={{
            position: "absolute",
            top: 4,
            left: 5,
            width: 16,
            height: 15,
            padding: 0,
            borderRadius: 3,
            border: clipShadow ? "1px solid #3b82f6" : "1px solid rgba(255,255,255,0.14)",
            background: clipShadow ? "rgba(59,130,246,0.35)" : "rgba(0,0,0,0.55)",
            color: clipShadow || hasShadowClip ? "#60a5fa" : "var(--text-2)",
            fontSize: 9,
            lineHeight: 1,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          ▲
        </button>
      )}
      {onToggleClipHighlight && (
        <button
          type="button"
          onClick={onToggleClipHighlight}
          title="Show Highlight Clipping (J) — Vivid Red"
          style={{
            position: "absolute",
            top: 4,
            right: 5,
            width: 16,
            height: 15,
            padding: 0,
            borderRadius: 3,
            border: clipHighlight ? "1px solid #ef4444" : "1px solid rgba(255,255,255,0.14)",
            background: clipHighlight ? "rgba(239,68,68,0.35)" : "rgba(0,0,0,0.55)",
            color: clipHighlight || hasHighlightClip ? "#f87171" : "var(--text-2)",
            fontSize: 9,
            lineHeight: 1,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          ▲
        </button>
      )}
    </div>
  );
});
