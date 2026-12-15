import React, { useEffect, useMemo, useRef, useState } from "react";
import { Crosshair, SlidersHorizontal } from "lucide-react";
import { buildMonotoneSplineEvaluator } from "../engine/webglDevelop";
import type { ToneCurveSettings } from "../types/studio";

export type ToneCurveChannel = "luma" | "rgb" | "r" | "g" | "b";

interface ToneCurveEditorProps {
  value: ToneCurveSettings;
  onChange: (next: ToneCurveSettings) => void;
  onCommit: () => void;
  sourceCanvas?: HTMLCanvasElement | null;
  histRev?: number;
  channel?: ToneCurveChannel;
  onChannelChange?: (ch: ToneCurveChannel) => void;
  tatActive?: boolean;
  onToggleTat?: () => void;
  tatHoverValue?: number | null;
}

const CHANNELS: { key: ToneCurveChannel; label: string; color: string }[] = [
  { key: "luma", label: "Luma", color: "#f59e0b" },
  { key: "rgb", label: "RGB", color: "#e5e7eb" },
  { key: "r", label: "R", color: "#ef4444" },
  { key: "g", label: "G", color: "#22c55e" },
  { key: "b", label: "B", color: "#38bdf8" },
];

const CHANNEL_COLOR: Record<ToneCurveChannel, string> = {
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
  {
    label: "Portrait Glow",
    pts: [
      [0, 0.02],
      [0.24, 0.22],
      [0.54, 0.58],
      [0.82, 0.85],
      [1, 0.99],
    ],
  },
  {
    label: "Matte Cinema",
    pts: [
      [0, 0.09],
      [0.18, 0.16],
      [0.5, 0.5],
      [0.82, 0.84],
      [1, 0.93],
    ],
  },
  {
    label: "Kodak S",
    pts: [
      [0, 0.03],
      [0.2, 0.16],
      [0.52, 0.54],
      [0.8, 0.86],
      [1, 0.98],
    ],
  },
  {
    label: "High Key",
    pts: [
      [0, 0.04],
      [0.25, 0.31],
      [0.65, 0.74],
      [1, 1],
    ],
  },
];

// Square padded SVG coordinate space so corner points (0,0) and (1,1) are never clipped
// and cursor -> SVG coordinate mapping is pixel-exact via getScreenCTM().inverse().
const VB_SIZE = 200;
const PAD = 10;
const PLOT = VB_SIZE - PAD * 2; // 180
const HIST_BINS = 64;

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

function buildHistogramPath(bins: Float32Array | null): string {
  if (!bins || bins.length === 0) return "";
  const n = bins.length;
  const parts: string[] = [`M ${normToSvgX(0).toFixed(2)} ${normToSvgY(0).toFixed(2)}`];
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    const y = Math.min(1, bins[i]) * 0.84;
    parts.push(`L ${normToSvgX(x).toFixed(2)} ${normToSvgY(y).toFixed(2)}`);
  }
  parts.push(`L ${normToSvgX(1).toFixed(2)} ${normToSvgY(0).toFixed(2)} Z`);
  return parts.join(" ");
}

/** Bake 4 Lightroom-style Parametric zones (-100..+100) into a clean 6-point monotone curve. */
function buildParametricCurvePoints(zones: {
  highlights: number;
  lights: number;
  darks: number;
  shadows: number;
}): [number, number][] {
  const sh = zones.shadows / 100;
  const dk = zones.darks / 100;
  const lt = zones.lights / 100;
  const hi = zones.highlights / 100;
  if (Math.abs(sh) < 1e-4 && Math.abs(dk) < 1e-4 && Math.abs(lt) < 1e-4 && Math.abs(hi) < 1e-4) {
    return [
      [0, 0],
      [1, 1],
    ];
  }
  const clamp01 = (v: number) => Number(Math.max(0, Math.min(1, v)).toFixed(4));
  const y15 = clamp01(0.15 + sh * 0.14 + dk * 0.04);
  const y35 = clamp01(0.35 + dk * 0.15 + sh * 0.04 + lt * 0.02);
  const y65 = clamp01(0.65 + lt * 0.15 + hi * 0.04 + dk * 0.02);
  const y85 = clamp01(0.85 + hi * 0.14 + lt * 0.04);
  return [
    [0, 0],
    [0.15, y15],
    [0.35, y35],
    [0.65, y65],
    [0.85, y85],
    [1, 1],
  ];
}

