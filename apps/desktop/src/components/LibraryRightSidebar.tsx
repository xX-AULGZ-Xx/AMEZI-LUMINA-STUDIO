import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  Flag,
  SlidersHorizontal,
  Star,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import type { CatalogItem } from "../types/studio";
import { getRecipeEditStatus } from "../utils/recipeBadges";

const COLOR_LABELS: { id: string; hex: string; label: string }[] = [
  { id: "red", hex: "#ef4444", label: "Red (6)" },
  { id: "yellow", hex: "#eab308", label: "Yellow (7)" },
  { id: "green", hex: "#22c55e", label: "Green (8)" },
  { id: "blue", hex: "#3b82f6", label: "Blue (9)" },
  { id: "purple", hex: "#a855f7", label: "Purple" },
];

function extractParentFolderName(filePath: string): string {
  const norm = filePath.replace(/\//g, "\\");
  const idx = norm.lastIndexOf("\\");
  if (idx <= 0) return "—";
  const dir = norm.slice(0, idx);
  const prev = dir.lastIndexOf("\\");
  return prev >= 0 ? dir.slice(prev + 1) : dir;
}

function formatFileType(fileName: string): string {
  const ext = fileName.split(".").pop()?.toUpperCase() ?? "";
  if (["CR2", "CR3", "NEF", "ARW", "DNG", "RAF", "ORF", "RW2", "PEF"].includes(ext)) {
    return `RAW (${ext})`;
  }
  return ext || "Image";
}

function formatCaptureTime(raw: string | null): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function drawHistogramFromImage(canvas: HTMLCanvasElement, img: HTMLImageElement): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const sampleW = 160;
  const sampleH = 120;
  const off = document.createElement("canvas");
  off.width = sampleW;
  off.height = sampleH;
  const octx = off.getContext("2d", { willReadFrequently: true });
  if (!octx) return;

  octx.drawImage(img, 0, 0, sampleW, sampleH);
  let data: Uint8ClampedArray;
  try {
    data = octx.getImageData(0, 0, sampleW, sampleH).data;
  } catch {
    return;
  }

  const bins = 64;
  const rHist = new Float32Array(bins);
  const gHist = new Float32Array(bins);
  const bHist = new Float32Array(bins);
  const lHist = new Float32Array(bins);

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const l = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    rHist[r >> 2] += 1;
    gHist[g >> 2] += 1;
    bHist[b >> 2] += 1;
    lHist[l >> 2] += 1;
  }

  // Normalize ignoring extreme pure black/white spike clipping so midtones stay readable
  let maxVal = 1;
  for (let i = 2; i < bins - 2; i++) {
    if (rHist[i] > maxVal) maxVal = rHist[i];
    if (gHist[i] > maxVal) maxVal = gHist[i];
    if (bHist[i] > maxVal) maxVal = bHist[i];
    if (lHist[i] > maxVal) maxVal = lHist[i];
  }
  maxVal *= 1.08;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Lightroom 5-zone subtle vertical tonal dividers (Blacks | Shadows | Exposure | Highlights | Whites)
  ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
  ctx.lineWidth = 1;
  for (let z = 1; z < 5; z++) {
    const x = Math.round((w * z) / 5) + 0.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }

  const drawChannel = (arr: Float32Array, fill: string, stroke: string) => {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i < bins; i++) {
      const x = (i / (bins - 1)) * w;
      const v = Math.min(1, arr[i] / maxVal);
      const y = h - v * (h - 6);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  };

  ctx.globalCompositeOperation = "screen";
  drawChannel(rHist, "rgba(239, 68, 68, 0.36)", "rgba(248, 113, 113, 0.65)");
  drawChannel(gHist, "rgba(34, 197, 94, 0.36)", "rgba(74, 222, 128, 0.65)");
  drawChannel(bHist, "rgba(59, 130, 246, 0.38)", "rgba(96, 165, 250, 0.7)");
  ctx.globalCompositeOperation = "source-over";
  drawChannel(lHist, "rgba(226, 232, 240, 0.14)", "rgba(226, 232, 240, 0.38)");
}

export interface LibraryRightSidebarProps {
  width: number;
  activeItem: CatalogItem | null;
  activeThumbUrl: string | null;
  selectedCount: number;
  catalogKeywords: string[];
  onCreateVirtualCopy: (itemId: string) => void;
  onOpenDevelop: () => void;
  onOpenSyncModal: () => void;
  onSetPickFlag: (flag: "pick" | "reject" | "unflagged") => void;
  onSetRating: (rating: number) => void;
  onSetColorLabel: (color: string) => void;
  onAddKeyword: (assetId: string, keyword: string) => void;
}

