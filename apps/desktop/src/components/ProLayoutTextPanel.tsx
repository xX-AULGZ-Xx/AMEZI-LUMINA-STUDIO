/**
 * Phase 142: Pro Typography Studio — 16+ Visual Text Styles Gallery & Full Pro Text Properties Panel.
 */

import React, { useEffect, useMemo, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Save,
  Search,
  Trash2,
} from "lucide-react";
import { ProColorSwatch } from "./ProColorPicker";
import type {
  ProLayoutExifElement,
  ProLayoutOutlineStyle,
  ProLayoutTextCase,
  ProLayoutTextElement,
  ProLayoutTextStyleCategory,
  ProLayoutVerticalAlign,
  SystemFontInfo,
} from "../types/proLayoutTypes";
import {
  PRO_LAYOUT_TEXT_STYLES,
  deleteUserTextStyle,
  extractStylePatchFromElement,
  loadTextStyleOverrides,
  loadUserTextStyles,
  resetTextStyleOverride,
  saveTextStyleOverride,
  saveUserTextStyle,
  updateUserTextStyle,
  type ProLayoutTextStylePreset,
} from "../utils/proLayoutTextStyles";

const STYLE_CATS: { id: "all" | ProLayoutTextStyleCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "3d", label: "3D" },
  { id: "thai", label: "ไทย" },
  { id: "editorial", label: "Editorial" },
  { id: "luxury", label: "Luxury" },
  { id: "neon", label: "Neon" },
  { id: "retro", label: "Retro" },
  { id: "badge", label: "Badge" },
  { id: "wedding", label: "Wedding" },
];

const FONT_CATS: { id: "all" | SystemFontInfo["category"]; label: string }[] = [
  { id: "all", label: "All" },
  { id: "thai", label: "ไทย" },
  { id: "serif", label: "Serif" },
  { id: "sans", label: "Sans" },
  { id: "script", label: "Script" },
  { id: "mono", label: "Mono" },
];

