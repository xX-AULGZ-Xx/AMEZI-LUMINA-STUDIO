import React, { useRef, useState } from "react";
import { buildMonotoneSplineEvaluator } from "../engine/webglDevelop";
import type { ToneCurveSettings } from "../types/studio";

interface ToneCurveEditorProps {
  value: ToneCurveSettings;
  onChange: (next: ToneCurveSettings) => void;
  onCommit: () => void;
}

type Channel = "luma" | "rgb" | "r" | "g" | "b";

const CHANNELS: { key: Channel; label: string; color: string }[] = [
  { key: "luma", label: "Luma", color: "#f59e0b" },
  { key: "rgb", label: "RGB", color: "#e5e7eb" },
  { key: "r", label: "R", color: "#ef4444" },
  { key: "g", label: "G", color: "#22c55e" },
  { key: "b", label: "B", color: "#38bdf8" },
];

const CHANNEL_COLOR: Record<Channel, string> = {
  luma: "#f59e0b",
  rgb: "#e5e7eb",
  r: "#ef4444",
  g: "#22c55e",
  b: "#38bdf8",
};

const QUICK_PRESETS: { label: string; pts: [number, number][] }[] = [
  {
    label: "Linear",
    pts: [
      [0, 0],
      [1, 1],
    ],
  },
  {
    label: "Soft S",
    pts: [
      [0, 0],
      [0.25, 0.21],
      [0.75, 0.79],
      [1, 1],
    ],
  },
  {
    label: "Strong S",
    pts: [
      [0, 0],
      [0.22, 0.14],
      [0.78, 0.86],
      [1, 1],
    ],
  },
  {
    label: "Film Fade",
    pts: [
      [0, 0.07],
      [0.22, 0.2],
      [0.78, 0.82],
      [1, 0.96],
    ],
  },
];

// Square padded SVG coordinate space so corner points (0,0) and (1,1) are never clipped
// and cursor -> SVG coordinate mapping is pixel-exact via getScreenCTM().inverse().
const VB_SIZE = 200;
const PAD = 10;
const PLOT = VB_SIZE - PAD * 2; // 180

const normToSvgX = (nx: number) => PAD + nx * PLOT;
const normToSvgY = (ny: number) => PAD + (1 - ny) * PLOT;

function isCurveModified(pts: [number, number][] | undefined): boolean {
  if (!pts || pts.length === 0) return false;
  if (pts.length !== 2) return true;
  return (
    Math.abs(pts[0][0] - 0) > 1e-3 ||
    Math.abs(pts[0][1] - 0) > 1e-3 ||
    Math.abs(pts[1][0] - 1) > 1e-3 ||
    Math.abs(pts[1][1] - 1) > 1e-3
  );
}

function buildCurvePath(pts: [number, number][]): string {
  const evalSpline = buildMonotoneSplineEvaluator(pts);
  return Array.from({ length: 81 }, (_, i) => {
    const x = i / 80;
    const y = evalSpline(x);
    return `${i === 0 ? "M" : "L"} ${normToSvgX(x).toFixed(2)} ${normToSvgY(y).toFixed(2)}`;
  }).join(" ");
}

