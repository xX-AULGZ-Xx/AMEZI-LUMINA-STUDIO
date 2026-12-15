import React, { useRef, useState } from "react";
import { usePhotoshopBrushResize } from "../hooks/usePhotoshopBrushResize";
import type { LocalMaskLayer, LocalMaskBrushStroke } from "../types/studio";

interface MaskCanvasOverlayProps {
  activeMask: LocalMaskLayer | null;
  uiScale: number;
  brushRadius: number;
  brushMode: "off" | "add" | "subtract";
  brushFlow?: number;
  brushDensity?: number;
  brushAutoMask?: boolean;
  brushAutoMaskSensitivity?: number;
  colorPicking?: boolean;
  onPickColorRange?: (nx: number, ny: number) => void;
  onObjectBoxSelect?: (box: { x: number; y: number; w: number; h: number }) => void;
  onBrushStrokeStart?: () => void;
  onBrushRadiusChange?: (r: number) => void;
  onUpdateMask: (next: LocalMaskLayer, commit: boolean) => void;
  onLiveBrushStart?: (
    strokeConfig: Omit<LocalMaskBrushStroke, "points">,
    initialPts: [number, number][]
  ) => void;
  onLiveBrushSegment?: (prevPt: [number, number], curPt: [number, number], flowScale?: number) => void;
  onLiveBrushEnd?: (completedStroke: LocalMaskBrushStroke) => void;
}

/**
 * Interactive Canvas Overlay for Local Masking (M key):
 * - Universal Add / Subtract Brush on ANY mask (AI Subject/Bg/Skin/Hair/Cloth, Radial, Linear, or Brush)
 * - Lightroom Dual-Ring Brush Cursor (Inner Hard Core + Outer Feather Ring) + AUTO badge
 * - Flow / Density Dodge & Burn buildup + Edge-Aware Auto-Mask + Shift+Click Straight Line
 * - Photoshop-style Alt + Right-Click Drag (Left/Right = Size, Up/Down = Feather)
 * - Color Range Eyedropper click-to-sample
 * - Radial Gradient & Linear Gradient draggable pins
 */
