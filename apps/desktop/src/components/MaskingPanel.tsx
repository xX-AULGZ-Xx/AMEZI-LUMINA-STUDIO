import React from "react";
import {
  Brush,
  Circle,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal,
  Layers,
  Minus,
  RotateCcw,
  Sparkles,
  Trash2,
  User,
} from "lucide-react";
import {
  defaultMaskAdjustments,
  type LocalMaskAdjustments,
  type LocalMaskLayer,
} from "../types/studio";

interface MaskingPanelProps {
  masks: LocalMaskLayer[];
  activeMaskId: string | null;
  showOverlay: boolean;
  overlayMode: "red" | "bw";
  brushRadius: number;
  brushMode: "off" | "add" | "subtract";
  aiMaskLoading: string | null;
  onSelectMask: (id: string | null) => void;
  onAddMask: (type: LocalMaskLayer["type"]) => void;
  onUpdateMask: (next: LocalMaskLayer, commit: boolean) => void;
  onDeleteMask: (id: string) => void;
  onToggleOverlay: (show: boolean) => void;
  onOverlayModeChange: (mode: "red" | "bw") => void;
  onBrushRadiusChange: (r: number) => void;
  onBrushModeChange: (mode: "off" | "add" | "subtract") => void;
  onSliderInteract: () => void;
}

const MaskSlider: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  onCommit: () => void;
  onReset: () => void;
}> = ({ label, value, min, max, step = 1, onChange, onCommit, onReset }) => (
  <div className="slider-row" style={{ marginBottom: 6 }}>
    <div className="slider-header" style={{ fontSize: 11 }}>
      <span
        style={{ cursor: "pointer" }}
        title="Double-click to reset"
        onDoubleClick={onReset}
      >
        {label}
      </span>
      <span className="slider-val" style={{ cursor: "pointer" }} onDoubleClick={onReset}>
        {step < 1 ? (value > 0 ? `+${value.toFixed(2)}` : value.toFixed(2)) : value > 0 ? `+${Math.round(value)}` : Math.round(value)}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      onPointerUp={onCommit}
      onDoubleClick={onReset}
      style={{ width: "100%", accentColor: "var(--accent)" }}
    />
  </div>
);

