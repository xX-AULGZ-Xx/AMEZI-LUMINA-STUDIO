import React, { useEffect, useState } from "react";
import { ClipboardCopy, X } from "lucide-react";
import {
  COPY_MASK_ITEMS,
  loadSavedCopyMask,
  saveCopyMask,
  type CopySettingsMask,
} from "../engine/recipeClipboard";
import { useStudioStore } from "../stores/studioStore";

export const CopySettingsModal: React.FC = () => {
  const { copyModalOpen, setCopyModalOpen, items, activeId, copySettingsFromActive } =
    useStudioStore();
  const [mask, setMask] = useState<CopySettingsMask>(() => loadSavedCopyMask());

  useEffect(() => {
    if (copyModalOpen) {
      setMask(loadSavedCopyMask());
    }
  }, [copyModalOpen]);

  useEffect(() => {
    if (!copyModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setCopyModalOpen(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        saveCopyMask(mask);
        copySettingsFromActive(mask);
        setCopyModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [copyModalOpen, mask, copySettingsFromActive, setCopyModalOpen]);

  if (!copyModalOpen) return null;

  const activeItem = items.find((it) => it.id === activeId) ?? null;

  const setAll = (val: boolean) => {
    const next = { ...mask };
    for (const item of COPY_MASK_ITEMS) next[item.key] = val;
    setMask(next);
  };

  const setColorOnly = () => {
    const next = { ...mask };
    for (const item of COPY_MASK_ITEMS) next[item.key] = item.group === "color";
    setMask(next);
  };

  const setAiOnly = () => {
    const next = { ...mask };
    for (const item of COPY_MASK_ITEMS) next[item.key] = item.group === "ai";
    setMask(next);
  };

  const checkedCount = COPY_MASK_ITEMS.filter((it) => mask[it.key]).length;

  const handleConfirm = () => {
    saveCopyMask(mask);
    copySettingsFromActive(mask);
    setCopyModalOpen(false);
  };

  return (
    <div className="modal-backdrop" onClick={() => setCopyModalOpen(false)}>
      <div
        className="modal-card"
        style={{ width: "min(520px, 92vw)", gap: 12 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h3 style={{ fontSize: 15, margin: 0 }}>Copy Develop Settings</h3>
            <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 2 }}>
              Source: <strong>{activeItem?.fileName ?? "Active Photo"}</strong> ·{" "}
              {checkedCount} modules selected
            </div>
          </div>
          <button className="btn" onClick={() => setCopyModalOpen(false)}>
            <X size={14} />
          </button>
        </div>

        {/* Quick Select Row */}
        <div style={{ display: "flex", gap: 6 }}>
          <button className="btn" style={{ fontSize: 11 }} onClick={() => setAll(true)}>
            Check All
          </button>
          <button className="btn" style={{ fontSize: 11 }} onClick={() => setAll(false)}>
            Check None
          </button>
          <button className="btn" style={{ fontSize: 11 }} onClick={setColorOnly}>
            Color Only
          </button>
          <button className="btn" style={{ fontSize: 11 }} onClick={setAiOnly}>
            AI Only
          </button>
        </div>

        {/* 2-Column Module Checklist */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "7px 14px",
            padding: "10px 12px",
            borderRadius: 6,
            border: "1px solid var(--border)",
            background: "rgba(255,255,255,0.02)",
          }}
        >
          {COPY_MASK_ITEMS.map(({ key, label }) => (
            <label
              key={key}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 7,
                fontSize: 11.5,
                cursor: "pointer",
                color: mask[key] ? "var(--text-0)" : "var(--text-2)",
              }}
            >
              <input
                type="checkbox"
                checked={mask[key]}
                onChange={(e) => setMask((prev) => ({ ...prev, [key]: e.target.checked }))}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 10.5, color: "var(--text-2)" }}>
            Tip: Press <kbd>Ctrl+Shift+V</kbd> to paste onto active or selected photos
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={() => setCopyModalOpen(false)}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              disabled={checkedCount === 0 || !activeItem}
              onClick={handleConfirm}
            >
              <ClipboardCopy size={13} /> Copy
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
