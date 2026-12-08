import React, { useRef, useState } from "react";
import type { ToneCurveSettings } from "@studio-types/studio";

type CurveChannel = "rgb" | "r" | "g" | "b";

interface MobileToneCurveProps {
  curve: ToneCurveSettings;
  onChange: (next: ToneCurveSettings) => void;
}

const CHANNEL_META: Array<{ id: CurveChannel; label: string; stroke: string }> = [
  { id: "rgb", label: "RGB", stroke: "#f0f2f5" },
  { id: "r", label: "Red", stroke: "#ef4444" },
  { id: "g", label: "Green", stroke: "#22c55e" },
  { id: "b", label: "Blue", stroke: "#38bdf8" },
];

const QUICK_CURVES: Array<{ label: string; pts: number[][] }> = [
  { label: "Linear", pts: [[0, 0], [1, 1]] },
  { label: "Soft S", pts: [[0, 0], [0.25, 0.21], [0.75, 0.79], [1, 1]] },
  { label: "Strong S", pts: [[0, 0], [0.22, 0.14], [0.78, 0.86], [1, 1]] },
  { label: "Film Fade", pts: [[0, 0.08], [0.25, 0.22], [0.75, 0.80], [1, 0.96]] },
];

function isModified(pts?: number[][]): boolean {
  if (!pts || pts.length !== 2) return Boolean(pts && pts.length > 2);
  return (
    Math.abs(pts[0][0]) > 0.01 ||
    Math.abs(pts[0][1]) > 0.01 ||
    Math.abs(pts[1][0] - 1) > 0.01 ||
    Math.abs(pts[1][1] - 1) > 0.01
  );
}

