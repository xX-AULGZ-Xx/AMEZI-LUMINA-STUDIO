import React, { useRef, useState } from "react";
import type { ColorWheel, EditRecipe } from "../types/studio";

type GradingData = EditRecipe["colorGrading"];
type ViewMode = "3way" | "shadows" | "midtones" | "highlights" | "globalWheel";

interface ColorGradingPanelProps {
  value: GradingData;
  onChange: (next: GradingData) => void;
  onCommit: () => void;
}

const ZERO_WHEEL: ColorWheel = { hue: 0, sat: 0, lum: 0 };

const QUICK_LOOKS: { name: string; data: GradingData }[] = [
  {
    name: "Teal & Orange",
    data: {
      shadows: { hue: 198, sat: 34, lum: -4 },
      midtones: { hue: 34, sat: 16, lum: 2 },
      highlights: { hue: 40, sat: 24, lum: 4 },
      globalWheel: { hue: 0, sat: 0, lum: 0 },
      blending: 55,
      balance: -10,
    },
  },
  {
    name: "Kodak Warm",
    data: {
      shadows: { hue: 215, sat: 16, lum: 4 },
      midtones: { hue: 36, sat: 22, lum: 2 },
      highlights: { hue: 48, sat: 26, lum: 3 },
      globalWheel: { hue: 38, sat: 6, lum: 0 },
      blending: 65,
      balance: 15,
    },
  },
  {
    name: "Cool Editorial",
    data: {
      shadows: { hue: 220, sat: 26, lum: -6 },
      midtones: { hue: 205, sat: 10, lum: 0 },
      highlights: { hue: 45, sat: 10, lum: 4 },
      globalWheel: { hue: 0, sat: 0, lum: 0 },
      blending: 50,
      balance: -15,
    },
  },
  {
    name: "Fuji Pastel",
    data: {
      shadows: { hue: 165, sat: 18, lum: 8 },
      midtones: { hue: 28, sat: 12, lum: 4 },
      highlights: { hue: 325, sat: 14, lum: 2 },
      globalWheel: { hue: 0, sat: 0, lum: 0 },
      blending: 70,
      balance: 10,
    },
  },
];

interface WheelControlProps {
  label: string;
  wheel: ColorWheel;
  size: number;
  onChange: (next: ColorWheel) => void;
  onCommit: () => void;
}

const ColorWheelControl: React.FC<WheelControlProps> = ({
  label,
  wheel,
  size,
  onChange,
  onCommit,
}) => {
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = wheelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const rMax = rect.width / 2 - 4;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.min(rMax, Math.hypot(dx, dy));
    // CSS conic-gradient 0deg is at top (12 o'clock) clockwise: atan2(dx, -dy)
    let angle = (Math.atan2(dx, -dy) * 180) / Math.PI;
    if (angle < 0) angle += 360;
    const sat = Math.round((dist / Math.max(1, rMax)) * 100);
    onChange({ ...wheel, hue: Math.round(angle) % 360, sat });
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    draggingRef.current = true;
    updateFromPointer(e.clientX, e.clientY);

    const onMove = (ev: MouseEvent) => {
      if (draggingRef.current) updateFromPointer(ev.clientX, ev.clientY);
    };
    const onUp = () => {
      draggingRef.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      onCommit();
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const radius = size / 2 - 4;
  const rad = ((wheel.hue - 90) * Math.PI) / 180;
  const px = size / 2 + Math.cos(rad) * (wheel.sat / 100) * radius;
  const py = size / 2 + Math.sin(rad) * (wheel.sat / 100) * radius;
  const isModified = wheel.sat > 0 || Math.abs(wheel.lum) > 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
      <div
        style={{
          fontSize: 10,
          fontWeight: 600,
          color: isModified ? "var(--accent)" : "var(--text-1)",
          cursor: "pointer",
          userSelect: "none",
        }}
        title="Double-click to reset wheel"
        onDoubleClick={() => {
          onChange({ ...ZERO_WHEEL });
          onCommit();
        }}
      >
        {label}
      </div>

      <div
        ref={wheelRef}
        onMouseDown={handleMouseDown}
        onDoubleClick={() => {
          onChange({ ...ZERO_WHEEL });
          onCommit();
        }}
        title={`${label}: Hue ${Math.round(wheel.hue)}° • Sat ${Math.round(wheel.sat)}% (Drag to grade, Double-click to reset)`}
        style={{
          width: size,
          height: size,
          borderRadius: "50%",
          position: "relative",
          cursor: "crosshair",
          border: "1.5px solid #444",
          background:
            "radial-gradient(circle, #383838 0%, rgba(56,56,56,0.55) 45%, rgba(56,56,56,0) 100%), conic-gradient(#ef4444, #f97316, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ec4899, #ef4444)",
          boxShadow: "inset 0 0 8px rgba(0,0,0,0.65)",
          userSelect: "none",
        }}
      >
        {/* Center crosshair & vector line */}
        <svg
          width={size}
          height={size}
          style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
        >
          <circle cx={size / 2} cy={size / 2} r={2} fill="rgba(255,255,255,0.45)" />
          {wheel.sat > 0 && (
            <line
              x1={size / 2}
              y1={size / 2}
              x2={px}
              y2={py}
              stroke="rgba(255,255,255,0.75)"
              strokeWidth={1.2}
            />
          )}
          <circle
            cx={px}
            cy={py}
            r={size > 110 ? 5.5 : 4.2}
            fill={wheel.sat > 0 ? `hsl(${wheel.hue}, 85%, 58%)` : "#d4d4d4"}
            stroke="#111"
            strokeWidth={1.5}
          />
        </svg>
      </div>

      {/* Compact Luminance slider under wheel */}
      <div style={{ width: Math.max(size, 76) }}>
        <input
          type="range"
          min={-100}
          max={100}
          value={wheel.lum}
          onChange={(e) => onChange({ ...wheel, lum: Number(e.target.value) })}
          onMouseUp={onCommit}
          onTouchEnd={onCommit}
          onDoubleClick={() => {
            onChange({ ...wheel, lum: 0 });
            onCommit();
          }}
          title={`Luminance: ${Math.round(wheel.lum)} (Double-click to reset)`}
          style={{
            width: "100%",
            height: 4,
            accentColor: "var(--accent)",
            cursor: "pointer",
          }}
        />
      </div>

      {size > 110 && (
        <div style={{ fontSize: 10, color: "var(--text-2)" }}>
          H {Math.round(wheel.hue)}° • S {Math.round(wheel.sat)}% • L {Math.round(wheel.lum)}
        </div>
      )}
    </div>
  );
};

