import React, { useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";

interface ResizeHandleProps {
  direction: "vertical" | "horizontal";
  side: "left" | "right" | "bottom";
  isOpen: boolean;
  onResize: (delta: number) => void;
  onToggleOpen: () => void;
  onResetSize?: () => void;
}

export const ResizeHandle: React.FC<ResizeHandleProps> = ({
  direction,
  side,
  isOpen,
  onResize,
  onToggleOpen,
  onResetSize,
}) => {
  const [dragging, setDragging] = useState(false);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (!isOpen) return;
    e.preventDefault();
    setDragging(true);
    let lastPos = direction === "vertical" ? e.clientX : e.clientY;

    const onMove = (ev: MouseEvent) => {
      const curPos = direction === "vertical" ? ev.clientX : ev.clientY;
      const delta = curPos - lastPos;
      if (delta !== 0) {
        lastPos = curPos;
        onResize(delta);
      }
    };

    const onUp = () => {
      setDragging(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
    };

    document.body.style.cursor = direction === "vertical" ? "col-resize" : "row-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const renderIcon = () => {
    if (side === "left") return isOpen ? <ChevronLeft size={12} /> : <ChevronRight size={12} />;
    if (side === "right") return isOpen ? <ChevronRight size={12} /> : <ChevronLeft size={12} />;
    return isOpen ? <ChevronDown size={12} /> : <ChevronUp size={12} />;
  };

  return (
    <div
      className={`${direction === "vertical" ? "resize-handle-v" : "resize-handle-h"} ${
        dragging ? "dragging" : ""
      }`}
      onMouseDown={handleMouseDown}
      onDoubleClick={() => {
        if (onResetSize) onResetSize();
      }}
      title={
        isOpen
          ? "Drag to resize panel • Double-click to reset size"
          : "Click arrow to expand panel"
      }
    >
      <button
        className="resize-collapse-btn"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onToggleOpen();
        }}
        title={
          side === "bottom"
            ? `${isOpen ? "Hide" : "Show"} Filmstrip (F6)`
            : `${isOpen ? "Collapse" : "Expand"} Panel (Tab)`
        }
      >
        {renderIcon()}
      </button>
    </div>
  );
};
