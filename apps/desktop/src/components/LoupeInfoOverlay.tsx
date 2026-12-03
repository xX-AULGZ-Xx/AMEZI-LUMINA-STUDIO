import React from "react";
import type { InfoOverlayMode } from "../stores/layoutStore";
import type { CatalogItem, EditRecipe } from "../types/studio";

interface LoupeInfoOverlayProps {
  mode: InfoOverlayMode;
  item: CatalogItem | null;
  recipe?: EditRecipe | null;
  cameraWb?: { kelvin: number; tint: number } | null;
  zoomLabel?: string;
  topOffset?: number;
  onCycle?: () => void;
}

const RAW_EXTS = new Set(["cr2", "cr3", "nef", "arw", "dng", "raf", "orf", "rw2", "pef"]);

const COLOR_HEX: Record<string, string> = {
  red: "#ef4444",
  yellow: "#eab308",
  green: "#22c55e",
  blue: "#3b82f6",
  purple: "#a855f7",
};

function formatCaptureTime(raw: string | null | undefined): string | null {
  if (!raw) return null;
  // Normalize EXIF "YYYY:MM:DD HH:MM:SS" -> "YYYY-MM-DD HH:MM:SS"
  const clean = raw.trim();
  if (/^\d{4}:\d{2}:\d{2}/.test(clean)) {
    return clean.slice(0, 4) + "-" + clean.slice(5, 7) + "-" + clean.slice(8);
  }
  return clean;
}

function formatFocal(v: number | string | null | undefined): string | null {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  if (!s) return null;
  if (/mm$/i.test(s)) return s;
  const num = Number(s);
  if (Number.isFinite(num)) {
    return `${Number.isInteger(num) ? num : Number(num.toFixed(1))} mm`;
  }
  return `${s} mm`;
}

function formatAperture(v: number | string | null | undefined): string | null {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  if (!s) return null;
  if (/^f\//i.test(s)) return s;
  const num = Number(s);
  if (Number.isFinite(num)) {
    return `f/${Number.isInteger(num) ? num : Number(num.toFixed(1))}`;
  }
  return `f/${s}`;
}

function formatShutter(v: string | number | null | undefined): string | null {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).trim();
  if (!s) return null;
  if (/sec$|s$/i.test(s)) return s;
  return `${s} sec`;
}

function formatProfileName(profile: string | undefined): string | null {
  if (!profile) return null;
  const map: Record<string, string> = {
    standard: "Camera Match",
    camera_match: "Camera Match",
    adobe_color: "Adobe Color",
    adobe_portrait: "Adobe Portrait",
    neutral: "Adobe Neutral",
    flat: "Flat / Log",
  };
  return map[profile] ?? profile.replace(/_/g, " ");
}

/**
 * Lightroom Classic-Style 3-State Loupe Info Overlay (I Key: Off -> Info 1 -> Info 2 -> Off)
 * Shared across DevelopView and LibraryView (Loupe).
 */
