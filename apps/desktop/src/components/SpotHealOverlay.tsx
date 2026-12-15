import React, { useRef } from "react";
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
  const cursorRef = useRef<HTMLDivElement | null>(null);
  const draftPathRef = useRef<SVGPathElement | null>(null);
  const draftDotRef = useRef<SVGCircleElement | null>(null);
  const draftPtsRef = useRef<[number, number][]>([]);
  const rawLastRef = useRef<[number, number] | null>(null);
  const smoothMidRef = useRef<[number, number] | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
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

  const moveGpuCursor = (nx: number, ny: number) => {
    const curEl = cursorRef.current;
    const el = boxRef.current;
    if (!curEl || !el) return;
    const w = el.offsetWidth || 500;
    const h = el.offsetHeight || 500;
    curEl.style.transform = `translate3d(${nx * w}px, ${ny * h}px, 0) translate(-50%, -50%)`;
    curEl.style.display = "flex";
  };

  const updateDraftSvg = () => {
    const el = boxRef.current;
    const pathEl = draftPathRef.current;
    const dotEl = draftDotRef.current;
    const pts = draftPtsRef.current;
    if (!el || !pathEl || !dotEl) return;
    if (pts.length === 0) {
      pathEl.setAttribute("d", "");
      dotEl.setAttribute("r", "0");
      return;
    }
    const w = el.offsetWidth || 500;
    const h = el.offsetHeight || 500;
    if (pts.length === 1) {
      pathEl.setAttribute("d", "");
      dotEl.setAttribute("cx", String(pts[0][0] * w));
      dotEl.setAttribute("cy", String(pts[0][1] * h));
      dotEl.setAttribute("r", String(Math.max(3, brushRadius * Math.min(w, h))));
      return;
    }
    dotEl.setAttribute("r", "0");
    let d = `M ${(pts[0][0] * w).toFixed(1)} ${(pts[0][1] * h).toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      d += ` L ${(pts[i][0] * w).toFixed(1)} ${(pts[i][1] * h).toFixed(1)}`;
    }
    pathEl.setAttribute("d", d);
  };

  const appendSmoothedPt = (pt: [number, number]) => {
    const rawPrev = rawLastRef.current;
    if (rawPrev && Math.hypot(pt[0] - rawPrev[0], pt[1] - rawPrev[1]) < 0.0022) return;
    const pts = draftPtsRef.current;
    if (!rawPrev) {
      rawLastRef.current = pt;
      smoothMidRef.current = pt;
      return;
    }
    const mid: [number, number] = [(rawPrev[0] + pt[0]) * 0.5, (rawPrev[1] + pt[1]) * 0.5];
    const prevMid = smoothMidRef.current ?? rawPrev;
    const segDist = Math.hypot(mid[0] - prevMid[0], mid[1] - prevMid[1]);
    const steps = segDist > 0.016 ? Math.min(4, Math.ceil(segDist / 0.008)) : 1;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const omt = 1 - t;
      pts.push([
        omt * omt * prevMid[0] + 2 * omt * t * rawPrev[0] + t * t * mid[0],
        omt * omt * prevMid[1] + 2 * omt * t * rawPrev[1] + t * t * mid[1],
      ]);
    }
    rawLastRef.current = pt;
    smoothMidRef.current = mid;
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    const el = boxRef.current;
    if (el && psResize.startResize(e, el.getBoundingClientRect())) return;
    if (e.button !== 0) return;
    e.stopPropagation();
    const pt = getNormPos(e.clientX, e.clientY);
    if (!pt) return;
    moveGpuCursor(pt[0], pt[1]);
    try {
      el?.setPointerCapture(e.pointerId);
      activePointerIdRef.current = e.pointerId;
    } catch {
      activePointerIdRef.current = null;
    }
    drawingRef.current = true;
    // Shift+Click draws a straight line from the previous spot's endpoint (ideal for powerlines/stray hairs)
    let initPts: [number, number][] = [pt];
    if (e.shiftKey && spots.length > 0) {
      const prevSpot = spots[spots.length - 1];
      if (prevSpot.points.length > 0) {
        initPts = [prevSpot.points[prevSpot.points.length - 1], pt];
      }
    }
    draftPtsRef.current = [...initPts];
    rawLastRef.current = pt;
    smoothMidRef.current = pt;
    updateDraftSvg();
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (psResize.resizing) return;
    const pt = getNormPos(e.clientX, e.clientY);
    if (pt) moveGpuCursor(pt[0], pt[1]);
    if (!drawingRef.current) return;
    if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) return;
    e.stopPropagation();
    const nativeEv = e.nativeEvent as PointerEvent;
    const coalesced =
      typeof nativeEv.getCoalescedEvents === "function" ? nativeEv.getCoalescedEvents() : null;
    const events = coalesced && coalesced.length > 0 ? coalesced : [nativeEv];
    for (const ev of events) {
      const cPt = getNormPos(ev.clientX, ev.clientY);
      if (cPt) appendSmoothedPt(cPt);
    }
    updateDraftSvg();
  };

  const finishDraft = (e?: React.PointerEvent) => {
    if (!drawingRef.current) return;
    if (e && activePointerIdRef.current !== null) {
      try {
        boxRef.current?.releasePointerCapture(activePointerIdRef.current);
      } catch {
        // ignore
      }
    }
    activePointerIdRef.current = null;
    drawingRef.current = false;
    const pts = draftPtsRef.current;
    if (rawLastRef.current && pts.length > 0) {
      const last = pts[pts.length - 1];
      if (Math.hypot(rawLastRef.current[0] - last[0], rawLastRef.current[1] - last[1]) > 0.0005) {
        pts.push(rawLastRef.current);
      }
    }
    // Lightweight decimation so long strokes stay compact in recipe JSON
    const compact: [number, number][] = [];
    for (let i = 0; i < pts.length; i++) {
      if (
        i === 0 ||
        i === pts.length - 1 ||
        Math.hypot(pts[i][0] - compact[compact.length - 1][0], pts[i][1] - compact[compact.length - 1][1]) >= 0.0035
      ) {
        compact.push(pts[i]);
      }
    }
    draftPtsRef.current = [];
    rawLastRef.current = null;
    smoothMidRef.current = null;
    updateDraftSvg();

    if (compact.length > 0) {
      const anchor = compact[0];
      // Smart default donor offset: shift right (or left if near right edge)
      const step = Math.max(0.045, brushRadius * 2.4);
      const dx = anchor[0] + step < 0.94 ? step : -step;
      const newSpot: HealSpot = {
        id: `heal_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        mode: toolMode,
        points: compact,
        srcOffset: [dx, 0],
        radius: brushRadius,
        feather: brushFeather,
        opacity: brushOpacity,
        autoSource: toolMode === "heal",
      };
      onAddSpot(newSpot);
    }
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
            autoSource: false,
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
  const boxW = boxEl?.offsetWidth || 500;
  const boxH = boxEl?.offsetHeight || 500;
  const minUnscaled = Math.min(boxW, boxH);
  const brushDiamPx = Math.max(6, brushRadius * 2 * minUnscaled);
  const hardStopPct = Math.round(Math.max(0, 1 - brushFeather) * 100);
  const resizeAnchorTransform =
    psResize.resizing && psResize.anchor && boxEl
      ? `translate3d(${psResize.anchor.x * (boxEl.offsetWidth || 500)}px, ${psResize.anchor.y * (boxEl.offsetHeight || 500)}px, 0) translate(-50%, -50%)`
      : "translate3d(-9999px, -9999px, 0) translate(-50%, -50%)";
  const draftStrokeColor = toolMode === "erase" ? "rgba(192,132,252,0.45)" : "rgba(59,130,246,0.42)";

  return (
    <div
      ref={boxRef}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 9,
        cursor: "none",
        pointerEvents: "auto",
        touchAction: "none",
      }}
      onContextMenu={psResize.suppressContextMenu}
      onMouseDown={(e) => {
        if (e.button === 0) e.stopPropagation();
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDraft}
      onPointerCancel={finishDraft}
      onPointerLeave={() => {
        if (!drawingRef.current && !psResize.resizing && cursorRef.current) {
          cursorRef.current.style.display = "none";
        }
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
                {/* Target stroke path if multi-point (pixel coords — SVG path rejects '%'!) */}
                {spot.points.length > 1 && (() => {
                  const spotDiamPx = Math.max(6, spot.radius * 2 * minUnscaled);
                  let d = `M ${(spot.points[0][0] * boxW).toFixed(1)} ${(spot.points[0][1] * boxH).toFixed(1)}`;
                  for (let i = 1; i < spot.points.length; i++) {
                    d += ` L ${(spot.points[i][0] * boxW).toFixed(1)} ${(spot.points[i][1] * boxH).toFixed(1)}`;
                  }
                  const fillStroke =
                    spot.mode === "erase" ? "rgba(168,85,247,0.22)" : "rgba(59,130,246,0.18)";
                  return (
                    <>
                      <path
                        d={d}
                        fill="none"
                        stroke={fillStroke}
                        strokeWidth={spotDiamPx}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                      <path
                        d={d}
                        fill="none"
                        stroke={color}
                        strokeWidth={strokeW * 1.3}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeDasharray={isSel ? undefined : `${3 * invScale} ${3 * invScale}`}
                      />
                    </>
                  );
                })()}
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
          const spotDiamPx = Math.max(6, spot.radius * 2 * minUnscaled);
          const isMultiPt = spot.points.length > 1;
          const handleSz = isMultiPt ? pinSz * 1.15 : spotDiamPx;
          return (
            <React.Fragment key={`pins_${spot.id}`}>
              {/* Target Spot Outline (exact pixel circle for 1-pt spot; compact pin handle for multi-pt stroke) */}
              <div
                onMouseDown={(e) => e.stopPropagation()}
                onPointerDown={(e) => startPinDrag(spot, "target", e)}
                style={{
                  position: "absolute",
                  left: `${anchor[0] * 100}%`,
                  top: `${anchor[1] * 100}%`,
                  width: handleSz,
                  height: handleSz,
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
                  background: isMultiPt
                    ? spot.mode === "erase"
                      ? "#a855f7"
                      : "#3b82f6"
                    : spot.mode === "erase"
                    ? "rgba(168,85,247,0.20)"
                    : undefined,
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

      {/* Phase 131: Zero-React-Rerender Imperative 120fps Live Draft Stroke SVG */}
      <svg
        width="100%"
        height="100%"
        style={{ position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none" }}
      >
        <path
          ref={draftPathRef}
          d=""
          fill="none"
          stroke={draftStrokeColor}
          strokeWidth={brushDiamPx}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle ref={draftDotRef} cx={0} cy={0} r={0} fill={draftStrokeColor} />
      </svg>

      {/* GPU-Composited Circular Brush Cursor (translate3d — zero layout reflow, zero React re-render) */}
      <div
        ref={cursorRef}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: brushDiamPx,
          height: brushDiamPx,
          transform: resizeAnchorTransform,
          borderRadius: "50%",
          background: psResize.resizing
            ? `radial-gradient(circle, rgba(239,68,68,0.68) 0%, rgba(239,68,68,0.52) ${hardStopPct}%, rgba(239,68,68,0.0) 100%)`
            : "transparent",
          border: `${strokeW}px solid ${psResize.resizing ? "#f87171" : "#ffffff"}`,
          boxShadow: "0 0 0 1px rgba(0,0,0,0.7)",
          pointerEvents: "none",
          display: psResize.resizing && psResize.anchor ? "flex" : "none",
          willChange: "transform",
        }}
      />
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
