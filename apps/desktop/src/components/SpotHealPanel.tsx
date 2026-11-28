import React from "react";
import { Bandage, Copy, Eraser, Trash2 } from "lucide-react";
import type { HealSpot } from "../types/studio";

interface SpotHealPanelProps {
  spots: HealSpot[];
  selectedSpotId: string | null;
  showPins: boolean;
  toolMode: "heal" | "clone" | "erase";
  brushRadius: number;
  brushFeather: number;
  brushOpacity: number;
  lamaInstalled?: boolean;
  lamaDownloading?: boolean;
  onDownloadLama?: () => void;
  onToolModeChange: (m: "heal" | "clone" | "erase") => void;
  onBrushRadiusChange: (r: number) => void;
  onBrushFeatherChange: (f: number) => void;
  onBrushOpacityChange: (o: number) => void;
  onTogglePins: (show: boolean) => void;
  onUpdateSelectedSpot: (patch: Partial<HealSpot>, commit: boolean) => void;
  onDeleteSelected: () => void;
  onClearAll: () => void;
}

export const SpotHealPanel: React.FC<SpotHealPanelProps> = ({
  spots,
  selectedSpotId,
  showPins,
  toolMode,
  brushRadius,
  brushFeather,
  brushOpacity,
  lamaInstalled = false,
  lamaDownloading = false,
  onDownloadLama,
  onToolModeChange,
  onBrushRadiusChange,
  onBrushFeatherChange,
  onBrushOpacityChange,
  onTogglePins,
  onUpdateSelectedSpot,
  onDeleteSelected,
  onClearAll,
}) => {
  const selected = spots.find((s) => s.id === selectedSpotId) ?? null;
  const activeMode = selected ? selected.mode : toolMode;
  const activeRadius = selected ? selected.radius : brushRadius;
  const activeFeather = selected ? selected.feather : brushFeather;
  const activeOpacity = selected ? selected.opacity : brushOpacity;

  return (
    <div className="panel-section" style={{ borderBottom: "1px solid var(--border)" }}>
      <div
        className="panel-title"
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "var(--accent)" }}>
          <Bandage size={13} /> Spot Healing ({spots.length})
        </span>
        <label
          style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, color: "var(--text-2)", cursor: "pointer" }}
          title="Toggle Heal Pins Visibility (H)"
        >
          <input
            type="checkbox"
            checked={showPins}
            onChange={(e) => onTogglePins(e.target.checked)}
          />
          Pins (H)
        </label>
      </div>

      {/* Heal vs Clone vs AI Magic Eraser Mode Segmented Toggle */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1.15fr", gap: 4, marginBottom: 8 }}>
        <button
          className={`btn ${activeMode === "heal" ? "btn-primary" : ""}`}
          style={{ padding: "4px 5px", fontSize: 11, justifyContent: "center" }}
          onClick={() => {
            onToolModeChange("heal");
            if (selected) onUpdateSelectedSpot({ mode: "heal" }, true);
          }}
          title="Seamless Frequency-Matched Healing (matches skin tone & brightness)"
        >
          <Bandage size={12} /> Heal
        </button>
        <button
          className={`btn ${activeMode === "clone" ? "btn-primary" : ""}`}
          style={{ padding: "4px 5px", fontSize: 11, justifyContent: "center" }}
          onClick={() => {
            onToolModeChange("clone");
            if (selected) onUpdateSelectedSpot({ mode: "clone" }, true);
          }}
          title="Direct Clone Patch (copies texture & color directly)"
        >
          <Copy size={12} /> Clone
        </button>
        <button
          className={`btn ${activeMode === "erase" ? "btn-primary" : ""}`}
          style={{ padding: "4px 5px", fontSize: 11, justifyContent: "center" }}
          onClick={() => {
            onToolModeChange("erase");
            if (selected) onUpdateSelectedSpot({ mode: "erase" }, true);
          }}
          title="AI Magic Eraser — paint over people, wires, signs or trash to remove automatically"
        >
          <Eraser size={12} /> AI Erase
        </button>
      </div>

      {/* LaMa Neural AI Status / 1-Click Download Banner when AI Erase is active */}
      {activeMode === "erase" && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 6,
            padding: "5px 7px",
            marginBottom: 8,
            borderRadius: 6,
            background: lamaInstalled ? "rgba(16,185,129,0.12)" : "rgba(168,85,247,0.12)",
            border: lamaInstalled
              ? "1px solid rgba(16,185,129,0.35)"
              : "1px solid rgba(168,85,247,0.35)",
            fontSize: 10,
          }}
        >
          <span style={{ color: lamaInstalled ? "#34d399" : "#d8b4fe", fontWeight: 500 }}>
            {lamaInstalled ? "LaMa Neural AI Ready (DirectML)" : "Multi-Scale Inpaint (Instant)"}
          </span>
          {!lamaInstalled && onDownloadLama && (
            <button
              className="btn btn-primary"
              style={{ fontSize: 9.5, padding: "2px 6px" }}
              disabled={lamaDownloading}
              onClick={onDownloadLama}
            >
              {lamaDownloading ? "Downloading..." : "Download LaMa (198MB)"}
            </button>
          )}
        </div>
      )}

      {/* Size, Feather, Opacity Sliders */}
      <div className="slider-row" style={{ marginBottom: 6 }}>
        <div className="slider-header" style={{ fontSize: 11 }}>
          <span>Size ([ / ])</span>
          <span className="slider-val">{Math.round(activeRadius * 1000) / 10}%</span>
        </div>
        <input
          type="range"
          min={0.004}
          max={0.12}
          step={0.002}
          value={activeRadius}
          onChange={(e) => {
            const v = Number(e.target.value);
            onBrushRadiusChange(v);
            if (selected) onUpdateSelectedSpot({ radius: v }, false);
          }}
          onPointerUp={() => {
            if (selected) onUpdateSelectedSpot({ radius: activeRadius }, true);
          }}
        />
      </div>

      <div className="slider-row" style={{ marginBottom: 6 }}>
        <div className="slider-header" style={{ fontSize: 11 }}>
          <span>Feather</span>
          <span className="slider-val">{Math.round(activeFeather * 100)}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.02}
          value={activeFeather}
          onChange={(e) => {
            const v = Number(e.target.value);
            onBrushFeatherChange(v);
            if (selected) onUpdateSelectedSpot({ feather: v }, false);
          }}
          onPointerUp={() => {
            if (selected) onUpdateSelectedSpot({ feather: activeFeather }, true);
          }}
        />
      </div>

      <div className="slider-row" style={{ marginBottom: 8 }}>
        <div className="slider-header" style={{ fontSize: 11 }}>
          <span>Opacity</span>
          <span className="slider-val">{Math.round(activeOpacity * 100)}%</span>
        </div>
        <input
          type="range"
          min={0.05}
          max={1}
          step={0.02}
          value={activeOpacity}
          onChange={(e) => {
            const v = Number(e.target.value);
            onBrushOpacityChange(v);
            if (selected) onUpdateSelectedSpot({ opacity: v }, false);
          }}
          onPointerUp={() => {
            if (selected) onUpdateSelectedSpot({ opacity: activeOpacity }, true);
          }}
        />
      </div>

      <div style={{ display: "flex", gap: 6 }}>
        <button
          className="btn"
          style={{ flex: 1, fontSize: 11, justifyContent: "center" }}
          disabled={!selected}
          onClick={onDeleteSelected}
          title="Delete Selected Spot (Delete / Backspace)"
        >
          <Trash2 size={12} /> Delete Pin
        </button>
        <button
          className="btn"
          style={{ fontSize: 11 }}
          disabled={spots.length === 0}
          onClick={onClearAll}
        >
          Clear All
        </button>
      </div>

      <div style={{ fontSize: 10, color: "var(--text-2)", marginTop: 7, lineHeight: 1.4 }}>
        Click a blemish or drag along a stray hair. Drag the blue Source Pin to choose a cleaner donor patch.
      </div>
    </div>
  );
};