export const MaskCanvasOverlay: React.FC<MaskCanvasOverlayProps> = ({
  activeMask,
  uiScale,
  brushRadius,
  brushMode,
  brushFlow = 1.0,
  brushDensity = 1.0,
  brushAutoMask = false,
  brushAutoMaskSensitivity = 55,
  colorPicking = false,
  onPickColorRange,
  onObjectBoxSelect,
  onBrushStrokeStart,
  onBrushRadiusChange,
  onUpdateMask,
  onLiveBrushStart,
  onLiveBrushSegment,
  onLiveBrushEnd,
}) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const cursorRef = useRef<HTMLDivElement | null>(null);
  const strokePointsRef = useRef<[number, number][]>([]);
  const smoothMidRef = useRef<[number, number] | null>(null);
  const rawLastRef = useRef<[number, number] | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const activeStrokeConfigRef = useRef<Omit<LocalMaskBrushStroke, "points"> | null>(null);
  const drawingRef = useRef(false);
  const objStartRef = useRef<[number, number] | null>(null);
  const [objDragBox, setObjDragBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const psResize = usePhotoshopBrushResize({
    radius: brushRadius,
    feather: activeMask?.feather ?? 0.45,
    minRadius: 0.01,
    maxRadius: 0.25,
    onChange: (r, f) => {
      onBrushRadiusChange?.(r);
      if (activeMask) onUpdateMask({ ...activeMask, feather: f }, false);
    },
    onCommit: (_r, f) => {
      if (activeMask) onUpdateMask({ ...activeMask, feather: f }, true);
    },
  });

  if (!activeMask) return null;

  const invScale = 1 / Math.max(0.15, uiScale);
  const pinSize = 12 * invScale;
  const strokeW = Math.max(1, 1.5 * invScale);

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

  const isBrushActive =
    activeMask.type === "brush" || brushMode === "add" || brushMode === "subtract";
  const isErase = brushMode === "subtract";

  // --- COLOR RANGE EYEDROPPER MODE ---
  if (colorPicking) {
    return (
      <div
        ref={boxRef}
        style={{
          position: "absolute",
          inset: 0,
          zIndex: 10,
          cursor: "crosshair",
          pointerEvents: "auto",
        }}
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          const pt = getNormPos(e.clientX, e.clientY);
          if (pt) onPickColorRange?.(pt[0], pt[1]);
        }}
      />
    );
  }

  // --- UNIVERSAL BRUSH INTERACTION (Pure Brush OR Add/Subtract Refinement on AI/Radial/Linear) ---
  // Phase 131: 120fps PointerEvent + setPointerCapture + getCoalescedEvents + Quadratic Midpoint Smoothing
  // + GPU translate3d cursor (zero reflow) + Shift+Click straight line + automatic Pen Pressure -> Flow
  if (isBrushActive) {
    const moveGpuCursor = (nx: number, ny: number) => {
      const curEl = cursorRef.current;
      const boxElCur = boxRef.current;
      if (!curEl || !boxElCur) return;
      const w = boxElCur.offsetWidth || 500;
      const h = boxElCur.offsetHeight || 500;
      curEl.style.transform = `translate3d(${nx * w}px, ${ny * h}px, 0) translate(-50%, -50%)`;
      curEl.style.display = "flex";
    };

    const emitSmoothedPoint = (pt: [number, number], flowScale: number) => {
      const pts = strokePointsRef.current;
      const rawPrev = rawLastRef.current;
      if (rawPrev && Math.hypot(pt[0] - rawPrev[0], pt[1] - rawPrev[1]) < 0.0018) return;

      if (!rawPrev) {
        rawLastRef.current = pt;
        smoothMidRef.current = pt;
        return;
      }

      const mid: [number, number] = [(rawPrev[0] + pt[0]) * 0.5, (rawPrev[1] + pt[1]) * 0.5];
      const prevMid = smoothMidRef.current ?? rawPrev;
      const segDist = Math.hypot(mid[0] - prevMid[0], mid[1] - prevMid[1]);
      // Subdivide fast sweeps along the quadratic Bezier (prevMid -> rawPrev -> mid) for silky curves!
      const steps = segDist > 0.014 ? Math.min(4, Math.ceil(segDist / 0.007)) : 1;
      let segStart = pts[pts.length - 1] ?? prevMid;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const omt = 1 - t;
        const qx = omt * omt * prevMid[0] + 2 * omt * t * rawPrev[0] + t * t * mid[0];
        const qy = omt * omt * prevMid[1] + 2 * omt * t * rawPrev[1] + t * t * mid[1];
        const qPt: [number, number] = [qx, qy];
        pts.push(qPt);
        if (onLiveBrushSegment) {
          onLiveBrushSegment(segStart, qPt, flowScale);
        }
        segStart = qPt;
      }
      if (!onLiveBrushStart && !onLiveBrushSegment) {
        const strokes = [...activeMask.strokes];
        if (strokes.length > 0) {
          strokes[strokes.length - 1] = {
            ...strokes[strokes.length - 1],
            points: [...pts],
          };
          onUpdateMask({ ...activeMask, strokes }, false);
        }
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
      onBrushStrokeStart?.();
      drawingRef.current = true;
      const useErase = e.altKey ? !isErase : isErase;
      const penFlowScale = e.pointerType === "pen" ? Math.max(0.08, Math.min(1.0, e.pressure || 0.5)) : 1.0;

      // Shift+Click draws a straight line from the previous stroke's endpoint (Lightroom / Photoshop style)
      let initialPts: [number, number][] = [pt];
      if (e.shiftKey && activeMask.strokes.length > 0) {
        const prevStroke = activeMask.strokes[activeMask.strokes.length - 1];
        if (prevStroke.points.length > 0) {
          initialPts = [prevStroke.points[prevStroke.points.length - 1], pt];
        }
      }
      strokePointsRef.current = [...initialPts];
      rawLastRef.current = pt;
      smoothMidRef.current = pt;
      const strokeConfig: Omit<LocalMaskBrushStroke, "points"> = {
        radius: brushRadius,
        feather: activeMask.feather,
        erase: useErase,
        flow: brushFlow * penFlowScale,
        density: brushDensity,
        autoMask: brushAutoMask,
        autoMaskSensitivity: brushAutoMaskSensitivity,
      };
      activeStrokeConfigRef.current = strokeConfig;
      if (onLiveBrushStart) {
        onLiveBrushStart(strokeConfig, initialPts);
      } else {
        const newStroke: LocalMaskBrushStroke = { ...strokeConfig, points: initialPts };
        onUpdateMask({ ...activeMask, strokes: [...activeMask.strokes, newStroke] }, false);
      }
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
        if (!cPt) continue;
        const flowScale =
          ev.pointerType === "pen" ? Math.max(0.08, Math.min(1.0, ev.pressure || 0.5)) : 1.0;
        emitSmoothedPoint(cPt, flowScale);
      }
    };

    const finishStroke = (e?: React.PointerEvent) => {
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
      const pts = strokePointsRef.current;
      // Flush final endpoint so stroke reaches exact pointer-up position
      if (rawLastRef.current && pts.length > 0) {
        const last = pts[pts.length - 1];
        const endPt = rawLastRef.current;
        if (Math.hypot(endPt[0] - last[0], endPt[1] - last[1]) > 0.0005) {
          pts.push(endPt);
          if (onLiveBrushSegment) onLiveBrushSegment(last, endPt, 1.0);
        }
      }
      const cfg = activeStrokeConfigRef.current;
      strokePointsRef.current = [];
      rawLastRef.current = null;
      smoothMidRef.current = null;
      activeStrokeConfigRef.current = null;
      if (onLiveBrushEnd && cfg && pts.length > 0) {
        onLiveBrushEnd({ ...cfg, points: pts });
      } else {
        onUpdateMask(activeMask, true);
      }
    };

    const boxEl = boxRef.current;
    const minUnscaled = boxEl
      ? Math.min(boxEl.offsetWidth || 500, boxEl.offsetHeight || 500)
      : 500;
    const brushDiamPx = Math.max(6, brushRadius * 2 * minUnscaled);
    const innerDiamPx = Math.max(2, brushDiamPx * Math.max(0.05, 1 - activeMask.feather));
    const hardStopPct = Math.round(Math.max(0, 1 - activeMask.feather) * 100);
    const ringColor = psResize.resizing ? "#f87171" : isErase ? "#f87171" : "#4ade80";
    const resizeAnchorTransform =
      psResize.resizing && psResize.anchor && boxEl
        ? `translate3d(${psResize.anchor.x * (boxEl.offsetWidth || 500)}px, ${psResize.anchor.y * (boxEl.offsetHeight || 500)}px, 0) translate(-50%, -50%)`
        : "translate3d(-9999px, -9999px, 0) translate(-50%, -50%)";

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
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
        onPointerLeave={() => {
          if (!drawingRef.current && !psResize.resizing && cursorRef.current) {
            cursorRef.current.style.display = "none";
          }
        }}
      >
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
            border: `${strokeW}px ${activeMask.feather > 0.08 && !psResize.resizing ? "dashed" : "solid"} ${ringColor}`,
            boxShadow: "0 0 0 1px rgba(0,0,0,0.6)",
            pointerEvents: "none",
            display: psResize.resizing && psResize.anchor ? "flex" : "none",
            alignItems: "center",
            justifyContent: "center",
            color: ringColor,
            fontSize: 12 * invScale,
            fontWeight: 700,
            willChange: "transform",
          }}
        >
          {/* Inner Hard-Core Ring (Lightroom Dual-Ring Cursor) */}
          {!psResize.resizing && activeMask.feather > 0.08 && (
            <div
              style={{
                position: "absolute",
                width: innerDiamPx,
                height: innerDiamPx,
                borderRadius: "50%",
                border: `${Math.max(1, strokeW * 0.85)}px solid ${ringColor}`,
                opacity: 0.9,
                pointerEvents: "none",
              }}
            />
          )}
          {!psResize.resizing && (isErase ? "−" : "+")}
          {!psResize.resizing && brushAutoMask && (
            <span
              style={{
                position: "absolute",
                bottom: -14 * invScale,
                fontSize: 8 * invScale,
                background: "rgba(15,23,42,0.85)",
                color: "#38bdf8",
                padding: `${1 * invScale}px ${4 * invScale}px`,
                borderRadius: 3 * invScale,
                letterSpacing: 0.4,
              }}
            >
              AUTO
            </span>
          )}
        </div>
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
            <strong>{Math.round(activeMask.feather * 100)}%</strong>
          </div>
        )}
      </div>
    );
  }

  // --- RADIAL GRADIENT INTERACTION ---
  if (activeMask.type === "radial") {
    const { cx, cy, rx, ry } = activeMask.radial;

    const startRadialDrag = (mode: "center" | "rx" | "ry", e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      const start = { ...activeMask.radial };
      const onMove = (ev: MouseEvent) => {
        const pt = getNormPos(ev.clientX, ev.clientY);
        if (!pt) return;
        if (mode === "center") {
          onUpdateMask({ ...activeMask, radial: { ...start, cx: pt[0], cy: pt[1] } }, false);
        } else if (mode === "rx") {
          onUpdateMask(
            { ...activeMask, radial: { ...start, rx: Math.max(0.03, Math.min(1.2, Math.abs(pt[0] - start.cx))) } },
            false
          );
        } else {
          onUpdateMask(
            { ...activeMask, radial: { ...start, ry: Math.max(0.03, Math.min(1.2, Math.abs(pt[1] - start.cy))) } },
            false
          );
        }
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        onUpdateMask(activeMask, true);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    };

    return (
      <div ref={boxRef} style={{ position: "absolute", inset: 0, zIndex: 9, pointerEvents: "none" }}>
        <svg width="100%" height="100%" style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          <ellipse
            cx={`${cx * 100}%`}
            cy={`${cy * 100}%`}
            rx={`${rx * 100}%`}
            ry={`${ry * 100}%`}
            fill="none"
            stroke="rgba(255,255,255,0.9)"
            strokeWidth={strokeW}
            strokeDasharray={`${5 * invScale} ${4 * invScale}`}
          />
        </svg>
        {/* Center Pin */}
        <div
          onMouseDown={(e) => startRadialDrag("center", e)}
          style={{
            position: "absolute",
            left: `${cx * 100}%`,
            top: `${cy * 100}%`,
            width: pinSize,
            height: pinSize,
            marginLeft: -pinSize / 2,
            marginTop: -pinSize / 2,
            borderRadius: "50%",
            background: "var(--accent)",
            border: `${strokeW}px solid #fff`,
            cursor: "move",
            pointerEvents: "auto",
            boxShadow: "0 1px 6px rgba(0,0,0,0.7)",
          }}
          title="Drag to move Radial Gradient"
        />
        {/* Right & Bottom Resize Handles */}
        {[
          { mode: "rx" as const, x: cx + rx, y: cy, cur: "ew-resize" },
          { mode: "rx" as const, x: cx - rx, y: cy, cur: "ew-resize" },
          { mode: "ry" as const, x: cx, y: cy + ry, cur: "ns-resize" },
          { mode: "ry" as const, x: cx, y: cy - ry, cur: "ns-resize" },
        ].map((h, i) => (
          <div
            key={i}
            onMouseDown={(e) => startRadialDrag(h.mode, e)}
            style={{
              position: "absolute",
              left: `${h.x * 100}%`,
              top: `${h.y * 100}%`,
              width: pinSize * 0.85,
              height: pinSize * 0.85,
              marginLeft: -(pinSize * 0.85) / 2,
              marginTop: -(pinSize * 0.85) / 2,
              borderRadius: "50%",
              background: "#fff",
              border: `${strokeW}px solid #111`,
              cursor: h.cur,
              pointerEvents: "auto",
            }}
          />
        ))}
      </div>
    );
  }

  // --- LINEAR GRADIENT INTERACTION ---
  if (activeMask.type === "linear") {
    const { x0, y0, x1, y1 } = activeMask.linear;

    const startLinearDrag = (which: "start" | "end", e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      const start = { ...activeMask.linear };
      const onMove = (ev: MouseEvent) => {
        const pt = getNormPos(ev.clientX, ev.clientY);
        if (!pt) return;
        if (which === "start") {
          onUpdateMask({ ...activeMask, linear: { ...start, x0: pt[0], y0: pt[1] } }, false);
        } else {
          onUpdateMask({ ...activeMask, linear: { ...start, x1: pt[0], y1: pt[1] } }, false);
        }
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        onUpdateMask(activeMask, true);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    };

    return (
      <div ref={boxRef} style={{ position: "absolute", inset: 0, zIndex: 9, pointerEvents: "none" }}>
        <svg width="100%" height="100%" style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          <line
            x1={`${x0 * 100}%`}
            y1={`${y0 * 100}%`}
            x2={`${x1 * 100}%`}
            y2={`${y1 * 100}%`}
            stroke="rgba(255,255,255,0.9)"
            strokeWidth={strokeW}
            strokeDasharray={`${5 * invScale} ${4 * invScale}`}
          />
        </svg>
        <div
          onMouseDown={(e) => startLinearDrag("start", e)}
          style={{
            position: "absolute",
            left: `${x0 * 100}%`,
            top: `${y0 * 100}%`,
            width: pinSize,
            height: pinSize,
            marginLeft: -pinSize / 2,
            marginTop: -pinSize / 2,
            borderRadius: "50%",
            background: "var(--accent)",
            border: `${strokeW}px solid #fff`,
            cursor: "move",
            pointerEvents: "auto",
          }}
          title="Drag Linear Gradient Start (100% strength)"
        />
        <div
          onMouseDown={(e) => startLinearDrag("end", e)}
          style={{
            position: "absolute",
            left: `${x1 * 100}%`,
            top: `${y1 * 100}%`,
            width: pinSize,
            height: pinSize,
            marginLeft: -pinSize / 2,
            marginTop: -pinSize / 2,
            borderRadius: "50%",
            background: "#fff",
            border: `${strokeW}px solid #111`,
            cursor: "move",
            pointerEvents: "auto",
          }}
          title="Drag Linear Gradient End (0% strength)"
        />
      </div>
    );
  }

  // --- OBJECT SELECT BOX DRAG MODE (Phase 71: Drag rectangle -> GrabCut AI cutout) ---
  if (activeMask.type === "ai_object" && !isBrushActive) {
    const shownBox =
      objDragBox ??
      (activeMask.objectBox && activeMask.objectBox.w > 0.01 && activeMask.objectBox.h > 0.01
        ? activeMask.objectBox
        : null);

    return (
      <div
        ref={boxRef}
        style={{
          position: "absolute",
          inset: 0,
          zIndex: 10,
          cursor: "crosshair",
          pointerEvents: "auto",
        }}
        onMouseDown={(e) => {
          if (e.button !== 0) return;
          e.stopPropagation();
          const pt = getNormPos(e.clientX, e.clientY);
          if (!pt) return;
          objStartRef.current = pt;
          setObjDragBox({ x: pt[0], y: pt[1], w: 0, h: 0 });
        }}
        onMouseMove={(e) => {
          if (!objStartRef.current) return;
          const pt = getNormPos(e.clientX, e.clientY);
          if (!pt) return;
          const [sx, sy] = objStartRef.current;
          setObjDragBox({
            x: Math.min(sx, pt[0]),
            y: Math.min(sy, pt[1]),
            w: Math.abs(pt[0] - sx),
            h: Math.abs(pt[1] - sy),
          });
        }}
        onMouseUp={() => {
          if (!objStartRef.current) return;
          const finalBox = objDragBox;
          objStartRef.current = null;
          setObjDragBox(null);
          if (finalBox && finalBox.w > 0.015 && finalBox.h > 0.015) {
            onObjectBoxSelect?.(finalBox);
          }
        }}
        onMouseLeave={() => {
          if (objStartRef.current) {
            objStartRef.current = null;
            setObjDragBox(null);
          }
        }}
      >
        {shownBox && shownBox.w > 0.005 && shownBox.h > 0.005 && (
          <div
            style={{
              position: "absolute",
              left: `${shownBox.x * 100}%`,
              top: `${shownBox.y * 100}%`,
              width: `${shownBox.w * 100}%`,
              height: `${shownBox.h * 100}%`,
              border: `${strokeW * 1.2}px dashed #38bdf8`,
              background: objDragBox ? "rgba(56,189,248,0.14)" : "transparent",
              boxShadow: "0 0 0 1px rgba(0,0,0,0.55)",
              pointerEvents: "none",
              borderRadius: 3 * invScale,
            }}
          />
        )}
      </div>
    );
  }

  return null;
};
