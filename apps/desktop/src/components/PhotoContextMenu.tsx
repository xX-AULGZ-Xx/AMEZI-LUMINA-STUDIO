import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Check,
  ClipboardPaste,
  Columns2,
  Copy,
  Download,
  Flag,
  FolderOpen,
  Layers,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Star,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { studioApi } from "../api/client";
import { useStudioStore } from "../stores/studioStore";
import type { CatalogItem } from "../types/studio";

export interface PhotoContextMenuState {
  x: number;
  y: number;
  item: CatalogItem;
}

interface PhotoContextMenuProps {
  menu: PhotoContextMenuState | null;
  surface: "library" | "filmstrip" | "develop";
  onClose: () => void;
  onResetActive?: () => void;
}

const COLOR_LABELS: { key: string; hex: string; label: string }[] = [
  { key: "red", hex: "#ef4444", label: "Red" },
  { key: "yellow", hex: "#eab308", label: "Yellow" },
  { key: "green", hex: "#22c55e", label: "Green" },
  { key: "blue", hex: "#3b82f6", label: "Blue" },
  { key: "purple", hex: "#a855f7", label: "Purple" },
];

export const PhotoContextMenu: React.FC<PhotoContextMenuProps> = ({
  menu,
  surface,
  onClose,
  onResetActive,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  const {
    activeId,
    selectedIds,
    copiedSettings,
    studioSettings,
    setMode,
    setActiveId,
    setAsReferencePhoto,
    setCopyModalOpen,
    pasteSettingsToSelection,
    createVirtualCopy,
    updateCulling,
    rotateItems90,
    resetItemsRecipe,
    setExportModalOpen,
    removeItems,
  } = useStudioStore();

  useLayoutEffect(() => {
    if (!menu) return;
    const pad = 10;
    const el = menuRef.current;
    const w = el?.offsetWidth || 244;
    const h = el?.offsetHeight || 420;
    const maxX = Math.max(pad, window.innerWidth - w - pad);
    const maxY = Math.max(pad, window.innerHeight - h - pad);
    setPos({
      left: Math.min(Math.max(pad, menu.x), maxX),
      top: Math.min(Math.max(pad, menu.y), maxY),
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleBlur = () => onClose();
    window.addEventListener("keydown", handleKey);
    window.addEventListener("mousedown", handlePointerDown, true);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("mousedown", handlePointerDown, true);
      window.removeEventListener("blur", handleBlur);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const { item } = menu;
  const targetIds =
    selectedIds.length > 1 && selectedIds.includes(item.id) ? selectedIds : [item.id];
  const isMulti = targetIds.length > 1;
  const allItems = useStudioStore.getState().allFetchedItems;
  const rawExtRe = /\.(cr2|cr3|nef|arw|dng|raf|orf|rw2|pef|srw|rwl|iiq|3fr)$/i;
  const rawTargetIds = targetIds.filter((id) => {
    const found = id === item.id ? item : allItems.find((x) => x.id === id);
    return found ? rawExtRe.test(found.fileName || found.filePath || "") : false;
  });

  const runAndClose = (fn: () => void | Promise<unknown>) => {
    onClose();
    void fn();
  };

  const applyCullingBatch = async (patch: {
    rating?: number;
    pickFlag?: string;
    colorLabel?: string;
  }) => {
    await Promise.all(targetIds.map((id) => updateCulling(id, patch)));
  };

  const handleRemove = (deleteFromDisk: boolean) => {
    const needConfirm = deleteFromDisk || studioSettings.confirmBeforeDelete;
    if (needConfirm) {
      const label = isMulti ? `${targetIds.length} photos` : `"${item.fileName}"`;
      const msg = deleteFromDisk
        ? `Permanently delete ${label} from disk? This cannot be undone.`
        : `Remove ${label} from catalog? (Original files on disk will be kept.)`;
      if (!window.confirm(msg)) return;
    }
    void removeItems(targetIds, deleteFromDisk);
  };

  const itemBtnStyle: React.CSSProperties = {
    width: "100%",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    padding: "6px 10px",
    border: "none",
    background: "transparent",
    color: "var(--text-1)",
    fontSize: 12,
    borderRadius: 5,
    cursor: "pointer",
    textAlign: "left",
  };

  const dividerStyle: React.CSSProperties = {
    height: 1,
    background: "var(--border)",
    margin: "4px 6px",
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: "fixed",
        left: pos.left,
        top: pos.top,
        zIndex: 9999,
        width: 248,
        padding: 5,
        borderRadius: 8,
        background: "rgba(24, 24, 27, 0.97)",
        border: "1px solid rgba(255, 255, 255, 0.14)",
        boxShadow: "0 14px 36px rgba(0, 0, 0, 0.58)",
        backdropFilter: "blur(12px)",
        userSelect: "none",
      }}
    >
      {/* Header: Filename / Selection count */}
      <div
        style={{
          padding: "4px 10px 6px",
          borderBottom: "1px solid var(--border)",
          marginBottom: 4,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        }}
      >
        <span
          style={{
            fontSize: 11,
            fontWeight: 600,
            color: "var(--text-2)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
          title={item.fileName}
        >
          {isMulti ? `${targetIds.length} Selected Photos` : item.fileName}
        </span>
        {item.copyName && item.copyName !== "Master" && !isMulti && (
          <span style={{ fontSize: 10, color: "var(--accent)", flexShrink: 0 }}>
            {item.copyName}
          </span>
        )}
      </div>

      {/* View & Reference */}
      {surface === "library" && (
        <button
          className="ctx-menu-item"
          style={itemBtnStyle}
          onClick={() =>
            runAndClose(() => {
              setActiveId(item.id);
              setMode("develop");
            })
          }
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <SlidersHorizontal size={13} color="var(--accent)" />
            Edit in Develop
          </span>
          <span style={{ fontSize: 10, color: "var(--text-3)" }}>D</span>
        </button>
      )}

      <button
        className="ctx-menu-item"
        style={itemBtnStyle}
        onClick={() => runAndClose(() => setAsReferencePhoto(item.id))}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <Columns2 size={13} color="#38bdf8" />
          Set as Reference Photo
        </span>
        <span style={{ fontSize: 10, color: "var(--text-3)" }}>Ref</span>
      </button>

      <div style={dividerStyle} />

      {/* Develop Settings */}
      <button
        className="ctx-menu-item"
        style={itemBtnStyle}
        onClick={() =>
          runAndClose(() => {
            if (activeId !== item.id) setActiveId(item.id);
            setCopyModalOpen(true);
          })
        }
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <Copy size={13} />
          Copy Settings...
        </span>
        <span style={{ fontSize: 10, color: "var(--text-3)" }}>Ctrl+Shift+C</span>
      </button>

      <button
        className="ctx-menu-item"
        disabled={!copiedSettings}
        style={{
          ...itemBtnStyle,
          opacity: copiedSettings ? 1 : 0.42,
          cursor: copiedSettings ? "pointer" : "not-allowed",
        }}
        onClick={() => {
          if (!copiedSettings) return;
          runAndClose(() => pasteSettingsToSelection());
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <ClipboardPaste size={13} />
          Paste Settings{isMulti ? ` (${targetIds.length})` : ""}
        </span>
        <span style={{ fontSize: 10, color: "var(--text-3)" }}>Ctrl+Shift+V</span>
      </button>

      <button
        className="ctx-menu-item"
        style={itemBtnStyle}
        onClick={() =>
          runAndClose(() => {
            if (!isMulti && item.id === activeId && onResetActive) {
              onResetActive();
            } else {
              void resetItemsRecipe(targetIds);
            }
          })
        }
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <Undo2 size={13} />
          Reset All Settings{isMulti ? ` (${targetIds.length})` : ""}
        </span>
      </button>

      <button
        className="ctx-menu-item"
        style={itemBtnStyle}
        onClick={() => runAndClose(() => createVirtualCopy(item.id))}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <Layers size={13} />
          Create Virtual Copy
        </span>
      </button>

      {rawTargetIds.length > 0 && (
        <button
          className="ctx-menu-item"
          style={itemBtnStyle}
          onClick={() =>
            runAndClose(async () => {
              await studioApi.batchRedecodeRaw(rawTargetIds, null, false);
              window.dispatchEvent(new CustomEvent("amezi:preview-queue-wake"));
            })
          }
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <RefreshCw size={13} color="#38bdf8" />
            Re-decode 16-bit RAW{rawTargetIds.length > 1 ? ` (${rawTargetIds.length})` : ""}
          </span>
          <span style={{ fontSize: 10, color: "var(--text-3)" }}>16-bit</span>
        </button>
      )}

      <div style={dividerStyle} />

      {/* Inline Quick Culling: Rating, Flag, Color Label */}
      <div style={{ padding: "4px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
        {/* Star Rating */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontSize: 11, color: "var(--text-2)" }}>Rating</span>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
            <button
              title="Clear Rating (0)"
              onClick={() => runAndClose(() => applyCullingBatch({ rating: 0 }))}
              style={{
                border: "none",
                background: item.rating === 0 ? "rgba(255,255,255,0.12)" : "transparent",
                color: "var(--text-3)",
                borderRadius: 4,
                padding: "2px 4px",
                fontSize: 10,
                cursor: "pointer",
              }}
            >
              0
            </button>
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                title={`${star} Star${star > 1 ? "s" : ""}`}
                onClick={() => runAndClose(() => applyCullingBatch({ rating: star }))}
                style={{
                  border: "none",
                  background: "transparent",
                  padding: 2,
                  cursor: "pointer",
                  display: "inline-flex",
                }}
              >
                <Star
                  size={13}
                  fill={item.rating >= star ? "#fbbf24" : "none"}
                  color={item.rating >= star ? "#fbbf24" : "#71717a"}
                />
              </button>
            ))}
          </div>
        </div>

        {/* Pick / Reject Flag */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontSize: 11, color: "var(--text-2)" }}>Flag</span>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <button
              title="Pick (P)"
              onClick={() => runAndClose(() => applyCullingBatch({ pickFlag: "pick" }))}
              style={{
                border: "1px solid var(--border)",
                background: item.pickFlag === "pick" ? "rgba(34,197,94,0.22)" : "transparent",
                color: item.pickFlag === "pick" ? "#4ade80" : "var(--text-2)",
                borderRadius: 4,
                padding: "2px 6px",
                fontSize: 10,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
              }}
            >
              <Flag size={10} /> Pick
            </button>
            <button
              title="Reject (X)"
              onClick={() => runAndClose(() => applyCullingBatch({ pickFlag: "reject" }))}
              style={{
                border: "1px solid var(--border)",
                background: item.pickFlag === "reject" ? "rgba(239,68,68,0.22)" : "transparent",
                color: item.pickFlag === "reject" ? "#f87171" : "var(--text-2)",
                borderRadius: 4,
                padding: "2px 6px",
                fontSize: 10,
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
              }}
            >
              <X size={10} /> Reject
            </button>
            <button
              title="Unflagged (U)"
              onClick={() => runAndClose(() => applyCullingBatch({ pickFlag: "unflagged" }))}
              style={{
                border: "1px solid var(--border)",
                background: item.pickFlag === "unflagged" ? "rgba(255,255,255,0.10)" : "transparent",
                color: "var(--text-2)",
                borderRadius: 4,
                padding: "2px 5px",
                fontSize: 10,
                cursor: "pointer",
              }}
            >
              Clear
            </button>
          </div>
        </div>

        {/* Color Label */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontSize: 11, color: "var(--text-2)" }}>Color</span>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            {COLOR_LABELS.map((c) => {
              const active = item.colorLabel === c.key;
              return (
                <button
                  key={c.key}
                  title={c.label}
                  onClick={() =>
                    runAndClose(() => applyCullingBatch({ colorLabel: active ? "" : c.key }))
                  }
                  style={{
                    width: 15,
                    height: 15,
                    borderRadius: "50%",
                    border: active ? "2px solid #fff" : "1px solid rgba(255,255,255,0.25)",
                    background: c.hex,
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: 0,
                  }}
                >
                  {active && <Check size={9} color="#fff" strokeWidth={3} />}
                </button>
              );
            })}
            <button
              title="No Color Label"
              onClick={() => runAndClose(() => applyCullingBatch({ colorLabel: "" }))}
              style={{
                width: 15,
                height: 15,
                borderRadius: "50%",
                border: "1px solid var(--border)",
                background: "transparent",
                color: "var(--text-3)",
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 0,
              }}
            >
              <X size={9} />
            </button>
          </div>
        </div>
      </div>

      <div style={dividerStyle} />

      {/* Transform & Export */}
      <button
        className="ctx-menu-item"
        style={itemBtnStyle}
        onClick={() => runAndClose(() => rotateItems90(targetIds, -90))}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <RotateCcw size={13} />
          Rotate 90° Left (CCW)
        </span>
      </button>

      <button
        className="ctx-menu-item"
        style={itemBtnStyle}
        onClick={() => runAndClose(() => rotateItems90(targetIds, 90))}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <RotateCw size={13} />
          Rotate 90° Right (CW)
        </span>
      </button>

      <button
        className="ctx-menu-item"
        style={itemBtnStyle}
        onClick={() => runAndClose(() => setExportModalOpen(true))}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <Download size={13} color="var(--accent)" />
          Batch Export{isMulti ? ` (${targetIds.length})` : "..."}
        </span>
      </button>

      <div style={dividerStyle} />

      {/* File & Catalog */}
      <button
        className="ctx-menu-item"
        style={itemBtnStyle}
        onClick={() =>
          runAndClose(async () => {
            try {
              await studioApi.revealInExplorer(item.filePath);
            } catch {
              // Ignore if file moved/missing
            }
          })
        }
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <FolderOpen size={13} />
          Show in Explorer
        </span>
      </button>

      <button
        className="ctx-menu-item"
        style={{ ...itemBtnStyle, color: "#fca5a5" }}
        onClick={() => runAndClose(() => handleRemove(false))}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <Trash2 size={13} />
          Remove from Catalog{isMulti ? ` (${targetIds.length})` : ""}
        </span>
      </button>

      <button
        className="ctx-menu-item"
        style={{ ...itemBtnStyle, color: "#f87171" }}
        onClick={() => runAndClose(() => handleRemove(true))}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <Trash2 size={13} />
          Delete from Disk...{isMulti ? ` (${targetIds.length})` : ""}
        </span>
      </button>
    </div>
  );
};