export const ToneCurveEditor: React.FC<ToneCurveEditorProps> = ({
  value,
  onChange,
  onCommit,
  sourceCanvas = null,
  histRev = 0,
  channel: controlledChannel,
  onChannelChange,
  tatActive = false,
  onToggleTat,
  tatHoverValue = null,
}) => {
  const [internalChannel, setInternalChannel] = useState<ToneCurveChannel>("luma");
  const channel = controlledChannel ?? internalChannel;
  const setChannel = (ch: ToneCurveChannel) => {
    setInternalChannel(ch);
    onChannelChange?.(ch);
    setSelectedIdx(null);
  };

  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showParametric, setShowParametric] = useState(false);
  const [paramZones, setParamZones] = useState({ highlights: 0, lights: 0, darks: 0, shadows: 0 });
  const [histBins, setHistBins] = useState<Record<ToneCurveChannel, Float32Array> | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const tmpHistCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragOriginRef = useRef<{ startNx: number; startNy: number; ptX: number; ptY: number } | null>(null);

  const pts = useMemo(
    () => [...(value[channel] ?? [[0, 0], [1, 1]])].sort((a, b) => a[0] - b[0]),
    [value, channel]
  );

  // Sync parametric slider readout back to 0 when channel is switched or externally reset
  useEffect(() => {
    if (!isCurveModified(pts)) {
      setParamZones({ highlights: 0, lights: 0, darks: 0, shadows: 0 });
    }
  }, [channel, pts]);

  // Debounced lightweight 64-bin Histogram Backdrop readback (< 0.5ms on 96x96 offscreen canvas)
  useEffect(() => {
    if (!sourceCanvas || sourceCanvas.width === 0 || sourceCanvas.height === 0) return;
    const timer = window.setTimeout(() => {
      if (!sourceCanvas || sourceCanvas.width === 0) return;
      if (!tmpHistCanvasRef.current) {
        tmpHistCanvasRef.current = document.createElement("canvas");
        tmpHistCanvasRef.current.width = 96;
        tmpHistCanvasRef.current.height = 96;
      }
      const tmp = tmpHistCanvasRef.current;
      const tctx = tmp.getContext("2d", { willReadFrequently: true });
      if (!tctx) return;
      try {
        tctx.drawImage(sourceCanvas, 0, 0, 96, 96);
        const data = tctx.getImageData(0, 0, 96, 96).data;
        const rArr = new Float32Array(HIST_BINS);
        const gArr = new Float32Array(HIST_BINS);
        const bArr = new Float32Array(HIST_BINS);
        const lArr = new Float32Array(HIST_BINS);
        const rgbArr = new Float32Array(HIST_BINS);
        const scale = (HIST_BINS - 1) / 255;
        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const ri = Math.round(r * scale);
          const gi = Math.round(g * scale);
          const bi = Math.round(b * scale);
          const li = Math.round(lum * scale);
          rArr[ri]++;
          gArr[gi]++;
          bArr[bi]++;
          lArr[li]++;
          rgbArr[ri] += 0.3333;
          rgbArr[gi] += 0.3333;
          rgbArr[bi] += 0.3333;
        }
        const normalize = (arr: Float32Array) => {
          let mx = 1;
          for (let i = 1; i < HIST_BINS - 1; i++) {
            if (arr[i] > mx) mx = arr[i];
          }
          // Gentle sqrt compression so low-density midtones remain clearly visible behind the curve
          const out = new Float32Array(HIST_BINS);
          for (let i = 0; i < HIST_BINS; i++) {
            out[i] = Math.min(1, Math.pow(arr[i] / mx, 0.72));
          }
          return out;
        };
        setHistBins({
          luma: normalize(lArr),
          rgb: normalize(rgbArr),
          r: normalize(rArr),
          g: normalize(gArr),
          b: normalize(bArr),
        });
      } catch {
        // Ignore transient readback issues during context reset
      }
    }, 130);
    return () => window.clearTimeout(timer);
  }, [sourceCanvas, histRev]);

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

  const clampPointAtIdx = (idx: number, nx: number, ny: number): [number, number] => {
    const minGap = 0.015;
    const cy = Math.max(0, Math.min(1, ny));
    if (idx === 0) {
      const maxX = pts.length > 1 ? Math.max(0, pts[1][0] - minGap) : 0.95;
      return [Number(Math.max(0, Math.min(maxX, nx)).toFixed(4)), Number(cy.toFixed(4))];
    }
    if (idx === pts.length - 1) {
      const minX = pts.length > 1 ? Math.min(1, pts[pts.length - 2][0] + minGap) : 0.05;
      return [Number(Math.max(minX, Math.min(1, nx)).toFixed(4)), Number(cy.toFixed(4))];
    }
    const lo = pts[idx - 1][0] + minGap;
    const hi = pts[idx + 1][0] - minGap;
    return [Number(Math.max(lo, Math.min(hi, nx)).toFixed(4)), Number(cy.toFixed(4))];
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
    setSelectedIdx(null);
    setHoverIdx(null);
    updatePoints(pts.filter((_, i) => i !== idx));
    onCommit();
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button === 2) return; // Right-click handled by onContextMenu
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus();
    const [nx, ny] = clientToNorm(e.clientX, e.clientY);
    const hitIdx = findNearestPoint(nx, ny, 0.065);

    e.currentTarget.setPointerCapture(e.pointerId);

    if (hitIdx >= 0) {
      setDragIdx(hitIdx);
      setSelectedIdx(hitIdx);
      dragOriginRef.current = { startNx: nx, startNy: ny, ptX: pts[hitIdx][0], ptY: pts[hitIdx][1] };
      return;
    }

    // Add new point right under cursor (respecting minimum horizontal spacing from neighbors)
    const clampedX = Math.max(0.015, Math.min(0.985, nx));
    const next = [...pts, [clampedX, ny] as [number, number]].sort((a, b) => a[0] - b[0]);
    const newIdx = next.findIndex(([px, py]) => px === clampedX && py === ny);
    updatePoints(next);
    const resolvedIdx = newIdx >= 0 ? newIdx : null;
    setDragIdx(resolvedIdx);
    setSelectedIdx(resolvedIdx);
    dragOriginRef.current = { startNx: nx, startNy: ny, ptX: clampedX, ptY: ny };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const [nx, ny] = clientToNorm(e.clientX, e.clientY);
    if (dragIdx === null) {
      const near = findNearestPoint(nx, ny, 0.065);
      if (near !== hoverIdx) setHoverIdx(near >= 0 ? near : null);
      return;
    }

    // Alt + Drag enables 0.25x micro-precision movement around drag origin
    let targetX = nx;
    let targetY = ny;
    if (e.altKey && dragOriginRef.current) {
      const o = dragOriginRef.current;
      targetX = o.ptX + (nx - o.startNx) * 0.25;
      targetY = o.ptY + (ny - o.startNy) * 0.25;
    }

    const next = pts.map((p, idx) => (idx === dragIdx ? clampPointAtIdx(idx, targetX, targetY) : p));
    updatePoints(next);
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (dragIdx !== null) {
      setDragIdx(null);
      dragOriginRef.current = null;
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

  const handleSvgKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (selectedIdx === null || !pts[selectedIdx]) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      if (selectedIdx > 0 && selectedIdx < pts.length - 1) {
        e.preventDefault();
        removePoint(selectedIdx);
      }
      return;
    }
    const step = (e.shiftKey ? 5 : 1) / 255;
    let dx = 0;
    let dy = 0;
    if (e.key === "ArrowUp") dy = step;
    else if (e.key === "ArrowDown") dy = -step;
    else if (e.key === "ArrowLeft") dx = -step;
    else if (e.key === "ArrowRight") dx = step;
    else return;
    e.preventDefault();
    const [curX, curY] = pts[selectedIdx];
    const next = pts.map((p, idx) => (idx === selectedIdx ? clampPointAtIdx(idx, curX + dx, curY + dy) : p));
    updatePoints(next);
    onCommit();
  };

  const activePointIdx = dragIdx ?? hoverIdx ?? selectedIdx;
  const activePoint = activePointIdx !== null ? pts[activePointIdx] ?? null : null;
  const selectedPoint = selectedIdx !== null ? pts[selectedIdx] ?? null : null;
  const evalSpline = useMemo(() => buildMonotoneSplineEvaluator(pts), [pts]);
  const pathD = useMemo(() => buildCurvePath(pts), [pts]);
  const histPathD = useMemo(
    () => buildHistogramPath(histBins ? histBins[channel] : null),
    [histBins, channel]
  );

  const patchParamZone = (key: keyof typeof paramZones, val: number) => {
    const nextZones = { ...paramZones, [key]: val };
    setParamZones(nextZones);
    setSelectedIdx(null);
    updatePoints(buildParametricCurvePoints(nextZones));
  };

  return (
    <div>
      {/* Channel Tabs + TAT + 4-Zone Parametric + Reset */}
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
        <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
          {onToggleTat && (
            <button
              className={`btn ${tatActive ? "btn-primary" : ""}`}
              style={{ padding: "2px 5px", fontSize: 10 }}
              onClick={onToggleTat}
              title="Targeted Adjustment Tool (TAT): Click & drag vertically on the photo to adjust Tone Curve"
            >
              <Crosshair size={11} />
            </button>
          )}
          <button
            className={`btn ${showParametric ? "btn-primary" : ""}`}
            style={{ padding: "2px 5px", fontSize: 10 }}
            onClick={() => setShowParametric((v) => !v)}
            title="Toggle 4-Zone Parametric Curve Sliders (Highlights / Lights / Darks / Shadows)"
          >
            <SlidersHorizontal size={11} />
          </button>
          <button
            className="btn"
            style={{ padding: "2px 6px", fontSize: 10 }}
            onClick={() => {
              setSelectedIdx(null);
              setParamZones({ highlights: 0, lights: 0, darks: 0, shadows: 0 });
              updatePoints([
                [0, 0],
                [1, 1],
              ]);
              onCommit();
            }}
            title={`Reset ${channel.toUpperCase()} curve`}
          >
            Reset
          </button>
        </div>
      </div>

      {/* Curve Plot SVG with Live Histogram Backdrop + Ghost Curves + TAT Guide */}
      <div style={{ position: "relative", display: "flex", justifyContent: "center" }}>
        <svg
          ref={svgRef}
          tabIndex={0}
          viewBox={`0 0 ${VB_SIZE} ${VB_SIZE}`}
          preserveAspectRatio="xMidYMid meet"
          style={{
            width: "100%",
            maxWidth: 228,
            aspectRatio: "1 / 1",
            height: "auto",
            background: "#0e1014",
            border: tatActive ? "1px solid var(--accent)" : "1px solid var(--border)",
            borderRadius: 4,
            cursor: dragIdx !== null ? "grabbing" : hoverIdx !== null ? "grab" : "crosshair",
            display: "block",
            touchAction: "none",
            userSelect: "none",
            outline: "none",
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => {
            if (dragIdx === null) setHoverIdx(null);
          }}
          onContextMenu={handleContextMenu}
          onKeyDown={handleSvgKeyDown}
        >
          {/* Live 64-bin Histogram Backdrop */}
          {histPathD && (
            <path
              d={histPathD}
              fill={CHANNEL_COLOR[channel]}
              opacity={channel === "rgb" ? 0.14 : 0.2}
              pointerEvents="none"
            />
          )}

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

          {/* Live TAT Canvas Hover Guide */}
          {tatActive && tatHoverValue !== null && (
            <g pointerEvents="none">
              <line
                x1={normToSvgX(tatHoverValue)}
                y1={PAD}
                x2={normToSvgX(tatHoverValue)}
                y2={PAD + PLOT}
                stroke="#38bdf8"
                strokeWidth={1}
                strokeDasharray="2 2"
                opacity={0.75}
              />
              <circle
                cx={normToSvgX(tatHoverValue)}
                cy={normToSvgY(evalSpline(tatHoverValue))}
                r={5.5}
                fill="rgba(56, 189, 248, 0.28)"
                stroke="#38bdf8"
                strokeWidth={1.6}
              />
            </g>
          )}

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
                strokeDasharray="3 2"
                opacity={0.35}
              />
            );
          })}
          {/* Active Curve */}
          <path d={pathD} fill="none" stroke={CHANNEL_COLOR[channel]} strokeWidth={2} />
          {/* Control Points */}
          {pts.map(([x, y], idx) => {
            const isDragging = idx === dragIdx;
            const isHovering = idx === hoverIdx;
            const isSelected = idx === selectedIdx;
            return (
              <g key={idx}>
                {(isDragging || isHovering || isSelected) && (
                  <circle
                    cx={normToSvgX(x)}
                    cy={normToSvgY(y)}
                    r={isSelected ? 7.5 : 8}
                    fill={CHANNEL_COLOR[channel]}
                    opacity={isDragging ? 0.28 : 0.18}
                    pointerEvents="none"
                  />
                )}
                <circle
                  cx={normToSvgX(x)}
                  cy={normToSvgY(y)}
                  r={isDragging ? 5.2 : isSelected ? 4.8 : 4.2}
                  fill={isDragging || isSelected ? CHANNEL_COLOR[channel] : "#111317"}
                  stroke={isSelected ? "#ffffff" : CHANNEL_COLOR[channel]}
                  strokeWidth={isSelected ? 1.8 : 2}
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

      {/* Numeric In / Out (0-255) Precision Controls for Selected Point */}
      {selectedPoint && selectedIdx !== null && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            marginTop: 6,
            padding: "4px 6px",
            borderRadius: 5,
            background: "rgba(255, 255, 255, 0.03)",
            border: "1px solid var(--border)",
            fontSize: 10.5,
          }}
        >
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--text-2)" }}>
            In
            <input
              type="number"
              min={0}
              max={255}
              value={Math.round(selectedPoint[0] * 255)}
              onChange={(e) => {
                const raw = Number(e.target.value);
                if (!Number.isFinite(raw)) return;
                const next = pts.map((p, idx) =>
                  idx === selectedIdx ? clampPointAtIdx(idx, raw / 255, p[1]) : p
                );
                updatePoints(next);
              }}
              onBlur={onCommit}
              style={{
                width: 46,
                height: 21,
                fontSize: 10.5,
                padding: "0 4px",
                background: "var(--bg-0)",
                color: "var(--text-0)",
                border: "1px solid var(--border)",
                borderRadius: 4,
              }}
            />
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--text-2)" }}>
            Out
            <input
              type="number"
              min={0}
              max={255}
              value={Math.round(selectedPoint[1] * 255)}
              onChange={(e) => {
                const raw = Number(e.target.value);
                if (!Number.isFinite(raw)) return;
                const next = pts.map((p, idx) =>
                  idx === selectedIdx ? clampPointAtIdx(idx, p[0], raw / 255) : p
                );
                updatePoints(next);
              }}
              onBlur={onCommit}
              style={{
                width: 46,
                height: 21,
                fontSize: 10.5,
                padding: "0 4px",
                background: "var(--bg-0)",
                color: "var(--text-0)",
                border: "1px solid var(--border)",
                borderRadius: 4,
              }}
            />
          </label>
          {selectedIdx > 0 && selectedIdx < pts.length - 1 && (
            <button
              type="button"
              className="btn"
              style={{ padding: "1px 6px", fontSize: 10, color: "#fca5a5" }}
              onClick={() => removePoint(selectedIdx)}
              title="Delete selected point (Del)"
            >
              Del
            </button>
          )}
        </div>
      )}

      {/* 4-Zone Parametric Curve Sliders (Highlights / Lights / Darks / Shadows) */}
      {showParametric && (
        <div
          style={{
            marginTop: 7,
            padding: "6px 8px",
            borderRadius: 6,
            background: "rgba(255, 255, 255, 0.025)",
            border: "1px solid var(--border)",
          }}
        >
          {(
            [
              ["highlights", "Highlights"],
              ["lights", "Lights"],
              ["darks", "Darks"],
              ["shadows", "Shadows"],
            ] as const
          ).map(([zKey, zLabel]) => {
            const zVal = paramZones[zKey];
            const mod = Math.abs(zVal) > 0;
            return (
              <div key={zKey} className="slider-row" style={{ marginBottom: 5 }}>
                <div
                  className="slider-header"
                  style={{ cursor: "pointer", userSelect: "none" }}
                  title="Double-click to reset zone"
                  onDoubleClick={() => {
                    patchParamZone(zKey, 0);
                    onCommit();
                  }}
                >
                  <span style={{ color: mod ? "var(--text-0)" : undefined }}>{zLabel}</span>
                  <span style={{ color: mod ? CHANNEL_COLOR[channel] : undefined, fontWeight: mod ? 600 : 400 }}>
                    {zVal > 0 ? `+${zVal}` : zVal}
                  </span>
                </div>
                <div className="slider-track-wrap">
                  <span className="slider-center-tick" />
                  <input
                    type="range"
                    className="lr-grad lr-grad-tone"
                    min={-100}
                    max={100}
                    step={1}
                    value={zVal}
                    onChange={(e) => patchParamZone(zKey, Number(e.target.value))}
                    onMouseUp={onCommit}
                    onTouchEnd={onCommit}
                    onDoubleClick={() => {
                      patchParamZone(zKey, 0);
                      onCommit();
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 8 Pro Quick Curve Presets (4x2 grid) */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 4, marginTop: 6 }}>
        {QUICK_PRESETS.map((preset) => (
          <button
            key={preset.label}
            className="btn"
            style={{ padding: "2px 3px", fontSize: 9.8, textAlign: "center", justifyContent: "center" }}
            onClick={() => {
              setSelectedIdx(null);
              setParamZones({ highlights: 0, lights: 0, darks: 0, shadows: 0 });
              updatePoints(preset.pts.map(([x, y]) => [x, y]));
              onCommit();
            }}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div style={{ fontSize: 10, color: "var(--text-2)", marginTop: 4 }}>
        {tatActive
          ? "TAT ON: Drag up/down directly on photo to bend curve."
          : "Alt+Drag = fine tune · Arrows = nudge 1/255 · Del / Right-click = remove."}
      </div>
    </div>
  );
};
