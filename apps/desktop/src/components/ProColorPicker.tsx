/**
 * Phase 143b: Adobe Photoshop / Figma–style Pro Color Picker
 * Features: 2D Interactive Saturation/Brightness Spectrum, Rainbow Hue Bar,
 * Live HEX + R/G/B Inputs, Eyedropper, Before/After Preview & Quick Swatches.
 */

import React, { useEffect, useRef, useState } from "react";
import { Pipette } from "lucide-react";

const QUICK_SWATCHES = [
  "#ffffff", "#fef08a", "#f59e0b", "#ea580c", "#e11d48", "#ec4899",
  "#a855f7", "#3b82f6", "#38bdf8", "#10b981", "#1e293b", "#000000",
];

function normalizeHex6(val: string | undefined, fallback = "#ffffff"): string {
  const s = (val || "").trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  return fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const c = normalizeHex6(hex, "#000000").slice(1);
  return [
    parseInt(c.slice(0, 2), 16) || 0,
    parseInt(c.slice(2, 4), 16) || 0,
    parseInt(c.slice(4, 6), 16) || 0,
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const cl = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${cl(r)}${cl(g)}${cl(b)}`;
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  const s = max <= 1e-6 ? 0 : d / max;
  return [h, s, max];
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const hh = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = v - c;
  let rn = 0, gn = 0, bn = 0;
  if (hh < 60) [rn, gn, bn] = [c, x, 0];
  else if (hh < 120) [rn, gn, bn] = [x, c, 0];
  else if (hh < 180) [rn, gn, bn] = [0, c, x];
  else if (hh < 240) [rn, gn, bn] = [0, x, c];
  else if (hh < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  return [Math.round((rn + m) * 255), Math.round((gn + m) * 255), Math.round((bn + m) * 255)];
}

export const ProColorSwatch: React.FC<{
  value: string | undefined;
  fallback?: string;
  title?: string;
  size?: number;
  onChange: (hex: string) => void;
}> = ({ value, fallback = "#ffffff", title, size = 22, onChange }) => {
  const safeHex = normalizeHex6(value, fallback);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [origHex, setOrigHex] = useState(safeHex);
  const [hsv, setHsv] = useState<[number, number, number]>(() => rgbToHsv(...hexToRgb(safeHex)));
  const [hexDraft, setHexDraft] = useState(safeHex);

  const svRef = useRef<HTMLDivElement | null>(null);
  const hueRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setHexDraft(safeHex);
    const [r, g, b] = hexToRgb(safeHex);
    const [h, s, v] = rgbToHsv(r, g, b);
    // Preserve hue when picking pure white/black/gray so the hue slider doesn't jump to 0
    setHsv((prev) => [s < 0.01 ? prev[0] : h, s, v]);
  }, [safeHex]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const emitHsv = (nh: number, ns: number, nv: number) => {
    setHsv([nh, ns, nv]);
    const [r, g, b] = hsvToRgb(nh, ns, nv);
    const hex = rgbToHex(r, g, b);
    setHexDraft(hex);
    onChange(hex);
  };

  const updateSvFromPointer = (clientX: number, clientY: number) => {
    const box = svRef.current?.getBoundingClientRect();
    if (!box) return;
    const ns = Math.max(0, Math.min(1, (clientX - box.left) / Math.max(1, box.width)));
    const nv = Math.max(0, Math.min(1, 1 - (clientY - box.top) / Math.max(1, box.height)));
    emitHsv(hsv[0], ns, nv);
  };

  const updateHueFromPointer = (clientX: number) => {
    const box = hueRef.current?.getBoundingClientRect();
    if (!box) return;
    const nh = Math.max(0, Math.min(359.9, ((clientX - box.left) / Math.max(1, box.width)) * 360));
    emitHsv(nh, hsv[1], hsv[2]);
  };

  const pickWithEyedropper = async () => {
    const Ctor = (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper;
    if (!Ctor) return;
    try {
      const res = await new Ctor().open();
      if (res?.sRGBHex) {
        onChange(normalizeHex6(res.sRGBHex, safeHex));
      }
    } catch {
      // cancelled
    }
  };

  const [curR, curG, curB] = hexToRgb(safeHex);
  const pureHueRgb = hsvToRgb(hsv[0], 1, 1);
  const pureHueHex = rgbToHex(...pureHueRgb);

  return (
    <>
      <button
        type="button"
        title={title ? `${title} (${safeHex})` : safeHex}
        onClick={(e) => {
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          setOrigHex(safeHex);
          setPos({
            x: Math.max(10, Math.min(rect.right - 246, window.innerWidth - 256)),
            y: Math.max(10, Math.min(rect.bottom + 6, window.innerHeight - 315)),
          });
          setOpen((v) => !v);
        }}
        style={{
          width: size,
          height: size,
          borderRadius: 5,
          background: safeHex,
          border: "1.5px solid rgba(255,255,255,0.4)",
          boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.35)",
          cursor: "pointer",
          padding: 0,
          flexShrink: 0,
        }}
      />

      {open && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          style={{
            position: "fixed",
            left: pos.x,
            top: pos.y,
            width: 244,
            background: "#151922",
            border: "1px solid rgba(255,255,255,0.18)",
            borderRadius: 10,
            padding: 10,
            boxShadow: "0 18px 44px rgba(0,0,0,0.8)",
            zIndex: 10000,
            display: "flex",
            flexDirection: "column",
            gap: 8,
            userSelect: "none",
          }}
        >
          {/* Header + Before/After Chip + Eyedropper */}
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {title || "Pro Color Picker"}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
              <div
                title="Before / Current (click left to revert)"
                style={{ display: "flex", borderRadius: 4, overflow: "hidden", border: "1px solid rgba(255,255,255,0.25)" }}
              >
                <button
                  type="button"
                  onClick={() => onChange(origHex)}
                  style={{ width: 14, height: 16, background: origHex, border: "none", cursor: "pointer", padding: 0 }}
                />
                <div style={{ width: 14, height: 16, background: safeHex }} />
              </div>
              <button
                type="button"
                onClick={pickWithEyedropper}
                title="Eyedropper"
                style={{
                  background: "rgba(56,189,248,0.14)",
                  border: "1px solid rgba(56,189,248,0.4)",
                  color: "#38bdf8",
                  borderRadius: 4,
                  padding: "2px 6px",
                  fontSize: 9.5,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                <Pipette size={10} /> Pick
              </button>
            </div>
          </div>

          {/* 2D Interactive HSB Saturation x Brightness Spectrum Square */}
          <div
            ref={svRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              updateSvFromPointer(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (e.buttons === 1) updateSvFromPointer(e.clientX, e.clientY);
            }}
            style={{
              position: "relative",
              width: "100%",
              height: 132,
              borderRadius: 6,
              backgroundColor: pureHueHex,
              backgroundImage:
                "linear-gradient(to top, #000000, transparent), linear-gradient(to right, #ffffff, transparent)",
              cursor: "crosshair",
              boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.14)",
            }}
          >
            <div
              style={{
                position: "absolute",
                left: `${hsv[1] * 100}%`,
                top: `${(1 - hsv[2]) * 100}%`,
                width: 13,
                height: 13,
                borderRadius: "50%",
                transform: "translate(-50%, -50%)",
                border: "2px solid #ffffff",
                boxShadow: "0 0 0 1px rgba(0,0,0,0.7), 0 2px 6px rgba(0,0,0,0.5)",
                background: safeHex,
                pointerEvents: "none",
              }}
            />
          </div>

          {/* Rainbow Hue Slider Bar */}
          <div
            ref={hueRef}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              updateHueFromPointer(e.clientX);
            }}
            onPointerMove={(e) => {
              if (e.buttons === 1) updateHueFromPointer(e.clientX);
            }}
            style={{
              position: "relative",
              width: "100%",
              height: 14,
              borderRadius: 999,
              background:
                "linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)",
              cursor: "ew-resize",
              boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.2)",
            }}
          >
            <div
              style={{
                position: "absolute",
                left: `${(hsv[0] / 360) * 100}%`,
                top: "50%",
                width: 14,
                height: 14,
                borderRadius: "50%",
                transform: "translate(-50%, -50%)",
                border: "2px solid #ffffff",
                boxShadow: "0 1px 4px rgba(0,0,0,0.7)",
                background: pureHueHex,
                pointerEvents: "none",
              }}
            />
          </div>

          {/* HEX + R / G / B Numeric Inputs */}
          <div style={{ display: "grid", gridTemplateColumns: "1.9fr 1fr 1fr 1fr", gap: 4 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 1, fontSize: 8.5, color: "#64748b" }}>
              <span>HEX</span>
              <input
                type="text"
                value={hexDraft}
                onChange={(e) => {
                  const v = e.target.value;
                  setHexDraft(v);
                  if (/^#[0-9a-fA-F]{6}$/.test(v.trim())) onChange(v.trim().toLowerCase());
                }}
                style={{
                  width: "100%",
                  background: "#0b0e14",
                  color: "#f8fafc",
                  border: "1px solid rgba(255,255,255,0.14)",
                  borderRadius: 4,
                  padding: "3px 4px",
                  fontSize: 10,
                  fontFamily: "monospace",
                }}
              />
            </label>
            {(
              [
                { lbl: "R", val: curR, set: (v: number) => onChange(rgbToHex(v, curG, curB)) },
                { lbl: "G", val: curG, set: (v: number) => onChange(rgbToHex(curR, v, curB)) },
                { lbl: "B", val: curB, set: (v: number) => onChange(rgbToHex(curR, curG, v)) },
              ] as const
            ).map((ch) => (
              <label key={ch.lbl} style={{ display: "flex", flexDirection: "column", gap: 1, fontSize: 8.5, color: "#64748b" }}>
                <span>{ch.lbl}</span>
                <input
                  type="number"
                  min={0}
                  max={255}
                  value={ch.val}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n)) ch.set(n);
                  }}
                  style={{
                    width: "100%",
                    background: "#0b0e14",
                    color: "#f8fafc",
                    border: "1px solid rgba(255,255,255,0.14)",
                    borderRadius: 4,
                    padding: "3px 3px",
                    fontSize: 10,
                  }}
                />
              </label>
            ))}
          </div>

          {/* Quick Studio Swatches */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(12, 1fr)", gap: 3 }}>
            {QUICK_SWATCHES.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => onChange(hex)}
                style={{
                  width: "100%",
                  height: 15,
                  borderRadius: 3,
                  background: hex,
                  border: safeHex === hex ? "1.5px solid #38bdf8" : "1px solid rgba(255,255,255,0.2)",
                  cursor: "pointer",
                  padding: 0,
                }}
              />
            ))}
          </div>
        </div>
      )}
    </>
  );
};
