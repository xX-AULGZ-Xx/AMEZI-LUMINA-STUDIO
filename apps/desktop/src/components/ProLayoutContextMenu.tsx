/**
 * Phase 141: Adobe Ps & Ai Right-Click Context Menu for Pro Layout Studio.
 */

import React, { useEffect } from "react";
import {
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  ArrowUpToLine,
  Clipboard,
  Copy,
  FlipHorizontal2,
  FlipVertical2,
  Group,
  Lock,
  Trash2,
  Ungroup,
  Unlock,
} from "lucide-react";

export interface ProLayoutContextMenuProps {
  x: number;
  y: number;
  hasSelection: boolean;
  multiSelection: boolean;
  isLocked: boolean;
  hasClipboard: boolean;
  onClose: () => void;
  onDuplicate: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onArrange: (mode: "front" | "forward" | "backward" | "back") => void;
  onFlip: (axis: "x" | "y") => void;
  onGroup: (ungroup: boolean) => void;
  onToggleLock: () => void;
  onDelete: () => void;
}

const Item: React.FC<{
  icon: React.ReactNode;
  label: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}> = ({ icon, label, shortcut, danger, disabled, onClick }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    style={{
      width: "100%",
      display: "flex",
      alignItems: "center",
      gap: 8,
      padding: "6px 10px",
      border: "none",
      borderRadius: 5,
      background: "transparent",
      color: disabled ? "#475569" : danger ? "#fca5a5" : "#e2e8f0",
      fontSize: 11.5,
      cursor: disabled ? "default" : "pointer",
      textAlign: "left",
    }}
    onMouseEnter={(e) => {
      if (!disabled) e.currentTarget.style.background = danger ? "rgba(239,68,68,0.16)" : "rgba(56,189,248,0.16)";
    }}
    onMouseLeave={(e) => {
      e.currentTarget.style.background = "transparent";
    }}
  >
    <span style={{ opacity: 0.85, display: "inline-flex" }}>{icon}</span>
    <span style={{ flex: 1 }}>{label}</span>
    {shortcut && <span style={{ fontSize: 10, color: "#64748b", fontFamily: "monospace" }}>{shortcut}</span>}
  </button>
);

const Divider = () => <div style={{ height: 1, background: "rgba(255,255,255,0.08)", margin: "4px 2px" }} />;

export const ProLayoutContextMenu: React.FC<ProLayoutContextMenuProps> = ({
  x,
  y,
  hasSelection,
  multiSelection,
  isLocked,
  hasClipboard,
  onClose,
  onDuplicate,
  onCopy,
  onPaste,
  onArrange,
  onFlip,
  onGroup,
  onToggleLock,
  onDelete,
}) => {
  useEffect(() => {
    const onDown = () => onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const clampedX = Math.min(x, window.innerWidth - 230);
  const clampedY = Math.min(y, window.innerHeight - 360);

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: "fixed",
        left: clampedX,
        top: clampedY,
        width: 220,
        background: "#161a23",
        border: "1px solid rgba(255,255,255,0.14)",
        borderRadius: 8,
        padding: 4,
        boxShadow: "0 14px 36px rgba(0,0,0,0.65)",
        zIndex: 9999,
      }}
    >
      <Item icon={<Copy size={12} />} label="Duplicate" shortcut="Ctrl+D" disabled={!hasSelection} onClick={() => { onDuplicate(); onClose(); }} />
      <Item icon={<Copy size={12} />} label="Copy" shortcut="Ctrl+C" disabled={!hasSelection} onClick={() => { onCopy(); onClose(); }} />
      <Item icon={<Clipboard size={12} />} label="Paste" shortcut="Ctrl+V" disabled={!hasClipboard} onClick={() => { onPaste(); onClose(); }} />
      <Divider />
      <Item icon={<ArrowUpToLine size={12} />} label="Bring to Front" shortcut="Ctrl+⇧+]" disabled={!hasSelection} onClick={() => { onArrange("front"); onClose(); }} />
      <Item icon={<ArrowUp size={12} />} label="Bring Forward" shortcut="Ctrl+]" disabled={!hasSelection} onClick={() => { onArrange("forward"); onClose(); }} />
      <Item icon={<ArrowDown size={12} />} label="Send Backward" shortcut="Ctrl+[" disabled={!hasSelection} onClick={() => { onArrange("backward"); onClose(); }} />
      <Item icon={<ArrowDownToLine size={12} />} label="Send to Back" shortcut="Ctrl+⇧+[" disabled={!hasSelection} onClick={() => { onArrange("back"); onClose(); }} />
      <Divider />
      <Item icon={<FlipHorizontal2 size={12} />} label="Flip Horizontal" disabled={!hasSelection} onClick={() => { onFlip("x"); onClose(); }} />
      <Item icon={<FlipVertical2 size={12} />} label="Flip Vertical" disabled={!hasSelection} onClick={() => { onFlip("y"); onClose(); }} />
      <Divider />
      {multiSelection && (
        <Item icon={<Group size={12} />} label="Group" shortcut="Ctrl+G" onClick={() => { onGroup(false); onClose(); }} />
      )}
      <Item icon={<Ungroup size={12} />} label="Ungroup" shortcut="Ctrl+⇧+G" disabled={!hasSelection} onClick={() => { onGroup(true); onClose(); }} />
      <Item icon={isLocked ? <Unlock size={12} /> : <Lock size={12} />} label={isLocked ? "Unlock" : "Lock"} disabled={!hasSelection} onClick={() => { onToggleLock(); onClose(); }} />
      <Divider />
      <Item icon={<Trash2 size={12} />} label="Delete" shortcut="Del" danger disabled={!hasSelection} onClick={() => { onDelete(); onClose(); }} />
    </div>
  );
};
