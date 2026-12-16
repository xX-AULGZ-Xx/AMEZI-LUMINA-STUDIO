/**
 * Phase 141: Adobe Ps & Ai Vertical Left Tool Rail (V / T / U / F / H / Z / I).
 */

import React from "react";
import {
  Circle,
  Frame,
  Hand,
  Minus,
  MousePointer2,
  Pipette,
  Search,
  Square,
  Type,
} from "lucide-react";
import type { ProLayoutToolId } from "../types/proLayoutTypes";

export interface ProLayoutToolRailProps {
  activeTool: ProLayoutToolId;
  onSelectTool: (tool: ProLayoutToolId) => void;
  shapeDrawKind: "rect" | "circle" | "line";
  onShapeDrawKindChange: (kind: "rect" | "circle" | "line") => void;
  sampledColor: string;
  onTriggerEyedropper: () => void;
}

const TOOLS: { id: ProLayoutToolId; key: string; label: string; icon: React.ReactNode }[] = [
  { id: "select", key: "V", label: "Select & Move (V)", icon: <MousePointer2 size={15} /> },
  { id: "text", key: "T", label: "Type Tool — Click canvas to type inline (T)", icon: <Type size={15} /> },
  { id: "shape", key: "U", label: "Shape Tool — Drag to draw (U)", icon: <Square size={14} /> },
  { id: "frame", key: "F", label: "Photo Frame Tool — Drag to draw (F)", icon: <Frame size={15} /> },
  { id: "hand", key: "H", label: "Hand Pan Tool (H / Space)", icon: <Hand size={15} /> },
  { id: "zoom", key: "Z", label: "Zoom Tool — Click In / Alt+Click Out (Z)", icon: <Search size={14} /> },
  { id: "eyedropper", key: "I", label: "Eyedropper — Pick Color (I)", icon: <Pipette size={15} /> },
];

export const ProLayoutToolRail: React.FC<ProLayoutToolRailProps> = ({
  activeTool,
  onSelectTool,
  shapeDrawKind,
  onShapeDrawKindChange,
  sampledColor,
  onTriggerEyedropper,
}) => {
  return (
    <div
      style={{
        width: 44,
        flexShrink: 0,
        background: "#12151c",
        borderRight: "1px solid rgba(255,255,255,0.08)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "8px 0",
        gap: 4,
        userSelect: "none",
      }}
    >
      {TOOLS.map((t) => {
        const active = activeTool === t.id;
        return (
          <button
            key={t.id}
            type="button"
            title={t.label}
            onClick={() => {
              if (t.id === "eyedropper") {
                onSelectTool("eyedropper");
                onTriggerEyedropper();
              } else {
                onSelectTool(t.id);
              }
            }}
            style={{
              position: "relative",
              width: 32,
              height: 32,
              borderRadius: 6,
              border: active ? "1px solid rgba(56,189,248,0.65)" : "1px solid transparent",
              background: active ? "rgba(56,189,248,0.18)" : "transparent",
              color: active ? "#38bdf8" : "#94a3b8",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {t.icon}
            <span
              style={{
                position: "absolute",
                right: 2,
                bottom: 1,
                fontSize: 7.5,
                fontWeight: 700,
                opacity: active ? 0.95 : 0.55,
              }}
            >
              {t.key}
            </span>
          </button>
        );
      })}

      {/* Sub-Shape selector when Shape Tool (U) is active */}
      {activeTool === "shape" && (
        <div
          style={{
            marginTop: 4,
            paddingTop: 6,
            borderTop: "1px solid rgba(255,255,255,0.1)",
            display: "flex",
            flexDirection: "column",
            gap: 3,
          }}
        >
          {(
            [
              { id: "rect", icon: <Square size={12} />, label: "Rectangle" },
              { id: "circle", icon: <Circle size={12} />, label: "Ellipse" },
              { id: "line", icon: <Minus size={12} />, label: "Line" },
            ] as const
          ).map((sk) => {
            const on = shapeDrawKind === sk.id;
            return (
              <button
                key={sk.id}
                type="button"
                title={sk.label}
                onClick={() => onShapeDrawKindChange(sk.id)}
                style={{
                  width: 26,
                  height: 24,
                  borderRadius: 5,
                  border: on ? "1px solid #38bdf8" : "1px solid rgba(255,255,255,0.08)",
                  background: on ? "rgba(56,189,248,0.2)" : "rgba(255,255,255,0.03)",
                  color: on ? "#bae6fd" : "#94a3b8",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {sk.icon}
              </button>
            );
          })}
        </div>
      )}

      {/* Photoshop-style Foreground Color Chip at bottom */}
      <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
        <button
          type="button"
          onClick={onTriggerEyedropper}
          title={`Sampled Color: ${sampledColor} (Click or press I)`}
          style={{
            width: 24,
            height: 24,
            borderRadius: 5,
            background: sampledColor,
            border: "2px solid rgba(255,255,255,0.65)",
            boxShadow: "0 2px 6px rgba(0,0,0,0.45)",
            cursor: "pointer",
          }}
        />
      </div>
    </div>
  );
};
