import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Download,
  Film,
  Grid3X3,
  Layers,
  Printer,
  RefreshCw,
} from "lucide-react";
import { studioApi } from "../api/client";
import { Filmstrip } from "../components/Filmstrip";
import { ResizeHandle } from "../components/ResizeHandle";
import { useLayoutStore } from "../stores/layoutStore";
import { useStudioStore } from "../stores/studioStore";

type PrintMode = "contact_sheet" | "frame" | "carousel";

const BG_SWATCHES = [
  { label: "Pure White", hex: "#ffffff" },
  { label: "Warm Cream", hex: "#f7f4ee" },
  { label: "Gallery Gray", hex: "#e5e7eb" },
  { label: "Matte Black", hex: "#121214" },
];

export const PrintSocialView: React.FC = () => {
  const { items, activeId, selectedIds, toggleSelectId } = useStudioStore();
  const { filmstripHeight, filmstripOpen, setFilmstripHeight, toggleFilmstrip } = useLayoutStore();

  const [printMode, setPrintMode] = useState<PrintMode>("contact_sheet");
  const [useAllPhotos, setUseAllPhotos] = useState(false);

  // Contact Sheet state
  const [paperSize, setPaperSize] = useState("a4_portrait");
  const [dpi, setDpi] = useState(200);
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [marginPct, setMarginPct] = useState(5.0);
  const [gutterPct, setGutterPct] = useState(2.5);
  const [bgColor, setBgColor] = useState("#ffffff");
  const [headerTitle, setHeaderTitle] = useState("AMEZI LUMINA STUDIO — CONTACT SHEET");
  const [showFilename, setShowFilename] = useState(true);
  const [showExif, setShowExif] = useState(true);
  const [showPageNumber, setShowPageNumber] = useState(true);
  const [fitMode, setFitMode] = useState<"contain" | "cover">("contain");
  const [contactFormat, setContactFormat] = useState<"pdf" | "jpeg">("pdf");

  // Polaroid / Film / Gallery Mat state
  const [frameStyle, setFrameStyle] = useState<"polaroid" | "film_35mm" | "gallery_mat">("polaroid");
  const [borderScale, setBorderScale] = useState(1.0);
  const [caption, setCaption] = useState("AMEZI LUMINA STUDIO");
  const [aspectTarget, setAspectTarget] = useState<"original" | "4:5" | "1:1">("original");
  const [frameFormat, setFrameFormat] = useState<"jpeg" | "png">("jpeg");

  // IG Seamless Carousel state
  const [slideCount, setSlideCount] = useState(3);
  const [slideAspect, setSlideAspect] = useState<"4:5" | "1:1">("4:5");
  const [carouselLayout, setCarouselLayout] = useState<"panoramic_split" | "multi_strip">("panoramic_split");
  const [paddingPct, setPaddingPct] = useState(0);
  const [carouselFormat, setCarouselFormat] = useState<"jpeg" | "png">("jpeg");

  // Output & Preview state
  const [outputName, setOutputName] = useState("AMEZI_Print");
  const [outputDir, setOutputDir] = useState("");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewRev, setPreviewRev] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState<{
    outputDir: string;
    files: string[];
    count: number;
  } | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const prevUrlRef = useRef<string | null>(null);

  const targetItemIds = useMemo(() => {
    if (items.length === 0) return [];
    if (useAllPhotos) return items.map((it) => it.id);
    if (selectedIds.length > 0) return selectedIds;
    if (activeId) return [activeId];
    return [items[0].id];
  }, [items, activeId, selectedIds, useAllPhotos]);

  const requestPayload = useMemo(
    () => ({
      mode: printMode,
      itemIds: targetItemIds,
      outputDir: outputDir.trim() || null,
      outputName: outputName.trim() || "AMEZI_Print",
      paperSize,
      dpi,
      rows,
      cols,
      marginPct,
      gutterPct,
      bgColor,
      headerTitle,
      showFilename,
      showExif,
      showPageNumber,
      fitMode,
      contactFormat,
      frameStyle,
      borderScale,
      caption,
      aspectTarget,
      frameFormat,
      slideCount,
      slideAspect,
      carouselLayout,
      paddingPct,
      carouselFormat,
    }),
    [
      printMode,
      targetItemIds,
      outputDir,
      outputName,
      paperSize,
      dpi,
      rows,
      cols,
      marginPct,
      gutterPct,
      bgColor,
      headerTitle,
      showFilename,
      showExif,
      showPageNumber,
      fitMode,
      contactFormat,
      frameStyle,
      borderScale,
      caption,
      aspectTarget,
      frameFormat,
      slideCount,
      slideAspect,
      carouselLayout,
      paddingPct,
      carouselFormat,
    ]
  );

  useEffect(() => {
    if (targetItemIds.length === 0) {
      setPreviewUrl(null);
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      setPreviewLoading(true);
      setPreviewError(null);
      studioApi
        .renderPrintPreview(requestPayload, ctrl.signal)
        .then((blob) => {
          if (ctrl.signal.aborted) return;
          const url = URL.createObjectURL(blob);
          if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current);
          prevUrlRef.current = url;
          setPreviewUrl(url);
        })
        .catch((err) => {
          if (ctrl.signal.aborted) return;
          setPreviewError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setPreviewLoading(false);
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [requestPayload, previewRev, targetItemIds.length]);

  useEffect(() => {
    return () => {
      if (prevUrlRef.current) URL.revokeObjectURL(prevUrlRef.current);
    };
  }, []);

  const handleExport = async () => {
    if (targetItemIds.length === 0 || exporting) return;
    setExporting(true);
    setExportError(null);
    setExportResult(null);
    try {
      const res = await studioApi.exportPrintStudio(requestPayload);
      setExportResult({ outputDir: res.outputDir, files: res.files, count: res.count });
    } catch (err) {
      setExportError(err instanceof Error ? err.message : String(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, overflow: "hidden" }}>
      <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
        {/* Center WYSIWYG Stage */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, background: "#121316" }}>
          {/* Sub-Toolbar */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "8px 14px",
              borderBottom: "1px solid var(--border)",
              background: "var(--bg-1)",
              flexWrap: "wrap",
            }}
          >
            <button
              className={`btn ${printMode === "contact_sheet" ? "btn-primary" : ""}`}
              style={{ fontSize: 11.5, padding: "5px 10px" }}
              onClick={() => setPrintMode("contact_sheet")}
            >
              <Grid3X3 size={13} /> Contact Sheet (PDF/JPG)
            </button>
            <button
              className={`btn ${printMode === "frame" ? "btn-primary" : ""}`}
              style={{ fontSize: 11.5, padding: "5px 10px" }}
              onClick={() => setPrintMode("frame")}
            >
              <Film size={13} /> Polaroid &amp; Film Frame
            </button>
            <button
              className={`btn ${printMode === "carousel" ? "btn-primary" : ""}`}
              style={{ fontSize: 11.5, padding: "5px 10px" }}
              onClick={() => setPrintMode("carousel")}
            >
              <Layers size={13} /> IG Seamless Carousel
            </button>

            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
              <button
                className={`btn ${!useAllPhotos ? "btn-primary" : ""}`}
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => setUseAllPhotos(false)}
                title="Use currently selected filmstrip photos"
              >
                Selected ({selectedIds.length || (activeId ? 1 : 0)})
              </button>
              <button
                className={`btn ${useAllPhotos ? "btn-primary" : ""}`}
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => setUseAllPhotos(true)}
                title="Include all photos in the active catalog"
              >
                All ({items.length})
              </button>
              <button
                className="btn"
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => setPreviewRev((r) => r + 1)}
                title="Force refresh live preview"
              >
                <RefreshCw size={12} />
              </button>
            </div>
          </div>

          {/* Live Preview Canvas */}
          <div
            style={{
              flex: 1,
              position: "relative",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 24,
              overflow: "auto",
            }}
          >
            {items.length === 0 ? (
              <div style={{ color: "var(--text-2)", fontSize: 13 }}>
                Import photos into your catalog first to preview Contact Sheets, Frames, or Carousels.
              </div>
            ) : previewError ? (
              <div style={{ color: "#f87171", fontSize: 12.5, maxWidth: 460, textAlign: "center" }}>
                Preview error: {previewError}
              </div>
            ) : previewUrl ? (
              <img
                src={previewUrl}
                alt="Print & Social Live Preview"
                style={{
                  maxWidth: "100%",
                  maxHeight: "100%",
                  objectFit: "contain",
                  borderRadius: 4,
                  boxShadow: "0 18px 50px rgba(0, 0, 0, 0.55)",
                  opacity: previewLoading ? 0.72 : 1,
                  transition: "opacity 120ms ease",
                }}
              />
            ) : (
              <div style={{ color: "var(--text-2)", fontSize: 12.5 }}>Rendering WYSIWYG preview...</div>
            )}

            {previewLoading && (
              <div
                style={{
                  position: "absolute",
                  top: 14,
                  right: 14,
                  padding: "4px 10px",
                  borderRadius: 999,
                  background: "rgba(15, 23, 42, 0.85)",
                  border: "1px solid rgba(56, 189, 248, 0.35)",
                  color: "var(--accent)",
                  fontSize: 11,
                  fontWeight: 600,
                }}
              >
                Rendering preview...
              </div>
            )}
          </div>
        </div>

        {/* Right Settings & Export Inspector */}
        <aside
          className="sidebar-right"
          style={{
            width: 320,
            borderLeft: "1px solid var(--border)",
            display: "flex",
            flexDirection: "column",
            overflowY: "auto",
            padding: 12,
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 700 }}>
            <Printer size={15} color="var(--accent)" />
            <span>
              {printMode === "contact_sheet"
                ? "Contact Sheet Settings"
                : printMode === "frame"
                  ? "Polaroid & Film Frame"
                  : "Instagram Carousel"}
            </span>
          </div>

          {/* MODE 1: CONTACT SHEET */}
          {printMode === "contact_sheet" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                Paper Size
                <select
                  className="select"
                  value={paperSize}
                  onChange={(e) => setPaperSize(e.target.value)}
                >
                  <option value="a4_portrait">A4 Portrait (8.27 × 11.69 in)</option>
                  <option value="a4_landscape">A4 Landscape (11.69 × 8.27 in)</option>
                  <option value="letter_portrait">US Letter Portrait (8.5 × 11 in)</option>
                  <option value="letter_landscape">US Letter Landscape (11 × 8.5 in)</option>
                  <option value="square">Square Album Sheet (10 × 10 in)</option>
                </select>
              </label>

              <div>
                <div style={{ fontSize: 11.5, color: "var(--text-1)", marginBottom: 4 }}>Grid Layout</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 4 }}>
                  {[
                    [2, 2],
                    [3, 3],
                    [4, 4],
                    [5, 4],
                  ].map(([r, c]) => (
                    <button
                      key={`${r}x${c}`}
                      className={`btn ${rows === r && cols === c ? "btn-primary" : ""}`}
                      style={{ fontSize: 11, justifyContent: "center", padding: "4px 0" }}
                      onClick={() => {
                        setRows(r);
                        setCols(c);
                      }}
                    >
                      {c}×{r}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <label style={{ fontSize: 11, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 3 }}>
                  Columns: {cols}
                  <input type="range" min={1} max={6} value={cols} onChange={(e) => setCols(Number(e.target.value))} />
                </label>
                <label style={{ fontSize: 11, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 3 }}>
                  Rows: {rows}
                  <input type="range" min={1} max={6} value={rows} onChange={(e) => setRows(Number(e.target.value))} />
                </label>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <label style={{ fontSize: 11, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 3 }}>
                  Margin: {marginPct.toFixed(1)}%
                  <input
                    type="range"
                    min={2}
                    max={12}
                    step={0.5}
                    value={marginPct}
                    onChange={(e) => setMarginPct(Number(e.target.value))}
                  />
                </label>
                <label style={{ fontSize: 11, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 3 }}>
                  Gutter: {gutterPct.toFixed(1)}%
                  <input
                    type="range"
                    min={0.5}
                    max={6}
                    step={0.5}
                    value={gutterPct}
                    onChange={(e) => setGutterPct(Number(e.target.value))}
                  />
                </label>
              </div>

              <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                Header Title
                <input
                  className="input"
                  value={headerTitle}
                  onChange={(e) => setHeaderTitle(e.target.value)}
                  placeholder="Studio Contact Sheet Title"
                />
              </label>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                  Print DPI
                  <select className="select" value={dpi} onChange={(e) => setDpi(Number(e.target.value))}>
                    <option value={150}>150 DPI (Fast)</option>
                    <option value={200}>200 DPI (Standard)</option>
                    <option value={300}>300 DPI (Pro Print)</option>
                  </select>
                </label>
                <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                  Fit Mode
                  <select
                    className="select"
                    value={fitMode}
                    onChange={(e) => setFitMode(e.target.value as "contain" | "cover")}
                  >
                    <option value="contain">Fit Whole Photo</option>
                    <option value="cover">Fill Cell (Crop)</option>
                  </select>
                </label>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={showFilename} onChange={(e) => setShowFilename(e.target.checked)} />
                  <span>Show Filenames</span>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input type="checkbox" checked={showExif} onChange={(e) => setShowExif(e.target.checked)} />
                  <span>Show Camera / EXIF Info</span>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={showPageNumber}
                    onChange={(e) => setShowPageNumber(e.target.checked)}
                  />
                  <span>Show Page Numbers</span>
                </label>
              </div>

              <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                Output Format
                <select
                  className="select"
                  value={contactFormat}
                  onChange={(e) => setContactFormat(e.target.value as "pdf" | "jpeg")}
                >
                  <option value="pdf">Multi-Page PDF (.pdf)</option>
                  <option value="jpeg">High-Res JPG Sheets (.jpg)</option>
                </select>
              </label>
            </div>
          )}

          {/* MODE 2: POLAROID / FILM / GALLERY MAT */}
          {printMode === "frame" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 5 }}>
                {(
                  [
                    ["polaroid", "Polaroid"],
                    ["film_35mm", "35mm Film"],
                    ["gallery_mat", "Gallery Mat"],
                  ] as const
                ).map(([key, lbl]) => (
                  <button
                    key={key}
                    className={`btn ${frameStyle === key ? "btn-primary" : ""}`}
                    style={{ fontSize: 11, justifyContent: "center", padding: "6px 4px" }}
                    onClick={() => setFrameStyle(key)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                Border Scale: {Math.round(borderScale * 100)}%
                <input
                  type="range"
                  min={0.6}
                  max={1.6}
                  step={0.05}
                  value={borderScale}
                  onChange={(e) => setBorderScale(Number(e.target.value))}
                />
              </label>

              <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                Bottom Caption / Signature
                <input
                  className="input"
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="Optional caption or studio name"
                />
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
                <input type="checkbox" checked={showExif} onChange={(e) => setShowExif(e.target.checked)} />
                <span>Stamp EXIF (Camera · Lens · f-stop · ISO)</span>
              </label>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                  Social Aspect Pad
                  <select
                    className="select"
                    value={aspectTarget}
                    onChange={(e) => setAspectTarget(e.target.value as "original" | "4:5" | "1:1")}
                  >
                    <option value="original">Original Ratio</option>
                    <option value="4:5">4:5 Instagram</option>
                    <option value="1:1">1:1 Square</option>
                  </select>
                </label>
                <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                  Format
                  <select
                    className="select"
                    value={frameFormat}
                    onChange={(e) => setFrameFormat(e.target.value as "jpeg" | "png")}
                  >
                    <option value="jpeg">JPEG (94%)</option>
                    <option value="png">PNG (Lossless)</option>
                  </select>
                </label>
              </div>
            </div>
          )}

          {/* MODE 3: INSTAGRAM SEAMLESS CAROUSEL */}
          {printMode === "carousel" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                Number of Slides: <strong>{slideCount} slides</strong>
                <input
                  type="range"
                  min={2}
                  max={6}
                  step={1}
                  value={slideCount}
                  onChange={(e) => setSlideCount(Number(e.target.value))}
                />
              </label>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                  Slide Aspect
                  <select
                    className="select"
                    value={slideAspect}
                    onChange={(e) => setSlideAspect(e.target.value as "4:5" | "1:1")}
                  >
                    <option value="4:5">4:5 (1080×1350)</option>
                    <option value="1:1">1:1 (1080×1080)</option>
                  </select>
                </label>
                <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                  Format
                  <select
                    className="select"
                    value={carouselFormat}
                    onChange={(e) => setCarouselFormat(e.target.value as "jpeg" | "png")}
                  >
                    <option value="jpeg">JPEG (95%)</option>
                    <option value="png">PNG</option>
                  </select>
                </label>
              </div>

              <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                Carousel Layout
                <select
                  className="select"
                  value={carouselLayout}
                  onChange={(e) => setCarouselLayout(e.target.value as "panoramic_split" | "multi_strip")}
                >
                  <option value="panoramic_split">Split Active Photo Seamlessly</option>
                  <option value="multi_strip">Stitch Selected Photos Horizontally</option>
                </select>
              </label>

              <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                Outer Padding: {paddingPct}%
                <input
                  type="range"
                  min={0}
                  max={14}
                  step={1}
                  value={paddingPct}
                  onChange={(e) => setPaddingPct(Number(e.target.value))}
                />
              </label>
            </div>
          )}

          {/* Shared Paper / Mat Background Swatches */}
          {!(printMode === "frame" && frameStyle === "film_35mm") && (
            <div>
              <div style={{ fontSize: 11.5, color: "var(--text-1)", marginBottom: 6 }}>Paper / Background Color</div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {BG_SWATCHES.map((sw) => (
                  <button
                    key={sw.hex}
                    onClick={() => setBgColor(sw.hex)}
                    title={sw.label}
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: 6,
                      background: sw.hex,
                      border: bgColor === sw.hex ? "2px solid var(--accent)" : "1px solid var(--border)",
                      cursor: "pointer",
                    }}
                  />
                ))}
                <input
                  type="color"
                  value={bgColor}
                  onChange={(e) => setBgColor(e.target.value)}
                  style={{ width: 28, height: 26, border: "none", background: "transparent", cursor: "pointer" }}
                  title="Custom background color"
                />
              </div>
            </div>
          )}

          <hr style={{ border: "none", borderTop: "1px solid var(--border)", margin: "2px 0" }} />

          {/* Export Section */}
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
              Output Filename Prefix
              <input
                className="input"
                value={outputName}
                onChange={(e) => setOutputName(e.target.value)}
                placeholder="AMEZI_Print"
              />
            </label>
            <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
              Output Folder (Optional)
              <input
                className="input"
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder="Default: ~/.amezi_lumina/exports/print_studio"
              />
            </label>

            <button
              className="btn btn-primary"
              style={{ width: "100%", justifyContent: "center", padding: "9px 12px", fontWeight: 600 }}
              disabled={targetItemIds.length === 0 || exporting}
              onClick={handleExport}
            >
              <Download size={14} />{" "}
              {exporting
                ? "Rendering & Exporting..."
                : printMode === "contact_sheet"
                  ? `Export Contact Sheet (${targetItemIds.length} photos)`
                  : printMode === "frame"
                    ? `Export Framed Pack (${targetItemIds.length} photos)`
                    : `Export ${slideCount} Carousel Slides`}
            </button>

            {exportError && (
              <div
                style={{
                  fontSize: 11,
                  color: "#f87171",
                  background: "rgba(248, 113, 113, 0.1)",
                  border: "1px solid rgba(248, 113, 113, 0.3)",
                  padding: "7px 9px",
                  borderRadius: 6,
                }}
              >
                {exportError}
              </div>
            )}

            {exportResult && (
              <div
                style={{
                  fontSize: 11,
                  color: "#34d399",
                  background: "rgba(16, 185, 129, 0.08)",
                  border: "1px solid rgba(16, 185, 129, 0.28)",
                  padding: "8px 10px",
                  borderRadius: 6,
                  display: "flex",
                  flexDirection: "column",
                  gap: 4,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 5, fontWeight: 600 }}>
                  <CheckCircle2 size={13} /> Exported {exportResult.count} file{exportResult.count === 1 ? "" : "s"}
                </div>
                <div style={{ color: "var(--text-2)", wordBreak: "break-all" }}>{exportResult.outputDir}</div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Bottom Filmstrip */}
      <ResizeHandle
        direction="horizontal"
        side="bottom"
        isOpen={filmstripOpen}
        onResize={(dy) => setFilmstripHeight(filmstripHeight - dy)}
        onToggleOpen={toggleFilmstrip}
        onResetSize={() => setFilmstripHeight(112)}
      />
      {filmstripOpen && (
        <Filmstrip
          items={items}
          activeId={activeId}
          selectedIds={selectedIds}
          height={filmstripHeight}
          onSelect={toggleSelectId}
        />
      )}
    </div>
  );
};