export const ToneCurveEditor: React.FC<ToneCurveEditorProps> = ({
  value,
  onChange,
  onCommit,
}) => {
  const [channel, setChannel] = useState<Channel>("luma");
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const pts = [...(value[channel] ?? [[0, 0], [1, 1]])].sort((a, b) => a[0] - b[0]);

  /** Pixel-exact client -> normalized [0..1, 0..1] using SVG CTM inverse (handles any width/DPI). */
  const clientToNorm = (clientX: number, clientY: number): [number, number] => {
    const svg = svgRef.current;
    if (!svg) return [0.5, 0.5];
    let sx = 0;
    let sy = 0;
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const inv = ctm.inverse();
      sx = inv.a * clientX + inv.c * clientY + inv.e;
      sy = inv.b * clientX + inv.d * clientY + inv.f;
    } else {
      const rect = svg.getBoundingClientRect();
      sx = ((clientX - rect.left) / Math.max(1, rect.width)) * VB_SIZE;
      sy = ((clientY - rect.top) / Math.max(1, rect.height)) * VB_SIZE;
    }
    const nx = Math.max(0, Math.min(1, (sx - PAD) / PLOT));
    const ny = Math.max(0, Math.min(1, 1 - (sy - PAD) / PLOT));
    return [Number(nx.toFixed(4)), Number(ny.toFixed(4))];
  };

  const updatePoints = (nextPts: [number, number][]) => {
    const sorted = [...nextPts].sort((a, b) => a[0] - b[0]);
    onChange({ ...value, [channel]: sorted });
  };

  const findNearestPoint = (nx: number, ny: number, threshold = 0.065): number => {
    let bestIdx = -1;
    let bestDist = threshold;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.hypot(pts[i][0] - nx, pts[i][1] - ny);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const removePoint = (idx: number) => {
    if (idx <= 0 || idx >= pts.length - 1 || pts.length <= 2) return;
    setDragIdx(null);
    setHoverIdx(null);
    updatePoints(pts.filter((_, i) => i !== idx));
    onCommit();
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 2) return; // Right-click handled by onContextMenu
    if (e.button !== 0) return;
    e.preventDefault();
    const [nx, ny] = clientToNorm(e.clientX, e.clientY);
    const hitIdx = findNearestPoint(nx, ny, 0.065);

    e.currentTarget.setPointerCapture(e.pointerId);

    if (hitIdx >= 0) {
      setDragIdx(hitIdx);
      return;
    }

    // Add new point right under cursor (respecting minimum horizontal spacing from neighbors)
    const clampedX = Math.max(0.015, Math.min(0.985, nx));
    const next = [...pts, [clampedX, ny] as [number, number]].sort((a, b) => a[0] - b[0]);
    const newIdx = next.findIndex(([px, py]) => px === clampedX && py === ny);
    updatePoints(next);
    setDragIdx(newIdx >= 0 ? newIdx : null);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const [nx, ny] = clientToNorm(e.clientX, e.clientY);
    if (dragIdx === null) {
      const near = findNearestPoint(nx, ny, 0.065);
      if (near !== hoverIdx) setHoverIdx(near >= 0 ? near : null);
      return;
    }

    const minGap = 0.015;
    const next = pts.map((p, idx) => {
      if (idx !== dragIdx) return p;
      if (idx === 0) {
        // Left endpoint: allow both vertical fade lift AND horizontal black-point clip
        const maxX = pts.length > 1 ? Math.max(0, pts[1][0] - minGap) : 0.95;
        return [Math.max(0, Math.min(maxX, nx)), ny] as [number, number];
      }
      if (idx === pts.length - 1) {
        // Right endpoint: allow both vertical white crush AND horizontal white-point clip
        const minX = pts.length > 1 ? Math.min(1, pts[pts.length - 2][0] + minGap) : 0.05;
        return [Math.max(minX, Math.min(1, nx)), ny] as [number, number];
      }
      // Interior point: clamp cleanly between neighbors so points never jump/swap
      const lo = pts[idx - 1][0] + minGap;
      const hi = pts[idx + 1][0] - minGap;
      return [Math.max(lo, Math.min(hi, nx)), ny] as [number, number];
    });
    updatePoints(next);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (dragIdx !== null) {
      setDragIdx(null);
      onCommit();
    }
  };

  const handleContextMenu = (e: React.MouseEvent<SVGSVGElement>) => {
    e.preventDefault();
    const [nx, ny] = clientToNorm(e.clientX, e.clientY);
    const hitIdx = findNearestPoint(nx, ny, 0.075);
    if (hitIdx > 0 && hitIdx < pts.length - 1) {
      removePoint(hitIdx);
    }
  };

  const activePointIdx = dragIdx ?? hoverIdx;
  const activePoint = activePointIdx !== null ? pts[activePointIdx] ?? null : null;
  const pathD = buildCurvePath(pts);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, gap: 4 }}>
        <div className="mode-tabs">
          {CHANNELS.map(({ key, label, color }) => {
            const mod = isCurveModified(value[key]);
            return (
              <button
                key={key}
                className={`mode-tab ${channel === key ? "active" : ""}`}
                style={{
                  padding: "2px 6px",
                  fontSize: 10.5,
                  color,
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                }}
                onClick={() => setChannel(key)}
                title={
                  key === "luma"
                    ? "Chroma-preserving Luminance curve (contrast without color/saturation shift)"
                    : `${label} Tone Curve`
                }
              >
                <span>{label}</span>
                {mod && (
                  <span
                    style={{
                      width: 4,
                      height: 4,
                      borderRadius: "50%",
                      background: color,
                      display: "inline-block",
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>
        <button
          className="btn"
          style={{ padding: "2px 6px", fontSize: 10 }}
          onClick={() => {
            updatePoints([
              [0, 0],
              [1, 1],
            ]);
            onCommit();
          }}
        >
          Reset
        </button>
      </div>

      <div style={{ position: "relative" }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${VB_SIZE} ${VB_SIZE}`}
          preserveAspectRatio="none"
          style={{
            width: "100%",
            aspectRatio: "1 / 1",
            maxHeight: 220,
            background: "#0e1014",
            border: "1px solid var(--border)",
            borderRadius: 4,
            cursor: dragIdx !== null ? "grabbing" : hoverIdx !== null ? "grab" : "crosshair",
            display: "block",
            touchAction: "none",
            userSelect: "none",
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => {
            if (dragIdx === null) setHoverIdx(null);
          }}
          onContextMenu={handleContextMenu}
        >
          {/* Plot Frame */}
          <rect
            x={PAD}
            y={PAD}
            width={PLOT}
            height={PLOT}
            fill="none"
            stroke="#242934"
            strokeWidth={1}
          />
          {/* 4x4 Grid */}
          {[1, 2, 3].map((i) => (
            <React.Fragment key={i}>
              <line
                x1={PAD + (i * PLOT) / 4}
                y1={PAD}
                x2={PAD + (i * PLOT) / 4}
                y2={PAD + PLOT}
                stroke="#1f242d"
                strokeWidth={1}
              />
              <line
                x1={PAD}
                y1={PAD + (i * PLOT) / 4}
                x2={PAD + PLOT}
                y2={PAD + (i * PLOT) / 4}
                stroke="#1f242d"
                strokeWidth={1}
              />
            </React.Fragment>
          ))}
          {/* Reference diagonal */}
          <line
            x1={PAD}
            y1={PAD + PLOT}
            x2={PAD + PLOT}
            y2={PAD}
            stroke="#2e3440"
            strokeDasharray="3 3"
            strokeWidth={1}
          />
          {/* Active Drag Crosshair Guides */}
          {dragIdx !== null && activePoint && (
            <>
              <line
                x1={normToSvgX(activePoint[0])}
                y1={PAD}
                x2={normToSvgX(activePoint[0])}
                y2={PAD + PLOT}
                stroke={CHANNEL_COLOR[channel]}
                strokeWidth={0.8}
                strokeDasharray="2 2"
                opacity={0.45}
              />
              <line
                x1={PAD}
                y1={normToSvgY(activePoint[1])}
                x2={PAD + PLOT}
                y2={normToSvgY(activePoint[1])}
                stroke={CHANNEL_COLOR[channel]}
                strokeWidth={0.8}
                strokeDasharray="2 2"
                opacity={0.45}
              />
            </>
          )}
          {/* Ghost Curves of inactive modified channels */}
          {CHANNELS.filter((c) => c.key !== channel && isCurveModified(value[c.key])).map((c) => {
            const gPts = [...(value[c.key] ?? [[0, 0], [1, 1]])].sort((a, b) => a[0] - b[0]);
            return (
              <path
                key={c.key}
                d={buildCurvePath(gPts)}
                fill="none"
                stroke={c.color}
                strokeWidth={1.25}
                opacity={0.3}
              />
            );
          })}
          {/* Active Curve */}
          <path d={pathD} fill="none" stroke={CHANNEL_COLOR[channel]} strokeWidth={2} />
          {/* Control Points */}
          {pts.map(([x, y], idx) => {
            const isDragging = idx === dragIdx;
            const isHovering = idx === hoverIdx;
            return (
              <g key={idx}>
                {(isDragging || isHovering) && (
                  <circle
                    cx={normToSvgX(x)}
                    cy={normToSvgY(y)}
                    r={8}
                    fill={CHANNEL_COLOR[channel]}
                    opacity={0.22}
                    pointerEvents="none"
                  />
                )}
                <circle
                  cx={normToSvgX(x)}
                  cy={normToSvgY(y)}
                  r={isDragging ? 5.2 : 4.5}
                  fill={isDragging ? CHANNEL_COLOR[channel] : "#111317"}
                  stroke={CHANNEL_COLOR[channel]}
                  strokeWidth={2}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    removePoint(idx);
                  }}
                />
              </g>
            );
          })}
        </svg>

        {/* Live In / Out (0-255) HUD Readout */}
        {activePoint && (
          <div
            style={{
              position: "absolute",
              top: 6,
              left: 8,
              padding: "2px 6px",
              borderRadius: 4,
              background: "rgba(15, 23, 42, 0.86)",
              border: "1px solid rgba(255,255,255,0.12)",
              fontSize: 10,
              fontFamily: "monospace",
              color: "#e2e8f0",
              pointerEvents: "none",
            }}
          >
            In {Math.round(activePoint[0] * 255)} · Out {Math.round(activePoint[1] * 255)}
          </div>
        )}
      </div>

      {/* Quick Curve Presets */}
      <div style={{ display: "flex", gap: 4, marginTop: 6 }}>
        {QUICK_PRESETS.map((preset) => (
          <button
            key={preset.label}
            className="btn"
            style={{ flex: 1, padding: "2px 4px", fontSize: 10, textAlign: "center" }}
            onClick={() => {
              updatePoints(preset.pts.map(([x, y]) => [x, y]));
              onCommit();
            }}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div style={{ fontSize: 10, color: "var(--text-2)", marginTop: 4 }}>
        {channel === "luma"
          ? "Luma: Chroma-preserving contrast · Double-click or Right-click point to remove."
          : "Click to add · Drag smoothly to edges · Double-click or Right-click point to remove."}
      </div>
    </div>
  );
};
