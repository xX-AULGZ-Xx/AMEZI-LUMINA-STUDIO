import React, { useRef, useState } from "react";
import { usePhotoshopBrushResize } from "../hooks/usePhotoshopBrushResize";
import type { HealSpot } from "../types/studio";

interface SpotHealOverlayProps {
  spots: HealSpot[];
  selectedSpotId: string | null;
  showPins: boolean;
  uiScale: number;
  toolMode: "heal" | "clone" | "erase";
  brushRadius: number;
  brushFeather: number;
  brushOpacity: number;
  onSelectSpot: (id: string | null) => void;
  onAddSpot: (spot: HealSpot) => void;
  onUpdateSpot: (spot: HealSpot, commit: boolean) => void;
  onBrushRadiusChange?: (r: number) => void;
  onBrushFeatherChange?: (f: number) => void;
}

/**
 * Interactive Lightroom-style Spot Healing & Clone Brush Canvas Overlay (Q key):
 * - Click once for circular spot heal, or click & drag for stray-hair / wrinkle stroke
 * - Photoshop-style Alt + Right-Click Drag (Left/Right = Size, Up/Down = Feather)
 * - Draggable Target Pin (reposition) & Source Pin (choose donor skin/backdrop area)
 * - Dashed connector line between Target & Source pins (toggle visibility with H)
 */
