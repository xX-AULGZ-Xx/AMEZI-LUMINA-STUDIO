import React, { useRef, useState } from "react";
import type { EditRecipe } from "@studio-types/studio";

type DragHandle = "move" | "nw" | "ne" | "sw" | "se";

interface MobileCropOverlayProps {
  crop: EditRecipe["crop"];
  onChange: (next: EditRecipe["crop"]) => void;
}

export const MobileCropOverlay: React.FC<MobileCropOverlayProps> = ({ crop, onChange }) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{
    handle: DragHandle;
    startX: number;
    startY: number;
    orig: { x: number; y: number; w: number; h: number };
  } | null>(null);

  const cx = Math.max(0, Math.min(0.9, crop.x ?? 0));
  const cy = Math.max(0, Math.min(0.9, crop.y ?? 0));
  const cw = Math.max(0.1, Math.min(1 - cx, crop.w ?? 1));
  const ch = Math.max(0.1, Math.min(1 - cy, crop.h ?? 1));

  const startDrag = (handle: DragHandle) => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({
      handle,
      startX: e.clientX,
      startY: e.clientY,
      orig: { x: cx, y: cy, w: cw, h: ch },
    });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!drag || !boxRef.current) return;
    e.stopPropagation();
    const r = boxRef.current.getBoundingClientRect();
    if (r.width <= 10 || r.height <= 10) return;
    const dx = (e.clientX - drag.startX) / r.width;
    const dy = (e.clientY - drag.startY) / r.height;
    let { x, y, w, h } = drag.orig;

    if (drag.handle === "move") {
      x = Math.max(0, Math.min(1 - w, x + dx));
      y = Math.max(0, Math.min(1 - h, y + dy));
    } else {
      const right = x + w;
      const bottom = y + h;
      if (drag.handle.includes("w")) {
        x = Math.max(0, Math.min(right - 0.12, x + dx));
        w = right - x;
      }
      if (drag.handle.includes("e")) {
        w = Math.max(0.12, Math.min(1 - x, w + dx));
      }
      if (drag.handle.includes("n")) {
        y = Math.max(0, Math.min(bottom - 0.12, y + dy));
        h = bottom - y;
      }
      if (drag.handle.includes("s")) {
        h = Math.max(0.12, Math.min(1 - y, h + dy));
      }
    }

    onChange({
      ...crop,
      x: Number(x.toFixed(4)),
      y: Number(y.toFixed(4)),
      w: Number(w.toFixed(4)),
      h: Number(h.toFixed(4)),
    });
  };

  const endDrag = (e: React.PointerEvent) => {
    if (!drag) return;
    e.stopPropagation();
    setDrag(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handleStyle: React.CSSProperties = {
    position: "absolute",
    width: 24,
    height: 24,
    borderRadius: 4,
    touchAction: "none",
    zIndex: 5,
  };

  return (
    <div
      ref={boxRef}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 10,
        touchAction: "none",
      }}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {/* Active Crop Frame with outer darkened shadow & Rule-of-Thirds */}
      <div
        onPointerDown={startDrag("move")}
        style={{
          position: "absolute",
          left: `${cx * 100}%`,
          top: `${cy * 100}%`,
          width: `${cw * 100}%`,
          height: `${ch * 100}%`,
          border: "1.5px solid #ffffff",
          boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.56)",
          touchAction: "none",
        }}
      >
        {/* Rule of Thirds lines */}
        <div style={{ position: "absolute", left: "33.33%", top: 0, bottom: 0, width: 1, background: "rgba(255,255,255,0.32)", pointerEvents: "none" }} />
        <div style={{ position: "absolute", left: "66.66%", top: 0, bottom: 0, width: 1, background: "rgba(255,255,255,0.32)", pointerEvents: "none" }} />
        <div style={{ position: "absolute", top: "33.33%", left: 0, right: 0, height: 1, background: "rgba(255,255,255,0.32)", pointerEvents: "none" }} />
        <div style={{ position: "absolute", top: "66.66%", left: 0, right: 0, height: 1, background: "rgba(255,255,255,0.32)", pointerEvents: "none" }} />

        {/* 4 Corner L-brackets */}
        <div onPointerDown={startDrag("nw")} style={{ ...handleStyle, top: -6, left: -6, borderTop: "3px solid var(--accent)", borderLeft: "3px solid var(--accent)" }} />
        <div onPointerDown={startDrag("ne")} style={{ ...handleStyle, top: -6, right: -6, borderTop: "3px solid var(--accent)", borderRight: "3px solid var(--accent)" }} />
        <div onPointerDown={startDrag("sw")} style={{ ...handleStyle, bottom: -6, left: -6, borderBottom: "3px solid var(--accent)", borderLeft: "3px solid var(--accent)" }} />
        <div onPointerDown={startDrag("se")} style={{ ...handleStyle, bottom: -6, right: -6, borderBottom: "3px solid var(--accent)", borderRight: "3px solid var(--accent)" }} />
      </div>
    </div>
  );
};
