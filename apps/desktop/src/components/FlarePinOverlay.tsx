import React, { useRef } from "react";
import { Sun } from "lucide-react";

interface FlarePinOverlayProps {
  x: number;
  y: number;
  uiScale: number;
  onChange: (nx: number, ny: number, commit: boolean) => void;
}

/**
 * Interactive Draggable Optical Light Source Pin for Lens Flare (Sunburst / Anamorphic / Backlight).
 */
export const FlarePinOverlay: React.FC<FlarePinOverlayProps> = ({
  x,
  y,
  uiScale,
  onChange,
}) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const invScale = 1 / Math.max(0.15, uiScale);

  const startDrag = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const el = boxRef.current;
    if (!el) return;

    let lastX = x;
    let lastY = y;

    const onMove = (ev: MouseEvent) => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      lastX = Math.max(-0.2, Math.min(1.2, (ev.clientX - r.left) / r.width));
      lastY = Math.max(-0.2, Math.min(1.2, (ev.clientY - r.top) / r.height));
      onChange(lastX, lastY, false);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      onChange(lastX, lastY, true);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <div
      ref={boxRef}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 8,
        pointerEvents: "none",
      }}
    >
      <div
        onMouseDown={startDrag}
        style={{
          position: "absolute",
          left: `${x * 100}%`,
          top: `${y * 100}%`,
          transform: `translate(-50%, -50%) scale(${invScale})`,
          width: 26,
          height: 26,
          borderRadius: "50%",
          background: "rgba(251, 191, 36, 0.25)",
          border: "2px solid #fbbf24",
          boxShadow: "0 0 12px rgba(251, 191, 36, 0.8), 0 0 0 1px rgba(0,0,0,0.65)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#fef3c7",
          cursor: "move",
          pointerEvents: "auto",
        }}
        title="Drag to position Optical Lens Flare light source"
      >
        <Sun size={13} />
      </div>
    </div>
  );
};
