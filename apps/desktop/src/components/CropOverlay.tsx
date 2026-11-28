import React, { useRef } from "react";
import {
  Check,
  FlipHorizontal2,
  FlipVertical2,
  Grid3X3,
  RotateCcw,
  RotateCw,
  ArrowLeftRight,
  X,
} from "lucide-react";
import type { EditRecipe } from "../types/studio";

export type CropGuide = "thirds" | "golden" | "diagonals" | "center" | "none";
export type CropRect = EditRecipe["crop"];

interface CropOverlayProps {
  crop: CropRect;
  /** Post-rotate90 aspect ratio (width / height) of the uncropped image frame */
  imageAspect: number;
  /** Inverse scale so handle borders stay crisp at any zoom level */
  uiScale?: number;
  guide: CropGuide;
  onChange: (next: CropRect) => void;
  onCycleGuide: () => void;
  onConfirm: () => void;
  onCancel: () => void;
  onReset: () => void;
}

type DragHandle = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

const ASPECT_OPTIONS: { id: string; label: string; ratio: number | null }[] = [
  { id: "original", label: "Original", ratio: -1 },
  { id: "free", label: "Free", ratio: null },
  { id: "2:3", label: "2 : 3", ratio: 2 / 3 },
  { id: "4:5", label: "4 : 5", ratio: 4 / 5 },
  { id: "1:1", label: "1 : 1", ratio: 1 },
  { id: "16:9", label: "16 : 9", ratio: 16 / 9 },
];

export function resolveAspectRatio(aspectId: string | undefined, imageAspect: number, currentW: number, currentH: number): number | null {
  if (!aspectId || aspectId === "free") return null;
  if (aspectId === "original") return imageAspect;
  const spec = ASPECT_OPTIONS.find((a) => a.id === aspectId);
  if (!spec || spec.ratio === null) return null;
  // Preserve current portrait/landscape orientation of the crop box
  const curPixelAspect = (currentW * imageAspect) / Math.max(1e-4, currentH);
  const r = spec.ratio;
  if (r === 1) return 1;
  const wantsPortrait = curPixelAspect < 1;
  return wantsPortrait ? Math.min(r, 1 / r) : Math.max(r, 1 / r);
}

/** Fit a centered crop box of a given pixel aspect ratio inside [0, 1] x [0, 1]. */
export function fitBoxToAspect(pixelAspect: number, imageAspect: number, cx = 0.5, cy = 0.5, maxW = 1, maxH = 1): { x: number; y: number; w: number; h: number } {
  // Normalized ratio: (w * imageAspect) / h = pixelAspect => w / h = pixelAspect / imageAspect
  const normRatio = pixelAspect / Math.max(1e-4, imageAspect);
  let w = maxW;
  let h = w / normRatio;
  if (h > maxH) {
    h = maxH;
    w = h * normRatio;
  }
  w = Math.max(0.05, Math.min(1, w));
  h = Math.max(0.05, Math.min(1, h));
  const x = Math.max(0, Math.min(1 - w, cx - w / 2));
  const y = Math.max(0, Math.min(1 - h, cy - h / 2));
  return { x, y, w, h };
}

/**
 * Interactive 8-Handle Crop Box rendered directly on top of the canvas inside the transformed image wrapper.
 */