export const TextStyleGallery: React.FC<{
  onApplyStyle: (preset: ProLayoutTextStylePreset) => void;
  selectedTextEl?: ProLayoutTextElement | ProLayoutExifElement | null;
  compact?: boolean;
}> = ({ onApplyStyle, selectedTextEl = null, compact = false }) => {
  const [cat, setCat] = useState<"all" | ProLayoutTextStyleCategory>("all");
  const [userStyles, setUserStyles] = useState<ProLayoutTextStylePreset[]>(() => loadUserTextStyles());
  const [overrides, setOverrides] = useState<Record<string, Partial<ProLayoutTextElement>>>(() => loadTextStyleOverrides());
  const [newStyleName, setNewStyleName] = useState("");
  const [styleCtx, setStyleCtx] = useState<{
    x: number;
    y: number;
    preset: ProLayoutTextStylePreset;
    isUser: boolean;
  } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!styleCtx) return;
    const close = () => setStyleCtx(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [styleCtx]);

  const flashToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 2000);
  };

  const resolvedStyles = useMemo(
    () =>
      PRO_LAYOUT_TEXT_STYLES.map((st) => {
        const ov = overrides[st.id];
        if (!ov) return st;
        return {
          ...st,
          preferredFontName: ov.fontDisplayName ?? st.preferredFontName,
          patch: { ...st.patch, ...ov },
        };
      }),
    [overrides]
  );

  const list = useMemo(
    () => (cat === "all" ? resolvedStyles : resolvedStyles.filter((s) => s.category === cat)),
    [cat, resolvedStyles]
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>
          Text Styles ({PRO_LAYOUT_TEXT_STYLES.length})
        </span>
        <span style={{ fontSize: 9, color: toastMsg ? "#34d399" : "#38bdf8" }}>
          {toastMsg || (selectedTextEl ? "Right-click to Update" : "Click to Add Text")}
        </span>
      </div>

      {/* Save Current Text/EXIF Style */}
      {selectedTextEl && (
        <div style={{ display: "flex", gap: 4 }}>
          <input
            type="text"
            value={newStyleName}
            onChange={(e) => setNewStyleName(e.target.value)}
            placeholder="Save current style as..."
            style={{
              flex: 1,
              minWidth: 0,
              background: "#0b0e14",
              color: "#e2e8f0",
              border: "1px solid rgba(255,255,255,0.12)",
              borderRadius: 5,
              padding: "4px 7px",
              fontSize: 10.5,
            }}
          />
          <button
            type="button"
            onClick={() => {
              const name = newStyleName.trim() || selectedTextEl.name || "My Style";
              if (selectedTextEl.type === "text") {
                setUserStyles(saveUserTextStyle(name, selectedTextEl));
              } else {
                const pseudo = {
                  ...selectedTextEl,
                  type: "text" as const,
                  text: name,
                  fontFamily: selectedTextEl.fontFamily ?? "mono",
                  fontWeight: selectedTextEl.fontWeight ?? "normal",
                  letterSpacing: selectedTextEl.letterSpacing ?? 1,
                  ...extractStylePatchFromElement(selectedTextEl),
                };
                setUserStyles(saveUserTextStyle(name, pseudo));
              }
              setNewStyleName("");
              flashToast(`Saved "${name}"`);
            }}
            style={{
              padding: "4px 8px",
              borderRadius: 5,
              border: "1px solid rgba(56,189,248,0.45)",
              background: "rgba(56,189,248,0.16)",
              color: "#bae6fd",
              fontSize: 10,
              fontWeight: 600,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 3,
              flexShrink: 0,
            }}
          >
            <Save size={11} /> Save
          </button>
        </div>
      )}

      {/* User Saved Text Styles */}
      {userStyles.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={{ fontSize: 9.5, fontWeight: 700, color: "#34d399", textTransform: "uppercase" }}>
            My Saved Styles ({userStyles.length})
          </span>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
            {userStyles.map((us) => (
              <div
                key={us.id}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setStyleCtx({ x: e.clientX, y: e.clientY, preset: us, isUser: true });
                }}
                style={{
                  position: "relative",
                  borderRadius: 6,
                  border: "1px solid rgba(52,211,153,0.3)",
                  background: "rgba(52,211,153,0.06)",
                  display: "flex",
                  alignItems: "center",
                }}
              >
                <button
                  type="button"
                  onClick={() => onApplyStyle(us)}
                  title="Left-click to apply · Right-click to update with current settings"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    padding: "5px 6px",
                    background: "transparent",
                    border: "none",
                    color: "#e2e8f0",
                    fontSize: 10.5,
                    fontWeight: 600,
                    cursor: "pointer",
                    textAlign: "left",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {us.label}
                </button>
                <button
                  type="button"
                  onClick={() => setUserStyles(deleteUserTextStyle(us.id))}
                  title="Delete saved style"
                  style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", padding: "4px 5px" }}
                >
                  <Trash2 size={10} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
        {STYLE_CATS.map((c) => {
          const on = cat === c.id;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setCat(c.id)}
              style={{
                padding: "2px 6px",
                borderRadius: 999,
                fontSize: 9.5,
                fontWeight: on ? 700 : 500,
                border: on ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                background: on ? "rgba(56,189,248,0.16)" : "transparent",
                color: on ? "#bae6fd" : "#94a3b8",
                cursor: "pointer",
              }}
            >
              {c.label}
            </button>
          );
        })}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: 5,
          maxHeight: compact ? 156 : 460,
          overflowY: "auto",
          paddingRight: 2,
        }}
      >
        {list.map((st) => {
          const p = st.patch;
          const grad = p.textGradient?.split(",").map((s) => s.trim());
          const hasGrad = Boolean(grad && grad.length >= 2);
          const previewShadow = p.glowColor
            ? `0 0 8px ${p.glowColor}, 0 0 14px ${p.glowColor}`
            : p.extrudeDepth
              ? `2px 2px 0 ${p.extrudeColor || "#e11d48"}, 4px 4px 0 ${p.extrudeColor || "#e11d48"}`
              : p.shadow
                ? `1px 2px 4px ${p.shadowColor || "rgba(0,0,0,0.8)"}`
                : undefined;
          const isCustomized = Boolean(overrides[st.id]);
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => onApplyStyle(st)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setStyleCtx({ x: e.clientX, y: e.clientY, preset: st, isUser: false });
              }}
              title={`Click to apply "${st.label}" · Right-click to save current adjustments`}
              style={{
                position: "relative",
                padding: "7px 6px",
                borderRadius: 7,
                border: isCustomized ? "1px solid rgba(52,211,153,0.5)" : "1px solid rgba(255,255,255,0.09)",
                background: "#0c0f16",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 3,
                minHeight: 48,
                overflow: "hidden",
              }}
            >
              {isCustomized && (
                <span
                  title="Customized preset"
                  style={{
                    position: "absolute",
                    top: 4,
                    right: 4,
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: "#34d399",
                  }}
                />
              )}
              <span
                style={{
                  fontFamily:
                    p.fontFamily === "serif"
                      ? "Georgia, serif"
                      : p.fontFamily === "mono"
                        ? "Consolas, monospace"
                        : "Segoe UI, sans-serif",
                  fontSize: 12.5,
                  fontWeight: p.fontWeight === "bold" ? 800 : 500,
                  fontStyle: p.fontStyle === "italic" ? "italic" : "normal",
                  letterSpacing: p.letterSpacing ? `${Math.min(0.18, p.letterSpacing * 0.025)}em` : undefined,
                  color: hasGrad ? "transparent" : p.color || "#ffffff",
                  backgroundImage: hasGrad ? `linear-gradient(${p.textGradientAngle ?? 135}deg, ${grad![0]}, ${grad![1]})` : undefined,
                  WebkitBackgroundClip: hasGrad ? "text" : undefined,
                  backgroundClip: hasGrad ? "text" : undefined,
                  backgroundColor: !hasGrad && p.bgColor ? p.bgColor : undefined,
                  padding: p.bgColor ? "2px 7px" : undefined,
                  borderRadius: p.bgColor ? (p.bgRadius && p.bgRadius > 30 ? 999 : 4) : undefined,
                  textShadow: hasGrad ? undefined : previewShadow,
                  WebkitTextStroke: p.strokeWidth ? `0.6px ${p.strokeColor || "#000"}` : undefined,
                  whiteSpace: "nowrap",
                  maxWidth: "100%",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {st.sampleText}
              </span>
              <span style={{ fontSize: 8.5, color: "#64748b" }}>{st.label}</span>
            </button>
          );
        })}
      </div>

      {/* Right-Click Context Menu on any Text Style Card (Lightroom/Photoshop Style Update!) */}
      {styleCtx && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          style={{
            position: "fixed",
            left: Math.min(styleCtx.x, window.innerWidth - 235),
            top: Math.min(styleCtx.y, window.innerHeight - 150),
            width: 225,
            background: "#161a23",
            border: "1px solid rgba(255,255,255,0.16)",
            borderRadius: 8,
            padding: 4,
            boxShadow: "0 12px 32px rgba(0,0,0,0.7)",
            zIndex: 9999,
            display: "flex",
            flexDirection: "column",
            gap: 2,
          }}
        >
          <button
            type="button"
            disabled={!selectedTextEl}
            onClick={() => {
              if (!selectedTextEl) return;
              if (styleCtx.isUser) {
                setUserStyles(updateUserTextStyle(styleCtx.preset.id, selectedTextEl));
              } else {
                setOverrides(saveTextStyleOverride(styleCtx.preset.id, selectedTextEl));
              }
              flashToast(`Updated "${styleCtx.preset.label}"`);
              setStyleCtx(null);
            }}
            style={{
              width: "100%",
              textAlign: "left",
              padding: "6px 9px",
              border: "none",
              borderRadius: 5,
              background: "transparent",
              color: selectedTextEl ? "#38bdf8" : "#475569",
              fontSize: 11,
              fontWeight: 600,
              cursor: selectedTextEl ? "pointer" : "default",
              display: "flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Save size={12} /> บันทึกค่าปัจจุบันทับ "{styleCtx.preset.label}"
          </button>

          {!styleCtx.isUser && overrides[styleCtx.preset.id] && (
            <button
              type="button"
              onClick={() => {
                setOverrides(resetTextStyleOverride(styleCtx.preset.id));
                flashToast(`Reset "${styleCtx.preset.label}"`);
                setStyleCtx(null);
              }}
              style={{
                width: "100%",
                textAlign: "left",
                padding: "6px 9px",
                border: "none",
                borderRadius: 5,
                background: "transparent",
                color: "#fbbf24",
                fontSize: 11,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <RotateCcw size={12} /> รีเซ็ตกลับเป็นค่าเริ่มต้น
            </button>
          )}

          {styleCtx.isUser && (
            <button
              type="button"
              onClick={() => {
                setUserStyles(deleteUserTextStyle(styleCtx.preset.id));
                flashToast(`Deleted "${styleCtx.preset.label}"`);
                setStyleCtx(null);
              }}
              style={{
                width: "100%",
                textAlign: "left",
                padding: "6px 9px",
                border: "none",
                borderRadius: 5,
                background: "transparent",
                color: "#fca5a5",
                fontSize: 11,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: 6,
              }}
            >
              <Trash2 size={12} /> ลบสไตล์นี้
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export interface ProLayoutTextPropertiesProps {
  el: ProLayoutTextElement;
  systemFonts: SystemFontInfo[];
  onEnsureFontLoaded: (font: SystemFontInfo) => void;
  onUpdate: (patch: Partial<ProLayoutTextElement>, pushUndo?: boolean) => void;
  onApplyStyle: (preset: ProLayoutTextStylePreset) => void;
}

const BUILTIN_WIN_FONTS: SystemFontInfo[] = [
  { id: "os_leelawadee", family: "Leelawadee UI", style: "Regular", displayName: "Leelawadee UI", category: "thai", hasThai: true, isBold: false, isItalic: false, ext: "ttf" },
  { id: "os_tahoma", family: "Tahoma", style: "Regular", displayName: "Tahoma", category: "thai", hasThai: true, isBold: false, isItalic: false, ext: "ttf" },
  { id: "os_angsana", family: "Angsana New", style: "Regular", displayName: "Angsana New", category: "thai", hasThai: true, isBold: false, isItalic: false, ext: "ttf" },
  { id: "os_cordia", family: "Cordia New", style: "Regular", displayName: "Cordia New", category: "thai", hasThai: true, isBold: false, isItalic: false, ext: "ttf" },
  { id: "os_georgia", family: "Georgia", style: "Regular", displayName: "Georgia", category: "serif", hasThai: false, isBold: false, isItalic: false, ext: "ttf" },
  { id: "os_times", family: "Times New Roman", style: "Regular", displayName: "Times New Roman", category: "serif", hasThai: false, isBold: false, isItalic: false, ext: "ttf" },
  { id: "os_cambria", family: "Cambria", style: "Regular", displayName: "Cambria", category: "serif", hasThai: false, isBold: false, isItalic: false, ext: "ttf" },
  { id: "os_segoe", family: "Segoe UI", style: "Regular", displayName: "Segoe UI", category: "sans", hasThai: true, isBold: false, isItalic: false, ext: "ttf" },
  { id: "os_impact", family: "Impact", style: "Regular", displayName: "Impact", category: "sans", hasThai: false, isBold: true, isItalic: false, ext: "ttf" },
  { id: "os_script", family: "Segoe Script", style: "Regular", displayName: "Segoe Script", category: "script", hasThai: false, isBold: false, isItalic: false, ext: "ttf" },
  { id: "os_consolas", family: "Consolas", style: "Regular", displayName: "Consolas", category: "mono", hasThai: false, isBold: false, isItalic: false, ext: "ttf" },
  { id: "os_courier", family: "Courier New", style: "Regular", displayName: "Courier New", category: "mono", hasThai: false, isBold: false, isItalic: false, ext: "ttf" },
];

export const SystemFontPicker: React.FC<{
  fontFamily: "sans" | "serif" | "mono";
  fontId?: string;
  fontDisplayName?: string;
  systemFonts: SystemFontInfo[];
  onEnsureFontLoaded: (font: SystemFontInfo) => void;
  onChange: (patch: { fontFamily?: "sans" | "serif" | "mono"; fontId?: string; fontDisplayName?: string }) => void;
}> = ({ fontFamily, fontId, fontDisplayName, systemFonts, onEnsureFontLoaded, onChange }) => {
  const [fontCat, setFontCat] = useState<"all" | SystemFontInfo["category"]>("all");
  const [fontQuery, setFontQuery] = useState("");

  const mergedFonts = useMemo(() => {
    if (systemFonts.length > 0) return systemFonts;
    return BUILTIN_WIN_FONTS;
  }, [systemFonts]);

  const filteredFonts = useMemo(() => {
    const q = fontQuery.trim().toLowerCase();
    return mergedFonts
      .filter((f) => {
        if (fontCat !== "all") {
          if (fontCat === "thai" && !f.hasThai) return false;
          if (fontCat !== "thai" && f.category !== fontCat) return false;
        }
        if (q && !f.displayName.toLowerCase().includes(q) && !f.family.toLowerCase().includes(q)) return false;
        return true;
      })
      .slice(0, 90);
  }, [mergedFonts, fontCat, fontQuery]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 5, padding: 8, borderRadius: 7, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
        <span style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>
          Font ({mergedFonts.length})
        </span>
        <span style={{ fontSize: 9.5, color: "#38bdf8", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 145 }}>
          {fontDisplayName || (fontFamily === "serif" ? "Serif" : fontFamily === "mono" ? "Mono" : "Sans")}
        </span>
      </div>

      {/* Quick Base Family Switcher (Always Instant!) */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 3 }}>
        {(
          [
            { id: "sans", label: "Sans", fam: "Segoe UI, sans-serif" },
            { id: "serif", label: "Serif", fam: "Georgia, serif" },
            { id: "mono", label: "Mono", fam: "Consolas, monospace" },
          ] as const
        ).map((bf) => {
          const active = !fontId && fontFamily === bf.id;
          return (
            <button
              key={bf.id}
              type="button"
              onClick={() => onChange({ fontFamily: bf.id, fontId: undefined, fontDisplayName: undefined })}
              style={{
                padding: "3px 0",
                borderRadius: 4,
                fontSize: 10,
                fontFamily: bf.fam,
                fontWeight: active ? 700 : 500,
                border: active ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                background: active ? "rgba(56,189,248,0.18)" : "transparent",
                color: active ? "#ffffff" : "#cbd5e1",
                cursor: "pointer",
              }}
            >
              {bf.label}
            </button>
          );
        })}
      </div>

      <div style={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
        {FONT_CATS.map((fc) => (
          <button
            key={fc.id}
            type="button"
            onClick={() => setFontCat(fc.id)}
            style={{
              padding: "2px 6px",
              borderRadius: 4,
              fontSize: 9.5,
              fontWeight: fontCat === fc.id ? 700 : 500,
              border: fontCat === fc.id ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
              background: fontCat === fc.id ? "rgba(56,189,248,0.18)" : "transparent",
              color: fontCat === fc.id ? "#bae6fd" : "#94a3b8",
              cursor: "pointer",
            }}
          >
            {fc.label}
          </button>
        ))}
      </div>

      <div style={{ position: "relative" }}>
        <Search size={11} style={{ position: "absolute", left: 7, top: 7, color: "#64748b" }} />
        <input
          type="text"
          value={fontQuery}
          onChange={(e) => setFontQuery(e.target.value)}
          placeholder="Search Thai / Windows font..."
          style={{
            width: "100%",
            background: "#0b0e14",
            color: "#e2e8f0",
            border: "1px solid rgba(255,255,255,0.12)",
            borderRadius: 5,
            padding: "4px 7px 4px 24px",
            fontSize: 10.5,
          }}
        />
      </div>

      <div style={{ maxHeight: 116, overflowY: "auto", display: "flex", flexDirection: "column", gap: 2 }}>
        {filteredFonts.map((f) => {
          const active = fontId === f.id || (!fontId && fontDisplayName === f.displayName);
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                if (!f.id.startsWith("os_")) onEnsureFontLoaded(f);
                onChange({
                  fontId: f.id,
                  fontDisplayName: f.family,
                  fontFamily: f.category === "serif" ? "serif" : f.category === "mono" ? "mono" : "sans",
                });
              }}
              style={{
                textAlign: "left",
                padding: "4px 6px",
                borderRadius: 4,
                border: active ? "1px solid rgba(56,189,248,0.65)" : "1px solid transparent",
                background: active ? "rgba(56,189,248,0.2)" : "transparent",
                color: active ? "#ffffff" : "#cbd5e1",
                fontSize: 11,
                fontFamily: `"${f.family}", ${f.category === "serif" ? "Georgia, serif" : f.category === "mono" ? "Consolas, monospace" : "Segoe UI, sans-serif"}`,
                cursor: "pointer",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.displayName}</span>
              {f.hasThai && <span style={{ fontSize: 9, color: "#34d399", marginLeft: 4, fontFamily: "Segoe UI, sans-serif" }}>ไทย</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export interface StyleEffectsPatch {
  color?: string;
  textGradient?: string;
  textGradientAngle?: number;
  strokeWidth?: number;
  strokeColor?: string;
  strokeStyle?: ProLayoutOutlineStyle;
  outerStrokeWidth?: number;
  outerStrokeColor?: string;
  glowColor?: string;
  glowBlur?: number;
  extrudeDepth?: number;
  extrudeColor?: string;
  extrudeAngle?: number;
  extrudeEndColor?: string;
  backingExtrudeDepth?: number;
  backingExtrudeColor?: string;
  dieCutWidth?: number;
  dieCutColor?: string;
  innerBevel?: number;
  slantDeg?: number;
  bgColor?: string;
  bgOpacity?: number;
  bgRadius?: number;
  bgPadding?: number;
  shadow?: boolean;
  shadowColor?: string;
  shadowBlur?: number;
}

export const TextStyleEffectsEditor: React.FC<{
  el: StyleEffectsPatch & { color: string };
  onUpdate: (patch: StyleEffectsPatch, pushUndo?: boolean) => void;
}> = ({ el, onUpdate }) => {
  const hasGradient = Boolean(el.textGradient && el.textGradient.includes(","));
  const gradParts = (el.textGradient || `${el.color},#f59e0b`).split(",").map((s) => s.trim());
  const hasBg = Boolean(el.bgColor && el.bgColor !== "transparent");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {/* Solid Color / Gradient Fill */}
      <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: 8, borderRadius: 7, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>Text Fill</span>
          <div style={{ display: "flex", gap: 4 }}>
            <button
              type="button"
              onClick={() => onUpdate({ textGradient: undefined }, true)}
              style={{
                padding: "2px 7px",
                borderRadius: 4,
                fontSize: 9.5,
                border: !hasGradient ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                background: !hasGradient ? "rgba(56,189,248,0.16)" : "transparent",
                color: "#e2e8f0",
                cursor: "pointer",
              }}
            >
              Solid
            </button>
            <button
              type="button"
              onClick={() => onUpdate({ textGradient: el.textGradient || `${el.color},#f59e0b`, textGradientAngle: el.textGradientAngle ?? 135 }, true)}
              style={{
                padding: "2px 7px",
                borderRadius: 4,
                fontSize: 9.5,
                border: hasGradient ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                background: hasGradient ? "rgba(56,189,248,0.16)" : "transparent",
                color: "#e2e8f0",
                cursor: "pointer",
              }}
            >
              Gradient
            </button>
          </div>
        </div>

        {!hasGradient ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontSize: 10.5, color: "#cbd5e1" }}>Color</span>
            <ProColorSwatch title="Text Color" value={el.color} fallback="#ffffff" size={24} onChange={(hex) => onUpdate({ color: hex }, true)} />
          </div>
        ) : (
          <>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <div style={{ fontSize: 10, color: "#cbd5e1", display: "flex", alignItems: "center", gap: 5 }}>
                Start <ProColorSwatch title="Gradient Start" value={gradParts[0]} fallback="#fde047" onChange={(hex) => onUpdate({ textGradient: `${hex},${gradParts[1] || "#f59e0b"}` }, true)} />
              </div>
              <div style={{ fontSize: 10, color: "#cbd5e1", display: "flex", alignItems: "center", gap: 5 }}>
                End <ProColorSwatch title="Gradient End" value={gradParts[1]} fallback="#f59e0b" onChange={(hex) => onUpdate({ textGradient: `${gradParts[0] || "#fde047"},${hex}` }, true)} />
              </div>
            </div>
            <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
              <span>Gradient Angle ({Math.round(el.textGradientAngle ?? 135)}°)</span>
              <input type="range" min={0} max={360} step={5} value={el.textGradientAngle ?? 135} onChange={(e) => onUpdate({ textGradientAngle: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
            </label>
          </>
        )}
      </div>

      {/* Pro Text Effects: Outline 1, Double Outline, Neon Glow, 3D Extrude, Badge Box */}
      <div style={{ display: "flex", flexDirection: "column", gap: 7, padding: 8, borderRadius: 7, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>Fine-Tune Style Effects</span>
          <button
            type="button"
            onClick={() =>
              onUpdate(
                {
                  textGradient: undefined,
                  strokeWidth: 0,
                  outerStrokeWidth: 0,
                  glowColor: undefined,
                  glowBlur: 0,
                  extrudeDepth: 0,
                  extrudeEndColor: undefined,
                  backingExtrudeDepth: 0,
                  dieCutWidth: 0,
                  innerBevel: 0,
                  slantDeg: 0,
                  bgColor: undefined,
                  shadow: false,
                },
                true
              )
            }
            style={{ fontSize: 9.5, color: "#94a3b8", background: "transparent", border: "none", cursor: "pointer" }}
          >
            Clear FX
          </button>
        </div>

        {/* Outline Style Selector: Round (Smooth Photoshop) | Sharp | Soft */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
          <span style={{ fontSize: 10, color: "#94a3b8" }}>Outline Style</span>
          <div style={{ display: "flex", gap: 3 }}>
            {(
              [
                { id: "round", label: "Round" },
                { id: "sharp", label: "Sharp" },
                { id: "soft", label: "Soft" },
              ] as const
            ).map((st) => {
              const on = (el.strokeStyle ?? "round") === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => onUpdate({ strokeStyle: st.id }, true)}
                  style={{
                    padding: "2px 7px",
                    borderRadius: 4,
                    fontSize: 9.5,
                    fontWeight: on ? 700 : 500,
                    border: on ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                    background: on ? "rgba(56,189,248,0.18)" : "transparent",
                    color: on ? "#bae6fd" : "#94a3b8",
                    cursor: "pointer",
                  }}
                >
                  {st.label}
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 6, alignItems: "end" }}>
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
            <span>Outline 1 ({el.strokeWidth ?? 0})</span>
            <input type="range" min={0} max={12} step={0.5} value={el.strokeWidth ?? 0} onChange={(e) => onUpdate({ strokeWidth: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
          </label>
          <ProColorSwatch title="Outline 1 Color" value={el.strokeColor} fallback="#000000" onChange={(hex) => onUpdate({ strokeColor: hex }, true)} />
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 6, alignItems: "end" }}>
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
            <span>Double Outline ({el.outerStrokeWidth ?? 0})</span>
            <input type="range" min={0} max={16} step={0.5} value={el.outerStrokeWidth ?? 0} onChange={(e) => onUpdate({ outerStrokeWidth: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
          </label>
          <ProColorSwatch title="Double Outline Color" value={el.outerStrokeColor} fallback="#ffffff" onChange={(hex) => onUpdate({ outerStrokeColor: hex }, true)} />
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 6, alignItems: "end" }}>
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
            <span>Neon Glow ({el.glowBlur ?? 0})</span>
            <input
              type="range"
              min={0}
              max={32}
              step={1}
              value={el.glowBlur ?? 0}
              onChange={(e) => {
                const v = Number(e.target.value);
                onUpdate({ glowBlur: v, glowColor: v > 0 ? el.glowColor || "#ec4899" : undefined }, false);
              }}
              style={{ width: "100%", minWidth: 0 }}
            />
          </label>
          <ProColorSwatch title="Neon Glow Color" value={el.glowColor} fallback="#ec4899" onChange={(hex) => onUpdate({ glowColor: hex, glowBlur: Math.max(8, el.glowBlur ?? 14) }, true)} />
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 6, alignItems: "end" }}>
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
            <span>3D Extrude ({el.extrudeDepth ?? 0})</span>
            <input type="range" min={0} max={24} step={1} value={el.extrudeDepth ?? 0} onChange={(e) => onUpdate({ extrudeDepth: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
          </label>
          <div style={{ display: "flex", gap: 3, alignItems: "center" }}>
            <ProColorSwatch title="3D Start Color" value={el.extrudeColor} fallback="#e11d48" size={20} onChange={(hex) => onUpdate({ extrudeColor: hex }, true)} />
            <ProColorSwatch title="3D Metallic End Color" value={el.extrudeEndColor ?? el.extrudeColor} fallback="#4c1d95" size={20} onChange={(hex) => onUpdate({ extrudeEndColor: hex }, true)} />
          </div>
        </div>

        {(el.extrudeDepth ?? 0) > 0 && (
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
            <span>3D Angle ({Math.round(el.extrudeAngle ?? 135)}°)</span>
            <input type="range" min={0} max={360} step={5} value={el.extrudeAngle ?? 135} onChange={(e) => onUpdate({ extrudeAngle: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
          </label>
        )}

        {/* Outer Sticker 3D Backing Extrude (Chill / Tropical Crush) */}
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 6, alignItems: "end" }}>
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
            <span>Sticker 3D Backing ({el.backingExtrudeDepth ?? 0})</span>
            <input type="range" min={0} max={24} step={1} value={el.backingExtrudeDepth ?? 0} onChange={(e) => onUpdate({ backingExtrudeDepth: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
          </label>
          <ProColorSwatch title="Backing 3D Color" value={el.backingExtrudeColor} fallback="#0c4a6e" onChange={(hex) => onUpdate({ backingExtrudeColor: hex }, true)} />
        </div>

        {/* White Die-Cut Sticker Rim */}
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 6, alignItems: "end" }}>
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
            <span>Die-Cut Rim ({el.dieCutWidth ?? 0})</span>
            <input type="range" min={0} max={14} step={0.5} value={el.dieCutWidth ?? 0} onChange={(e) => onUpdate({ dieCutWidth: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
          </label>
          <ProColorSwatch title="Die-Cut Rim Color" value={el.dieCutColor} fallback="#ffffff" onChange={(hex) => onUpdate({ dieCutColor: hex }, true)} />
        </div>

        {/* Inner Bevel Gloss + 3D Slant */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
            <span>Inner Bevel ({el.innerBevel ?? 0})</span>
            <input type="range" min={0} max={10} step={1} value={el.innerBevel ?? 0} onChange={(e) => onUpdate({ innerBevel: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
          </label>
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
            <span>3D Slant ({Math.round(el.slantDeg ?? 0)}°)</span>
            <input type="range" min={-20} max={20} step={1} value={el.slantDeg ?? 0} onChange={(e) => onUpdate({ slantDeg: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
          </label>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: 2 }}>
          <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={hasBg}
              onChange={(e) =>
                onUpdate(
                  e.target.checked
                    ? { bgColor: "#0f172a", bgOpacity: el.bgOpacity ?? 0.85, bgRadius: el.bgRadius ?? 8, bgPadding: el.bgPadding ?? 10 }
                    : { bgColor: undefined },
                  true
                )
              }
            />
            Badge / Pill Box
          </label>
          {hasBg && (
            <ProColorSwatch title="Badge Color" value={el.bgColor} fallback="#0f172a" onChange={(hex) => onUpdate({ bgColor: hex }, true)} />
          )}
        </div>
        {hasBg && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
            <label style={{ fontSize: 9.5, color: "#94a3b8", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
              <span>Radius ({el.bgRadius ?? 8})</span>
              <input type="range" min={0} max={99} value={el.bgRadius ?? 8} onChange={(e) => onUpdate({ bgRadius: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
            </label>
            <label style={{ fontSize: 9.5, color: "#94a3b8", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
              <span>Opacity ({Math.round((el.bgOpacity ?? 0.85) * 100)}%)</span>
              <input type="range" min={0.1} max={1} step={0.05} value={el.bgOpacity ?? 0.85} onChange={(e) => onUpdate({ bgOpacity: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
            </label>
          </div>
        )}
      </div>
    </div>
  );
};

export const ProLayoutTextProperties: React.FC<ProLayoutTextPropertiesProps> = ({
  el,
  systemFonts,
  onEnsureFontLoaded,
  onUpdate,
  onApplyStyle,
}) => {
  const [stylesOpen, setStylesOpen] = useState(false);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
      {/* 1. Basic Text Settings (Front & Center!) */}
      <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: 8, borderRadius: 7, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>Basic Text</span>
          <span style={{ fontSize: 9, color: "#64748b" }}>Dbl-click canvas to type</span>
        </div>

        <textarea
          rows={2}
          value={el.text}
          onChange={(e) => onUpdate({ text: e.target.value }, false)}
          placeholder="Enter text..."
          style={{
            width: "100%",
            background: "#0b0e14",
            color: "#f8fafc",
            border: "1px solid rgba(255,255,255,0.14)",
            borderRadius: 6,
            padding: "6px 8px",
            fontSize: 12,
            resize: "vertical",
            boxSizing: "border-box",
          }}
        />

        {/* Character Formatting: B / I / U / S  |  AA / Aa / aa  |  ↕ Vert */}
        <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: "wrap" }}>
          <div style={{ display: "inline-flex", gap: 2, background: "#0b0e14", padding: 2, borderRadius: 6, border: "1px solid rgba(255,255,255,0.08)" }}>
            {(
              [
                { key: "B", active: el.fontWeight === "bold", title: "Bold", onClick: () => onUpdate({ fontWeight: el.fontWeight === "bold" ? "normal" : "bold" }, true), style: { fontWeight: 800 } },
                { key: "I", active: el.fontStyle === "italic", title: "Italic", onClick: () => onUpdate({ fontStyle: el.fontStyle === "italic" ? "normal" : "italic" }, true), style: { fontStyle: "italic" } },
                { key: "U", active: Boolean(el.underline), title: "Underline", onClick: () => onUpdate({ underline: !el.underline }, true), style: { textDecoration: "underline" } },
                { key: "S", active: Boolean(el.strikethrough), title: "Strikethrough", onClick: () => onUpdate({ strikethrough: !el.strikethrough }, true), style: { textDecoration: "line-through" } },
              ] as const
            ).map((b) => (
              <button
                key={b.key}
                type="button"
                title={b.title}
                onClick={b.onClick}
                style={{
                  width: 24,
                  height: 22,
                  borderRadius: 4,
                  border: "none",
                  background: b.active ? "rgba(56,189,248,0.22)" : "transparent",
                  color: b.active ? "#38bdf8" : "#cbd5e1",
                  fontSize: 11,
                  cursor: "pointer",
                  ...b.style,
                }}
              >
                {b.key}
              </button>
            ))}
          </div>

          <div style={{ display: "inline-flex", gap: 2, background: "#0b0e14", padding: 2, borderRadius: 6, border: "1px solid rgba(255,255,255,0.08)" }}>
            {(
              [
                { id: "upper", label: "AA" },
                { id: "title", label: "Aa" },
                { id: "lower", label: "aa" },
              ] as { id: ProLayoutTextCase; label: string }[]
            ).map((c) => {
              const on = el.textCase === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  title={`Case: ${c.id}`}
                  onClick={() => onUpdate({ textCase: on ? "none" : c.id }, true)}
                  style={{
                    padding: "0 5px",
                    height: 22,
                    borderRadius: 4,
                    border: "none",
                    background: on ? "rgba(56,189,248,0.22)" : "transparent",
                    color: on ? "#38bdf8" : "#94a3b8",
                    fontSize: 9.5,
                    fontWeight: 700,
                    cursor: "pointer",
                  }}
                >
                  {c.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            title="Vertical Editorial Writing"
            onClick={() => onUpdate({ verticalText: !el.verticalText }, true)}
            style={{
              marginLeft: "auto",
              padding: "0 7px",
              height: 26,
              borderRadius: 6,
              border: el.verticalText ? "1px solid #a855f7" : "1px solid rgba(255,255,255,0.1)",
              background: el.verticalText ? "rgba(168,85,247,0.2)" : "#0b0e14",
              color: el.verticalText ? "#e9d5ff" : "#94a3b8",
              fontSize: 9.5,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            ↕ Vert
          </button>
        </div>

        {/* Clean Segmented Alignment: Horizontal (Icons) | Vertical (Top / Mid / Bot) */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1.15fr", gap: 6 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 2, background: "#0b0e14", padding: 2, borderRadius: 6, border: "1px solid rgba(255,255,255,0.08)" }}>
            {(
              [
                { id: "left", icon: <AlignLeft size={12} /> },
                { id: "center", icon: <AlignCenter size={12} /> },
                { id: "right", icon: <AlignRight size={12} /> },
              ] as const
            ).map((al) => (
              <button
                key={al.id}
                type="button"
                title={`Align ${al.id}`}
                onClick={() => onUpdate({ align: al.id }, true)}
                style={{
                  height: 22,
                  borderRadius: 4,
                  border: "none",
                  background: el.align === al.id ? "rgba(56,189,248,0.22)" : "transparent",
                  color: el.align === al.id ? "#38bdf8" : "#94a3b8",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                {al.icon}
              </button>
            ))}
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 2, background: "#0b0e14", padding: 2, borderRadius: 6, border: "1px solid rgba(255,255,255,0.08)" }}>
            {(["top", "middle", "bottom"] as ProLayoutVerticalAlign[]).map((va) => (
              <button
                key={va}
                type="button"
                title={`Vertical Align: ${va}`}
                onClick={() => onUpdate({ verticalAlign: va }, true)}
                style={{
                  height: 22,
                  borderRadius: 4,
                  border: "none",
                  background: (el.verticalAlign ?? "middle") === va ? "rgba(56,189,248,0.22)" : "transparent",
                  color: (el.verticalAlign ?? "middle") === va ? "#38bdf8" : "#94a3b8",
                  fontSize: 9.5,
                  fontWeight: 600,
                  textTransform: "capitalize",
                  cursor: "pointer",
                }}
              >
                {va === "middle" ? "Mid" : va}
              </button>
            ))}
          </div>
        </div>

        {/* Size (numeric + slider), Tracking, Line Height & Curve Arc (Dbl-click label to reset!) */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, paddingTop: 2 }}>
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <span style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span onDoubleClick={() => onUpdate({ fontSizePct: 5.0 }, true)} title="Double-click to reset" style={{ cursor: "pointer" }}>Size</span>
              <input
                type="number"
                step={0.2}
                min={1}
                max={32}
                value={Number(el.fontSizePct.toFixed(1))}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n) && n >= 0.8 && n <= 40) onUpdate({ fontSizePct: n }, true);
                }}
                style={{ width: 42, background: "#0b0e14", color: "#38bdf8", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 4, padding: "1px 3px", fontSize: 9.5, textAlign: "right" }}
              />
            </span>
            <input type="range" min={1.2} max={24} step={0.2} value={Math.min(24, el.fontSizePct)} onChange={(e) => onUpdate({ fontSizePct: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
          </label>
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <span onDoubleClick={() => onUpdate({ letterSpacing: 0 }, true)} title="Double-click to reset to 0" style={{ display: "flex", justifyContent: "space-between", cursor: "pointer" }}>
              <span>Tracking</span>
              <span style={{ color: "#38bdf8" }}>{el.letterSpacing}</span>
            </span>
            <input type="range" min={-2} max={18} step={0.5} value={el.letterSpacing} onChange={(e) => onUpdate({ letterSpacing: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
          </label>
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <span onDoubleClick={() => onUpdate({ lineHeight: 1.25 }, true)} title="Double-click to reset to 1.25" style={{ display: "flex", justifyContent: "space-between", cursor: "pointer" }}>
              <span>Line Height</span>
              <span style={{ color: "#38bdf8" }}>{(el.lineHeight ?? 1.25).toFixed(2)}</span>
            </span>
            <input type="range" min={0.85} max={2.4} step={0.05} value={el.lineHeight ?? 1.25} onChange={(e) => onUpdate({ lineHeight: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
          </label>
          <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
            <span onDoubleClick={() => onUpdate({ curveDeg: 0 }, true)} title="Double-click to reset to 0°" style={{ display: "flex", justifyContent: "space-between", cursor: "pointer" }}>
              <span>Curve Arc</span>
              <span style={{ color: "#38bdf8" }}>{Math.round(el.curveDeg ?? 0)}°</span>
            </span>
            <input type="range" min={-160} max={160} step={2} value={el.curveDeg ?? 0} onChange={(e) => onUpdate({ curveDeg: Number(e.target.value) }, false)} style={{ width: "100%", minWidth: 0 }} />
          </label>
        </div>
      </div>

      {/* 2. System & Built-in Font Picker */}
      <SystemFontPicker
        fontFamily={el.fontFamily}
        fontId={el.fontId}
        fontDisplayName={el.fontDisplayName}
        systemFonts={systemFonts}
        onEnsureFontLoaded={onEnsureFontLoaded}
        onChange={(patch) => onUpdate(patch, true)}
      />

      {/* 3. Fine-Tune Fill & All Style Effects */}
      <TextStyleEffectsEditor el={el} onUpdate={onUpdate} />

      {/* 4. Collapsible Text Styles Accordion (Quick Access without crowding Basic Text) */}
      <div style={{ borderRadius: 7, border: "1px solid rgba(255,255,255,0.08)", background: "rgba(255,255,255,0.02)", overflow: "hidden" }}>
        <button
          type="button"
          onClick={() => setStylesOpen((v) => !v)}
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "7px 9px",
            background: "transparent",
            border: "none",
            color: "#cbd5e1",
            fontSize: 10.5,
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            {stylesOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            Text Styles Presets ({PRO_LAYOUT_TEXT_STYLES.length})
          </span>
          <span style={{ fontSize: 9, color: "#38bdf8" }}>{stylesOpen ? "Hide" : "Show"}</span>
        </button>
        {stylesOpen && (
          <div style={{ padding: "0 8px 8px" }}>
            <TextStyleGallery onApplyStyle={onApplyStyle} selectedTextEl={el} compact />
          </div>
        )}
      </div>
    </div>
  );
};
