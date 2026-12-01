import React from "react";
import { Keyboard, X } from "lucide-react";

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: "Global & Navigation",
    items: [
      ["Alt+1 / 2 / 3 / 4", "Switch Library / Develop / Print / Backdrop"],
      ["G / D", "Jump to Library Grid / Develop Active Photo"],
      ["Ctrl+Shift+I / E", "Open Import / Batch Export Studio"],
      ["Ctrl+T", "Open Live Tethering Studio"],
      ["Ctrl+[ / ]", "Rotate Photo 90° CCW / CW"],
      ["Ctrl+'", "Create Virtual Copy"],
      ["Ctrl+Shift+C / V", "Copy / Paste Develop Settings"],
      ["Tab / F6 / F11", "Toggle Sidebars / Filmstrip / Fullscreen"],
      ["Ctrl+, / ? / F1", "Settings / Keyboard Shortcuts Cheatsheet"],
      ["Esc", "Close Active Modal or Exit Tool"],
    ],
  },
  {
    title: "Library & Culling (Global)",
    items: [
      ["G / E / N", "Grid View / Loupe View / Survey Mode"],
      ["0 – 5", "Set Star Rating (Library & Develop)"],
      ["6 – 9", "Color Labels (Red / Yellow / Green / Blue)"],
      ["P / X / U", "Pick / Reject / Unflag (Library & Develop)"],
      ["← / →", "Previous / Next Photo"],
      ["Ctrl+A / Ctrl+D", "Select All / Deselect All (Library)"],
      ["I", "Cycle Photo Info Overlay (Off → Info 1 → Info 2)"],
    ],
  },
  {
    title: "Develop Tools",
    items: [
      ["R", "Crop & Straighten Overlay (Enter / Esc)"],
      ["O / X (in Crop)", "Cycle Crop Guides / Swap Orientation"],
      ["Q", "Spot Healing & Clone Brush (H Pins / Del)"],
      ["M", "Local Masking & AI Selective Edit"],
      ["W", "White Balance Eyedropper"],
      ["Ctrl+U", "Auto Tone"],
      ["Ctrl+Shift+R", "Reset All Develop Settings"],
      ["Ctrl+Shift+S", "Synchronize Settings Dialog (Multi-Select)"],
      ["Ctrl+Alt+Shift+A", "Toggle Auto Sync ON / OFF (Lightroom)"],
      ["Ctrl+Z / Y", "Undo / Redo Edit History"],
    ],
  },
  {
    title: "Brush & Masking",
    items: [
      ["Alt + Right-Drag", "Photoshop Brush Size (←/→) & Feather (↑/↓)"],
      ["[ / ]", "Decrease / Increase Brush Size"],
      ["Shift+[ / ]", "Decrease / Increase Brush Feather"],
      ["Shift + Click", "Draw Straight Brush Line"],
      ["O", "Toggle Mask Red / B&W Overlay"],
      ["Alt (Hold)", "Temporarily Switch Add / Subtract Brush"],
    ],
  },
  {
    title: "Before / After & Zoom",
    items: [
      ["\\", "Toggle Full-Screen Before / After"],
      ["Space (Hold)", "Peek Original Before while holding"],
      ["Y", "Side-by-Side Synced Before / After"],
      ["C", "2-Photo Reference Compare View"],
      ["J", "Toggle Shadow / Highlight Clipping Warnings"],
      ["Wheel / Z", "Cursor-Anchored Zoom / Fit ↔ 100%"],
      ["Ctrl+0 / Ctrl+1", "Fit to Screen / 100% Zoom"],
      ["+ / -", "Zoom In / Zoom Out"],
    ],
  },
  {
    title: "Backdrop Mode",
    items: [
      ["Space / Enter", "Approve & Print (Photo Lab) / Print Now"],
      ["X", "Reject Pending Photo (Photo Lab)"],
      ["← / →", "Previous / Next Backdrop Photo"],
      ["F", "Toggle Fullscreen Guest QR Code"],
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 760, maxWidth: "95vw", maxHeight: "88vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Keyboard size={15} color="var(--accent)" />
            Keyboard Shortcuts — AMEZI Lumina Studio
            <span
              style={{
                fontSize: 10,
                padding: "2px 6px",
                borderRadius: 4,
                background: "rgba(56,189,248,0.16)",
                color: "#7dd3fc",
                fontWeight: 600,
              }}
            >
              EN / TH Ready
            </span>
          </span>
          <button className="btn" style={{ padding: 4 }} onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(310px, 1fr))",
            gap: 14,
            paddingTop: 12,
          }}
        >
          {SHORTCUT_GROUPS.map((grp) => (
            <div
              key={grp.title}
              style={{
                background: "rgba(255,255,255,0.025)",
                border: "1px solid var(--border)",
                borderRadius: 6,
                padding: "10px 12px",
              }}
            >
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: "var(--accent)",
                  textTransform: "uppercase",
                  letterSpacing: 0.6,
                  marginBottom: 8,
                }}
              >
                {grp.title}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {grp.items.map(([k, desc]) => (
                  <div
                    key={k}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      fontSize: 11,
                    }}
                  >
                    <span style={{ color: "var(--text-1)" }}>{desc}</span>
                    <kbd className="kbd-cap">{k}</kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