export const CropFrameOverlay: React.FC<{
  crop: CropRect;
  imageAspect: number;
  uiScale: number;
  guide: CropGuide;
  onChange: (next: CropRect) => void;
}> = ({ crop, imageAspect, uiScale, guide, onChange }) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    handle: DragHandle;
    sx: number;
    sy: number;
    start: CropRect;
    rectW: number;
    rectH: number;
  } | null>(null);

  const startDrag = (handle: DragHandle, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const el = boxRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    dragRef.current = {
      handle,
      sx: e.clientX,
      sy: e.clientY,
      start: { ...crop },
      rectW: Math.max(1, r.width),
      rectH: Math.max(1, r.height),
    };

    const onMove = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = (ev.clientX - d.sx) / d.rectW;
      const dy = (ev.clientY - d.sy) / d.rectH;
      const s = d.start;
      const minSize = 0.08;
      const lockedPixelAspect = resolveAspectRatio(s.aspectRatio, imageAspect, s.w, s.h);
      const normRatio = lockedPixelAspect ? lockedPixelAspect / Math.max(1e-4, imageAspect) : null;

      if (d.handle === "move") {
        const nx = Math.max(0, Math.min(1 - s.w, s.x + dx));
        const ny = Math.max(0, Math.min(1 - s.h, s.y + dy));
        onChange({ ...s, x: nx, y: ny });
        return;
      }

      let x0 = s.x;
      let y0 = s.y;
      let x1 = s.x + s.w;
      let y1 = s.y + s.h;

      if (d.handle.includes("w")) x0 = Math.max(0, Math.min(x1 - minSize, s.x + dx));
      if (d.handle.includes("e")) x1 = Math.min(1, Math.max(x0 + minSize, s.x + s.w + dx));
      if (d.handle.includes("n")) y0 = Math.max(0, Math.min(y1 - minSize, s.y + dy));
      if (d.handle.includes("s")) y1 = Math.min(1, Math.max(y0 + minSize, s.y + s.h + dy));

      let w = x1 - x0;
      let h = y1 - y0;

      if (normRatio !== null) {
        // Enforce locked aspect ratio cleanly
        if (d.handle === "n" || d.handle === "s") {
          w = h * normRatio;
          const cx = s.x + s.w / 2;
          x0 = Math.max(0, Math.min(1 - w, cx - w / 2));
          if (x0 + w > 1) {
            w = 1 - x0;
            h = w / normRatio;
            if (d.handle === "n") y0 = y1 - h;
            else y1 = y0 + h;
          }
          x1 = x0 + w;
        } else if (d.handle === "e" || d.handle === "w") {
          h = w / normRatio;
          const cy = s.y + s.h / 2;
          y0 = Math.max(0, Math.min(1 - h, cy - h / 2));
          if (y0 + h > 1) {
            h = 1 - y0;
            w = h * normRatio;
            if (d.handle === "w") x0 = x1 - w;
            else x1 = x0 + w;
          }
          y1 = y0 + h;
        } else {
          // Corner handle: match width-driven height, clamp within bounds
          h = w / normRatio;
          if (d.handle.includes("n")) {
            y0 = y1 - h;
            if (y0 < 0) {
              y0 = 0;
              h = y1;
              w = h * normRatio;
              if (d.handle.includes("w")) x0 = x1 - w;
              else x1 = x0 + w;
            }
          } else {
            y1 = y0 + h;
            if (y1 > 1) {
              y1 = 1;
              h = 1 - y0;
              w = h * normRatio;
              if (d.handle.includes("w")) x0 = x1 - w;
              else x1 = x0 + w;
            }
          }
        }
      }

      onChange({
        ...s,
        x: Math.max(0, Math.min(1 - minSize, x0)),
        y: Math.max(0, Math.min(1 - minSize, y0)),
        w: Math.max(minSize, Math.min(1, x1 - x0)),
        h: Math.max(minSize, Math.min(1, y1 - y0)),
      });
    };

    const onUp = () => {
      dragRef.current = null;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const borderW = Math.max(1, 1.5 / uiScale);
  const handleSz = 12 / uiScale;
  const handles: { id: DragHandle; left: string; top: string; cursor: string }[] = [
    { id: "nw", left: "0%", top: "0%", cursor: "nwse-resize" },
    { id: "n", left: "50%", top: "0%", cursor: "ns-resize" },
    { id: "ne", left: "100%", top: "0%", cursor: "nesw-resize" },
    { id: "e", left: "100%", top: "50%", cursor: "ew-resize" },
    { id: "se", left: "100%", top: "100%", cursor: "nwse-resize" },
    { id: "s", left: "50%", top: "100%", cursor: "ns-resize" },
    { id: "sw", left: "0%", top: "100%", cursor: "nesw-resize" },
    { id: "w", left: "0%", top: "50%", cursor: "ew-resize" },
  ];

  return (
    <div
      ref={boxRef}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 10,
        pointerEvents: "none",
      }}
    >
      {/* 4 darkened outer mask strips outside the active crop box */}
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: `${crop.y * 100}%`, background: "rgba(0,0,0,0.62)" }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: `${(crop.y + crop.h) * 100}%`, bottom: 0, background: "rgba(0,0,0,0.62)" }} />
      <div style={{ position: "absolute", left: 0, width: `${crop.x * 100}%`, top: `${crop.y * 100}%`, height: `${crop.h * 100}%`, background: "rgba(0,0,0,0.62)" }} />
      <div style={{ position: "absolute", left: `${(crop.x + crop.w) * 100}%`, right: 0, top: `${crop.y * 100}%`, height: `${crop.h * 100}%`, background: "rgba(0,0,0,0.62)" }} />

      {/* Active Draggable Crop Box */}
      <div
        style={{
          position: "absolute",
          left: `${crop.x * 100}%`,
          top: `${crop.y * 100}%`,
          width: `${crop.w * 100}%`,
          height: `${crop.h * 100}%`,
          border: `${borderW}px solid rgba(255,255,255,0.95)`,
          boxShadow: "0 0 0 1px rgba(0,0,0,0.6)",
          cursor: "move",
          pointerEvents: "auto",
          boxSizing: "border-box",
        }}
        onMouseDown={(e) => startDrag("move", e)}
      >
        {/* Composition Guides (O key cycles) */}
        {guide === "thirds" && (
          <svg width="100%" height="100%" style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
            <line x1="33.33%" y1="0%" x2="33.33%" y2="100%" stroke="rgba(255,255,255,0.48)" strokeWidth={borderW} />
            <line x1="66.66%" y1="0%" x2="66.66%" y2="100%" stroke="rgba(255,255,255,0.48)" strokeWidth={borderW} />
            <line x1="0%" y1="33.33%" x2="100%" y2="33.33%" stroke="rgba(255,255,255,0.48)" strokeWidth={borderW} />
            <line x1="0%" y1="66.66%" x2="100%" y2="66.66%" stroke="rgba(255,255,255,0.48)" strokeWidth={borderW} />
          </svg>
        )}
        {guide === "golden" && (
          <svg width="100%" height="100%" style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
            <line x1="38.2%" y1="0%" x2="38.2%" y2="100%" stroke="rgba(255,255,255,0.48)" strokeWidth={borderW} />
            <line x1="61.8%" y1="0%" x2="61.8%" y2="100%" stroke="rgba(255,255,255,0.48)" strokeWidth={borderW} />
            <line x1="0%" y1="38.2%" x2="100%" y2="38.2%" stroke="rgba(255,255,255,0.48)" strokeWidth={borderW} />
            <line x1="0%" y1="61.8%" x2="100%" y2="61.8%" stroke="rgba(255,255,255,0.48)" strokeWidth={borderW} />
          </svg>
        )}
        {guide === "diagonals" && (
          <svg width="100%" height="100%" style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
            <line x1="0%" y1="0%" x2="100%" y2="100%" stroke="rgba(255,255,255,0.45)" strokeWidth={borderW} />
            <line x1="100%" y1="0%" x2="0%" y2="100%" stroke="rgba(255,255,255,0.45)" strokeWidth={borderW} />
          </svg>
        )}
        {guide === "center" && (
          <svg width="100%" height="100%" style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
            <line x1="50%" y1="0%" x2="50%" y2="100%" stroke="rgba(255,255,255,0.52)" strokeWidth={borderW} strokeDasharray="6 4" />
            <line x1="0%" y1="50%" x2="100%" y2="50%" stroke="rgba(255,255,255,0.52)" strokeWidth={borderW} strokeDasharray="6 4" />
          </svg>
        )}

        {/* 8 Draggable Corner & Edge Handles */}
        {handles.map((h) => (
          <div
            key={h.id}
            onMouseDown={(e) => startDrag(h.id, e)}
            style={{
              position: "absolute",
              left: h.left,
              top: h.top,
              width: handleSz,
              height: handleSz,
              marginLeft: -handleSz / 2,
              marginTop: -handleSz / 2,
              background: "#fff",
              border: `${borderW}px solid #111`,
              borderRadius: h.id.length === 2 ? 2 / uiScale : 10 / uiScale,
              cursor: h.cursor,
              boxShadow: "0 1px 4px rgba(0,0,0,0.65)",
            }}
          />
        ))}
      </div>
    </div>
  );
};

