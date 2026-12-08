import React, { useRef, useState } from "react";
import type { LocalMaskLayer } from "@studio-types/studio";

interface MobileMaskOverlayProps {
  layer: LocalMaskLayer;
  onChange: (next: LocalMaskLayer) => void;
}

export const MobileMaskOverlay: React.FC<MobileMaskOverlayProps> = ({ layer, onChange }) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [draggingPin, setDraggingPin] = useState<string | null>(null);

  if (layer.type !== "linear" && layer.type !== "radial") return null;

  const toNorm = (clientX: number, clientY: number): [number, number] => {
    const r = wrapRef.current?.getBoundingClientRect();
    if (!r || r.width <= 1 || r.height <= 1) return [0.5, 0.5];
    return [
      Math.max(0.01, Math.min(0.99, (clientX - r.left) / r.width)),
      Math.max(0.01, Math.min(0.99, (clientY - r.top) / r.height)),
    ];
  };

  const handleMove = (e: React.PointerEvent) => {
    if (!draggingPin) return;
    e.stopPropagation();
    const [nx, ny] = toNorm(e.clientX, e.clientY);
    if (layer.type === "linear") {
      if (draggingPin === "p1") onChange({ ...layer, linear: { ...layer.linear, x0: nx, y0: ny } });
      else if (draggingPin === "p2") onChange({ ...layer, linear: { ...layer.linear, x1: nx, y1: ny } });
    } else if (layer.type === "radial") {
      const cx = layer.radial.cx ?? 0.5;
      const cy = layer.radial.cy ?? 0.5;
      if (draggingPin === "center") {
        onChange({ ...layer, radial: { ...layer.radial, cx: nx, cy: ny } });
      } else if (draggingPin === "rx") {
        onChange({ ...layer, radial: { ...layer.radial, rx: Math.max(0.05, Math.min(0.85, Math.abs(nx - cx))) } });
      } else if (draggingPin === "ry") {
        onChange({ ...layer, radial: { ...layer.radial, ry: Math.max(0.05, Math.min(0.85, Math.abs(ny - cy))) } });
      }
    }
  };

  const startPin = (pin: string) => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraggingPin(pin);
  };

  const endPin = (e: React.PointerEvent) => {
    if (!draggingPin) return;
    e.stopPropagation();
    setDraggingPin(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const pinStyle: React.CSSProperties = {
    position: "absolute",
    width: 22,
    height: 22,
    marginLeft: -11,
    marginTop: -11,
    borderRadius: "50%",
    border: "2px solid #ffffff",
    background: "rgba(56, 189, 248, 0.9)",
    boxShadow: "0 2px 8px rgba(0,0,0,0.7)",
    touchAction: "none",
    zIndex: 12,
  };

  return (
    <div
      ref={wrapRef}
      style={{ position: "absolute", inset: 0, zIndex: 11, pointerEvents: "none" }}
      onPointerMove={handleMove}
      onPointerUp={endPin}
      onPointerCancel={endPin}
    >
      {layer.type === "linear" && (
        <>
          <svg style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}>
            <line
              x1={`${(layer.linear.x0 ?? 0.5) * 100}%`}
              y1={`${(layer.linear.y0 ?? 0.1) * 100}%`}
              x2={`${(layer.linear.x1 ?? 0.5) * 100}%`}
              y2={`${(layer.linear.y1 ?? 0.55) * 100}%`}
              stroke="rgba(255,255,255,0.8)"
              strokeDasharray="4 4"
              strokeWidth={1.5}
            />
          </svg>
          <div
            onTouchStart={(e) => e.stopPropagation()}
            onPointerDown={startPin("p1")}
            style={{ ...pinStyle, pointerEvents: "auto", left: `${(layer.linear.x0 ?? 0.5) * 100}%`, top: `${(layer.linear.y0 ?? 0.1) * 100}%` }}
            title="Gradient Start"
          />
          <div
            onTouchStart={(e) => e.stopPropagation()}
            onPointerDown={startPin("p2")}
            style={{
              ...pinStyle,
              pointerEvents: "auto",
              background: "rgba(239, 68, 68, 0.88)",
              left: `${(layer.linear.x1 ?? 0.5) * 100}%`,
              top: `${(layer.linear.y1 ?? 0.55) * 100}%`,
            }}
            title="Gradient End"
          />
        </>
      )}

      {layer.type === "radial" && (
        <>
          <div
            style={{
              position: "absolute",
              left: `${((layer.radial.cx ?? 0.5) - (layer.radial.rx ?? 0.28)) * 100}%`,
              top: `${((layer.radial.cy ?? 0.5) - (layer.radial.ry ?? 0.28)) * 100}%`,
              width: `${(layer.radial.rx ?? 0.28) * 200}%`,
              height: `${(layer.radial.ry ?? 0.28) * 200}%`,
              borderRadius: "50%",
              border: "1.5px dashed rgba(255,255,255,0.85)",
              pointerEvents: "none",
            }}
          />
          <div
            onTouchStart={(e) => e.stopPropagation()}
            onPointerDown={startPin("center")}
            style={{ ...pinStyle, pointerEvents: "auto", left: `${(layer.radial.cx ?? 0.5) * 100}%`, top: `${(layer.radial.cy ?? 0.5) * 100}%` }}
            title="Move Radial Center"
          />
          <div
            onTouchStart={(e) => e.stopPropagation()}
            onPointerDown={startPin("rx")}
            style={{
              ...pinStyle,
              width: 16,
              height: 16,
              marginLeft: -8,
              marginTop: -8,
              background: "#ffffff",
              pointerEvents: "auto",
              left: `${Math.min(0.98, (layer.radial.cx ?? 0.5) + (layer.radial.rx ?? 0.28)) * 100}%`,
              top: `${(layer.radial.cy ?? 0.5) * 100}%`,
            }}
            title="Resize Width"
          />
          <div
            onTouchStart={(e) => e.stopPropagation()}
            onPointerDown={startPin("ry")}
            style={{
              ...pinStyle,
              width: 16,
              height: 16,
              marginLeft: -8,
              marginTop: -8,
              background: "#ffffff",
              pointerEvents: "auto",
              left: `${(layer.radial.cx ?? 0.5) * 100}%`,
              top: `${Math.min(0.98, (layer.radial.cy ?? 0.5) + (layer.radial.ry ?? 0.28)) * 100}%`,
            }}
            title="Resize Height"
          />
        </>
      )}
    </div>
  );
};