export const LibraryRightSidebar: React.FC<LibraryRightSidebarProps> = ({
  width,
  activeItem,
  activeThumbUrl,
  selectedCount,
  catalogKeywords,
  onCreateVirtualCopy,
  onOpenDevelop,
  onOpenSyncModal,
  onSetPickFlag,
  onSetRating,
  onSetColorLabel,
  onAddKeyword,
}) => {
  const [histoOpen, setHistoOpen] = useState(true);
  const [quickOpen, setQuickOpen] = useState(true);
  const [kwOpen, setKwOpen] = useState(true);
  const [metaOpen, setMetaOpen] = useState(true);
  const [newKeyword, setNewKeyword] = useState("");
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!activeThumbUrl || !histoOpen) {
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!cancelled && canvasRef.current) {
        drawHistogramFromImage(canvasRef.current, img);
      }
    };
    img.src = activeThumbUrl;
    return () => {
      cancelled = true;
    };
  }, [activeThumbUrl, histoOpen]);

  const editStatus = useMemo(
    () => (activeItem ? getRecipeEditStatus(activeItem.recipe) : null),
    [activeItem]
  );

  const suggestedKeywords = useMemo(() => {
    if (!activeItem) return [];
    const existing = new Set(activeItem.keywords.map((k) => k.toLowerCase()));
    return catalogKeywords.filter((k) => !existing.has(k.toLowerCase())).slice(0, 10);
  }, [activeItem, catalogKeywords]);

  const handleSubmitKeywords = () => {
    if (!activeItem || !newKeyword.trim()) return;
    const parts = newKeyword
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    for (const kw of parts) {
      onAddKeyword(activeItem.assetId, kw);
    }
    setNewKeyword("");
  };

  const mpText =
    activeItem && activeItem.width > 0 && activeItem.height > 0
      ? `${((activeItem.width * activeItem.height) / 1_000_000).toFixed(1)} MP`
      : null;

  return (
    <aside className="sidebar-right lr-sidebar" style={{ width, borderRight: "none" }}>
      {/* ===== 1. HISTOGRAM ===== */}
      <section className="lr-panel">
        <div className="lr-panel-header" onClick={() => setHistoOpen((v) => !v)}>
          <span className="lr-panel-title-wrap">
            {histoOpen ? (
              <ChevronDown size={12} className="lr-panel-chevron" />
            ) : (
              <ChevronRight size={12} className="lr-panel-chevron" />
            )}
            <span>Histogram</span>
          </span>
          {selectedCount > 1 && (
            <span style={{ fontSize: 10, color: "var(--accent)", fontWeight: 600 }}>
              {selectedCount} selected
            </span>
          )}
        </div>

        {histoOpen && (
          <div className="lr-panel-body">
            <div className="lr-histo-wrap">
              <canvas
                ref={canvasRef}
                width={260}
                height={82}
                className="lr-histo-canvas"
              />
            </div>
            {activeItem ? (
              <div className="lr-histo-exif">
                <span>{activeItem.iso ? `ISO ${activeItem.iso}` : "ISO —"}</span>
                <span>{activeItem.focalLength ? `${activeItem.focalLength} mm` : "— mm"}</span>
                <span>{activeItem.aperture ? `f/${activeItem.aperture}` : "f/—"}</span>
                <span>{activeItem.shutter ? `${activeItem.shutter} sec` : "— sec"}</span>
              </div>
            ) : (
              <div style={{ fontSize: 10.5, color: "var(--text-2)", textAlign: "center", padding: "2px 0" }}>
                No photo selected
              </div>
            )}
          </div>
        )}
      </section>

      {/* ===== 2. QUICK DEVELOP & CULLING ===== */}
      <section className="lr-panel">
        <div className="lr-panel-header" onClick={() => setQuickOpen((v) => !v)}>
          <span className="lr-panel-title-wrap">
            {quickOpen ? (
              <ChevronDown size={12} className="lr-panel-chevron" />
            ) : (
              <ChevronRight size={12} className="lr-panel-chevron" />
            )}
            <span>Quick Actions</span>
          </span>
          {editStatus && (
            <span
              style={{
                fontSize: 9.5,
                fontWeight: 600,
                color: editStatus.anyEdited ? "#fbbf24" : "var(--text-2)",
              }}
            >
              {editStatus.anyEdited ? "Edited" : "Original"}
            </span>
          )}
        </div>

        {quickOpen && (
          <div className="lr-panel-body">
            {activeItem ? (
              <div className="lr-cull-grid">
                {/* Flag */}
                <div className="lr-cull-row">
                  <span className="lr-cull-label">Flag</span>
                  <div className="lr-seg-group">
                    <button
                      type="button"
                      className={`lr-seg-btn ${activeItem.pickFlag === "pick" ? "active-pick" : ""}`}
                      onClick={() => onSetPickFlag("pick")}
                      title="Pick (P)"
                    >
                      <Flag size={10} /> Pick
                    </button>
                    <button
                      type="button"
                      className={`lr-seg-btn ${activeItem.pickFlag === "unflagged" ? "active" : ""}`}
                      onClick={() => onSetPickFlag("unflagged")}
                      title="Unflag (U)"
                    >
                      None
                    </button>
                    <button
                      type="button"
                      className={`lr-seg-btn ${activeItem.pickFlag === "reject" ? "active-reject" : ""}`}
                      onClick={() => onSetPickFlag("reject")}
                      title="Reject (X)"
                    >
                      <Trash2 size={10} /> Reject
                    </button>
                  </div>
                </div>

                {/* Rating */}
                <div className="lr-cull-row">
                  <span className="lr-cull-label">Rating</span>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                    {[1, 2, 3, 4, 5].map((n) => {
                      const filled = activeItem.rating >= n;
                      return (
                        <button
                          key={n}
                          type="button"
                          className="lr-icon-btn"
                          style={{ width: 20, height: 20 }}
                          onClick={() => onSetRating(activeItem.rating === n ? 0 : n)}
                          title={`Set ${n} star${n > 1 ? "s" : ""} (${n})`}
                        >
                          <Star
                            size={12}
                            fill={filled ? "#fbbf24" : "none"}
                            color={filled ? "#fbbf24" : "var(--text-2)"}
                          />
                        </button>
                      );
                    })}
                    {activeItem.rating > 0 && (
                      <button
                        type="button"
                        className="lr-icon-btn"
                        style={{ width: 16, height: 16, marginLeft: 2 }}
                        onClick={() => onSetRating(0)}
                        title="Clear Rating (0)"
                      >
                        <X size={10} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Color Label */}
                <div className="lr-cull-row">
                  <span className="lr-cull-label">Label</span>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    {COLOR_LABELS.map((c) => {
                      const active = activeItem.colorLabel === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => onSetColorLabel(active ? "" : c.id)}
                          title={c.label}
                          style={{
                            width: 13,
                            height: 13,
                            borderRadius: 3,
                            border: active ? "2px solid #ffffff" : "1px solid rgba(255,255,255,0.22)",
                            background: c.hex,
                            opacity: active ? 1 : 0.65,
                            cursor: "pointer",
                            padding: 0,
                          }}
                        />
                      );
                    })}
                    {activeItem.colorLabel && (
                      <button
                        type="button"
                        className="lr-icon-btn"
                        style={{ width: 16, height: 16 }}
                        onClick={() => onSetColorLabel("")}
                        title="Clear Color Label"
                      >
                        <X size={10} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Action buttons */}
                <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ flex: 1, justifyContent: "center", fontSize: 11, height: 26 }}
                    onClick={() => onCreateVirtualCopy(activeItem.id)}
                    title="Create non-destructive Virtual Copy (Ctrl+')"
                  >
                    <CopyPlus size={12} /> Virtual Copy
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ flex: 1, justifyContent: "center", fontSize: 11, height: 26 }}
                    onClick={onOpenDevelop}
                    title="Open in Develop module (D)"
                  >
                    Develop <ArrowRight size={12} />
                  </button>
                </div>

                {selectedCount > 1 && (
                  <button
                    type="button"
                    className="btn"
                    style={{ width: "100%", justifyContent: "center", fontSize: 11, height: 25 }}
                    onClick={onOpenSyncModal}
                    title="Sync Develop settings across selected photos"
                  >
                    <SlidersHorizontal size={11} /> Sync Settings ({selectedCount} photos)...
                  </button>
                )}
              </div>
            ) : (
              <div style={{ fontSize: 11, color: "var(--text-2)", padding: "4px 12px" }}>
                Select a photo to rate, flag, or develop.
              </div>
            )}
          </div>
        )}
      </section>

      {/* ===== 3. KEYWORDING ===== */}
      <section className="lr-panel">
        <div className="lr-panel-header" onClick={() => setKwOpen((v) => !v)}>
          <span className="lr-panel-title-wrap">
            {kwOpen ? (
              <ChevronDown size={12} className="lr-panel-chevron" />
            ) : (
              <ChevronRight size={12} className="lr-panel-chevron" />
            )}
            <span>Keywording</span>
            {activeItem && activeItem.keywords.length > 0 && (
              <span style={{ fontSize: 10, color: "var(--text-2)", fontWeight: 500 }}>
                ({activeItem.keywords.length})
              </span>
            )}
          </span>
        </div>

        {kwOpen && (
          <div className="lr-panel-body">
            {activeItem ? (
              <>
                <div className="lr-kw-box">
                  {activeItem.keywords.length === 0 ? (
                    <span style={{ fontSize: 10.5, color: "var(--text-2)" }}>
                      No keywords assigned
                    </span>
                  ) : (
                    activeItem.keywords.map((kw) => (
                      <span key={kw} className="lr-kw-chip">
                        #{kw}
                      </span>
                    ))
                  )}
                </div>

                <div style={{ display: "flex", gap: 4, padding: "0 10px 4px" }}>
                  <input
                    className="input"
                    style={{ height: 24, fontSize: 11, padding: "2px 7px" }}
                    placeholder="Add keywords (comma separated)..."
                    value={newKeyword}
                    onChange={(e) => setNewKeyword(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSubmitKeywords();
                    }}
                  />
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 24, padding: "0 7px" }}
                    onClick={handleSubmitKeywords}
                    title="Add Keyword"
                  >
                    <Tag size={12} />
                  </button>
                </div>

                {suggestedKeywords.length > 0 && (
                  <div style={{ padding: "2px 10px 2px" }}>
                    <div style={{ fontSize: 9.5, color: "var(--text-2)", marginBottom: 4 }}>
                      Keyword Suggestions
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                      {suggestedKeywords.map((kw) => (
                        <button
                          key={kw}
                          type="button"
                          className="lr-kw-suggest"
                          onClick={() => onAddKeyword(activeItem.assetId, kw)}
                          title={`Add "${kw}" to photo`}
                        >
                          + {kw}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div style={{ fontSize: 11, color: "var(--text-2)", padding: "4px 12px" }}>
                Select a photo to tag keywords.
              </div>
            )}
          </div>
        )}
      </section>

      {/* ===== 4. METADATA ===== */}
      <section className="lr-panel">
        <div className="lr-panel-header" onClick={() => setMetaOpen((v) => !v)}>
          <span className="lr-panel-title-wrap">
            {metaOpen ? (
              <ChevronDown size={12} className="lr-panel-chevron" />
            ) : (
              <ChevronRight size={12} className="lr-panel-chevron" />
            )}
            <span>Metadata</span>
          </span>
          {activeItem && (
            <span style={{ fontSize: 9.5, color: "var(--text-2)", fontWeight: 600 }}>
              {formatFileType(activeItem.fileName)}
            </span>
          )}
        </div>

        {metaOpen && (
          <div className="lr-panel-body">
            {activeItem ? (
              <>
                <div className="lr-meta-grid">
                  <span className="lr-meta-key">File Name</span>
                  <span className="lr-meta-val" title={activeItem.filePath}>
                    {activeItem.fileName}
                  </span>

                  <span className="lr-meta-key">Copy Name</span>
                  <span className="lr-meta-val">{activeItem.copyName}</span>

                  <span className="lr-meta-key">Folder</span>
                  <span className="lr-meta-val" title={activeItem.filePath}>
                    {extractParentFolderName(activeItem.filePath)}
                  </span>

                  <span className="lr-meta-key">Dimensions</span>
                  <span className="lr-meta-val">
                    {activeItem.width} × {activeItem.height}
                    {mpText ? ` (${mpText})` : ""}
                  </span>

                  <span className="lr-meta-key">Capture Time</span>
                  <span className="lr-meta-val">{formatCaptureTime(activeItem.captureTime)}</span>

                  <span className="lr-meta-key">Exposure</span>
                  <span className="lr-meta-val">
                    {[
                      activeItem.shutter ? `${activeItem.shutter} sec` : null,
                      activeItem.aperture ? `at f/${activeItem.aperture}` : null,
                    ]
                      .filter(Boolean)
                      .join(" ") || "—"}
                  </span>

                  <span className="lr-meta-key">Focal Length</span>
                  <span className="lr-meta-val">
                    {activeItem.focalLength ? `${activeItem.focalLength} mm` : "—"}
                  </span>

                  <span className="lr-meta-key">ISO Speed</span>
                  <span className="lr-meta-val">
                    {activeItem.iso ? `ISO ${activeItem.iso}` : "—"}
                  </span>

                  <span className="lr-meta-key">Camera</span>
                  <span className="lr-meta-val">{activeItem.cameraModel ?? "—"}</span>

                  <span className="lr-meta-key">Lens</span>
                  <span className="lr-meta-val">{activeItem.lensModel ?? "—"}</span>
                </div>

                {activeItem.clientNote && (
                  <div
                    style={{
                      margin: "6px 10px 2px",
                      padding: "6px 8px",
                      borderRadius: 4,
                      background: "rgba(250, 204, 21, 0.12)",
                      border: "1px solid rgba(250, 204, 21, 0.32)",
                      color: "#fde68a",
                      fontSize: 11,
                      userSelect: "text",
                    }}
                  >
                    <strong>Client Note:</strong> {activeItem.clientNote}
                  </div>
                )}
              </>
            ) : (
              <div style={{ fontSize: 11, color: "var(--text-2)", padding: "4px 12px" }}>
                Select a photo to inspect metadata.
              </div>
            )}
          </div>
        )}
      </section>
    </aside>
  );
};
