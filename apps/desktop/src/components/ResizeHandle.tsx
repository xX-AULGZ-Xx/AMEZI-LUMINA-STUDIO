import React, { useRef, useState } from "react";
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
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    lastPos: number;
    pendingDelta: number;
    rafId: number | null;
  }>({ active: false, pointerId: -1, lastPos: 0, pendingDelta: 0, rafId: null });

  const flushDelta = () => {
    const d = dragRef.current;
    d.rafId = null;
    if (d.pendingDelta !== 0) {
      const delta = d.pendingDelta;
      d.pendingDelta = 0;
      onResize(delta);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isOpen || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pos = direction === "vertical" ? e.clientX : e.clientY;
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      lastPos: pos,
      pendingDelta: 0,
      rafId: null,
    };
    setDragging(true);
    document.body.classList.add("is-resizing-panel");
    document.body.style.cursor = direction === "vertical" ? "col-resize" : "row-resize";
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || e.pointerId !== d.pointerId) return;
    const curPos = direction === "vertical" ? e.clientX : e.clientY;
    const delta = curPos - d.lastPos;
    if (delta !== 0) {
      d.lastPos = curPos;
      d.pendingDelta += delta;
      if (d.rafId === null) {
        d.rafId = window.requestAnimationFrame(flushDelta);
      }
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active) return;
    d.active = false;
    if (d.rafId !== null) {
      window.cancelAnimationFrame(d.rafId);
      d.rafId = null;
    }
    if (d.pendingDelta !== 0) {
      const delta = d.pendingDelta;
      d.pendingDelta = 0;
      onResize(delta);
    }
    try {
      if (e.currentTarget.hasPointerCapture(d.pointerId)) {
        e.currentTarget.releasePointerCapture(d.pointerId);
      }
    } catch {
      // ignore if already released
    }
    setDragging(false);
    document.body.classList.remove("is-resizing-panel");
    document.body.style.cursor = "";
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
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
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
        onPointerDown={(e) => e.stopPropagation()}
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