export const LoupeInfoOverlay: React.FC<LoupeInfoOverlayProps> = ({
  mode,
  item,
  recipe,
  cameraWb,
  zoomLabel,
  topOffset = 12,
  onCycle,
}) => {
  if (mode === 0 || !item) return null;

  const ext = (item.fileName.split(".").pop() || "").toLowerCase();
  const fileKind = RAW_EXTS.has(ext) ? `RAW (${ext.toUpperCase()})` : ext.toUpperCase() || "IMAGE";

  const origW = item.width || 0;
  const origH = item.height || 0;
  const mp = origW > 0 && origH > 0 ? ((origW * origH) / 1_000_000).toFixed(1) : null;

  const effRecipe = recipe ?? item.recipe;
  const crop = effRecipe?.crop;
  const isCropped =
    crop && (crop.w < 0.998 || crop.h < 0.998 || crop.x > 0.002 || crop.y > 0.002);
  const rot90 = ((crop?.rotate90 ?? 0) % 4 + 4) % 4;
  const baseW = rot90 % 2 === 1 ? origH : origW;
  const baseH = rot90 % 2 === 1 ? origW : origH;
  const cropW = isCropped && baseW > 0 ? Math.max(1, Math.round(baseW * crop.w)) : null;
  const cropH = isCropped && baseH > 0 ? Math.max(1, Math.round(baseH * crop.h)) : null;

  const captureStr = formatCaptureTime(item.captureTime);
  const stars = item.rating > 0 ? "★".repeat(item.rating) + "☆".repeat(5 - item.rating) : null;
  const flagStr = item.pickFlag === "pick" ? "Picked" : item.pickFlag === "reject" ? "Rejected" : null;
  const colorDot = item.colorLabel && item.colorLabel !== "none" ? COLOR_HEX[item.colorLabel] : null;

  const exposureParts = [
    item.iso ? `ISO ${item.iso}` : null,
    formatFocal(item.focalLength),
    formatAperture(item.aperture),
    formatShutter(item.shutter),
  ].filter(Boolean);

  const gearParts = [item.cameraModel, item.lensModel].filter(Boolean);

  const isRaw = RAW_EXTS.has(ext);
  const expVal = effRecipe?.basic?.exposure ?? 0;
  const profLabel = formatProfileName(effRecipe?.raw?.profile);

  return (
    <div
      className="canvas-info-overlay"
      onClick={onCycle}
      title="Press I (or click) to cycle Info 1 / Info 2 / Off"
      style={{
        top: topOffset,
        left: 12,
        cursor: onCycle ? "pointer" : "default",
        pointerEvents: onCycle ? "auto" : "none",
        background: "rgba(12, 14, 18, 0.72)",
        backdropFilter: "blur(8px)",
        border: "1px solid rgba(255,255,255,0.12)",
        borderRadius: 6,
        padding: "7px 11px",
        fontVariantNumeric: "tabular-nums",
        lineHeight: 1.48,
        maxWidth: "min(560px, calc(100% - 24px))",
        boxShadow: "0 6px 20px rgba(0,0,0,0.45)",
      }}
    >
      {/* Line 1: Filename, Copy Name, Capture Date/Time, Rating/Flag/Color */}
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6, fontSize: 11.5 }}>
        <span style={{ fontWeight: 700, color: "#fff" }}>{item.fileName}</span>
        {!item.isMaster && item.copyName && (
          <span
            style={{
              fontSize: 9.5,
              padding: "0 5px",
              borderRadius: 3,
              background: "rgba(56,189,248,0.2)",
              color: "#7dd3fc",
            }}
          >
            {item.copyName}
          </span>
        )}
        {captureStr && <span style={{ color: "#cbd5e1", fontSize: 10.5 }}>• {captureStr}</span>}
        {stars && <span style={{ color: "#fbbf24", fontSize: 10.5, letterSpacing: 0.5 }}>{stars}</span>}
        {flagStr && (
          <span
            style={{
              fontSize: 9.5,
              padding: "0 5px",
              borderRadius: 3,
              background: item.pickFlag === "pick" ? "rgba(34,197,94,0.22)" : "rgba(239,68,68,0.22)",
              color: item.pickFlag === "pick" ? "#86efac" : "#fca5a5",
            }}
          >
            {flagStr}
          </span>
        )}
        {colorDot && (
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: colorDot,
              display: "inline-block",
            }}
          />
        )}
        <span
          style={{
            marginLeft: "auto",
            fontSize: 9,
            color: "rgba(255,255,255,0.45)",
            fontWeight: 600,
          }}
        >
          {mode === 1 ? "INFO 1" : "INFO 2"}
        </span>
      </div>

      {/* Line 2 (Info 1): Dimensions, MP, Cropped Size, File Type, Zoom */}
      <div style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", flexWrap: "wrap", gap: 6 }}>
        {origW > 0 && origH > 0 && (
          <span>
            {origW} × {origH}
            {mp ? ` (${mp} MP)` : ""}
          </span>
        )}
        {cropW && cropH && (
          <span style={{ color: "#38bdf8" }}>
            → Crop {cropW} × {cropH}
          </span>
        )}
        <span>• {fileKind}</span>
        {zoomLabel && <span>• {zoomLabel}</span>}
      </div>

      {/* Info 2 Extra Lines: Exposure Triangle + Camera/Lens + Develop Profile/WB/EV */}
      {mode === 2 && (
        <>
          {exposureParts.length > 0 && (
            <div style={{ fontSize: 11, color: "#38bdf8", fontWeight: 600, marginTop: 2 }}>
              {exposureParts.join("  •  ")}
            </div>
          )}
          {gearParts.length > 0 && (
            <div style={{ fontSize: 10.5, color: "#e2e8f0" }}>
              {gearParts.join("  •  ")}
            </div>
          )}
          <div style={{ fontSize: 10, color: "#94a3b8", display: "flex", flexWrap: "wrap", gap: 6, marginTop: 1 }}>
            {profLabel && <span>Profile: {profLabel}</span>}
            {isRaw && cameraWb && (
              <span>
                • WB: {cameraWb.kelvin}K {cameraWb.tint >= 0 ? `+${cameraWb.tint}` : cameraWb.tint}
              </span>
            )}
            {Math.abs(expVal) > 0.005 && (
              <span>• Exp: {expVal > 0 ? `+${expVal.toFixed(2)}` : expVal.toFixed(2)} EV</span>
            )}
          </div>
        </>
      )}
    </div>
  );
};
