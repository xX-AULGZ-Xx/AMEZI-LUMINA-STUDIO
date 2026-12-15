import React, { useState } from "react";
import {
  Brush,
  Circle,
  Copy,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal,
  Layers,
  Minus,
  Pipette,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  User,
} from "lucide-react";
import {
  defaultMaskAdjustments,
  defaultMaskRange,
  type LocalMaskAdjustments,
  type LocalMaskLayer,
  type LocalMaskRangeSettings,
} from "../types/studio";

interface MaskingPanelProps {
  masks: LocalMaskLayer[];
  activeMaskId: string | null;
  showOverlay: boolean;
  overlayMode: "red" | "bw";
  brushRadius: number;
  brushMode: "off" | "add" | "subtract";
  brushFlow?: number;
  brushDensity?: number;
  brushAutoMask?: boolean;
  brushAutoMaskSensitivity?: number;
  colorPicking?: boolean;
  aiMaskLoading: string | null;
  detectedPeopleCount?: number;
  selectedPersonIndex?: number;
  onSelectPersonIndex?: (idx: number) => void;
  onSelectMask: (id: string | null) => void;
  onAddMask: (type: LocalMaskLayer["type"]) => void;
  onUpdateMask: (next: LocalMaskLayer, commit: boolean) => void;
  onDuplicateMask?: (id: string) => void;
  onDeleteMask: (id: string) => void;
  onToggleOverlay: (show: boolean) => void;
  onOverlayModeChange: (mode: "red" | "bw") => void;
  onBrushRadiusChange: (r: number) => void;
  onBrushModeChange: (mode: "off" | "add" | "subtract") => void;
  onBrushFlowChange?: (v: number) => void;
  onBrushDensityChange?: (v: number) => void;
  onBrushAutoMaskChange?: (v: boolean) => void;
  onBrushAutoMaskSensitivityChange?: (v: number) => void;
  onToggleColorPicking?: (v: boolean) => void;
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
  brushFlow = 1.0,
  brushDensity = 1.0,
  brushAutoMask = false,
  brushAutoMaskSensitivity = 55,
  colorPicking = false,
  aiMaskLoading,
  detectedPeopleCount = 0,
  selectedPersonIndex = -1,
  onSelectPersonIndex,
  onSelectMask,
  onAddMask,
  onUpdateMask,
  onDuplicateMask,
  onDeleteMask,
  onToggleOverlay,
  onOverlayModeChange,
  onBrushRadiusChange,
  onBrushModeChange,
  onBrushFlowChange,
  onBrushDensityChange,
  onBrushAutoMaskChange,
  onBrushAutoMaskSensitivityChange,
  onToggleColorPicking,
  onSliderInteract,
}) => {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [rangeOpen, setRangeOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(masks.length === 0);

  const pickMaskType = (type: LocalMaskLayer["type"]) => {
    setPickerOpen(false);
    onAddMask(type);
  };

  const activeMask = masks.find((m) => m.id === activeMaskId) ?? null;

  const patchAdj = (key: keyof LocalMaskAdjustments, val: number, commit = false) => {
    if (!activeMask) return;
    onSliderInteract();
    onUpdateMask(
      { ...activeMask, adjustments: { ...activeMask.adjustments, [key]: val } },
      commit
    );
  };

  const patchRange = (patch: Partial<LocalMaskRangeSettings>, commit = false) => {
    if (!activeMask) return;
    const base = { ...defaultMaskRange(), ...(activeMask.rangeMask ?? {}) };
    onUpdateMask({ ...activeMask, rangeMask: { ...base, ...patch } }, commit);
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

      {/* Phase 71: Categorized Lightroom Classic "+ Create New Mask" Picker (18 Types) */}
      <div style={{ marginBottom: 8 }}>
        <button
          type="button"
          className={`btn ${pickerOpen ? "btn-primary" : ""}`}
          style={{ width: "100%", justifyContent: "center", padding: "5px 8px", fontSize: 11, fontWeight: 600 }}
          disabled={masks.length >= 8}
          onClick={() => setPickerOpen((v) => !v)}
        >
          {aiMaskLoading
            ? `Generating AI ${aiMaskLoading} mask...`
            : pickerOpen
              ? "✕ Close Mask Picker"
              : "+ Create New Mask"}
        </button>

        {pickerOpen && masks.length < 8 && (
          <div
            style={{
              marginTop: 6,
              padding: 7,
              borderRadius: 6,
              background: "rgba(15,23,42,0.72)",
              border: "1px solid var(--border)",
              display: "flex",
              flexDirection: "column",
              gap: 7,
            }}
          >
            {/* Quick AI */}
            <div>
              <div style={{ fontSize: 9.5, fontWeight: 700, color: "#38bdf8", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4 }}>
                Quick AI
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
                <button className="btn" style={{ padding: "4px 6px", fontSize: 10, justifyContent: "flex-start" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_subject")}>
                  <User size={11} /> Subject
                </button>
                <button className="btn" style={{ padding: "4px 6px", fontSize: 10, justifyContent: "flex-start" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_sky")}>
                  <Sparkles size={11} /> Sky
                </button>
                <button className="btn" style={{ padding: "4px 6px", fontSize: 10, justifyContent: "flex-start" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_background")}>
                  <Layers size={11} /> Background
                </button>
                <button className="btn" style={{ padding: "4px 6px", fontSize: 10, justifyContent: "flex-start" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_object")}>
                  <Pipette size={11} /> Objects (Box)
                </button>
              </div>
            </div>

            {/* Portrait People (AI) */}
            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                <div style={{ fontSize: 9.5, fontWeight: 700, color: "#f472b6", textTransform: "uppercase", letterSpacing: 0.5 }}>
                  Portrait People (AI)
                </div>
                {detectedPeopleCount > 1 && onSelectPersonIndex && (
                  <div style={{ display: "inline-flex", gap: 2, alignItems: "center" }}>
                    <button
                      type="button"
                      className="btn"
                      style={{
                        padding: "1px 5px",
                        fontSize: 9,
                        background: selectedPersonIndex === -1 ? "rgba(244,114,182,0.28)" : "transparent",
                        borderColor: selectedPersonIndex === -1 ? "#f472b6" : "var(--border)",
                      }}
                      onClick={() => onSelectPersonIndex(-1)}
                      title="Mask all detected people"
                    >
                      All
                    </button>
                    {Array.from({ length: Math.min(detectedPeopleCount, 6) }).map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className="btn"
                        style={{
                          padding: "1px 5px",
                          fontSize: 9,
                          background: selectedPersonIndex === idx ? "rgba(244,114,182,0.28)" : "transparent",
                          borderColor: selectedPersonIndex === idx ? "#f472b6" : "var(--border)",
                        }}
                        onClick={() => onSelectPersonIndex(idx)}
                        title={`Mask Person ${idx + 1} (left-to-right)`}
                      >
                        P{idx + 1}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: 3 }}>
                <button className="btn" style={{ padding: "4px 3px", fontSize: 9.5, justifyContent: "center" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_face_skin")} title="Facial Skin Only">
                  Face
                </button>
                <button className="btn" style={{ padding: "4px 3px", fontSize: 9.5, justifyContent: "center" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_skin")} title="Face & Body Skin">
                  Skin
                </button>
                <button className="btn" style={{ padding: "4px 3px", fontSize: 9.5, justifyContent: "center" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_eyes")} title="Eyes / Iris">
                  Eyes
                </button>
                <button className="btn" style={{ padding: "4px 3px", fontSize: 9.5, justifyContent: "center" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_eyebrows")} title="Eyebrows">
                  Brows
                </button>
                <button className="btn" style={{ padding: "4px 3px", fontSize: 9.5, justifyContent: "center" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_lips")} title="Lips">
                  Lips
                </button>
                <button className="btn" style={{ padding: "4px 3px", fontSize: 9.5, justifyContent: "center" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_teeth")} title="Teeth">
                  Teeth
                </button>
                <button className="btn" style={{ padding: "4px 3px", fontSize: 9.5, justifyContent: "center" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_hair")} title="Hair">
                  Hair
                </button>
                <button className="btn" style={{ padding: "4px 3px", fontSize: 9.5, justifyContent: "center" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_clothing")} title="Clothing">
                  Cloth
                </button>
              </div>
            </div>

            {/* Manual */}
            <div>
              <div style={{ fontSize: 9.5, fontWeight: 700, color: "#4ade80", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4 }}>
                Manual
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4 }}>
                <button className="btn" style={{ padding: "4px 4px", fontSize: 10, justifyContent: "center" }} onClick={() => pickMaskType("brush")}>
                  <Brush size={11} /> Brush
                </button>
                <button className="btn" style={{ padding: "4px 4px", fontSize: 10, justifyContent: "center" }} onClick={() => pickMaskType("linear")}>
                  <Minus size={11} /> Linear
                </button>
                <button className="btn" style={{ padding: "4px 4px", fontSize: 10, justifyContent: "center" }} onClick={() => pickMaskType("radial")}>
                  <Circle size={11} /> Radial
                </button>
              </div>
            </div>

            {/* Range Masks */}
            <div>
              <div style={{ fontSize: 9.5, fontWeight: 700, color: "#fbbf24", textTransform: "uppercase", letterSpacing: 0.5, marginBottom: 4 }}>
                Range
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4 }}>
                <button className="btn" style={{ padding: "4px 3px", fontSize: 9.5, justifyContent: "center" }} onClick={() => pickMaskType("color_range")}>
                  Color
                </button>
                <button className="btn" style={{ padding: "4px 3px", fontSize: 9.5, justifyContent: "center" }} onClick={() => pickMaskType("luminance_range")}>
                  Luma
                </button>
                <button className="btn" style={{ padding: "4px 3px", fontSize: 9.5, justifyContent: "center" }} disabled={aiMaskLoading !== null} onClick={() => pickMaskType("ai_depth")}>
                  Depth
                </button>
              </div>
            </div>
          </div>
        )}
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
                <span
                  style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setRenamingId(m.id);
                    setRenameDraft(m.name);
                  }}
                  title="Double-click to rename mask"
                >
                  {renamingId === m.id ? (
                    <input
                      autoFocus
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={() => {
                        const clean = renameDraft.trim() || m.name;
                        if (clean !== m.name) onUpdateMask({ ...m, name: clean }, true);
                        setRenamingId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const clean = renameDraft.trim() || m.name;
                          if (clean !== m.name) onUpdateMask({ ...m, name: clean }, true);
                          setRenamingId(null);
                        } else if (e.key === "Escape") {
                          setRenamingId(null);
                        }
                      }}
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        width: "100%",
                        fontSize: 11,
                        padding: "1px 4px",
                        background: "var(--bg-0)",
                        color: "var(--text-1)",
                        border: "1px solid var(--accent)",
                        borderRadius: 3,
                      }}
                    />
                  ) : (
                    <>
                      {m.name} {m.invert ? "(Inv)" : ""}
                    </>
                  )}
                </span>
                <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                  {onDuplicateMask && masks.length < 8 && (
                    <button
                      className="btn"
                      style={{ padding: 2, border: "none", background: "transparent" }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDuplicateMask(m.id);
                      }}
                      title="Duplicate Mask Layer"
                    >
                      <Copy size={11} />
                    </button>
                  )}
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
              <>
                <button
                  className="btn"
                  style={{ padding: "3px 5px", fontSize: 10 }}
                  onClick={() =>
                    onUpdateMask({ ...activeMask, strokes: activeMask.strokes.slice(0, -1) }, true)
                  }
                  title="Undo Last Brush Stroke"
                >
                  <Undo2 size={11} />
                </button>
                <button
                  className="btn"
                  style={{ padding: "3px 6px", fontSize: 10 }}
                  onClick={() => onUpdateMask({ ...activeMask, strokes: [] }, true)}
                  title="Clear Brush Refinement Strokes"
                >
                  Clear ({activeMask.strokes.length})
                </button>
              </>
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
            <div style={{ marginBottom: 8, padding: 6, borderRadius: 6, background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)" }}>
              <div className="slider-row" style={{ marginBottom: 5 }}>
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
              <div className="slider-row" style={{ marginBottom: 5 }}>
                <div className="slider-header" style={{ fontSize: 11 }}>
                  <span>Flow (Dodge &amp; Burn)</span>
                  <span className="slider-val">{Math.round(brushFlow * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={brushFlow}
                  onChange={(e) => onBrushFlowChange?.(Number(e.target.value))}
                  style={{ width: "100%", accentColor: "var(--accent)" }}
                />
              </div>
              <div className="slider-row" style={{ marginBottom: 5 }}>
                <div className="slider-header" style={{ fontSize: 11 }}>
                  <span>Density (Max Cap)</span>
                  <span className="slider-val">{Math.round(brushDensity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={brushDensity}
                  onChange={(e) => onBrushDensityChange?.(Number(e.target.value))}
                  style={{ width: "100%", accentColor: "var(--accent)" }}
                />
              </div>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontSize: 11,
                  color: brushAutoMask ? "#38bdf8" : "var(--text-2)",
                  cursor: "pointer",
                  marginTop: 2,
                }}
                title="Edge-Aware Auto-Mask: keeps brush strokes from bleeding across object edges. Shift+Click draws straight lines."
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <input
                    type="checkbox"
                    checked={brushAutoMask}
                    onChange={(e) => onBrushAutoMaskChange?.(e.target.checked)}
                  />
                  Auto-Mask (Edge-Aware)
                </span>
                <span style={{ fontSize: 9, opacity: 0.75 }}>Shift+Click Line</span>
              </label>
              {brushAutoMask && (
                <div className="slider-row" style={{ marginTop: 6 }}>
                  <div className="slider-header" style={{ fontSize: 10.5 }}>
                    <span style={{ color: "#38bdf8" }}>Edge Sensitivity</span>
                    <span className="slider-val">{Math.round(brushAutoMaskSensitivity)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={Math.round(brushAutoMaskSensitivity)}
                    onChange={(e) => onBrushAutoMaskSensitivityChange?.(Number(e.target.value))}
                    onDoubleClick={() => onBrushAutoMaskSensitivityChange?.(55)}
                    title="Higher = tighter edge cutoff & stronger border barrier (double-click to reset to 55)"
                  />
                </div>
              )}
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

          {activeMask.type.startsWith("ai_") && activeMask.type !== "ai_depth" && (
            <div className="slider-row" style={{ marginBottom: 8 }}>
              <div className="slider-header" style={{ fontSize: 11 }}>
                <span
                  style={{ cursor: "pointer" }}
                  title="Double-click to reset Shift Edge (contract < 0, expand > 0)"
                  onDoubleClick={() => onUpdateMask({ ...activeMask, edgeShift: 0 }, true)}
                >
                  Refine Edge
                </span>
                <span className="slider-val">
                  {(activeMask.edgeShift ?? 0) > 0 ? "+" : ""}
                  {Math.round((activeMask.edgeShift ?? 0) * 50)}
                </span>
              </div>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.02}
                value={activeMask.edgeShift ?? 0}
                onChange={(e) => onUpdateMask({ ...activeMask, edgeShift: Number(e.target.value) }, false)}
                onPointerUp={() => onUpdateMask(activeMask, true)}
                onDoubleClick={() => onUpdateMask({ ...activeMask, edgeShift: 0 }, true)}
                style={{ width: "100%", accentColor: "var(--accent)" }}
              />
            </div>
          )}

          {/* Phase 71: Object Select Box Hint */}
          {activeMask.type === "ai_object" && (
            <div
              style={{
                marginBottom: 8,
                padding: "6px 8px",
                borderRadius: 6,
                background: "rgba(56,189,248,0.1)",
                border: "1px solid rgba(56,189,248,0.35)",
                fontSize: 10.5,
                color: "#bae6fd",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 6,
              }}
            >
              <span>
                {activeMask.objectBox && activeMask.objectBox.w > 0.01
                  ? "Object selected! Drag a new box or refine with Brush."
                  : "Drag a box around any object on the photo."}
              </span>
              {brushMode !== "off" && (
                <button
                  type="button"
                  className="btn"
                  style={{ padding: "2px 6px", fontSize: 9.5, flexShrink: 0 }}
                  onClick={() => onBrushModeChange("off")}
                >
                  Box Tool
                </button>
              )}
            </div>
          )}

          {/* Phase 71: Dedicated AI Depth Range Controls */}
          {activeMask.type === "ai_depth" ? (
            (() => {
              const rm = { ...defaultMaskRange(), ...(activeMask.rangeMask ?? {}) };
              return (
                <div
                  style={{
                    marginBottom: 8,
                    padding: "6px 7px",
                    borderRadius: 6,
                    background: "rgba(251,191,36,0.06)",
                    border: "1px solid rgba(251,191,36,0.35)",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 11, fontWeight: 600, marginBottom: 6 }}>
                    <span>Depth Range</span>
                    <div style={{ display: "inline-flex", gap: 3 }}>
                      <button type="button" className="btn" style={{ padding: "1px 5px", fontSize: 9 }} onClick={() => patchRange({ lumaMin: 0.55, lumaMax: 1.0, lumaSmooth: 0.14 }, true)}>
                        Near
                      </button>
                      <button type="button" className="btn" style={{ padding: "1px 5px", fontSize: 9 }} onClick={() => patchRange({ lumaMin: 0.25, lumaMax: 0.65, lumaSmooth: 0.15 }, true)}>
                        Mid
                      </button>
                      <button type="button" className="btn" style={{ padding: "1px 5px", fontSize: 9 }} onClick={() => patchRange({ lumaMin: 0.0, lumaMax: 0.42, lumaSmooth: 0.14 }, true)}>
                        Far
                      </button>
                    </div>
                  </div>
                  <MaskSlider
                    label="Depth Min (Far)"
                    value={Math.round(rm.lumaMin * 100)}
                    min={0}
                    max={100}
                    onChange={(v) => patchRange({ lumaMin: Math.min(v / 100, rm.lumaMax) }, false)}
                    onCommit={() => onUpdateMask(activeMask, true)}
                    onReset={() => patchRange({ lumaMin: 0.5 }, true)}
                  />
                  <MaskSlider
                    label="Depth Max (Near)"
                    value={Math.round(rm.lumaMax * 100)}
                    min={0}
                    max={100}
                    onChange={(v) => patchRange({ lumaMax: Math.max(v / 100, rm.lumaMin) }, false)}
                    onCommit={() => onUpdateMask(activeMask, true)}
                    onReset={() => patchRange({ lumaMax: 1.0 }, true)}
                  />
                  <MaskSlider
                    label="Smoothness"
                    value={Math.round(rm.lumaSmooth * 100)}
                    min={2}
                    max={50}
                    onChange={(v) => patchRange({ lumaSmooth: v / 100 }, false)}
                    onCommit={() => onUpdateMask(activeMask, true)}
                    onReset={() => patchRange({ lumaSmooth: 0.15 }, true)}
                  />
                </div>
              );
            })()
          ) : (
            /* Collapsible Intersect Range Mask (Luminance / Color) */
            (() => {
              const rm = { ...defaultMaskRange(), ...(activeMask.rangeMask ?? {}) };
              const isExpanded = rangeOpen || rm.mode !== "off";
              return (
                <div
                  style={{
                    marginBottom: 8,
                    padding: "6px 7px",
                    borderRadius: 6,
                    background: "rgba(255,255,255,0.03)",
                    border: `1px solid ${rm.mode !== "off" ? "rgba(56,189,248,0.45)" : "var(--border)"}`,
                  }}
                >
                <div
                  style={{ display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer", fontSize: 11, fontWeight: 600 }}
                  onClick={() => setRangeOpen((v) => !v)}
                >
                  <span>Range Mask {rm.mode !== "off" ? `(${rm.mode})` : ""}</span>
                  <div style={{ display: "inline-flex", gap: 3 }} onClick={(e) => e.stopPropagation()}>
                    {(["off", "luminance", "color"] as const).map((md) => (
                      <button
                        key={md}
                        type="button"
                        className={`btn ${rm.mode === md ? "btn-primary" : ""}`}
                        style={{ padding: "1px 5px", fontSize: 9 }}
                        onClick={() => {
                          patchRange({ mode: md }, true);
                          if (md !== "off") {
                            setRangeOpen(true);
                            onToggleOverlay(true);
                          } else {
                            onToggleColorPicking?.(false);
                          }
                        }}
                      >
                        {md === "off" ? "Off" : md === "luminance" ? "Luma" : "Color"}
                      </button>
                    ))}
                  </div>
                </div>

                {isExpanded && rm.mode === "luminance" && (
                  <div style={{ marginTop: 6 }}>
                    <MaskSlider
                      label="Luma Min"
                      value={Math.round(rm.lumaMin * 100)}
                      min={0}
                      max={100}
                      onChange={(v) => patchRange({ lumaMin: Math.min(v / 100, rm.lumaMax) }, false)}
                      onCommit={() => onUpdateMask(activeMask, true)}
                      onReset={() => patchRange({ lumaMin: 0 }, true)}
                    />
                    <MaskSlider
                      label="Luma Max"
                      value={Math.round(rm.lumaMax * 100)}
                      min={0}
                      max={100}
                      onChange={(v) => patchRange({ lumaMax: Math.max(v / 100, rm.lumaMin) }, false)}
                      onCommit={() => onUpdateMask(activeMask, true)}
                      onReset={() => patchRange({ lumaMax: 1 }, true)}
                    />
                    <MaskSlider
                      label="Smoothness"
                      value={Math.round(rm.lumaSmooth * 100)}
                      min={1}
                      max={50}
                      onChange={(v) => patchRange({ lumaSmooth: v / 100 }, false)}
                      onCommit={() => onUpdateMask(activeMask, true)}
                      onReset={() => patchRange({ lumaSmooth: 0.15 }, true)}
                    />
                  </div>
                )}

                {isExpanded && rm.mode === "color" && (
                  <div style={{ marginTop: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          fontSize: 10,
                          color: "var(--text-2)",
                        }}
                      >
                        <span
                          style={{
                            width: 16,
                            height: 16,
                            borderRadius: 4,
                            border: "1px solid rgba(255,255,255,0.3)",
                            background: `hsl(${Math.round(rm.colorHue)}, ${Math.round(rm.colorSat * 100)}%, 50%)`,
                          }}
                        />
                        Hue {Math.round(rm.colorHue)}°
                      </span>
                      <button
                        type="button"
                        className={`btn ${colorPicking ? "btn-primary" : ""}`}
                        style={{ padding: "2px 7px", fontSize: 10 }}
                        onClick={() => onToggleColorPicking?.(!colorPicking)}
                        title="Click on photo to sample target color"
                      >
                        <Pipette size={11} /> {colorPicking ? "Click Photo..." : "Pick Color"}
                      </button>
                    </div>
                    <MaskSlider
                      label="Target Hue (°)"
                      value={Math.round(rm.colorHue)}
                      min={0}
                      max={360}
                      onChange={(v) => patchRange({ colorHue: v }, false)}
                      onCommit={() => onUpdateMask(activeMask, true)}
                      onReset={() => patchRange({ colorHue: 30 }, true)}
                    />
                    <MaskSlider
                      label="Tolerance"
                      value={Math.round(rm.colorTolerance * 100)}
                      min={5}
                      max={100}
                      onChange={(v) => patchRange({ colorTolerance: v / 100 }, false)}
                      onCommit={() => onUpdateMask(activeMask, true)}
                      onReset={() => patchRange({ colorTolerance: 0.35 }, true)}
                    />
                  </div>
                )}
              </div>
            );
          })())}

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
            label="Whites"
            value={activeMask.adjustments.whites ?? 0}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("whites", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("whites", 0, true)}
          />
          <MaskSlider
            label="Blacks"
            value={activeMask.adjustments.blacks ?? 0}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("blacks", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("blacks", 0, true)}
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
            label="Dehaze"
            value={activeMask.adjustments.dehaze}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("dehaze", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("dehaze", 0, true)}
          />
          <MaskSlider
            label="Clarity"
            value={activeMask.adjustments.clarity ?? 0}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("clarity", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("clarity", 0, true)}
          />
          <MaskSlider
            label="Texture"
            value={activeMask.adjustments.texture ?? 0}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("texture", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("texture", 0, true)}
          />
          <MaskSlider
            label="Sharpness"
            value={activeMask.adjustments.sharpness ?? 0}
            min={-100}
            max={100}
            onChange={(v) => patchAdj("sharpness", v, false)}
            onCommit={() => onUpdateMask(activeMask, true)}
            onReset={() => patchAdj("sharpness", 0, true)}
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
