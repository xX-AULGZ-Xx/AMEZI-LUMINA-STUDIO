/**
 * Phase 140: Pro Layout Studio v2.0 — Modular Right Inspector
 * Tabs: Templates & Projects | Smart Grid | Properties & Background | Layers, Brand Assets & Export
 */

import React, { useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Eye,
  EyeOff,
  FileDown,
  FileUp,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  Grid,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Lock,
  Maximize2,
  Save,
  Shuffle,
  Sliders,
  Sparkles,
  Trash2,
  Type,
  Unlock,
  Upload,
  Wand2,
} from "lucide-react";
import { studioApi } from "../api/client";
import type { CatalogItem } from "../types/studio";
import type {
  BrandAssetItem,
  ProLayoutBgMode,
  ProLayoutBgTexture,
  ProLayoutBlendMode,
  ProLayoutDocument,
  ProLayoutElement,
  ProLayoutMaskShape,
  ProLayoutPage,
  ProLayoutPhotoElement,
  ProLayoutTemplateCategory,
  SavedProLayoutProject,
  SavedProLayoutTemplate,
  StarterLayoutTemplate,
  SystemFontInfo,
} from "../types/proLayoutTypes";
import { SMART_GRID_VARIATIONS } from "../utils/proLayoutGridEngine";
import { ALL_PRO_LAYOUT_TEMPLATES } from "../utils/proLayoutTemplates";
import type { ProLayoutTextStylePreset } from "../utils/proLayoutTextStyles";
import {
  ProLayoutTextProperties,
  SystemFontPicker,
  TextStyleEffectsEditor,
  TextStyleGallery,
} from "./ProLayoutTextPanel";

export type InspectorTabId = "templates" | "grid" | "text" | "props" | "layers";

export interface ProLayoutInspectorProps {
  tab: InspectorTabId;
  onTabChange: (tab: InspectorTabId) => void;
  doc: ProLayoutDocument;
  page: ProLayoutPage;
  selectedIds: string[];
  selectedEl: ProLayoutElement | null;
  sourceItems: CatalogItem[];

  // Templates & Projects
  savedTemplates: SavedProLayoutTemplate[];
  savedProjects: SavedProLayoutProject[];
  activeProjectId: string | null;
  lastAutoSavedAt: number | null;
  onApplyStarterTemplate: (tpl: StarterLayoutTemplate) => void;
  onApplySavedTemplate: (tpl: SavedProLayoutTemplate) => void;
  onSaveTemplate: (name: string) => Promise<void>;
  onDeleteTemplate: (id: string) => Promise<void>;
  onSaveProject: (name: string) => Promise<void>;
  onLoadProject: (proj: SavedProLayoutProject) => void;
  onDeleteProject: (id: string) => Promise<void>;
  onExportProjectJson: () => void;
  onImportProjectJson: (file: File) => void;

  // Smart Grid & Auto-Fill
  gridCount: number;
  gridVariant: number;
  gridMargin: number;
  gridGap: number;
  onApplySmartGrid: (count: number, variant: number, margin: number, gap: number) => void;
  onAutoFillPage: (overwrite: boolean) => void;
  onAutoFillAllPages: (overwrite: boolean) => void;

  // Element & Page Mutations
  onUpdateElement: (elId: string, patch: Partial<ProLayoutElement>, pushUndo?: boolean) => void;
  onAutoFitPhoto: (el: ProLayoutPhotoElement) => void;
  onUpdatePage: (patch: Partial<ProLayoutPage>, pushUndo?: boolean) => void;
  onSelectElement: (id: string) => void;
  onMoveLayer: (id: string, dir: "up" | "down") => void;
  onReorderLayer: (dragId: string, targetId: string) => void;
  onDeleteElement: (id: string) => void;
  recentSwatches: string[];
  onApplySwatchColor: (hex: string) => void;
  onApplyTextStyle: (preset: ProLayoutTextStylePreset) => void;

  // System Fonts & Brand Assets
  systemFonts: SystemFontInfo[];
  onEnsureFontLoaded: (font: SystemFontInfo) => void;
  brandAssets: BrandAssetItem[];
  onUploadBrandAsset: (file: File) => Promise<void>;
  onAddBrandAssetToCanvas: (asset: BrandAssetItem) => void;
  onDeleteBrandAsset: (id: string) => Promise<void>;

  // Export
  exportFormat: "jpeg" | "png" | "pdf";
  onExportFormatChange: (fmt: "jpeg" | "png" | "pdf") => void;
  exportQuality: number;
  onExportQualityChange: (q: number) => void;
  exportPrefix: string;
  onExportPrefixChange: (p: string) => void;
  outputDir: string;
  onOutputDirChange: (d: string) => void;
  includeCropMarks: boolean;
  onIncludeCropMarksChange: (v: boolean) => void;
  onPickOutputDir?: () => Promise<string | null>;
  exporting: boolean;
  exportResult: { outputs: string[]; outputDir: string; pageCount: number } | null;
  exportError: string | null;
  onRunExport: () => void;
}

const CATEGORY_PILLS: { id: "all" | ProLayoutTemplateCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "editorial", label: "Editorial" },
  { id: "wedding", label: "Wedding" },
  { id: "lookbook", label: "Lookbook" },
  { id: "social", label: "Social" },
  { id: "poster", label: "Poster" },
];

const MASK_SHAPES: { id: ProLayoutMaskShape; label: string }[] = [
  { id: "rect", label: "Rect" },
  { id: "circle", label: "Circle" },
  { id: "arch", label: "Arch" },
  { id: "pill", label: "Pill" },
  { id: "polaroid", label: "Polaroid" },
];

const BG_MODES: { id: ProLayoutBgMode; label: string }[] = [
  { id: "solid", label: "Solid" },
  { id: "gradient", label: "Gradient" },
  { id: "blur_photo", label: "Blur Photo" },
  { id: "texture", label: "Texture" },
];

const BG_TEXTURES: { id: ProLayoutBgTexture; label: string }[] = [
  { id: "paper_warm", label: "Warm Paper" },
  { id: "linen", label: "Album Linen" },
  { id: "film_grain", label: "Film Grain" },
  { id: "dark_slate", label: "Dark Slate" },
];

