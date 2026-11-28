import React from "react";
import { Keyboard, X } from "lucide-react";

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: "Develop Tools",
    items: [
      ["R", "Crop & Straighten Overlay (Enter / Esc)"],
      ["O / X", "Cycle Crop Guides / Swap Orientation"],
      ["Q", "Spot Healing & Clone Brush"],
      ["H / Del", "Toggle Heal Pins / Delete Selected Pin"],
      ["M", "Local Masking & AI Selective Edit"],
      ["W", "White Balance Eyedropper"],
      ["Ctrl+Z / Y", "Undo / Redo Edit History"],
      ["Ctrl+Shift+C / V", "Copy / Paste Develop Settings (Selective)"],
    ],
  },
  {
    title: "Brush & Masking",
    items: [
      ["Alt + Right-Drag", "Photoshop Brush Size (←/→) & Feather (↑/↓)"],
      ["[ / ]", "Decrease / Increase Brush Size"],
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
      ["0 / 1 / + / -", "Fit / 100% / Zoom In / Zoom Out"],
      ["I", "Toggle EXIF Info Overlay on Canvas"],
    ],
  },
  {
    title: "Library & Culling",
    items: [
      ["G / E / N", "Grid View / Loupe View / Survey Mode"],
      ["0 – 5", "Set Star Rating (0 clears)"],
      ["6 – 9", "Color Labels (Red / Yellow / Green / Blue)"],
      ["P / X / U", "Pick / Reject / Unflag Photo"],
      ["D", "Open Active Photo in Develop"],
      ["Tab / F6", "Toggle Sidebars / Toggle Filmstrip"],
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{ width: 680, maxWidth: "94vw", maxHeight: "86vh", overflowY: "auto" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Keyboard size={15} color="var(--accent)" />
            Keyboard Shortcuts — AMEZI Lumina Studio
          </span>
          <button className="btn" style={{ padding: 4 }} onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
            gap: 16,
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
