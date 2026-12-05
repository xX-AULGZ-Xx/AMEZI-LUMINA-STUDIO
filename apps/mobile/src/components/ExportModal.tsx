import React, { useRef, useState } from "react";
import { Download, FolderOpen, Image as ImageIcon, Type, X } from "lucide-react";
import { ExportFolder } from "../plugins/exportFolder";
import { renderRecipeToJpegBlob, saveExportedBlob } from "../services/exportService";
import { useMobileStore } from "../stores/mobileStore";
import type { ExportFormat, MobilePhoto, WatermarkPosition } from "../types/mobile";
import { WatermarkPreviewCanvas } from "./WatermarkPreviewCanvas";

interface ExportModalProps {
  open: boolean;
  photos: MobilePhoto[];
  onClose: () => void;
}

const SIZE_PRESETS: Array<{ label: string; value: number }> = [
  { label: "Original", value: 0 },
  { label: "4096px", value: 4096 },
  { label: "2048px", value: 2048 },
  { label: "1600px", value: 1600 },
  { label: "1080px", value: 1080 },
];

const POS_GRID: WatermarkPosition[] = [
  "top-left", "top-center", "top-right",
  "mid-left", "center", "mid-right",
  "bottom-left", "bottom-center", "bottom-right",
];

export const ExportModal: React.FC<ExportModalProps> = ({ open, photos, onClose }) => {
  const { exportSettings, updateExportSettings, showToast } = useMobileStore();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  if (!open || photos.length === 0) return null;

  const wm = exportSettings.watermark;

  const handlePickSafFolder = async () => {
    try {
      const picked = await ExportFolder.pickFolder();
      updateExportSettings({
        locationMode: "saf",
        safTreeUri: picked.treeUri,
        safDisplayName: picked.displayName,
      });
      showToast(`Folder: ${picked.displayName}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Folder picker cancelled", "info");
    }
  };

  const handlePickLogo = async (file: File | null) => {
    if (!file) return;
    try {
      const reader = new FileReader();
      const dataUrl = await new Promise<string>((res, rej) => {
        reader.onload = () => res(String(reader.result || ""));
        reader.onerror = () => rej(new Error("Failed to read PNG logo"));
        reader.readAsDataURL(file);
      });
      updateExportSettings({
        watermark: { ...wm, mode: "logo", logoDataUrl: dataUrl },
      });
      showToast(`Loaded logo: ${file.name}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Invalid logo file", "error");
    }
  };

  const handleExport = async () => {
    setBusy(true);
    let okCount = 0;
    try {
      for (let i = 0; i < photos.length; i++) {
        const p = photos[i];
        setProgress(`Exporting ${i + 1}/${photos.length}...`);
        const blob = await renderRecipeToJpegBlob(
          p.previewUrl,
          p.recipe,
          exportSettings.quality / 100,
          exportSettings.maxEdge,
          {
            maxEdge: exportSettings.maxEdge,
            format: exportSettings.format,
            quality: exportSettings.quality / 100,
            watermark: wm.mode !== "off" ? wm : undefined,
          }
        );
        await saveExportedBlob(blob, p.fileName, exportSettings);
        okCount++;
      }
      const destLabel =
        exportSettings.locationMode === "saf" && exportSettings.safDisplayName
          ? exportSettings.safDisplayName
          : `${exportSettings.locationMode.toUpperCase()}/AMEZI_Lumina${exportSettings.subfolder ? "/" + exportSettings.subfolder : ""}`;
      showToast(`Exported ${okCount} photo${okCount > 1 ? "s" : ""} → ${destLabel}`, "success");
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Export failed", "error");
    } finally {
      setBusy(false);
      setProgress("");
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(0,0,0,0.72)",
        display: "flex",
        flexDirection: "column",
        justifyContent: "flex-end",
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: "var(--bg-1)",
          borderTop: "1px solid var(--border)",
          borderRadius: "16px 16px 0 0",
          maxHeight: "86vh",
          display: "flex",
          flexDirection: "column",
          paddingBottom: "var(--safe-bottom)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "12px 14px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <div>
            <div style={{ fontSize: 14.5, fontWeight: 700 }}>
              Export {photos.length} Photo{photos.length > 1 ? "s" : ""}
            </div>
            <div style={{ fontSize: 11, color: "var(--text-2)" }}>
              Auto-saved Size · Format · Watermark · Location
            </div>
          </div>
          <button className="btn-ghost" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="scroll-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {/* 1. Size Export & Format */}
          <div className="card">
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
              Size &amp; Format
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {SIZE_PRESETS.map((s) => (
                <button
                  key={s.value}
                  className={`btn ${exportSettings.maxEdge === s.value ? "btn-primary" : ""}`}
                  style={{ padding: "5px 10px", fontSize: 11.5 }}
                  onClick={() => updateExportSettings({ maxEdge: s.value })}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label style={{ fontSize: 11, display: "flex", flexDirection: "column", gap: 3 }}>
                Custom Long Edge (px, 0 = Full)
                <input
                  className="input"
                  type="number"
                  min={0}
                  max={8192}
                  value={exportSettings.maxEdge}
                  onChange={(e) => updateExportSettings({ maxEdge: Math.max(0, Number(e.target.value) || 0) })}
                />
              </label>
              <label style={{ fontSize: 11, display: "flex", flexDirection: "column", gap: 3 }}>
                Format
                <select
                  className="select"
                  value={exportSettings.format}
                  onChange={(e) => updateExportSettings({ format: e.target.value as ExportFormat })}
                >
                  <option value="jpeg">JPEG (.jpg)</option>
                  <option value="webp">WebP (.webp)</option>
                  <option value="png">PNG Lossless (.png)</option>
                </select>
              </label>
            </div>
            {exportSettings.format !== "png" && (
              <div className="slider-row">
                <div className="slider-header">
                  <span>Quality</span>
                  <strong>{exportSettings.quality}%</strong>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={60}
                  max={100}
                  step={1}
                  value={exportSettings.quality}
                  onChange={(e) => updateExportSettings({ quality: Number(e.target.value) })}
                />
              </div>
            )}
          </div>

          {/* 2. Select Location */}
          <div className="card">
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
              Select Location
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
              {(["pictures", "dcim", "download"] as const).map((loc) => (
                <button
                  key={loc}
                  className={`btn ${exportSettings.locationMode === loc ? "btn-primary" : ""}`}
                  style={{ padding: "6px 4px", fontSize: 11.5, textTransform: "capitalize" }}
                  onClick={() => updateExportSettings({ locationMode: loc })}
                >
                  {loc}
                </button>
              ))}
            </div>
            <button
              className={`btn ${exportSettings.locationMode === "saf" ? "btn-primary" : ""}`}
              onClick={() => void handlePickSafFolder()}
            >
              <FolderOpen size={14} />
              {exportSettings.locationMode === "saf" && exportSettings.safDisplayName
                ? `Custom Folder: ${exportSettings.safDisplayName}`
                : "Browse Any Folder / SD Card (Android SAF)"}
            </button>
            <label style={{ fontSize: 11, display: "flex", flexDirection: "column", gap: 3 }}>
              Subfolder Name (Optional, e.g. Wedding_Dec05)
              <input
                className="input"
                placeholder="Leave blank for root folder"
                value={exportSettings.subfolder}
                onChange={(e) => updateExportSettings({ subfolder: e.target.value })}
              />
            </label>
          </div>

          {/* 3. Watermark */}
          <div className="card">
            <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
              Watermark
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
              <button
                className={`btn ${wm.mode === "off" ? "btn-primary" : ""}`}
                style={{ padding: "6px 4px", fontSize: 11.5 }}
                onClick={() => updateExportSettings({ watermark: { ...wm, mode: "off" } })}
              >
                Off
              </button>
              <button
                className={`btn ${wm.mode === "text" ? "btn-primary" : ""}`}
                style={{ padding: "6px 4px", fontSize: 11.5 }}
                onClick={() => updateExportSettings({ watermark: { ...wm, mode: "text" } })}
              >
                <Type size={13} /> Text
              </button>
              <button
                className={`btn ${wm.mode === "logo" ? "btn-primary" : ""}`}
                style={{ padding: "6px 4px", fontSize: 11.5 }}
                onClick={() => updateExportSettings({ watermark: { ...wm, mode: "logo" } })}
              >
                <ImageIcon size={13} /> PNG Logo
              </button>
            </div>

            {wm.mode === "text" && (
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  className="input"
                  style={{ flex: 1 }}
                  placeholder="© Your Studio Name"
                  value={wm.text}
                  onChange={(e) => updateExportSettings({ watermark: { ...wm, text: e.target.value } })}
                />
                <input
                  type="color"
                  value={wm.textColor || "#ffffff"}
                  onChange={(e) => updateExportSettings({ watermark: { ...wm, textColor: e.target.value } })}
                  style={{ width: 42, height: 38, borderRadius: 8, border: "1px solid var(--border)", background: "transparent" }}
                />
              </div>
            )}

            {wm.mode === "logo" && (
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button className="btn" style={{ flex: 1 }} onClick={() => logoInputRef.current?.click()}>
                  <ImageIcon size={14} /> {wm.logoDataUrl ? "Change PNG Logo" : "Pick Transparent PNG Logo"}
                </button>
                {wm.logoDataUrl && (
                  <img
                    src={wm.logoDataUrl}
                    alt="Logo preview"
                    style={{ width: 44, height: 36, objectFit: "contain", background: "#1e2633", borderRadius: 6, padding: 3 }}
                  />
                )}
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/webp"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    void handlePickLogo(e.target.files?.[0] ?? null);
                    e.target.value = "";
                  }}
                />
              </div>
            )}

            {wm.mode !== "off" && (
              <>
                <WatermarkPreviewCanvas previewUrl={photos[0]?.previewUrl} watermark={wm} maxHeight={180} />
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <div style={{ fontSize: 11, color: "var(--text-1)", width: 70 }}>Position</div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 28px)", gap: 4 }}>
                    {POS_GRID.map((pos) => (
                      <button
                        key={pos}
                        className={`btn ${wm.position === pos ? "btn-primary" : ""}`}
                        style={{ width: 28, height: 24, padding: 0, fontSize: 10 }}
                        onClick={() => updateExportSettings({ watermark: { ...wm, position: pos } })}
                        title={pos}
                      >
                        •
                      </button>
                    ))}
                  </div>
                </div>

                <div className="slider-row">
                  <div className="slider-header">
                    <span>Size</span>
                    <strong>{wm.sizePct}%</strong>
                  </div>
                  <input
                    type="range"
                    className="studio-slider"
                    min={wm.mode === "logo" ? 5 : 2}
                    max={wm.mode === "logo" ? 45 : 14}
                    step={1}
                    value={wm.sizePct}
                    onChange={(e) => updateExportSettings({ watermark: { ...wm, sizePct: Number(e.target.value) } })}
                  />
                </div>
                <div className="slider-row">
                  <div className="slider-header">
                    <span>Opacity</span>
                    <strong>{wm.opacity}%</strong>
                  </div>
                  <input
                    type="range"
                    className="studio-slider"
                    min={10}
                    max={100}
                    step={5}
                    value={wm.opacity}
                    onChange={(e) => updateExportSettings({ watermark: { ...wm, opacity: Number(e.target.value) } })}
                  />
                </div>
                <div className="slider-row">
                  <div className="slider-header">
                    <span>Margin</span>
                    <strong>{wm.marginPct}%</strong>
                  </div>
                  <input
                    type="range"
                    className="studio-slider"
                    min={0}
                    max={12}
                    step={1}
                    value={wm.marginPct}
                    onChange={(e) => updateExportSettings({ watermark: { ...wm, marginPct: Number(e.target.value) } })}
                  />
                </div>
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={wm.applyOnImmich}
                    onChange={(e) => updateExportSettings({ watermark: { ...wm, applyOnImmich: e.target.checked } })}
                  />
                  <span>Also apply Watermark &amp; Resize on Immich Upload</span>
                </label>
              </>
            )}
          </div>
        </div>

        <div style={{ padding: "10px 14px", borderTop: "1px solid var(--border)" }}>
          <button
            className="btn btn-primary"
            style={{ width: "100%", padding: "11px 14px", fontSize: 13.5 }}
            disabled={busy}
            onClick={() => void handleExport()}
          >
            <Download size={16} />
            {busy ? progress || "Exporting..." : `Export ${photos.length} Photo${photos.length > 1 ? "s" : ""}`}
          </button>
        </div>
      </div>
    </div>
  );
};
