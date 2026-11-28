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
  return Array.from({ length: 65 }, (_, i) => {
    const x = i / 64;
    const y = evalSpline(x);
    return `${i === 0 ? "M" : "L"} ${(x * 200).toFixed(1)} ${((1 - y) * 140).toFixed(1)}`;
  }).join(" ");
}

export const ToneCurveEditor: React.FC<ToneCurveEditorProps> = ({
  value,
  onChange,
  onCommit,
}) => {
  const [channel, setChannel] = useState<Channel>("luma");
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const pts = [...(value[channel] ?? [[0, 0], [1, 1]])].sort((a, b) => a[0] - b[0]);

  const toNorm = (e: React.MouseEvent<SVGSVGElement>): [number, number] => {
    const rect = svgRef.current!.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
    return [Number(x.toFixed(3)), Number(y.toFixed(3))];
  };

  const updatePoints = (nextPts: [number, number][]) => {
    const sorted = [...nextPts].sort((a, b) => a[0] - b[0]);
    onChange({ ...value, [channel]: sorted });
  };

  const handleSvgMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    const [nx, ny] = toNorm(e);
    const hitIdx = pts.findIndex(
      ([px, py]) => Math.hypot(px - nx, py - ny) < 0.065
    );
    if (hitIdx >= 0) {
      setDragIdx(hitIdx);
      return;
    }
    const next = [...pts, [nx, ny] as [number, number]].sort((a, b) => a[0] - b[0]);
    const newIdx = next.findIndex(([px, py]) => px === nx && py === ny);
    updatePoints(next);
    setDragIdx(newIdx);
  };

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (dragIdx === null) return;
    const [nx, ny] = toNorm(e);
    const next = pts.map((p, idx) => {
      if (idx !== dragIdx) return p;
      // Lock endpoints horizontally to 0 or 1, allow vertical lift/crush
      if (idx === 0) return [0, ny] as [number, number];
      if (idx === pts.length - 1) return [1, ny] as [number, number];
      return [Math.max(0.02, Math.min(0.98, nx)), ny] as [number, number];
    });
    updatePoints(next);
  };

  const handleSvgMouseUp = () => {
    if (dragIdx !== null) {
      setDragIdx(null);
      onCommit();
    }
  };

  const removePoint = (idx: number) => {
    if (idx === 0 || idx === pts.length - 1 || pts.length <= 2) return;
    updatePoints(pts.filter((_, i) => i !== idx));
    onCommit();
  };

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

      <svg
        ref={svgRef}
        viewBox="0 0 200 140"
        style={{
          width: "100%",
          height: 140,
          background: "#0e1014",
          border: "1px solid var(--border)",
          borderRadius: 4,
          cursor: "crosshair",
          display: "block",
        }}
        onMouseDown={handleSvgMouseDown}
        onMouseMove={handleSvgMouseMove}
        onMouseUp={handleSvgMouseUp}
        onMouseLeave={handleSvgMouseUp}
      >
        {/* 4x4 Grid */}
        {[1, 2, 3].map((i) => (
          <React.Fragment key={i}>
            <line x1={i * 50} y1={0} x2={i * 50} y2={140} stroke="#1f242d" strokeWidth={1} />
            <line x1={0} y1={i * 35} x2={200} y2={i * 35} stroke="#1f242d" strokeWidth={1} />
          </React.Fragment>
        ))}
        {/* Reference diagonal */}
        <line x1={0} y1={140} x2={200} y2={0} stroke="#2e3440" strokeDasharray="3 3" strokeWidth={1} />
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
        {pts.map(([x, y], idx) => (
          <circle
            key={idx}
            cx={x * 200}
            cy={(1 - y) * 140}
            r={4.5}
            fill="#111317"
            stroke={CHANNEL_COLOR[channel]}
            strokeWidth={2}
            onDoubleClick={(e) => {
              e.stopPropagation();
              removePoint(idx);
            }}
          />
        ))}
      </svg>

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
          ? "Luma: Chroma-preserving contrast (no skin saturation shift) · Double-click point to remove."
          : "Click to add point · Drag to shape · Double-click point to remove."}
      </div>
    </div>
  );
};