export const SpotHealOverlay: React.FC<SpotHealOverlayProps> = ({
  spots,
  selectedSpotId,
  showPins,
  uiScale,
  toolMode,
  brushRadius,
  brushFeather,
  brushOpacity,
  onSelectSpot,
  onAddSpot,
  onUpdateSpot,
  onBrushRadiusChange,
  onBrushFeatherChange,
}) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);
  const [draftPoints, setDraftPoints] = useState<[number, number][] | null>(null);
  const drawingRef = useRef(false);

  const selectedSpot = spots.find((s) => s.id === selectedSpotId) ?? null;

  const psResize = usePhotoshopBrushResize({
    radius: brushRadius,
    feather: brushFeather,
    minRadius: 0.004,
    maxRadius: 0.12,
    onChange: (r, f) => {
      onBrushRadiusChange?.(r);
      onBrushFeatherChange?.(f);
      if (selectedSpot) {
        onUpdateSpot({ ...selectedSpot, radius: r, feather: f }, false);
      }
    },
    onCommit: (r, f) => {
      if (selectedSpot) {
        onUpdateSpot({ ...selectedSpot, radius: r, feather: f }, true);
      }
    },
  });

  const invScale = 1 / Math.max(0.15, uiScale);
  const strokeW = Math.max(1, 1.5 * invScale);
  const pinSz = 11 * invScale;

  const getNormPos = (clientX: number, clientY: number): [number, number] | null => {
    const el = boxRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return [
      Math.max(0, Math.min(1, (clientX - r.left) / r.width)),
      Math.max(0, Math.min(1, (clientY - r.top) / r.height)),
    ];
  };

  const handleCanvasDown = (e: React.MouseEvent) => {
    const el = boxRef.current;
    if (el && psResize.startResize(e, el.getBoundingClientRect())) return;
    if (e.button !== 0) return;
    e.stopPropagation();
    const pt = getNormPos(e.clientX, e.clientY);
    if (!pt) return;
    drawingRef.current = true;
    setDraftPoints([pt]);
  };

  const handleCanvasMove = (e: React.MouseEvent) => {
    if (psResize.resizing) return;
    const pt = getNormPos(e.clientX, e.clientY);
    if (pt) setCursorPos({ x: pt[0], y: pt[1] });
    if (!drawingRef.current || !pt) return;
    e.stopPropagation();
    setDraftPoints((prev) => {
      if (!prev || prev.length === 0) return [pt];
      const last = prev[prev.length - 1];
      if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 0.004) return prev;
      return [...prev, pt];
    });
  };

  const finishDraft = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (draftPoints && draftPoints.length > 0) {
      const anchor = draftPoints[0];
      // Smart default donor offset: shift right (or left if near right edge)
      const step = Math.max(0.045, brushRadius * 2.4);
      const dx = anchor[0] + step < 0.94 ? step : -step;
      const newSpot: HealSpot = {
        id: `heal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        mode: toolMode,
        points: draftPoints,
        srcOffset: [dx, 0],
        radius: brushRadius,
        feather: brushFeather,
        opacity: brushOpacity,
      };
      onAddSpot(newSpot);
    }
    setDraftPoints(null);
  };

  const startPinDrag = (
    spot: HealSpot,
    which: "target" | "source",
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    e.preventDefault();
    onSelectSpot(spot.id);
    const startPt = getNormPos(e.clientX, e.clientY);
    if (!startPt) return;
    const origPts = spot.points.map((p) => [p[0], p[1]] as [number, number]);
    const origOff: [number, number] = [spot.srcOffset[0], spot.srcOffset[1]];

    const onMove = (ev: MouseEvent) => {
      const cur = getNormPos(ev.clientX, ev.clientY);
      if (!cur) return;
      const dx = cur[0] - startPt[0];
      const dy = cur[1] - startPt[1];
      if (which === "target") {
        const movedPts = origPts.map(
          ([x, y]) =>
            [
              Math.max(0.01, Math.min(0.99, x + dx)),
              Math.max(0.01, Math.min(0.99, y + dy)),
            ] as [number, number]
        );
        onUpdateSpot({ ...spot, points: movedPts }, false);
      } else {
        onUpdateSpot(
          {
            ...spot,
            srcOffset: [
              Math.max(-0.85, Math.min(0.85, origOff[0] + dx)),
              Math.max(-0.85, Math.min(0.85, origOff[1] + dy)),
            ],
          },
          false
        );
      }
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      onUpdateSpot(spot, true);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const boxEl = boxRef.current;
  const minUnscaled = boxEl
    ? Math.min(boxEl.offsetWidth || 500, boxEl.offsetHeight || 500)
    : 500;
  const brushDiamPx = Math.max(6, brushRadius * 2 * minUnscaled);
  const activeCenter = psResize.resizing && psResize.anchor ? psResize.anchor : cursorPos;
  const hardStopPct = Math.round(Math.max(0, 1 - brushFeather) * 100);

  return (
    <div
      ref={boxRef}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 9,
        cursor: "none",
        pointerEvents: "auto",
      }}
      onContextMenu={psResize.suppressContextMenu}
      onMouseDown={handleCanvasDown}
      onMouseMove={handleCanvasMove}
      onMouseUp={finishDraft}
      onMouseLeave={() => {
        if (!psResize.resizing) setCursorPos(null);
        finishDraft();
      }}
    >
      {/* Existing Spot / Stroke Pins */}
      {showPins && (
        <svg
          width="100%"
          height="100%"
          style={{ position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none" }}
        >
          {spots.map((spot) => {
            if (!spot.points.length) return null;
            const isSel = spot.id === selectedSpotId;
            const anchor = spot.points[0];
            const srcX = Math.max(0.01, Math.min(0.99, anchor[0] + spot.srcOffset[0]));
            const srcY = Math.max(0.01, Math.min(0.99, anchor[1] + spot.srcOffset[1]));
            const color =
              spot.mode === "erase"
                ? isSel
                  ? "#c084fc"
                  : "rgba(192,132,252,0.85)"
                : isSel
                ? "#60a5fa"
                : "rgba(255,255,255,0.82)";

            return (
              <g key={spot.id}>
                {/* Dashed connector line from Target -> Source (hidden for AI Magic Eraser) */}
                {spot.mode !== "erase" && (
                  <line
                    x1={`${anchor[0] * 100}%`}
                    y1={`${anchor[1] * 100}%`}
                    x2={`${srcX * 100}%`}
                    y2={`${srcY * 100}%`}
                    stroke={color}
                    strokeWidth={strokeW}
                    strokeDasharray={`${4 * invScale} ${3 * invScale}`}
                  />
                )}
                {/* Target stroke path if multi-point */}
                {spot.points.length > 1 && (
                  <polyline
                    points={spot.points.map((p) => `${p[0] * 100}%,${p[1] * 100}%`).join(" ")}
                    fill="none"
                    stroke={color}
                    strokeWidth={strokeW * 1.4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
              </g>
            );
          })}
        </svg>
      )}

      {/* Draggable Target & Source Pin Handles */}
      {showPins &&
        spots.map((spot) => {
          if (!spot.points.length) return null;
          const isSel = spot.id === selectedSpotId;
          const anchor = spot.points[0];
          const srcX = Math.max(0.01, Math.min(0.99, anchor[0] + spot.srcOffset[0]));
          const srcY = Math.max(0.01, Math.min(0.99, anchor[1] + spot.srcOffset[1]));
          return (
            <React.Fragment key={`pins_${spot.id}`}>
              {/* Target Spot Outline */}
              <div
                onMouseDown={(e) => startPinDrag(spot, "target", e)}
                style={{
                  position: "absolute",
                  left: `${anchor[0] * 100}%`,
                  top: `${anchor[1] * 100}%`,
                  width: `${spot.radius * 200}%`,
                  height: `${spot.radius * 200}%`,
                  transform: "translate(-50%, -50%)",
                  borderRadius: "50%",
                  border: `${strokeW}px solid ${
                    spot.mode === "erase"
                      ? isSel
                        ? "#c084fc"
                        : "rgba(192,132,252,0.85)"
                      : isSel
                      ? "#60a5fa"
                      : "rgba(255,255,255,0.88)"
                  }`,
                  background: spot.mode === "erase" ? "rgba(168,85,247,0.16)" : undefined,
                  boxShadow: "0 0 0 1px rgba(0,0,0,0.6)",
                  cursor: "move",
                  pointerEvents: "auto",
                }}
                title={`${
                  spot.mode === "erase" ? "AI Erase" : spot.mode === "heal" ? "Heal" : "Clone"
                } Target — drag to move, Delete to remove`}
              />
              {/* Source Donor Pin (hidden for AI Magic Eraser) */}
              {spot.mode !== "erase" && (
                <div
                  onMouseDown={(e) => startPinDrag(spot, "source", e)}
                  style={{
                    position: "absolute",
                    left: `${srcX * 100}%`,
                    top: `${srcY * 100}%`,
                    width: pinSz,
                    height: pinSz,
                    marginLeft: -pinSz / 2,
                    marginTop: -pinSz / 2,
                    borderRadius: "50%",
                    background: isSel ? "#3b82f6" : "rgba(255,255,255,0.9)",
                    border: `${strokeW}px solid #111`,
                    cursor: "grab",
                    pointerEvents: "auto",
                    boxShadow: "0 1px 4px rgba(0,0,0,0.75)",
                  }}
                  title="Source Donor Pin — drag to pick a cleaner texture patch"
                />
              )}
            </React.Fragment>
          );
        })}

      {/* Live Draft Stroke Preview */}
      {draftPoints && draftPoints.length > 0 && (
        <div
          style={{
            position: "absolute",
            left: `${draftPoints[0][0] * 100}%`,
            top: `${draftPoints[0][1] * 100}%`,
            width: `${brushRadius * 200}%`,
            height: `${brushRadius * 200}%`,
            transform: "translate(-50%, -50%)",
            borderRadius: "50%",
            background: "rgba(59,130,246,0.28)",
            border: `${strokeW}px solid #60a5fa`,
            pointerEvents: "none",
          }}
        />
      )}

      {/* Live Circular Brush Cursor / Photoshop Alt+Right-Click Feather Preview */}
      {activeCenter && (
        <div
          style={{
            position: "absolute",
            left: `${activeCenter.x * 100}%`,
            top: `${activeCenter.y * 100}%`,
            width: brushDiamPx,
            height: brushDiamPx,
            transform: "translate(-50%, -50%)",
            borderRadius: "50%",
            background: psResize.resizing
              ? `radial-gradient(circle, rgba(239,68,68,0.68) 0%, rgba(239,68,68,0.52) ${hardStopPct}%, rgba(239,68,68,0.0) 100%)`
              : "transparent",
            border: `${strokeW}px solid ${psResize.resizing ? "#f87171" : "#ffffff"}`,
            boxShadow: "0 0 0 1px rgba(0,0,0,0.7)",
            pointerEvents: "none",
          }}
        />
      )}
      {psResize.resizing && psResize.anchor && (
        <div
          style={{
            position: "absolute",
            left: `${psResize.anchor.x * 100}%`,
            top: `${psResize.anchor.y * 100}%`,
            transform: `translate(${brushDiamPx / 2 + 12 * invScale}px, -50%) scale(${invScale})`,
            transformOrigin: "left center",
            padding: "4px 8px",
            borderRadius: 5,
            background: "rgba(18, 18, 18, 0.92)",
            border: "1px solid rgba(255,255,255,0.18)",
            color: "#fff",
            fontSize: 11,
            fontVariantNumeric: "tabular-nums",
            whiteSpace: "nowrap",
            pointerEvents: "none",
            boxShadow: "0 4px 14px rgba(0,0,0,0.6)",
          }}
        >
          Size: <strong>{(brushRadius * 100).toFixed(1)}%</strong> • Feather:{" "}
          <strong>{Math.round(brushFeather * 100)}%</strong>
        </div>
      )}
    </div>
  );
};