export const ProLayoutInspector: React.FC<ProLayoutInspectorProps> = (props) => {
  const {
    tab,
    onTabChange,
    doc,
    page,
    selectedIds,
    selectedEl,
    sourceItems,
    savedTemplates,
    savedProjects,
    activeProjectId,
    lastAutoSavedAt,
    onApplyStarterTemplate,
    onApplySavedTemplate,
    onSaveTemplate,
    onDeleteTemplate,
    onSaveProject,
    onLoadProject,
    onDeleteProject,
    onExportProjectJson,
    onImportProjectJson,
    gridCount,
    gridVariant,
    gridMargin,
    gridGap,
    onApplySmartGrid,
    onAutoFillPage,
    onAutoFillAllPages,
    onUpdateElement,
    onAutoFitPhoto,
    onUpdatePage,
    onSelectElement,
    onMoveLayer,
    onReorderLayer,
    onDeleteElement,
    recentSwatches,
    onApplySwatchColor,
    onApplyTextStyle,
    systemFonts,
    onEnsureFontLoaded,
    brandAssets,
    onUploadBrandAsset,
    onAddBrandAssetToCanvas,
    onDeleteBrandAsset,
    exportFormat,
    onExportFormatChange,
    exportQuality,
    onExportQualityChange,
    exportPrefix,
    onExportPrefixChange,
    outputDir,
    onOutputDirChange,
    includeCropMarks,
    onIncludeCropMarksChange,
    onPickOutputDir,
    exporting,
    exportResult,
    exportError,
    onRunExport,
  } = props;

  const [tplCat, setTplCat] = useState<"all" | ProLayoutTemplateCategory>("all");
  const [newTplName, setNewTplName] = useState("");
  const [newProjName, setNewProjName] = useState(doc.name || "My Layout Project");
  const [uploadingAsset, setUploadingAsset] = useState(false);
  const [dragLayerId, setDragLayerId] = useState<string | null>(null);
  const [dragOverLayerId, setDragOverLayerId] = useState<string | null>(null);
  const [renamingLayerId, setRenamingLayerId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const importFileRef = useRef<HTMLInputElement | null>(null);
  const assetFileRef = useRef<HTMLInputElement | null>(null);

  const filteredTemplates = useMemo(
    () =>
      tplCat === "all"
        ? ALL_PRO_LAYOUT_TEMPLATES
        : ALL_PRO_LAYOUT_TEMPLATES.filter((t) => t.category === tplCat),
    [tplCat]
  );

  const sortedLayersDesc = useMemo(
    () => [...page.elements].sort((a, b) => b.zIndex - a.zIndex),
    [page.elements]
  );

  const gridVariations = SMART_GRID_VARIATIONS[gridCount] ?? SMART_GRID_VARIATIONS[4];
  const bgMode: ProLayoutBgMode = page.bgMode ?? (page.bgGradient ? "gradient" : "solid");

  return (
    <aside
      style={{
        width: 316,
        flexShrink: 0,
        borderLeft: "1px solid rgba(255,255,255,0.08)",
        background: "#12151c",
        display: "flex",
        flexDirection: "column",
        minHeight: 0,
      }}
    >
      {/* 5-Tab Bar: Templates | Grid | Text | Design | Layers */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(5, minmax(0, 1fr))",
          borderBottom: "1px solid rgba(255,255,255,0.08)",
          background: "#0d1016",
        }}
      >
        {(
          [
            { id: "templates", label: "Tmpl", icon: <Sparkles size={11} /> },
            { id: "grid", label: "Grid", icon: <Grid size={11} /> },
            { id: "text", label: "Text", icon: <Type size={11} /> },
            { id: "props", label: "Design", icon: <Sliders size={11} /> },
            { id: "layers", label: "Layers", icon: <Layers size={11} /> },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              style={{
                padding: "9px 2px",
                fontSize: 10,
                fontWeight: active ? 700 : 500,
                color: active ? "#38bdf8" : "#94a3b8",
                border: "none",
                borderBottom: active ? "2px solid #38bdf8" : "2px solid transparent",
                background: active ? "rgba(56,189,248,0.06)" : "transparent",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 3,
              }}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Scrollable Body */}
      <div style={{ flex: 1, overflowY: "auto", overflowX: "hidden", padding: 12, display: "flex", flexDirection: "column", gap: 12 }}>
        {/* ================= TAB 1: TEMPLATES & PROJECTS ================= */}
        {tab === "templates" && (
          <>
            {/* Category Filter */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
              {CATEGORY_PILLS.map((c) => {
                const on = tplCat === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setTplCat(c.id)}
                    style={{
                      padding: "3px 8px",
                      borderRadius: 999,
                      fontSize: 10,
                      fontWeight: on ? 700 : 500,
                      border: on ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                      background: on ? "rgba(56,189,248,0.16)" : "rgba(255,255,255,0.03)",
                      color: on ? "#bae6fd" : "#94a3b8",
                      cursor: "pointer",
                    }}
                  >
                    {c.label}
                  </button>
                );
              })}
            </div>

            {/* Starter Templates Grid */}
            <div>
              <div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", marginBottom: 6 }}>
                Studio Templates ({filteredTemplates.length})
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                {filteredTemplates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => onApplyStarterTemplate(tpl)}
                    style={{
                      textAlign: "left",
                      padding: "8px 9px",
                      borderRadius: 7,
                      border: "1px solid rgba(255,255,255,0.09)",
                      background: "rgba(255,255,255,0.03)",
                      color: "#e2e8f0",
                      cursor: "pointer",
                      display: "flex",
                      flexDirection: "column",
                      gap: 2,
                    }}
                  >
                    <span style={{ fontSize: 11, fontWeight: 600, lineHeight: 1.25 }}>{tpl.label}</span>
                    <span style={{ fontSize: 9.5, color: "#38bdf8" }}>{tpl.tag}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Projects (.amezilayout) */}
            <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>
                  Projects ({savedProjects.length})
                </span>
                {lastAutoSavedAt && (
                  <span style={{ fontSize: 9.5, color: "#34d399" }}>
                    Auto-saved {new Date(lastAutoSavedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                )}
              </div>

              <div style={{ display: "flex", gap: 5 }}>
                <input
                  type="text"
                  value={newProjName}
                  onChange={(e) => setNewProjName(e.target.value)}
                  placeholder="Project name..."
                  style={{
                    flex: 1,
                    background: "#0b0e14",
                    color: "#e2e8f0",
                    border: "1px solid rgba(255,255,255,0.12)",
                    borderRadius: 6,
                    padding: "5px 8px",
                    fontSize: 11,
                  }}
                />
                <button
                  type="button"
                  onClick={() => onSaveProject(newProjName.trim() || doc.name || "Layout Project")}
                  style={{
                    padding: "5px 9px",
                    borderRadius: 6,
                    border: "1px solid rgba(56,189,248,0.45)",
                    background: "rgba(56,189,248,0.15)",
                    color: "#bae6fd",
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <Save size={12} /> Save
                </button>
              </div>

              {/* Export / Import .amezilayout */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <button
                  type="button"
                  onClick={onExportProjectJson}
                  style={{
                    padding: "5px 8px",
                    borderRadius: 6,
                    border: "1px solid rgba(255,255,255,0.12)",
                    background: "rgba(255,255,255,0.04)",
                    color: "#cbd5e1",
                    fontSize: 10.5,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 5,
                  }}
                >
                  <FileDown size={12} /> Export .amezilayout
                </button>
                <button
                  type="button"
                  onClick={() => importFileRef.current?.click()}
                  style={{
                    padding: "5px 8px",
                    borderRadius: 6,
                    border: "1px solid rgba(255,255,255,0.12)",
                    background: "rgba(255,255,255,0.04)",
                    color: "#cbd5e1",
                    fontSize: 10.5,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 5,
                  }}
                >
                  <FileUp size={12} /> Import File
                </button>
                <input
                  ref={importFileRef}
                  type="file"
                  accept=".amezilayout,.json"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onImportProjectJson(f);
                    e.currentTarget.value = "";
                  }}
                />
              </div>

              {savedProjects.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 140, overflowY: "auto" }}>
                  {savedProjects.map((pr) => (
                    <div
                      key={pr.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        padding: "5px 8px",
                        borderRadius: 6,
                        background: pr.id === activeProjectId ? "rgba(56,189,248,0.12)" : "rgba(255,255,255,0.03)",
                        border: pr.id === activeProjectId ? "1px solid rgba(56,189,248,0.4)" : "1px solid rgba(255,255,255,0.07)",
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setNewProjName(pr.name);
                          onLoadProject(pr);
                        }}
                        style={{
                          flex: 1,
                          textAlign: "left",
                          background: "transparent",
                          border: "none",
                          color: "#e2e8f0",
                          fontSize: 11,
                          cursor: "pointer",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {pr.name} <span style={{ color: "#64748b", fontSize: 9.5 }}>({pr.pageCount}p)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProject(pr.id)}
                        style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", padding: 2 }}
                        title="Delete project"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Custom Templates */}
            <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>
                My Saved Templates ({savedTemplates.length})
              </div>
              <div style={{ display: "flex", gap: 5 }}>
                <input
                  type="text"
                  value={newTplName}
                  onChange={(e) => setNewTplName(e.target.value)}
                  placeholder="Save current layout as template..."
                  style={{
                    flex: 1,
                    background: "#0b0e14",
                    color: "#e2e8f0",
                    border: "1px solid rgba(255,255,255,0.12)",
                    borderRadius: 6,
                    padding: "5px 8px",
                    fontSize: 11,
                  }}
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!newTplName.trim()) return;
                    await onSaveTemplate(newTplName.trim());
                    setNewTplName("");
                  }}
                  style={{
                    padding: "5px 9px",
                    borderRadius: 6,
                    border: "1px solid rgba(255,255,255,0.15)",
                    background: "rgba(255,255,255,0.06)",
                    color: "#e2e8f0",
                    fontSize: 11,
                    cursor: "pointer",
                  }}
                >
                  Save
                </button>
              </div>
              {savedTemplates.map((tpl) => (
                <div
                  key={tpl.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "5px 8px",
                    borderRadius: 6,
                    background: "rgba(255,255,255,0.03)",
                    border: "1px solid rgba(255,255,255,0.07)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onApplySavedTemplate(tpl)}
                    style={{
                      flex: 1,
                      textAlign: "left",
                      background: "transparent",
                      border: "none",
                      color: "#e2e8f0",
                      fontSize: 11,
                      cursor: "pointer",
                    }}
                  >
                    {tpl.name}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteTemplate(tpl.id)}
                    style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", padding: 2 }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
            </div>
          </>
        )}

        {/* ================= TAB 2: SMART GRID & AUTO-FILL ================= */}
        {tab === "grid" && (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>
                Quick Auto-Fill ({sourceItems.length} Source Photos)
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                <button
                  type="button"
                  onClick={() => onAutoFillPage(true)}
                  style={{
                    padding: "7px 8px",
                    borderRadius: 7,
                    border: "1px solid rgba(56,189,248,0.45)",
                    background: "rgba(56,189,248,0.14)",
                    color: "#bae6fd",
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 5,
                  }}
                >
                  <Wand2 size={12} /> Fill Page
                </button>
                <button
                  type="button"
                  onClick={() => onAutoFillAllPages(true)}
                  style={{
                    padding: "7px 8px",
                    borderRadius: 7,
                    border: "1px solid rgba(168,85,247,0.45)",
                    background: "rgba(168,85,247,0.14)",
                    color: "#e9d5ff",
                    fontSize: 11,
                    fontWeight: 600,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 5,
                  }}
                >
                  <Sparkles size={12} /> Fill Album
                </button>
              </div>
              <div style={{ fontSize: 10, color: "#64748b", lineHeight: 1.35 }}>
                Tip: กด <strong>Alt + ลาก</strong> รูปหนึ่งไปวางบนอีกรูปเพื่อ <strong>Swap สลับช่อง</strong> ได้ทันที
              </div>
            </div>

            <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>
                  Smart Collage Grid (1–9 Photos)
                </span>
                <button
                  type="button"
                  onClick={() => onApplySmartGrid(gridCount, (gridVariant + 1) % gridVariations.length, gridMargin, gridGap)}
                  style={{
                    padding: "3px 8px",
                    borderRadius: 6,
                    border: "1px solid rgba(255,255,255,0.14)",
                    background: "rgba(255,255,255,0.05)",
                    color: "#e2e8f0",
                    fontSize: 10.5,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <Shuffle size={11} /> Shuffle
                </button>
              </div>

              {/* Photo Count Pills 1..9 */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(9, 1fr)", gap: 4 }}>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => {
                  const active = gridCount === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => onApplySmartGrid(n, 0, gridMargin, gridGap)}
                      style={{
                        padding: "5px 0",
                        borderRadius: 5,
                        fontSize: 11,
                        fontWeight: active ? 700 : 500,
                        border: active ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                        background: active ? "rgba(56,189,248,0.2)" : "rgba(255,255,255,0.03)",
                        color: active ? "#ffffff" : "#94a3b8",
                        cursor: "pointer",
                      }}
                    >
                      {n}
                    </button>
                  );
                })}
              </div>

              {/* Visual Variation Thumbnails */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                {gridVariations.map((v, idx) => {
                  const active = gridVariant % gridVariations.length === idx;
                  const rects = v.build(0.05, 0.05);
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => onApplySmartGrid(gridCount, idx, gridMargin, gridGap)}
                      style={{
                        padding: 6,
                        borderRadius: 7,
                        border: active ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                        background: active ? "rgba(56,189,248,0.12)" : "rgba(255,255,255,0.03)",
                        cursor: "pointer",
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        gap: 4,
                      }}
                    >
                      <svg viewBox="0 0 100 72" style={{ width: "100%", height: 48, background: "#0b0e14", borderRadius: 4 }}>
                        {rects.map((r, ri) => (
                          <rect
                            key={ri}
                            x={6 + r.x * 88}
                            y={6 + r.y * 60}
                            width={Math.max(2, r.w * 88)}
                            height={Math.max(2, r.h * 60)}
                            rx={2}
                            fill={active ? "rgba(56,189,248,0.55)" : "rgba(148,163,184,0.35)"}
                            stroke={active ? "#38bdf8" : "#64748b"}
                            strokeWidth={1}
                          />
                        ))}
                      </svg>
                      <span style={{ fontSize: 10, color: active ? "#bae6fd" : "#cbd5e1", fontWeight: 600 }}>
                        {v.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Live Margin & Gap Sliders */}
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 3 }}>
                  <span style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>Page Margin</span>
                    <span style={{ color: "#38bdf8" }}>{gridMargin.toFixed(1)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={15}
                    step={0.5}
                    value={gridMargin}
                    onChange={(e) => onApplySmartGrid(gridCount, gridVariant, Number(e.target.value), gridGap)}
                  />
                </label>

                <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 3 }}>
                  <span style={{ display: "flex", justifyContent: "space-between" }}>
                    <span>Photo Gap</span>
                    <span style={{ color: "#38bdf8" }}>{gridGap.toFixed(1)}%</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={8}
                    step={0.25}
                    value={gridGap}
                    onChange={(e) => onApplySmartGrid(gridCount, gridVariant, gridMargin, Number(e.target.value))}
                  />
                </label>
              </div>
            </div>
          </>
        )}

        {/* ================= TAB 3: DEDICATED TEXT STYLES STUDIO ================= */}
        {tab === "text" && (
          <TextStyleGallery
            onApplyStyle={onApplyTextStyle}
            selectedTextEl={selectedEl?.type === "text" || selectedEl?.type === "exif" ? selectedEl : null}
          />
        )}

        {/* ================= TAB 3: PROPERTIES & BACKGROUND ================= */}
        {tab === "props" && (
          <>
            {selectedIds.length > 1 ? (
              <div style={{ padding: 10, borderRadius: 8, background: "rgba(56,189,248,0.08)", border: "1px solid rgba(56,189,248,0.25)", fontSize: 11, color: "#bae6fd" }}>
                <strong>{selectedIds.length} elements selected.</strong>
                <div style={{ color: "#94a3b8", marginTop: 4, fontSize: 10.5 }}>
                  Use the Align & Distribute bar above the canvas, or press <strong>Ctrl+G</strong> to Group / <strong>Ctrl+Shift+G</strong> to Ungroup.
                </div>
              </div>
            ) : selectedEl ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: "#38bdf8", textTransform: "uppercase" }}>
                    {selectedEl.type} · {selectedEl.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDeleteElement(selectedEl.id)}
                    style={{
                      background: "rgba(239,68,68,0.12)",
                      border: "1px solid rgba(239,68,68,0.35)",
                      color: "#fca5a5",
                      borderRadius: 5,
                      padding: "2px 6px",
                      fontSize: 10,
                      cursor: "pointer",
                    }}
                  >
                    Delete
                  </button>
                </div>

                {/* Adobe Numeric Transform (X / Y / W / H in px) */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 4 }}>
                  {(
                    [
                      { lbl: "X", val: Math.round(selectedEl.x * doc.widthPx), set: (v: number) => onUpdateElement(selectedEl.id, { x: v / doc.widthPx }, true) },
                      { lbl: "Y", val: Math.round(selectedEl.y * doc.heightPx), set: (v: number) => onUpdateElement(selectedEl.id, { y: v / doc.heightPx }, true) },
                      { lbl: "W", val: Math.round(selectedEl.w * doc.widthPx), set: (v: number) => onUpdateElement(selectedEl.id, { w: Math.max(0.02, v / doc.widthPx) }, true) },
                      { lbl: "H", val: Math.round(selectedEl.h * doc.heightPx), set: (v: number) => onUpdateElement(selectedEl.id, { h: Math.max(0.02, v / doc.heightPx) }, true) },
                    ] as const
                  ).map((f) => (
                    <label key={f.lbl} style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 9.5, color: "#94a3b8" }}>
                      <span>{f.lbl} (px)</span>
                      <input
                        type="number"
                        value={f.val}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (Number.isFinite(n)) f.set(n);
                        }}
                        style={{
                          width: "100%",
                          background: "#0b0e14",
                          color: "#f8fafc",
                          border: "1px solid rgba(255,255,255,0.12)",
                          borderRadius: 4,
                          padding: "3px 4px",
                          fontSize: 10.5,
                        }}
                      />
                    </label>
                  ))}
                </div>

                {/* Common Transform + Flip H/V */}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8 }}>
                  <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                    <span>Opacity ({Math.round(selectedEl.opacity * 100)}%)</span>
                    <input
                      type="range"
                      min={0.05}
                      max={1}
                      step={0.01}
                      value={selectedEl.opacity}
                      onChange={(e) => onUpdateElement(selectedEl.id, { opacity: Number(e.target.value) }, false)}
                      style={{ width: "100%", minWidth: 0 }}
                    />
                  </label>
                  <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                    <span>Rotate ({Math.round(selectedEl.rotationDeg)}°)</span>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={1}
                      value={selectedEl.rotationDeg}
                      onChange={(e) => onUpdateElement(selectedEl.id, { rotationDeg: Number(e.target.value) }, false)}
                      style={{ width: "100%", minWidth: 0 }}
                    />
                  </label>
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 6 }}>
                  <button
                    type="button"
                    title="Flip Horizontal"
                    onClick={() => onUpdateElement(selectedEl.id, { flipX: !selectedEl.flipX }, true)}
                    style={{
                      padding: "4px 6px",
                      borderRadius: 5,
                      border: selectedEl.flipX ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.12)",
                      background: selectedEl.flipX ? "rgba(56,189,248,0.18)" : "rgba(255,255,255,0.04)",
                      color: selectedEl.flipX ? "#38bdf8" : "#cbd5e1",
                      fontSize: 10.5,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 5,
                    }}
                  >
                    <FlipHorizontal2 size={12} /> Flip H
                  </button>
                  <button
                    type="button"
                    title="Flip Vertical"
                    onClick={() => onUpdateElement(selectedEl.id, { flipY: !selectedEl.flipY }, true)}
                    style={{
                      padding: "4px 6px",
                      borderRadius: 5,
                      border: selectedEl.flipY ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.12)",
                      background: selectedEl.flipY ? "rgba(56,189,248,0.18)" : "rgba(255,255,255,0.04)",
                      color: selectedEl.flipY ? "#38bdf8" : "#cbd5e1",
                      fontSize: 10.5,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 5,
                    }}
                  >
                    <FlipVertical2 size={12} /> Flip V
                  </button>
                </div>

                {/* Photoshop Blend Mode + Layer FX Drop Shadow */}
                <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: 8, borderRadius: 7, background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <span style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>
                      Blend Mode
                    </span>
                    <select
                      value={selectedEl.blendMode ?? "normal"}
                      onChange={(e) =>
                        onUpdateElement(selectedEl.id, { blendMode: e.target.value as ProLayoutBlendMode }, true)
                      }
                      style={{
                        background: "#0b0e14",
                        color: "#e2e8f0",
                        border: "1px solid rgba(255,255,255,0.14)",
                        borderRadius: 5,
                        padding: "3px 6px",
                        fontSize: 10.5,
                      }}
                    >
                      <option value="normal">Normal</option>
                      <option value="multiply">Multiply</option>
                      <option value="screen">Screen</option>
                      <option value="overlay">Overlay</option>
                      <option value="soft-light">Soft Light</option>
                      <option value="darken">Darken</option>
                      <option value="lighten">Lighten</option>
                    </select>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={Boolean(selectedEl.fxShadow?.enabled)}
                        onChange={(e) =>
                          onUpdateElement(
                            selectedEl.id,
                            {
                              fxShadow: {
                                enabled: e.target.checked,
                                offsetX: selectedEl.fxShadow?.offsetX ?? 8,
                                offsetY: selectedEl.fxShadow?.offsetY ?? 12,
                                blur: selectedEl.fxShadow?.blur ?? 16,
                                color: selectedEl.fxShadow?.color ?? "#000000",
                                opacity: selectedEl.fxShadow?.opacity ?? 0.75,
                              },
                            },
                            true
                          )
                        }
                      />
                      Layer FX · Drop Shadow
                    </label>
                    {selectedEl.fxShadow?.enabled && (
                      <input
                        type="color"
                        value={selectedEl.fxShadow.color}
                        onChange={(e) =>
                          onUpdateElement(
                            selectedEl.id,
                            { fxShadow: { ...selectedEl.fxShadow!, color: e.target.value } },
                            true
                          )
                        }
                        style={{ width: 24, height: 20, border: "none", background: "transparent", cursor: "pointer" }}
                      />
                    )}
                  </div>

                  {selectedEl.fxShadow?.enabled && (
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 6 }}>
                      <label style={{ fontSize: 9.5, color: "#94a3b8", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                        <span>Offset X ({selectedEl.fxShadow.offsetX})</span>
                        <input
                          type="range"
                          min={-60}
                          max={60}
                          value={selectedEl.fxShadow.offsetX}
                          onChange={(e) =>
                            onUpdateElement(
                              selectedEl.id,
                              { fxShadow: { ...selectedEl.fxShadow!, offsetX: Number(e.target.value) } },
                              false
                            )
                          }
                          style={{ width: "100%", minWidth: 0 }}
                        />
                      </label>
                      <label style={{ fontSize: 9.5, color: "#94a3b8", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                        <span>Offset Y ({selectedEl.fxShadow.offsetY})</span>
                        <input
                          type="range"
                          min={-60}
                          max={60}
                          value={selectedEl.fxShadow.offsetY}
                          onChange={(e) =>
                            onUpdateElement(
                              selectedEl.id,
                              { fxShadow: { ...selectedEl.fxShadow!, offsetY: Number(e.target.value) } },
                              false
                            )
                          }
                          style={{ width: "100%", minWidth: 0 }}
                        />
                      </label>
                      <label style={{ fontSize: 9.5, color: "#94a3b8", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                        <span>Blur ({selectedEl.fxShadow.blur})</span>
                        <input
                          type="range"
                          min={0}
                          max={60}
                          value={selectedEl.fxShadow.blur}
                          onChange={(e) =>
                            onUpdateElement(
                              selectedEl.id,
                              { fxShadow: { ...selectedEl.fxShadow!, blur: Number(e.target.value) } },
                              false
                            )
                          }
                          style={{ width: "100%", minWidth: 0 }}
                        />
                      </label>
                      <label style={{ fontSize: 9.5, color: "#94a3b8", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                        <span>Opacity ({Math.round(selectedEl.fxShadow.opacity * 100)}%)</span>
                        <input
                          type="range"
                          min={0.1}
                          max={1}
                          step={0.05}
                          value={selectedEl.fxShadow.opacity}
                          onChange={(e) =>
                            onUpdateElement(
                              selectedEl.id,
                              { fxShadow: { ...selectedEl.fxShadow!, opacity: Number(e.target.value) } },
                              false
                            )
                          }
                          style={{ width: "100%", minWidth: 0 }}
                        />
                      </label>
                    </div>
                  )}

                  {recentSwatches.length > 0 && (
                    <div style={{ display: "flex", alignItems: "center", gap: 4, paddingTop: 2 }}>
                      <span style={{ fontSize: 9.5, color: "#64748b" }}>Swatches:</span>
                      {recentSwatches.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          title={`Apply ${hex}`}
                          onClick={() => onApplySwatchColor(hex)}
                          style={{
                            width: 15,
                            height: 15,
                            borderRadius: 3,
                            background: hex,
                            border: "1px solid rgba(255,255,255,0.3)",
                            cursor: "pointer",
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* PHOTO PROPERTIES */}
                {selectedEl.type === "photo" && (
                  <>
                    <div>
                      <div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase", marginBottom: 5 }}>
                        Photo Mask Shape
                      </div>
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 4 }}>
                        {MASK_SHAPES.map((ms) => {
                          const on = (selectedEl.maskShape ?? "rect") === ms.id;
                          return (
                            <button
                              key={ms.id}
                              type="button"
                              onClick={() => onUpdateElement(selectedEl.id, { maskShape: ms.id }, true)}
                              style={{
                                padding: "5px 2px",
                                borderRadius: 5,
                                fontSize: 10,
                                fontWeight: on ? 700 : 500,
                                border: on ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                                background: on ? "rgba(56,189,248,0.18)" : "rgba(255,255,255,0.03)",
                                color: on ? "#ffffff" : "#94a3b8",
                                cursor: "pointer",
                              }}
                            >
                              {ms.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => onAutoFitPhoto(selectedEl)}
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid rgba(56,189,248,0.4)",
                          background: "rgba(56,189,248,0.12)",
                          color: "#bae6fd",
                          fontSize: 10.5,
                          fontWeight: 600,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 4,
                        }}
                      >
                        <Maximize2 size={11} /> Auto-Fit Ratio
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateElement(selectedEl.id, { panX: 0, panY: 0, zoom: 1 }, true)}
                        style={{
                          padding: "6px 8px",
                          borderRadius: 6,
                          border: "1px solid rgba(255,255,255,0.12)",
                          background: "rgba(255,255,255,0.04)",
                          color: "#cbd5e1",
                          fontSize: 10.5,
                          cursor: "pointer",
                        }}
                      >
                        Reset Pan/Zoom
                      </button>
                    </div>

                    <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 2 }}>
                      <span>Inner Zoom ({selectedEl.zoom.toFixed(2)}×)</span>
                      <input
                        type="range"
                        min={1}
                        max={4}
                        step={0.05}
                        value={selectedEl.zoom}
                        onChange={(e) => onUpdateElement(selectedEl.id, { zoom: Number(e.target.value) }, false)}
                      />
                    </label>

                    {(selectedEl.maskShape ?? "rect") === "rect" && (
                      <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 2 }}>
                        <span>Corner Radius ({selectedEl.radiusPx})</span>
                        <input
                          type="range"
                          min={0}
                          max={120}
                          step={2}
                          value={selectedEl.radiusPx}
                          onChange={(e) => onUpdateElement(selectedEl.id, { radiusPx: Number(e.target.value) }, false)}
                        />
                      </label>
                    )}

                    <div style={{ display: "grid", gridTemplateColumns: "1fr auto", gap: 8, alignItems: "end" }}>
                      <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 2 }}>
                        <span>Border ({selectedEl.borderWidth})</span>
                        <input
                          type="range"
                          min={0}
                          max={24}
                          step={1}
                          value={selectedEl.borderWidth}
                          onChange={(e) => onUpdateElement(selectedEl.id, { borderWidth: Number(e.target.value) }, false)}
                        />
                      </label>
                      <input
                        type="color"
                        value={selectedEl.borderColor}
                        onChange={(e) => onUpdateElement(selectedEl.id, { borderColor: e.target.value }, true)}
                        style={{ width: 30, height: 26, border: "none", background: "transparent", cursor: "pointer" }}
                      />
                    </div>

                    <label style={{ fontSize: 11, color: "#cbd5e1", display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={selectedEl.shadow}
                        onChange={(e) => onUpdateElement(selectedEl.id, { shadow: e.target.checked }, true)}
                      />
                      Drop Shadow
                    </label>

                    {/* 1-Click Add Text Style Overlay directly onto this Photo */}
                    <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 8 }}>
                      <div style={{ fontSize: 9.5, color: "#38bdf8", fontWeight: 700, marginBottom: 4 }}>
                        + Add Text Style on {selectedEl.name}
                      </div>
                      <TextStyleGallery onApplyStyle={onApplyTextStyle} compact />
                    </div>
                  </>
                )}

                {/* TEXT PROPERTIES + 16+ TEXT STYLES + SYSTEM FONTS */}
                {selectedEl.type === "text" && (
                  <ProLayoutTextProperties
                    el={selectedEl}
                    systemFonts={systemFonts}
                    onEnsureFontLoaded={onEnsureFontLoaded}
                    onUpdate={(patch, pushUndo) => onUpdateElement(selectedEl.id, patch, pushUndo)}
                    onApplyStyle={onApplyTextStyle}
                  />
                )}

                {/* BRAND LOGO / IMAGE PROPERTIES */}
                {selectedEl.type === "image" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>
                      Watermark Tint
                    </div>
                    <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
                      {[
                        { label: "Original", val: "" },
                        { label: "White", val: "#ffffff" },
                        { label: "Black", val: "#000000" },
                        { label: "Gold", val: "#fbbf24" },
                      ].map((t) => {
                        const on = (selectedEl.tintColor ?? "") === t.val;
                        return (
                          <button
                            key={t.label}
                            type="button"
                            onClick={() => onUpdateElement(selectedEl.id, { tintColor: t.val || undefined }, true)}
                            style={{
                              flex: 1,
                              padding: "4px 4px",
                              borderRadius: 5,
                              fontSize: 10,
                              border: on ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.12)",
                              background: on ? "rgba(56,189,248,0.18)" : "rgba(255,255,255,0.03)",
                              color: "#e2e8f0",
                              cursor: "pointer",
                            }}
                          >
                            {t.label}
                          </button>
                        );
                      })}
                      <input
                        type="color"
                        value={selectedEl.tintColor || "#ffffff"}
                        onChange={(e) => onUpdateElement(selectedEl.id, { tintColor: e.target.value }, true)}
                        style={{ width: 26, height: 24, border: "none", background: "transparent", cursor: "pointer" }}
                      />
                    </div>
                  </div>
                )}

                {/* SHAPE PROPERTIES */}
                {selectedEl.type === "shape" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ display: "flex", gap: 5 }}>
                      {(["rect", "circle", "line"] as const).map((sk) => (
                        <button
                          key={sk}
                          type="button"
                          onClick={() => onUpdateElement(selectedEl.id, { shapeKind: sk }, true)}
                          style={{
                            flex: 1,
                            padding: "5px 0",
                            borderRadius: 5,
                            fontSize: 10.5,
                            textTransform: "capitalize",
                            border: selectedEl.shapeKind === sk ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.12)",
                            background: selectedEl.shapeKind === sk ? "rgba(56,189,248,0.18)" : "transparent",
                            color: "#e2e8f0",
                            cursor: "pointer",
                          }}
                        >
                          {sk}
                        </button>
                      ))}
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                      <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <span>Fill</span>
                        <input
                          type="color"
                          value={selectedEl.fillColor === "transparent" ? "#ffffff" : selectedEl.fillColor}
                          onChange={(e) => onUpdateElement(selectedEl.id, { fillColor: e.target.value }, true)}
                        />
                      </label>
                      <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <span>Stroke</span>
                        <input
                          type="color"
                          value={selectedEl.strokeColor === "transparent" ? "#ffffff" : selectedEl.strokeColor}
                          onChange={(e) => onUpdateElement(selectedEl.id, { strokeColor: e.target.value }, true)}
                        />
                      </label>
                    </div>
                  </div>
                )}

                {/* EXIF PROPERTIES + TEXT STYLES */}
                {selectedEl.type === "exif" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", alignItems: "center", gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={selectedEl.showCamera}
                        onChange={(e) => onUpdateElement(selectedEl.id, { showCamera: e.target.checked }, true)}
                      />
                      Show Camera Model
                    </label>
                    <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", alignItems: "center", gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={selectedEl.showLens}
                        onChange={(e) => onUpdateElement(selectedEl.id, { showLens: e.target.checked }, true)}
                      />
                      Show Lens
                    </label>
                    <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", alignItems: "center", gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={selectedEl.showExposure}
                        onChange={(e) => onUpdateElement(selectedEl.id, { showExposure: e.target.checked }, true)}
                      />
                      Show Exposure (mm / f / s / ISO)
                    </label>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 6 }}>
                      <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                        <span>Size ({selectedEl.fontSizePct.toFixed(1)}%)</span>
                        <input
                          type="range"
                          min={1.0}
                          max={6.0}
                          step={0.1}
                          value={selectedEl.fontSizePct}
                          onChange={(e) => onUpdateElement(selectedEl.id, { fontSizePct: Number(e.target.value) }, false)}
                          style={{ width: "100%", minWidth: 0 }}
                        />
                      </label>
                      <label style={{ fontSize: 10, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                        <span>Tracking ({selectedEl.letterSpacing ?? 1})</span>
                        <input
                          type="range"
                          min={0}
                          max={12}
                          step={0.5}
                          value={selectedEl.letterSpacing ?? 1}
                          onChange={(e) => onUpdateElement(selectedEl.id, { letterSpacing: Number(e.target.value) }, false)}
                          style={{ width: "100%", minWidth: 0 }}
                        />
                      </label>
                    </div>
                    <SystemFontPicker
                      fontFamily={selectedEl.fontFamily ?? "mono"}
                      fontId={selectedEl.fontId}
                      fontDisplayName={selectedEl.fontDisplayName}
                      systemFonts={systemFonts}
                      onEnsureFontLoaded={onEnsureFontLoaded}
                      onChange={(patch) => onUpdateElement(selectedEl.id, patch, true)}
                    />
                    <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 8 }}>
                      <TextStyleGallery onApplyStyle={onApplyTextStyle} selectedTextEl={selectedEl} compact />
                    </div>
                    <TextStyleEffectsEditor
                      el={selectedEl}
                      onUpdate={(patch, pushUndo) => onUpdateElement(selectedEl.id, patch, pushUndo)}
                    />
                  </div>
                )}
              </div>
            ) : (
              /* PAGE BACKGROUND (4 MODES) */
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>
                  Page Background
                </div>

                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 4 }}>
                  {BG_MODES.map((m) => {
                    const on = bgMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          if (m.id === "gradient") {
                            onUpdatePage(
                              {
                                bgMode: "gradient",
                                bgGradient: page.bgGradient || `${page.bgColor},#0f172a`,
                                bgGradientAngle: page.bgGradientAngle ?? 160,
                              },
                              true
                            );
                          } else if (m.id === "texture") {
                            onUpdatePage({ bgMode: "texture", bgTexture: page.bgTexture ?? "paper_warm" }, true);
                          } else if (m.id === "blur_photo") {
                            onUpdatePage({ bgMode: "blur_photo", bgOverlayOpacity: page.bgOverlayOpacity ?? 0.35 }, true);
                          } else {
                            onUpdatePage({ bgMode: "solid", bgGradient: undefined }, true);
                          }
                        }}
                        style={{
                          padding: "5px 2px",
                          borderRadius: 5,
                          fontSize: 10,
                          fontWeight: on ? 700 : 500,
                          border: on ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                          background: on ? "rgba(56,189,248,0.18)" : "rgba(255,255,255,0.03)",
                          color: on ? "#ffffff" : "#94a3b8",
                          cursor: "pointer",
                        }}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>

                {/* Base / Tint Color */}
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span style={{ fontSize: 11, color: "#cbd5e1" }}>
                    {bgMode === "blur_photo" ? "Overlay Scrim Color" : "Primary Color"}
                  </span>
                  <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                    {["#ffffff", "#f7f3ec", "#101216", "#0f172a"].map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => onUpdatePage({ bgColor: hex }, true)}
                        style={{
                          width: 18,
                          height: 18,
                          borderRadius: 4,
                          background: hex,
                          border: page.bgColor === hex ? "2px solid #38bdf8" : "1px solid rgba(255,255,255,0.25)",
                          cursor: "pointer",
                        }}
                      />
                    ))}
                    <input
                      type="color"
                      value={page.bgColor}
                      onChange={(e) => onUpdatePage({ bgColor: e.target.value }, true)}
                      style={{ width: 26, height: 22, border: "none", background: "transparent", cursor: "pointer" }}
                    />
                  </div>
                </div>

                {bgMode === "gradient" && (
                  <>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                      <span style={{ fontSize: 11, color: "#cbd5e1" }}>End Color</span>
                      <input
                        type="color"
                        value={(page.bgGradient?.split(",")[1] || "#0f172a").trim()}
                        onChange={(e) => {
                          const start = (page.bgGradient?.split(",")[0] || page.bgColor).trim();
                          onUpdatePage({ bgGradient: `${start},${e.target.value}` }, true);
                        }}
                        style={{ width: 32, height: 24, border: "none", background: "transparent", cursor: "pointer" }}
                      />
                    </div>
                    <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 2 }}>
                      <span>Gradient Angle ({Math.round(page.bgGradientAngle ?? 180)}°)</span>
                      <input
                        type="range"
                        min={0}
                        max={360}
                        step={5}
                        value={page.bgGradientAngle ?? 180}
                        onChange={(e) => onUpdatePage({ bgGradientAngle: Number(e.target.value) }, false)}
                      />
                    </label>
                  </>
                )}

                {bgMode === "blur_photo" && (
                  <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 2 }}>
                    <span>Dim Overlay ({Math.round((page.bgOverlayOpacity ?? 0.35) * 100)}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={0.85}
                      step={0.05}
                      value={page.bgOverlayOpacity ?? 0.35}
                      onChange={(e) => onUpdatePage({ bgOverlayOpacity: Number(e.target.value) }, false)}
                    />
                  </label>
                )}

                {bgMode === "texture" && (
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                    {BG_TEXTURES.map((txItem) => {
                      const on = (page.bgTexture ?? "paper_warm") === txItem.id;
                      return (
                        <button
                          key={txItem.id}
                          type="button"
                          onClick={() => onUpdatePage({ bgTexture: txItem.id }, true)}
                          style={{
                            padding: "6px 8px",
                            borderRadius: 6,
                            fontSize: 10.5,
                            fontWeight: on ? 700 : 500,
                            border: on ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.1)",
                            background: on ? "rgba(56,189,248,0.16)" : "rgba(255,255,255,0.03)",
                            color: on ? "#bae6fd" : "#cbd5e1",
                            cursor: "pointer",
                          }}
                        >
                          {txItem.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {/* ================= TAB 4: BRAND ASSETS, LAYERS & EXPORT ================= */}
        {tab === "layers" && (
          <>
            {/* Brand Assets Library */}
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>
                  Brand Assets / Logos ({brandAssets.length})
                </span>
                <button
                  type="button"
                  disabled={uploadingAsset}
                  onClick={() => assetFileRef.current?.click()}
                  style={{
                    padding: "3px 8px",
                    borderRadius: 5,
                    border: "1px solid rgba(56,189,248,0.4)",
                    background: "rgba(56,189,248,0.14)",
                    color: "#bae6fd",
                    fontSize: 10,
                    fontWeight: 600,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <Upload size={11} /> {uploadingAsset ? "Uploading..." : "Upload PNG"}
                </button>
                <input
                  ref={assetFileRef}
                  type="file"
                  accept=".png,.webp,.svg,.jpg,.jpeg"
                  style={{ display: "none" }}
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setUploadingAsset(true);
                    try {
                      await onUploadBrandAsset(f);
                    } finally {
                      setUploadingAsset(false);
                      e.currentTarget.value = "";
                    }
                  }}
                />
              </div>

              {brandAssets.length === 0 ? (
                <div style={{ fontSize: 10.5, color: "#64748b", padding: "8px 10px", borderRadius: 6, background: "rgba(255,255,255,0.02)", border: "1px dashed rgba(255,255,255,0.1)" }}>
                  อัปโหลดโลโก้ / ลายน้ำ PNG ไว้ที่นี่เพื่อคลิกวางได้ทุกหน้า
                </div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
                  {brandAssets.map((a) => (
                    <div
                      key={a.id}
                      style={{
                        position: "relative",
                        borderRadius: 6,
                        border: "1px solid rgba(255,255,255,0.1)",
                        background: "repeating-conic-gradient(#1e232d 0% 25%, #151921 0% 50%) 50% / 10px 10px",
                        padding: 4,
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        gap: 3,
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => onAddBrandAssetToCanvas(a)}
                        title={`Add ${a.name} to canvas`}
                        style={{
                          width: "100%",
                          height: 44,
                          border: "none",
                          background: "transparent",
                          cursor: "pointer",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <img
                          src={studioApi.getBrandAssetFileUrl(a.id)}
                          alt={a.name}
                          style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteBrandAsset(a.id)}
                        title="Delete asset"
                        style={{
                          position: "absolute",
                          top: 2,
                          right: 2,
                          background: "rgba(0,0,0,0.65)",
                          border: "none",
                          color: "#fca5a5",
                          borderRadius: 4,
                          padding: 2,
                          cursor: "pointer",
                        }}
                      >
                        <Trash2 size={9} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Layer Stack (Photoshop Drag-and-Drop Reorder + Double-Click Rename) */}
            <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 4 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
                <span style={{ fontSize: 10, fontWeight: 700, color: "#94a3b8", textTransform: "uppercase" }}>
                  Layers ({sortedLayersDesc.length})
                </span>
                <span style={{ fontSize: 9, color: "#64748b" }}>Drag to reorder · Dbl-click rename</span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 3, maxHeight: 200, overflowY: "auto" }}>
                {sortedLayersDesc.map((el) => {
                  const sel = selectedIds.includes(el.id);
                  const isOver = dragOverLayerId === el.id && dragLayerId !== el.id;
                  const isRenaming = renamingLayerId === el.id;
                  return (
                    <div
                      key={el.id}
                      draggable={!isRenaming}
                      onDragStart={(e) => {
                        setDragLayerId(el.id);
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragLayerId && dragLayerId !== el.id) setDragOverLayerId(el.id);
                      }}
                      onDragLeave={() => {
                        if (dragOverLayerId === el.id) setDragOverLayerId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragLayerId && dragLayerId !== el.id) {
                          onReorderLayer(dragLayerId, el.id);
                        }
                        setDragLayerId(null);
                        setDragOverLayerId(null);
                      }}
                      onDragEnd={() => {
                        setDragLayerId(null);
                        setDragOverLayerId(null);
                      }}
                      onClick={() => onSelectElement(el.id)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "5px 7px",
                        borderRadius: 6,
                        cursor: "pointer",
                        background: sel ? "rgba(56,189,248,0.16)" : "rgba(255,255,255,0.03)",
                        border: sel ? "1px solid rgba(56,189,248,0.45)" : "1px solid rgba(255,255,255,0.06)",
                        borderTop: isOver ? "2px solid #38bdf8" : undefined,
                      }}
                    >
                      <GripVertical size={11} style={{ color: "#475569", flexShrink: 0, cursor: "grab" }} />
                      <ImageIcon size={11} style={{ color: sel ? "#38bdf8" : "#64748b", flexShrink: 0 }} />
                      {isRenaming ? (
                        <input
                          autoFocus
                          type="text"
                          value={renameDraft}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => {
                            if (renameDraft.trim()) onUpdateElement(el.id, { name: renameDraft.trim() }, true);
                            setRenamingLayerId(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              if (renameDraft.trim()) onUpdateElement(el.id, { name: renameDraft.trim() }, true);
                              setRenamingLayerId(null);
                            } else if (e.key === "Escape") {
                              setRenamingLayerId(null);
                            }
                          }}
                          style={{
                            flex: 1,
                            background: "#0b0e14",
                            color: "#ffffff",
                            border: "1px solid #38bdf8",
                            borderRadius: 4,
                            padding: "1px 4px",
                            fontSize: 11,
                          }}
                        />
                      ) : (
                        <span
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setRenamingLayerId(el.id);
                            setRenameDraft(el.name);
                          }}
                          style={{ flex: 1, fontSize: 11, color: "#e2e8f0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                        >
                          {el.name}
                        </span>
                      )}
                      {el.blendMode && el.blendMode !== "normal" && (
                        <span style={{ fontSize: 8, padding: "1px 4px", borderRadius: 3, background: "rgba(56,189,248,0.18)", color: "#7dd3fc", textTransform: "uppercase" }}>
                          {el.blendMode.slice(0, 3)}
                        </span>
                      )}
                      {el.groupId && (
                        <span style={{ fontSize: 8.5, padding: "1px 4px", borderRadius: 3, background: "rgba(168,85,247,0.22)", color: "#d8b4fe" }}>
                          GRP
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveLayer(el.id, "up");
                        }}
                        style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", padding: 1 }}
                      >
                        <ArrowUp size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveLayer(el.id, "down");
                        }}
                        style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", padding: 1 }}
                      >
                        <ArrowDown size={11} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateElement(el.id, { hidden: !el.hidden }, true);
                        }}
                        style={{ background: "transparent", border: "none", color: el.hidden ? "#ef4444" : "#94a3b8", cursor: "pointer", padding: 1 }}
                      >
                        {el.hidden ? <EyeOff size={11} /> : <Eye size={11} />}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateElement(el.id, { locked: !el.locked }, true);
                        }}
                        style={{ background: "transparent", border: "none", color: el.locked ? "#f59e0b" : "#94a3b8", cursor: "pointer", padding: 1 }}
                      >
                        {el.locked ? <Lock size={11} /> : <Unlock size={11} />}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 300 DPI Export Panel */}
            <div style={{ borderTop: "1px solid rgba(255,255,255,0.08)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: "#34d399", textTransform: "uppercase" }}>
                300 DPI Print & Social Export
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 4 }}>
                {(["jpeg", "png", "pdf"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => onExportFormatChange(f)}
                    style={{
                      padding: "5px 0",
                      borderRadius: 5,
                      fontSize: 10.5,
                      fontWeight: exportFormat === f ? 700 : 500,
                      textTransform: "uppercase",
                      border: exportFormat === f ? "1px solid #34d399" : "1px solid rgba(255,255,255,0.12)",
                      background: exportFormat === f ? "rgba(52,211,153,0.16)" : "transparent",
                      color: exportFormat === f ? "#a7f3d0" : "#94a3b8",
                      cursor: "pointer",
                    }}
                  >
                    {f === "pdf" ? "PDF Book" : f}
                  </button>
                ))}
              </div>

              {exportFormat === "jpeg" && (
                <label style={{ fontSize: 10.5, color: "#cbd5e1", display: "flex", flexDirection: "column", gap: 2 }}>
                  <span>JPEG Quality ({exportQuality}%)</span>
                  <input
                    type="range"
                    min={70}
                    max={100}
                    value={exportQuality}
                    onChange={(e) => onExportQualityChange(Number(e.target.value))}
                  />
                </label>
              )}

              <label style={{ fontSize: 11, color: "#cbd5e1", display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={includeCropMarks}
                  onChange={(e) => onIncludeCropMarksChange(e.target.checked)}
                />
                Include Print Bleed & Crop Marks
              </label>

              <input
                type="text"
                value={exportPrefix}
                onChange={(e) => onExportPrefixChange(e.target.value)}
                placeholder="Filename prefix"
                style={{
                  background: "#0b0e14",
                  color: "#e2e8f0",
                  border: "1px solid rgba(255,255,255,0.12)",
                  borderRadius: 6,
                  padding: "5px 8px",
                  fontSize: 11,
                }}
              />

              <div style={{ display: "flex", gap: 4 }}>
                <input
                  type="text"
                  value={outputDir}
                  onChange={(e) => onOutputDirChange(e.target.value)}
                  placeholder="Default exports/pro_layout"
                  style={{
                    flex: 1,
                    background: "#0b0e14",
                    color: "#cbd5e1",
                    border: "1px solid rgba(255,255,255,0.12)",
                    borderRadius: 6,
                    padding: "5px 8px",
                    fontSize: 10.5,
                  }}
                />
                {onPickOutputDir && (
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await onPickOutputDir();
                      if (picked) onOutputDirChange(picked);
                    }}
                    style={{
                      padding: "5px 8px",
                      borderRadius: 6,
                      border: "1px solid rgba(255,255,255,0.14)",
                      background: "rgba(255,255,255,0.05)",
                      color: "#e2e8f0",
                      cursor: "pointer",
                    }}
                    title="Browse Output Folder"
                  >
                    <FolderOpen size={12} />
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={exporting}
                onClick={onRunExport}
                style={{
                  padding: "9px 12px",
                  borderRadius: 7,
                  border: "none",
                  background: exporting ? "#334155" : "linear-gradient(135deg, #10b981, #059669)",
                  color: "#ffffff",
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: exporting ? "wait" : "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                }}
              >
                <Download size={14} />
                {exporting ? "Rendering 300 DPI..." : `Export ${doc.pages.length} Page(s) · ${doc.dpi} DPI`}
              </button>

              {exportError && (
                <div style={{ fontSize: 10.5, color: "#fca5a5", background: "rgba(239,68,68,0.12)", padding: "6px 8px", borderRadius: 6 }}>
                  {exportError}
                </div>
              )}

              {exportResult && (
                <div style={{ fontSize: 10.5, color: "#86efac", background: "rgba(16,185,129,0.12)", padding: "6px 8px", borderRadius: 6 }}>
                  Exported {exportResult.outputs.length} file(s) ({exportResult.pageCount}p) to {exportResult.outputDir}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
