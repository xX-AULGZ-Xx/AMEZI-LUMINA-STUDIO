import React, { useState } from "react";
import { Check, Copy, History, Plus, Trash2, X } from "lucide-react";
import { DEFAULT_COPY_SETTINGS_MASK, type CopySettingsMask, type PhotoVersion } from "../types/mobile";

const COPY_MODULES: Array<{ key: keyof CopySettingsMask; label: string }> = [
  { key: "light", label: "Light (Exposure / 4-Zone HDR)" },
  { key: "color", label: "Color & White Balance" },
  { key: "curve", label: "Tone Curve (RGB / R / G / B)" },
  { key: "hsl", label: "8-Band HSL Color Mix" },
  { key: "grading", label: "3-Way Color Grading" },
  { key: "detail", label: "Detail (Texture / Clarity / Dehaze)" },
  { key: "fx", label: "Effects (Vignette / Grain / Glow)" },
  { key: "crop", label: "Crop & Straighten" },
];

export const CopySettingsSheet: React.FC<{
  open: boolean;
  initialMask: CopySettingsMask;
  onConfirm: (mask: CopySettingsMask) => void;
  onClose: () => void;
}> = ({ open, initialMask, onConfirm, onClose }) => {
  const [mask, setMask] = useState<CopySettingsMask>(initialMask);

  if (!open) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 900,
        background: "rgba(0,0,0,0.68)",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
      }}
      onClick={onClose}
    >
      <div
        className="card"
        style={{
          width: "100%",
          maxWidth: 460,
          borderRadius: "16px 16px 0 0",
          padding: "14px 16px calc(16px + var(--safe-bottom))",
          gap: 10,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
            <Copy size={15} color="var(--accent)" /> Selective Copy Settings
          </div>
          <button className="btn btn-ghost" style={{ padding: 4 }} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: "flex", gap: 6 }}>
          <button
            className="btn"
            style={{ padding: "4px 10px", fontSize: 11 }}
            onClick={() =>
              setMask({
                light: true,
                color: true,
                curve: true,
                hsl: true,
                grading: true,
                detail: true,
                fx: true,
                crop: true,
              })
            }
          >
            Select All
          </button>
          <button
            className="btn"
            style={{ padding: "4px 10px", fontSize: 11 }}
            onClick={() => setMask({ ...DEFAULT_COPY_SETTINGS_MASK })}
          >
            Color &amp; Tone Only
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: "42vh", overflowY: "auto" }}>
          {COPY_MODULES.map((m) => (
            <label
              key={m.key}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "7px 10px",
                borderRadius: 8,
                background: "var(--bg-0)",
                border: "1px solid var(--border)",
                fontSize: 12.5,
              }}
            >
              <input
                type="checkbox"
                checked={mask[m.key]}
                onChange={(e) => setMask((prev) => ({ ...prev, [m.key]: e.target.checked }))}
              />
              <span>{m.label}</span>
            </label>
          ))}
        </div>

        <button
          className="btn btn-primary"
          style={{ width: "100%", padding: "10px 12px" }}
          onClick={() => {
            onConfirm(mask);
            onClose();
          }}
        >
          <Check size={15} /> Copy Selected Settings
        </button>
      </div>
    </div>
  );
};

export const VersionsSheet: React.FC<{
  open: boolean;
  versions: PhotoVersion[];
  onSaveVersion: (name: string) => void;
  onApplyVersion: (versionId: string) => void;
  onDeleteVersion: (versionId: string) => void;
  onClose: () => void;
}> = ({ open, versions, onSaveVersion, onApplyVersion, onDeleteVersion, onClose }) => {
  const [name, setName] = useState("");

  if (!open) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 900,
        background: "rgba(0,0,0,0.68)",
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
      }}
      onClick={onClose}
    >
      <div
        className="card"
        style={{
          width: "100%",
          maxWidth: 460,
          borderRadius: "16px 16px 0 0",
          padding: "14px 16px calc(16px + var(--safe-bottom))",
          gap: 10,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ fontWeight: 700, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }}>
            <History size={15} color="var(--accent)" /> Photo Versions ({versions.length})
          </div>
          <button className="btn btn-ghost" style={{ padding: 4 }} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div style={{ display: "flex", gap: 6 }}>
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Version name (e.g. Warm Film, B&W)..."
          />
          <button
            className="btn btn-primary"
            style={{ flexShrink: 0 }}
            onClick={() => {
              onSaveVersion(name);
              setName("");
            }}
          >
            <Plus size={14} /> Save
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: "38vh", overflowY: "auto" }}>
          {versions.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--text-2)", textAlign: "center", padding: "14px 0" }}>
              No saved versions yet. Save the current look to compare multiple grades non-destructively.
            </div>
          ) : (
            versions.map((v) => (
              <div
                key={v.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: "var(--bg-0)",
                  border: "1px solid var(--border)",
                  gap: 8,
                }}
              >
                <div
                  style={{ flex: 1, minWidth: 0, cursor: "pointer" }}
                  onClick={() => {
                    onApplyVersion(v.id);
                    onClose();
                  }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 600 }}>{v.name}</div>
                  <div style={{ fontSize: 10, color: "var(--text-2)" }}>
                    {new Date(v.createdAt).toLocaleString()}
                  </div>
                </div>
                <button
                  className="btn"
                  style={{ padding: "4px 8px", fontSize: 11 }}
                  onClick={() => {
                    onApplyVersion(v.id);
                    onClose();
                  }}
                >
                  Load
                </button>
                <button
                  className="btn"
                  style={{ padding: "4px 6px", color: "var(--danger)" }}
                  onClick={() => onDeleteVersion(v.id)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
