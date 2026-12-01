import React, { useEffect, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import {
  COPY_MASK_ITEMS,
  loadSavedSyncMask,
  saveSyncMask,
  type CopySettingsMask,
} from "../engine/recipeClipboard";
import { useStudioStore } from "../stores/studioStore";

export const SyncSettingsModal: React.FC = () => {
  const {
    syncModalOpen,
    setSyncModalOpen,
    items,
    activeId,
    selectedIds,
    syncSelectedWithMask,
  } = useStudioStore();
  const [mask, setMask] = useState<CopySettingsMask>(() => loadSavedSyncMask());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (syncModalOpen) {
      setMask(loadSavedSyncMask());
      setBusy(false);
    }
  }, [syncModalOpen]);

  const targetCount = activeId
    ? selectedIds.filter((id) => id !== activeId).length
    : 0;
  const checkedCount = COPY_MASK_ITEMS.filter((it) => mask[it.key]).length;

  const handleConfirm = async () => {
    if (busy || checkedCount === 0 || targetCount === 0) return;
    setBusy(true);
    try {
      saveSyncMask(mask);
      await syncSelectedWithMask(mask);
      setSyncModalOpen(false);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!syncModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSyncModalOpen(false);
      } else if (e.key === "Enter") {
        e.preventDefault();
        void handleConfirm();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [syncModalOpen, mask, busy, checkedCount, targetCount]);

  if (!syncModalOpen) return null;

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

  return (
    <div className="modal-backdrop" onClick={() => !busy && setSyncModalOpen(false)}>
      <div
        className="modal-card"
        style={{ width: "min(540px, 92vw)", gap: 12 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h3 style={{ fontSize: 15, margin: 0 }}>Synchronize Settings</h3>
            <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 2 }}>
              Source: <strong>{activeItem?.fileName ?? "Active Photo"}</strong> →{" "}
              <strong style={{ color: targetCount > 0 ? "var(--accent)" : "#f87171" }}>
                {targetCount} target {targetCount === 1 ? "photo" : "photos"}
              </strong>{" "}
              · {checkedCount} modules checked
            </div>
          </div>
          <button className="btn" onClick={() => setSyncModalOpen(false)} disabled={busy}>
            <X size={14} />
          </button>
        </div>

        {targetCount === 0 && (
          <div
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              background: "rgba(248, 113, 113, 0.12)",
              border: "1px solid rgba(248, 113, 113, 0.35)",
              color: "#fca5a5",
              fontSize: 11,
            }}
          >
            Select 2 or more photos in Library Grid or Filmstrip (Ctrl+Click, Shift+Click, or Ctrl+A) to synchronize settings.
          </div>
        )}

        {/* Quick Select Row */}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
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
                onChange={(e) => setMask({ ...mask, [key]: e.target.checked })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        {/* Footer */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 10.5, color: "var(--text-2)" }}>
            Tip: Toggle <strong>Auto Sync (Ctrl+Alt+Shift+A)</strong> to sync edits live.
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={() => setSyncModalOpen(false)} disabled={busy}>
              Cancel
            </button>
            <button
              className="btn btn-primary"
              disabled={busy || checkedCount === 0 || targetCount === 0}
              onClick={() => void handleConfirm()}
            >
              <RefreshCw size={13} />{" "}
              {busy ? "Synchronizing..." : `Synchronize (${targetCount})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