export const MobileToneCurve: React.FC<MobileToneCurveProps> = ({ curve, onChange }) => {
  const [channel, setChannel] = useState<CurveChannel>("rgb");
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const lastTapRef = useRef<{ idx: number; ms: number }>({ idx: -1, ms: 0 });

  const pts = (curve[channel] && curve[channel].length >= 2 ? curve[channel] : [[0, 0], [1, 1]])
    .map((p) => [p[0], p[1]])
    .sort((a, b) => a[0] - b[0]);

  const W = 220;
  const H = 148;
  const PAD = 10;
  const innerW = W - PAD * 2;
  const innerH = H - PAD * 2;

  const toSvg = (x: number, y: number): [number, number] => [
    PAD + x * innerW,
    PAD + (1 - y) * innerH,
  ];

  const fromClient = (clientX: number, clientY: number): [number, number] => {
    const svg = svgRef.current;
    if (!svg) return [0.5, 0.5];
    const r = svg.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - r.left - (PAD / W) * r.width) / ((innerW / W) * r.width)));
    const ny = Math.max(0, Math.min(1, 1 - (clientY - r.top - (PAD / H) * r.height) / ((innerH / H) * r.height)));
    return [nx, ny];
  };

  const commitPoints = (nextPts: number[][]) => {
    onChange({
      ...curve,
      [channel]: nextPts.map((p) => [Number(p[0].toFixed(3)), Number(p[1].toFixed(3))]),
    });
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const [nx, ny] = fromClient(e.clientX, e.clientY);
    // Check if tapping near an existing control point
    let hit = -1;
    let bestD = 0.085;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.hypot(pts[i][0] - nx, pts[i][1] - ny);
      if (d < bestD) {
        bestD = d;
        hit = i;
      }
    }

    if (hit >= 0) {
      const now = Date.now();
      // Double-tap interior point to delete it
      if (
        hit > 0 &&
        hit < pts.length - 1 &&
        lastTapRef.current.idx === hit &&
        now - lastTapRef.current.ms < 320
      ) {
        const next = pts.filter((_, i) => i !== hit);
        commitPoints(next);
        lastTapRef.current = { idx: -1, ms: 0 };
        return;
      }
      lastTapRef.current = { idx: hit, ms: now };
      setDragIdx(hit);
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // Add new point if < 8 points
    if (pts.length < 8) {
      const next = [...pts, [nx, ny]].sort((a, b) => a[0] - b[0]);
      const newIdx = next.findIndex((p) => p[0] === nx && p[1] === ny);
      commitPoints(next);
      setDragIdx(newIdx >= 0 ? newIdx : null);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragIdx === null) return;
    const [nx, ny] = fromClient(e.clientX, e.clientY);
    const next = pts.map((p) => [p[0], p[1]]);
    if (dragIdx === 0) {
      next[0] = [Math.min(nx, (next[1]?.[0] ?? 1) - 0.03), ny];
    } else if (dragIdx === next.length - 1) {
      next[dragIdx] = [Math.max(nx, (next[dragIdx - 1]?.[0] ?? 0) + 0.03), ny];
    } else {
      const minX = next[dragIdx - 1][0] + 0.03;
      const maxX = next[dragIdx + 1][0] - 0.03;
      next[dragIdx] = [Math.max(minX, Math.min(maxX, nx)), ny];
    }
    commitPoints(next);
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragIdx !== null) {
      setDragIdx(null);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const strokeColor = CHANNEL_META.find((c) => c.id === channel)?.stroke ?? "#f0f2f5";
  const polyPath = pts
    .map((p, i) => {
      const [sx, sy] = toSvg(p[0], p[1]);
      return `${i === 0 ? "M" : "L"}${sx.toFixed(1)},${sy.toFixed(1)}`;
    })
    .join(" ");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <div style={{ display: "flex", gap: 4 }}>
          {CHANNEL_META.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`btn ${channel === c.id ? "btn-primary" : ""}`}
              style={{ padding: "4px 9px", fontSize: 11, position: "relative" }}
              onClick={() => setChannel(c.id)}
            >
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: "50%",
                  background: c.stroke,
                  display: "inline-block",
                }}
              />
              {c.label}
              {isModified(curve[c.id]) && (
                <span
                  style={{
                    width: 4,
                    height: 4,
                    borderRadius: "50%",
                    background: "var(--accent)",
                  }}
                />
              )}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn"
          style={{ padding: "4px 8px", fontSize: 10.5 }}
          onClick={() => commitPoints([[0, 0], [1, 1]])}
        >
          Reset
        </button>
      </div>

      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          style={{
            width: "100%",
            maxWidth: 230,
            height: 148,
            background: "var(--bg-0)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            touchAction: "none",
            flexShrink: 0,
          }}
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          onPointerCancel={handleSvgPointerUp}
        >
          {/* 4x4 Lightroom grid */}
          {[0.25, 0.5, 0.75].map((f) => {
            const [gx] = toSvg(f, 0);
            const [, gy] = toSvg(0, f);
            return (
              <g key={f}>
                <line x1={gx} y1={PAD} x2={gx} y2={H - PAD} stroke="rgba(255,255,255,0.08)" strokeWidth={1} />
                <line x1={PAD} y1={gy} x2={W - PAD} y2={gy} stroke="rgba(255,255,255,0.08)" strokeWidth={1} />
              </g>
            );
          })}
          {/* Diagonal baseline */}
          <line
            x1={PAD}
            y1={H - PAD}
            x2={W - PAD}
            y2={PAD}
            stroke="rgba(255,255,255,0.16)"
            strokeDasharray="3 3"
            strokeWidth={1}
          />
          <path d={polyPath} fill="none" stroke={strokeColor} strokeWidth={2.2} strokeLinejoin="round" />
          {pts.map((p, idx) => {
            const [cx, cy] = toSvg(p[0], p[1]);
            const active = dragIdx === idx;
            return (
              <circle
                key={idx}
                cx={cx}
                cy={cy}
                r={active ? 7.5 : 5.5}
                fill={active ? "var(--accent)" : "#16171a"}
                stroke={strokeColor}
                strokeWidth={2}
              />
            );
          })}
        </svg>

        <div style={{ display: "flex", flexDirection: "column", gap: 5, flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 10, color: "var(--text-2)" }}>Quick Curves</div>
          {QUICK_CURVES.map((q) => (
            <button
              key={q.label}
              type="button"
              className="btn"
              style={{ padding: "5px 8px", fontSize: 11, justifyContent: "flex-start" }}
              onClick={() => commitPoints(q.pts)}
            >
              {q.label}
            </button>
          ))}
          <div style={{ fontSize: 9.5, color: "var(--text-2)", lineHeight: 1.3 }}>
            Tap curve to add · Double-tap point to remove
          </div>
        </div>
      </div>
    </div>
  );
};
