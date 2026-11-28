import { useCallback, useRef, useState } from "react";

export interface PhotoshopBrushResizeOptions {
  radius: number;
  feather: number;
  minRadius: number;
  maxRadius: number;
  onChange: (nextRadius: number, nextFeather: number) => void;
  onCommit?: (finalRadius: number, finalFeather: number) => void;
}

/**
 * Authentic Adobe Photoshop `Alt + Right-Click + Drag` brush resize & feather gesture:
 * - Drag Right / Left (dx) -> Increase / Decrease Brush Size (radius)
 * - Drag Down / Up (dy)    -> Increase / Decrease Feather (Up = harder, Down = softer)
 * - Anchors the glowing red radial preview + HUD readout at the right-click origin.
 */
export function usePhotoshopBrushResize({
  radius,
  feather,
  minRadius,
  maxRadius,
  onChange,
  onCommit,
}: PhotoshopBrushResizeOptions) {
  const [resizing, setResizing] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const latestRef = useRef({ radius, feather });
  latestRef.current = { radius, feather };

  const startResize = useCallback(
    (e: React.MouseEvent, containerRect: DOMRect) => {
      if (e.button !== 2 || !e.altKey) return false;
      e.preventDefault();
      e.stopPropagation();

      const ax = Math.max(0, Math.min(1, (e.clientX - containerRect.left) / Math.max(1, containerRect.width)));
      const ay = Math.max(0, Math.min(1, (e.clientY - containerRect.top) / Math.max(1, containerRect.height)));
      const startX = e.clientX;
      const startY = e.clientY;
      const startR = latestRef.current.radius;
      const startF = latestRef.current.feather;
      const minDim = Math.max(120, Math.min(containerRect.width, containerRect.height));

      setAnchor({ x: ax, y: ay });
      setResizing(true);

      let curR = startR;
      let curF = startF;

      const onMove = (ev: MouseEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        curR = Math.max(minRadius, Math.min(maxRadius, startR + dx / (minDim * 2.0)));
        curF = Math.max(0, Math.min(1, startF + dy / 180.0));
        onChange(curR, curF);
      };

      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        setResizing(false);
        setAnchor(null);
        onCommit?.(curR, curF);
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      return true;
    },
    [minRadius, maxRadius, onChange, onCommit]
  );

  const suppressContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
  }, []);

  return {
    resizing,
    anchor,
    startResize,
    suppressContextMenu,
  };
}