export const ColorGradingPanel: React.FC<ColorGradingPanelProps> = ({
  value,
  onChange,
  onCommit,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>("3way");
  const globalWheel = value.globalWheel ?? ZERO_WHEEL;
  const blending = value.blending ?? 50;
  const balance = value.balance ?? 0;

  const updateWheel = (key: "shadows" | "midtones" | "highlights" | "globalWheel", next: ColorWheel) => {
    onChange({
      ...value,
      globalWheel,
      blending,
      balance,
      [key]: next,
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {/* View Mode Switcher: 3-Way | Shadows | Midtones | Highlights | Global */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div className="mode-tabs" style={{ width: "100%", justifyContent: "space-between" }}>
          {(
            [
              ["3way", "3-Way"],
              ["shadows", "Shd"],
              ["midtones", "Mid"],
              ["highlights", "Hi"],
              ["globalWheel", "Glb"],
            ] as [ViewMode, string][]
          ).map(([m, lbl]) => (
            <button
              key={m}
              className={`mode-tab ${viewMode === m ? "active" : ""}`}
              style={{ padding: "2px 6px", fontSize: 10, flex: 1 }}
              onClick={() => setViewMode(m)}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {/* Interactive Wheels */}
      {viewMode === "3way" ? (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6, justifyItems: "center" }}>
          <ColorWheelControl
            label="Shadows"
            wheel={value.shadows}
            size={74}
            onChange={(w) => updateWheel("shadows", w)}
            onCommit={onCommit}
          />
          <ColorWheelControl
            label="Midtones"
            wheel={value.midtones}
            size={74}
            onChange={(w) => updateWheel("midtones", w)}
            onCommit={onCommit}
          />
          <ColorWheelControl
            label="Highlights"
            wheel={value.highlights}
            size={74}
            onChange={(w) => updateWheel("highlights", w)}
            onCommit={onCommit}
          />
        </div>
      ) : (
        <div style={{ display: "flex", justifyContent: "center", padding: "4px 0" }}>
          <ColorWheelControl
            label={
              viewMode === "shadows"
                ? "Shadows"
                : viewMode === "midtones"
                  ? "Midtones"
                  : viewMode === "highlights"
                    ? "Highlights"
                    : "Global"
            }
            wheel={viewMode === "globalWheel" ? globalWheel : value[viewMode]}
            size={146}
            onChange={(w) => updateWheel(viewMode, w)}
            onCommit={onCommit}
          />
        </div>
      )}

      {/* Blending & Balance Sliders */}
      <div style={{ borderTop: "1px solid var(--border)", paddingTop: 8 }}>
        <div className="slider-row">
          <div
            className="slider-header"
            style={{ cursor: "pointer", userSelect: "none" }}
            title="Double-click to reset to 50"
            onDoubleClick={() => {
              onChange({ ...value, globalWheel, blending: 50, balance });
              onCommit();
            }}
          >
            <span>Blending</span>
            <span style={{ color: blending !== 50 ? "var(--accent)" : undefined }}>
              {Math.round(blending)}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={blending}
            onChange={(e) => onChange({ ...value, globalWheel, blending: Number(e.target.value), balance })}
            onMouseUp={onCommit}
            onTouchEnd={onCommit}
            onDoubleClick={() => {
              onChange({ ...value, globalWheel, blending: 50, balance });
              onCommit();
            }}
          />
        </div>

        <div className="slider-row" style={{ marginBottom: 0 }}>
          <div
            className="slider-header"
            style={{ cursor: "pointer", userSelect: "none" }}
            title="Double-click to reset to 0"
            onDoubleClick={() => {
              onChange({ ...value, globalWheel, blending, balance: 0 });
              onCommit();
            }}
          >
            <span>Balance</span>
            <span style={{ color: balance !== 0 ? "var(--accent)" : undefined }}>
              {balance > 0 ? `+${Math.round(balance)}` : Math.round(balance)}
            </span>
          </div>
          <input
            type="range"
            min={-100}
            max={100}
            value={balance}
            onChange={(e) => onChange({ ...value, globalWheel, blending, balance: Number(e.target.value) })}
            onMouseUp={onCommit}
            onTouchEnd={onCommit}
            onDoubleClick={() => {
              onChange({ ...value, globalWheel, blending, balance: 0 });
              onCommit();
            }}
          />
        </div>
      </div>

      {/* Quick Look Chips */}
      <div style={{ borderTop: "1px solid var(--border)", paddingTop: 8 }}>
        <div style={{ fontSize: 10, color: "var(--text-2)", marginBottom: 6, textTransform: "uppercase" }}>
          Quick Looks
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {QUICK_LOOKS.map((look) => (
            <button
              key={look.name}
              className="btn"
              style={{ padding: "3px 7px", fontSize: 10 }}
              onClick={() => {
                onChange(look.data);
                onCommit();
              }}
            >
              {look.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