/**
 * Floating Crop & Transform Toolbar pinned to bottom-center of Develop viewport.
 */
export const CropFloatingToolbar: React.FC<Omit<CropOverlayProps, "uiScale">> = ({
  crop,
  imageAspect,
  guide,
  onChange,
  onCycleGuide,
  onConfirm,
  onCancel,
  onReset,
}) => {
  const aspectId = crop.aspectRatio ?? "original";

  const handleAspectChange = (nextId: string) => {
    const pixelAspect = resolveAspectRatio(nextId, imageAspect, crop.w, crop.h);
    if (pixelAspect === null) {
      onChange({ ...crop, aspectRatio: nextId });
      return;
    }
    const fitted = fitBoxToAspect(pixelAspect, imageAspect, crop.x + crop.w / 2, crop.y + crop.h / 2, crop.w, crop.h);
    onChange({ ...crop, ...fitted, aspectRatio: nextId });
  };

  const handleSwapOrientation = () => {
    const curPixelAspect = (crop.w * imageAspect) / Math.max(1e-4, crop.h);
    const targetPixelAspect = 1 / Math.max(1e-4, curPixelAspect);
    const fitted = fitBoxToAspect(targetPixelAspect, imageAspect, crop.x + crop.w / 2, crop.y + crop.h / 2, 1, 1);
    onChange({ ...crop, ...fitted });
  };

  return (
    <div
      style={{
        position: "absolute",
        bottom: 14,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 20,
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 6,
        padding: "7px 10px",
        borderRadius: 8,
        background: "rgba(22, 22, 22, 0.94)",
        border: "1px solid rgba(255,255,255,0.16)",
        boxShadow: "0 8px 28px rgba(0,0,0,0.65)",
        backdropFilter: "blur(8px)",
        maxWidth: "96%",
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <select
        className="select"
        style={{ width: 92, fontSize: 11, padding: "3px 6px" }}
        value={aspectId}
        onChange={(e) => handleAspectChange(e.target.value)}
        title="Aspect Ratio Lock"
      >
        {ASPECT_OPTIONS.map((a) => (
          <option key={a.id} value={a.id}>
            {a.label}
          </option>
        ))}
      </select>

      <button
        className="btn"
        style={{ padding: "3px 6px", fontSize: 11 }}
        onClick={handleSwapOrientation}
        title="Swap Portrait / Landscape Crop (X)"
      >
        <ArrowLeftRight size={13} />
      </button>

      <button
        className="btn"
        style={{ padding: "3px 6px", fontSize: 11 }}
        onClick={onCycleGuide}
        title={`Cycle Composition Guide (O) — current: ${guide}`}
      >
        <Grid3X3 size={13} />
      </button>

      <div style={{ width: 1, height: 18, background: "var(--border)" }} />

      <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
        <span
          style={{ fontSize: 11, color: "var(--text-2)", cursor: "pointer", minWidth: 44 }}
          onDoubleClick={() => onChange({ ...crop, angleDeg: 0 })}
          title="Double-click to reset Straighten to 0°"
        >
          {crop.angleDeg >= 0 ? "+" : ""}
          {crop.angleDeg.toFixed(1)}°
        </span>
        <input
          type="range"
          min={-45}
          max={45}
          step={0.1}
          value={crop.angleDeg}
          onChange={(e) => onChange({ ...crop, angleDeg: Number(e.target.value) })}
          onDoubleClick={() => onChange({ ...crop, angleDeg: 0 })}
          style={{ width: 95, accentColor: "var(--accent)" }}
        />
      </div>

      <div style={{ width: 1, height: 18, background: "var(--border)" }} />

      <button
        className="btn"
        style={{ padding: "3px 6px" }}
        onClick={() => onChange({ ...crop, rotate90: (((crop.rotate90 ?? 0) + 3) % 4) })}
        title="Rotate 90° Counter-Clockwise"
      >
        <RotateCcw size={13} />
      </button>
      <button
        className="btn"
        style={{ padding: "3px 6px" }}
        onClick={() => onChange({ ...crop, rotate90: (((crop.rotate90 ?? 0) + 1) % 4) })}
        title="Rotate 90° Clockwise"
      >
        <RotateCw size={13} />
      </button>
      <button
        className={`btn ${crop.flipH ? "btn-primary" : ""}`}
        style={{ padding: "3px 6px" }}
        onClick={() => onChange({ ...crop, flipH: !crop.flipH })}
        title="Flip Horizontal"
      >
        <FlipHorizontal2 size={13} />
      </button>
      <button
        className={`btn ${crop.flipV ? "btn-primary" : ""}`}
        style={{ padding: "3px 6px" }}
        onClick={() => onChange({ ...crop, flipV: !crop.flipV })}
        title="Flip Vertical"
      >
        <FlipVertical2 size={13} />
      </button>

      <div style={{ width: 1, height: 18, background: "var(--border)" }} />

      <button className="btn" style={{ padding: "3px 7px", fontSize: 11 }} onClick={onReset}>
        Reset
      </button>
      <button className="btn" style={{ padding: "3px 7px", fontSize: 11 }} onClick={onCancel} title="Cancel (Esc)">
        <X size={13} />
      </button>
      <button className="btn btn-primary" style={{ padding: "3px 9px", fontSize: 11 }} onClick={onConfirm} title="Apply Crop (Enter)">
        <Check size={13} /> Done
      </button>
    </div>
  );
};