export const MaskingPanel: React.FC<MaskingPanelProps> = ({
  masks,
  activeMaskId,
  showOverlay,
  overlayMode,
  brushRadius,
  brushMode,
  aiMaskLoading,
  onSelectMask,
  onAddMask,
  onUpdateMask,
  onDeleteMask,
  onToggleOverlay,
  onOverlayModeChange,
  onBrushRadiusChange,
  onBrushModeChange,
  onSliderInteract,
}) => {
  const activeMask = masks.find((m) => m.id === activeMaskId) ?? null;

  const patchAdj = (key: keyof LocalMaskAdjustments, val: number, commit = false) => {
    if (!activeMask) return;
    onSliderInteract();
    onUpdateMask(
      { ...activeMask, adjustments: { ...activeMask.adjustments, [key]: val } },
      commit
    );
  };

  const isRefiningBrush =
    activeMask && (activeMask.type === "brush" || brushMode === "add" || brushMode === "subtract");

  return (
    <div className="panel-section" style={{ borderBottom: "1px solid var(--border)" }}>
      <div
        className="panel-title"
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8, gap: 4 }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, color: "var(--accent)" }}>
          <Layers size={13} /> Masking ({masks.length}/8)
        </span>
        <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          <label
            style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 10, color: "var(--text-2)", cursor: "pointer" }}
            title="Show Mask Overlay (O) — auto-hides while dragging sliders"
          >
            <input
              type="checkbox"
              checked={showOverlay}
              onChange={(e) => onToggleOverlay(e.target.checked)}
            />
            O
          </label>
          <div style={{ display: "inline-flex", border: "1px solid var(--border)", borderRadius: 4, overflow: "hidden" }}>
            <button
              type="button"
              className="btn"
              style={{
                padding: "1px 5px",
                fontSize: 9,
                border: "none",
                borderRadius: 0,
                background: overlayMode === "red" ? "rgba(239,68,68,0.35)" : "transparent",
                color: overlayMode === "red" ? "#fff" : "var(--text-2)",
              }}
              onClick={() => {
                onOverlayModeChange("red");
                onToggleOverlay(true);
              }}
              title="Ruby Red Overlay"
            >
              Red
            </button>
            <button
              type="button"
              className="btn"
              style={{
                padding: "1px 5px",
                fontSize: 9,
                border: "none",
                borderRadius: 0,
                background: overlayMode === "bw" ? "rgba(255,255,255,0.22)" : "transparent",
                color: overlayMode === "bw" ? "#fff" : "var(--text-2)",
              }}
              onClick={() => {
                onOverlayModeChange("bw");
                onToggleOverlay(true);
              }}
              title="White-on-Black Matte Overlay"
            >
              B&W
            </button>
          </div>
        </div>
      </div>

      {/* 8 Quick-Create Mask Buttons (5 AI + 3 Geometric/Brush) */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 4, marginBottom: 8 }}>
        <button
          className="btn"
          style={{ padding: "5px 3px", fontSize: 10, justifyContent: "center" }}
          disabled={masks.length >= 8 || aiMaskLoading !== null}
          onClick={() => onAddMask("ai_subject")}
          title="1-Click AI Subject Mask (MODNet 1024px)"
        >
          <User size={11} /> {aiMaskLoading === "subject" ? "..." : "Subj"}
        </button>
        <button
          className="btn"
          style={{ padding: "5px 3px", fontSize: 10, justifyContent: "center" }}
          disabled={masks.length >= 8 || aiMaskLoading !== null}
          onClick={() => onAddMask("ai_background")}
          title="1-Click AI Background Mask (MODNet Inverted)"
        >
          <Sparkles size={11} /> {aiMaskLoading === "background" ? "..." : "Bg"}
        </button>
        <button
          className="btn"
          style={{ padding: "5px 3px", fontSize: 10, justifyContent: "center" }}
          disabled={masks.length >= 8 || aiMaskLoading !== null}
          onClick={() => onAddMask("ai_skin")}
          title="1-Click AI Skin / Face Mask (BiSeNet)"
        >
          {aiMaskLoading === "skin" ? "..." : "Skin"}
        </button>
        <button
          className="btn"
          style={{ padding: "5px 3px", fontSize: 10, justifyContent: "center" }}
          disabled={masks.length >= 8 || aiMaskLoading !== null}
          onClick={() => onAddMask("ai_hair")}
          title="1-Click AI Hair Mask (BiSeNet)"
        >
          {aiMaskLoading === "hair" ? "..." : "Hair"}
        </button>
        <button
          className="btn"
          style={{ padding: "5px 3px", fontSize: 10, justifyContent: "center" }}
          disabled={masks.length >= 8 || aiMaskLoading !== null}
          onClick={() => onAddMask("ai_clothing")}
          title="1-Click AI Clothing Mask (MODNet - Skin - Hair)"
        >
          {aiMaskLoading === "clothing" ? "..." : "Cloth"}
        </button>
        <button
          className="btn"
          style={{ padding: "5px 3px", fontSize: 10, justifyContent: "center" }}
          disabled={masks.length >= 8}
          onClick={() => onAddMask("radial")}
          title="Radial Gradient Mask"
        >
          <Circle size={11} /> Rad
        </button>
        <button
          className="btn"
          style={{ padding: "5px 3px", fontSize: 10, justifyContent: "center" }}
          disabled={masks.length >= 8}
          onClick={() => onAddMask("linear")}
          title="Linear Gradient Mask"
        >
          <Minus size={11} /> Lin
        </button>
        <button
          className="btn"
          style={{ padding: "5px 3px", fontSize: 10, justifyContent: "center" }}
          disabled={masks.length >= 8}
          onClick={() => onAddMask("brush")}
          title="Freehand Brush Mask (Paint / Erase)"
        >
          <Brush size={11} /> Brsh
        </button>
      </div>

      {/* Mask Layer Stack */}
      {masks.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 3, marginBottom: 10 }}>
          {masks.map((m) => {
            const isSel = m.id === activeMaskId;
            return (
              <div
                key={m.id}
                className="list-item"
                style={{
                  padding: "4px 6px",
                  fontSize: 11,
                  background: isSel ? "rgba(59,130,246,0.2)" : undefined,
                  borderLeft: isSel ? "2px solid var(--accent)" : "2px solid transparent",
                  opacity: m.enabled ? 1 : 0.45,
                }}
                onClick={() => onSelectMask(m.id)}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {m.name} {m.invert ? "(Inv)" : ""}
                </span>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <button
                    className="btn"
                    style={{ padding: 2, border: "none", background: "transparent" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateMask({ ...m, enabled: !m.enabled }, true);
                    }}
                    title={m.enabled ? "Hide Mask" : "Show Mask"}
                  >
                    {m.enabled ? <Eye size={12} /> : <EyeOff size={12} />}
                  </button>
                  <button
                    className="btn"
                    style={{ padding: 2, border: "none", background: "transparent", color: "#f87171" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteMask(m.id);
                    }}
                    title="Delete Mask"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Selected Mask Controls + Universal Add/Subtract Brush + 8 Local Sliders */}
      {activeMask ? (
        <div style={{ paddingTop: 6, borderTop: "1px solid var(--border)" }}>
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
            <button
              className={`btn ${activeMask.invert ? "btn-primary" : ""}`}
              style={{ padding: "3px 6px", fontSize: 10 }}
              onClick={() => onUpdateMask({ ...activeMask, invert: !activeMask.invert }, true)}
              title="Invert Mask"
            >
              <FlipHorizontal size={11} /> Inv
            </button>
            <button
              className={`btn ${brushMode === "add" || (activeMask.type === "brush" && brushMode !== "subtract") ? "btn-primary" : ""}`}
              style={{ padding: "3px 6px", fontSize: 10 }}
              onClick={() => {
                if (activeMask.type === "brush") {
                  onBrushModeChange("add");
                } else {
                  onBrushModeChange(brushMode === "add" ? "off" : "add");
                }
                onToggleOverlay(true);
              }}
              title="Add to Mask with Brush (hold Alt to temporarily subtract)"
            >
              <Brush size={11} /> +Add
            </button>
            <button
              className={`btn ${brushMode === "subtract" ? "btn-primary" : ""}`}
              style={{ padding: "3px 6px", fontSize: 10 }}
              onClick={() => {
                if (activeMask.type === "brush") {
                  onBrushModeChange("subtract");
                } else {
                  onBrushModeChange(brushMode === "subtract" ? "off" : "subtract");
                }
                onToggleOverlay(true);
              }}
              title="Subtract / Erase from Mask with Brush"
            >
              <Eraser size={11} /> −Sub
            </button>
            {activeMask.strokes.length > 0 && (
              <button
                className="btn"
                style={{ padding: "3px 6px", fontSize: 10 }}
                onClick={() => onUpdateMask({ ...activeMask, strokes: [] }, true)}
                title="Clear Brush Refinement Strokes"
              >
                Clear ({activeMask.strokes.length})
              </button>
            )}
            <button
              className="btn"
              style={{ padding: "3px 6px", fontSize: 10, marginLeft: "auto" }}
              onClick={() =>
                onUpdateMask({ ...activeMask, adjustments: defaultMaskAdjustments() }, true)
              }
              title="Reset Mask Adjustments"
            >
              <RotateCcw size={11} />
            </button>
          </div>

          {isRefiningBrush && (
            <div className="slider-row" style={{ marginBottom: 6 }}>
              <div className="slider-header" style={{ fontSize: 11 }}>
                <span>Brush Size ([ / ])</span>
                <span className="slider-val">{Math.round(brushRadius * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.01}
                max={0.25}
                step={0.005}
                value={brushRadius}
                onChange={(e) => onBrushRadiusChange(Number(e.target.value))}
                style={{ width: "100%", accentColor: "var(--accent)" }}
              />
            </div>
          )}

          <div className="slider-row" style={{ marginBottom: 6 }}>
            <div className="slider-header" style={{ fontSize: 11 }}>
              <span>Opacity</span>
              <span className="slider-val">{Math.round(activeMask.opacity * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={activeMask.opacity}
              onChange={(e) => onUpdateMask({ ...activeMask, opacity: Number(e.target.value) }, false)}
              onPointerUp={() => onUpdateMask(activeMask, true)}
              style={{ width: "100%", accentColor: "var(--accent)" }}
            />
          </div>

          <div className="slider-row" style={{ marginBottom: 8 }}>
            <div className="slider-header" style={{ fontSize: 11 }}>
              <span>Feather</span>
              <span className="slider-val">{Math.round(activeMask.feather * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={activeMask.feather}
              onChange={(e) => onUpdateMask({ ...activeMask, feather: Number(e.target.value) }, false)}
              onPointerUp={() => onUpdateMask(activeMask, true)}
              style={{ width: "100%", accentColor: "var(--accent)" }}
            />
          </div>

          <MaskSlider
            label="Exposure"
            value={activeMask.adjustments.exposure}
            min={-3}
            max={3}
            step={0.05}
            onChange={(v) => patchAdj("exposure", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("exposure", 0, true)}
          />
          <MaskSlider
            label="Contrast"
            value={activeMask.adjustments.contrast}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("contrast", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("contrast", 0, true)}
          />
          <MaskSlider
            label="Highlights"
            value={activeMask.adjustments.highlights}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("highlights", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("highlights", 0, true)}
          />
          <MaskSlider
            label="Shadows"
            value={activeMask.adjustments.shadows}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("shadows", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("shadows", 0, true)}
          />
          <MaskSlider
            label="Temp"
            value={activeMask.adjustments.temperature}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("temperature", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("temperature", 0, true)}
          />
          <MaskSlider
            label="Tint"
            value={activeMask.adjustments.tint}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("tint", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("tint", 0, true)}
          />
          <MaskSlider
            label="Saturation"
            value={activeMask.adjustments.saturation}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("saturation", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("saturation", 0, true)}
          />
          <MaskSlider
            label="Dehaze / Clarity"
            value={activeMask.adjustments.dehaze}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("dehaze", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("dehaze", 0, true)}
          />
        </div>
      ) : (
        <div style={{ fontSize: 11, color: "var(--text-2)" }}>
          Select or create a mask above to edit lighting & color selectively.
        </div>
      )}
    </div>
  );
};
