import React, { useRef, useState } from "react";
import type { EditRecipe } from "@studio-types/studio";

type WheelZone = "shadows" | "midtones" | "highlights";

interface MobileColorWheelProps {
  grading: EditRecipe["colorGrading"];
  onChange: (next: EditRecipe["colorGrading"]) => void;
}

const ZONES: Array<{ id: WheelZone; label: string }> = [
  { id: "shadows", label: "Shadows" },
  { id: "midtones", label: "Midtones" },
  { id: "highlights", label: "Highlights" },
];

export const MobileColorWheel: React.FC<MobileColorWheelProps> = ({ grading, onChange }) => {
  const [zone, setZone] = useState<WheelZone>("shadows");
  const [dragging, setDragging] = useState(false);
  const wheelRef = useRef<HTMLDivElement | null>(null);
  const lastTapRef = useRef<number>(0);

  const cur = grading[zone] ?? { hue: 0, sat: 0, lum: 0 };
  const SIZE = 128;
  const RADIUS = SIZE / 2 - 6;

  const updateZone = (patch: Partial<{ hue: number; sat: number; lum: number }>) => {
    onChange({
      ...grading,
      [zone]: { ...cur, ...patch },
    });
  };

  const applyPointer = (clientX: number, clientY: number) => {
    const el = wheelRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.min(RADIUS, Math.hypot(dx, dy));
    const sat = Math.round((dist / RADIUS) * 100);
    let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    updateZone({ hue: Math.round(deg), sat });
  };

  const rad = ((cur.hue ?? 0) * Math.PI) / 180;
  const dotR = ((cur.sat ?? 0) / 100) * RADIUS;
  const dotX = SIZE / 2 + Math.cos(rad) * dotR;
  const dotY = SIZE / 2 + Math.sin(rad) * dotR;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
        <div style={{ display: "flex", gap: 4 }}>
          {ZONES.map((z) => {
            const w = grading[z.id];
            const active = (w?.sat ?? 0) > 0 || (w?.lum ?? 0) !== 0;
            return (
              <button
                key={z.id}
                type="button"
                className={`btn ${zone === z.id ? "btn-primary" : ""}`}
                style={{ padding: "4px 9px", fontSize: 11 }}
                onClick={() => setZone(z.id)}
              >
                {z.label}
                {active && (
                  <span style={{ width: 5, height: 5, borderRadius: "50%", background: "var(--ok)" }} />
                )}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="btn"
          style={{ padding: "4px 8px", fontSize: 10.5 }}
          onClick={() => updateZone({ hue: 0, sat: 0, lum: 0 })}
        >
          Reset
        </button>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <div
          ref={wheelRef}
          style={{
            position: "relative",
            width: SIZE,
            height: SIZE,
            borderRadius: "50%",
            flexShrink: 0,
            touchAction: "none",
            border: "2px solid var(--border)",
            background:
              "radial-gradient(circle, rgba(30,32,36,0.92) 0%, rgba(30,32,36,0.12) 68%, transparent 100%), conic-gradient(from 90deg, #ff3b30, #ffcc00, #34c759, #00c7be, #007aff, #af52de, #ff3b30)",
          }}
          onPointerDown={(e) => {
            const now = Date.now();
            if (now - lastTapRef.current < 300) {
              updateZone({ hue: 0, sat: 0 });
              lastTapRef.current = 0;
              return;
            }
            lastTapRef.current = now;
            setDragging(true);
            e.currentTarget.setPointerCapture(e.pointerId);
            applyPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (!dragging) return;
            applyPointer(e.clientX, e.clientY);
          }}
          onPointerUp={(e) => {
            if (dragging) {
              setDragging(false);
              try {
                e.currentTarget.releasePointerCapture(e.pointerId);
              } catch {
                // ignore
              }
            }
          }}
          onPointerCancel={() => setDragging(false)}
        >
          {/* Center crosshair */}
          <div
            style={{
              position: "absolute",
              left: "50%",
              top: "50%",
              width: 6,
              height: 6,
              marginLeft: -3,
              marginTop: -3,
              borderRadius: "50%",
              background: "rgba(255,255,255,0.45)",
              pointerEvents: "none",
            }}
          />
          {/* Handle dot */}
          <div
            style={{
              position: "absolute",
              left: dotX - 8,
              top: dotY - 8,
              width: 16,
              height: 16,
              borderRadius: "50%",
              border: "2px solid #ffffff",
              background: `hsl(${cur.hue ?? 0}deg, ${Math.max(20, cur.sat ?? 0)}%, 55%)`,
              boxShadow: "0 1px 6px rgba(0,0,0,0.7)",
              pointerEvents: "none",
            }}
          />
        </div>

        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ fontSize: 10.5, color: "var(--text-2)", fontVariantNumeric: "tabular-nums" }}>
            Hue {Math.round(cur.hue ?? 0)}° · Sat {Math.round(cur.sat ?? 0)}%
          </div>
          <div className="slider-row">
            <div className="slider-header" onDoubleClick={() => updateZone({ lum: 0 })}>
              <span>Luminance</span>
              <strong>{cur.lum ?? 0}</strong>
            </div>
            <input
              type="range"
              className="studio-slider"
              min={-100}
              max={100}
              step={1}
              value={cur.lum ?? 0}
              onChange={(e) => updateZone({ lum: Number(e.target.value) })}
            />
          </div>
          <div className="slider-row">
            <div className="slider-header" onDoubleClick={() => onChange({ ...grading, blending: 50 })}>
              <span>Blending</span>
              <strong>{grading.blending ?? 50}</strong>
            </div>
            <input
              type="range"
              className="studio-slider"
              min={0}
              max={100}
              step={1}
              value={grading.blending ?? 50}
              onChange={(e) => onChange({ ...grading, blending: Number(e.target.value) })}
            />
          </div>
          <div className="slider-row">
            <div className="slider-header" onDoubleClick={() => onChange({ ...grading, balance: 0 })}>
              <span>Balance</span>
              <strong>{grading.balance ?? 0}</strong>
            </div>
            <input
              type="range"
              className="studio-slider"
              min={-100}
              max={100}
              step={1}
              value={grading.balance ?? 0}
              onChange={(e) => onChange({ ...grading, balance: Number(e.target.value) })}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
