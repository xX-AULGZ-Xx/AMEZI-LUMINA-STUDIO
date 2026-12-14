import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export type ZoomState = "fit" | number;

export interface UseZoomPanOptions {
  minScale?: number;
  maxScale?: number;
  contentWidth: number;
  contentHeight: number;
  disabled?: boolean;
}

/**
 * Photoshop / Lightroom-grade cursor-anchored Zoom & Pan hook:
 * - Zero jump when zooming from Fit (computes exact live fitScale via ResizeObserver)
 * - Smooth exponential mouse-wheel & trackpad zoom anchored to cursor coordinates
 * - Double-click zooms Fit <-> 100% anchored directly to clicked pixel
 * - Clamped pan bounds so the photo can never be dragged off-screen
 */
export function useZoomPan({
  minScale = 0.1,
  maxScale = 8.0,
  contentWidth,
  contentHeight,
  disabled = false,
}: UseZoomPanOptions) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [zoom, setZoomState] = useState<ZoomState>("fit");
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const dragRef = useRef<{
    active: boolean;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
  }>({ active: false, sx: 0, sy: 0, ox: 0, oy: 0 });
  const prevContentRef = useRef<{ w: number; h: number }>({ w: contentWidth, h: contentHeight });

  // Measure viewport container dynamically — re-attaches whenever container mounts conditionally
  // (e.g. refreshing directly into DevelopView before activeItem loads, or entering Library Loupe!)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      setViewport((prev) =>
        Math.abs(prev.width - r.width) > 0.5 || Math.abs(prev.height - r.height) > 0.5
          ? { width: r.width, height: r.height }
          : prev
      );
    };
    let rafId: number | null = null;
    const scheduleMeasure = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        measure();
      });
    };
    measure();
    const initRaf = window.requestAnimationFrame(measure);
    const ro = new ResizeObserver(scheduleMeasure);
    ro.observe(el);
    window.addEventListener("resize", scheduleMeasure);
    return () => {
      window.cancelAnimationFrame(initRaf);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener("resize", scheduleMeasure);
    };
  }, [disabled, contentWidth, contentHeight]);

  // Preserve exact visual magnification & pan BEFORE paint (useLayoutEffect) when HD 2-tier proxy upgrades resolution (2048px -> 4096px)
  useLayoutEffect(() => {
    const prev = prevContentRef.current;
    if (
      prev.w > 0 &&
      prev.h > 0 &&
      contentWidth > 0 &&
      contentHeight > 0 &&
      (prev.w !== contentWidth || prev.h !== contentHeight)
    ) {
      const prevAspect = prev.w / prev.h;
      const nextAspect = contentWidth / contentHeight;
      // Same aspect ratio = resolution upgrade (e.g. 2048 -> 4096 HD proxy), NOT a different photo/crop
      if (Math.abs(prevAspect - nextAspect) < 0.03) {
        const scaleAdjust = prev.w / contentWidth;
        setZoomState((z) => (typeof z === "number" ? Math.max(minScale, Math.min(maxScale, z * scaleAdjust)) : z));
      }
    }
    prevContentRef.current = { w: contentWidth, h: contentHeight };
  }, [contentWidth, contentHeight, minScale, maxScale]);

  const fitScale =
    viewport.width > 0 && viewport.height > 0 && contentWidth > 0 && contentHeight > 0
      ? Math.min(viewport.width / contentWidth, viewport.height / contentHeight)
      : 1;

  const effectiveScale = zoom === "fit" ? fitScale : zoom;
  const zoomPercent = Math.max(1, Math.round(effectiveScale * 100));

  const clampPan = useCallback(
    (px: number, py: number, scale: number, vw = viewport.width, vh = viewport.height) => {
      if (vw <= 0 || vh <= 0 || contentWidth <= 0 || contentHeight <= 0) {
        return { x: 0, y: 0 };
      }
      const scaledW = contentWidth * scale;
      const scaledH = contentHeight * scale;
      const maxX = scaledW > vw ? (scaledW - vw) / 2 + 24 : 0;
      const maxY = scaledH > vh ? (scaledH - vh) / 2 + 24 : 0;
      return {
        x: Math.max(-maxX, Math.min(maxX, px)),
        y: Math.max(-maxY, Math.min(maxY, py)),
      };
    },
    [viewport.width, viewport.height, contentWidth, contentHeight]
  );

  // Keep pan clamped if container resizes while zoomed in
  useEffect(() => {
    if (zoom === "fit") {
      setPan({ x: 0, y: 0 });
    } else {
      setPan((p) => clampPan(p.x, p.y, zoom));
    }
  }, [zoom, viewport.width, viewport.height, clampPan]);

  const resetToFit = useCallback(() => {
    setZoomState("fit");
    setPan({ x: 0, y: 0 });
  }, []);

  const zoomToAtPoint = useCallback(
    (targetScale: number, clientX?: number, clientY?: number, anchorRect?: DOMRect) => {
      const rect = anchorRect ?? containerRef.current?.getBoundingClientRect();
      const liveVw = rect && rect.width > 0 ? rect.width : viewport.width;
      const liveVh = rect && rect.height > 0 ? rect.height : viewport.height;
      const liveFit =
        liveVw > 0 && liveVh > 0 && contentWidth > 0 && contentHeight > 0
          ? Math.min(liveVw / contentWidth, liveVh / contentHeight)
          : fitScale;
      const liveEff = zoom === "fit" ? liveFit : zoom;

      const clampedScale = Math.max(minScale, Math.min(maxScale, targetScale));
      // Snap cleanly back to Fit when zooming out to or below fitScale
      if (clampedScale <= liveFit * 1.015 && targetScale < liveEff) {
        setZoomState("fit");
        setPan({ x: 0, y: 0 });
        return;
      }

      if (rect && rect.width > 0 && rect.height > 0 && clientX !== undefined && clientY !== undefined) {
        const mx = clientX - (rect.left + rect.width / 2);
        const my = clientY - (rect.top + rect.height / 2);
        const ratio = clampedScale / Math.max(1e-5, liveEff);
        const nx = mx - (mx - pan.x) * ratio;
        const ny = my - (my - pan.y) * ratio;
        setZoomState(clampedScale);
        setPan(clampPan(nx, ny, clampedScale, rect.width, rect.height));
      } else {
        const ratio = clampedScale / Math.max(1e-5, liveEff);
        setZoomState(clampedScale);
        setPan(clampPan(pan.x * ratio, pan.y * ratio, clampedScale, liveVw, liveVh));
      }
    },
    [minScale, maxScale, fitScale, zoom, viewport.width, viewport.height, contentWidth, contentHeight, pan.x, pan.y, clampPan]
  );

  const zoomIn = useCallback(() => {
    zoomToAtPoint(effectiveScale * 1.25);
  }, [effectiveScale, zoomToAtPoint]);

  const zoomOut = useCallback(() => {
    zoomToAtPoint(effectiveScale / 1.25);
  }, [effectiveScale, zoomToAtPoint]);

  const handleWheel = useCallback(
    (e: WheelEvent, anchorRect?: DOMRect) => {
      if (disabled) return;
      e.preventDefault();
      // Smooth exponential wheel factor (works for mouse wheel, trackpad, & pinch ctrl+wheel)
      const delta = e.deltaMode === 1 ? e.deltaY * 24 : e.deltaY;
      const factor = Math.max(0.72, Math.min(1.38, Math.exp(-delta * 0.0018)));
      const rect = anchorRect ?? containerRef.current?.getBoundingClientRect();
      const liveVw = rect && rect.width > 0 ? rect.width : viewport.width;
      const liveVh = rect && rect.height > 0 ? rect.height : viewport.height;
      const liveFit =
        liveVw > 0 && liveVh > 0 && contentWidth > 0 && contentHeight > 0
          ? Math.min(liveVw / contentWidth, liveVh / contentHeight)
          : fitScale;
      const liveEff = zoom === "fit" ? liveFit : zoom;
      zoomToAtPoint(liveEff * factor, e.clientX, e.clientY, anchorRect);
    },
    [disabled, zoom, fitScale, viewport.width, viewport.height, contentWidth, contentHeight, zoomToAtPoint]
  );

  const handleDoubleClick = useCallback(
    (clientX: number, clientY: number, anchorRect?: DOMRect) => {
      if (disabled) return;
      if (zoom === "fit" || Math.abs(effectiveScale - 1.0) > 0.08) {
        zoomToAtPoint(1.0, clientX, clientY, anchorRect);
      } else {
        resetToFit();
      }
    },
    [disabled, zoom, effectiveScale, zoomToAtPoint, resetToFit]
  );

  const canPan =
    zoom !== "fit" &&
    (contentWidth * effectiveScale > viewport.width + 1 ||
      contentHeight * effectiveScale > viewport.height + 1);

  const startPan = useCallback(
    (clientX: number, clientY: number) => {
      if (disabled || !canPan) return false;
      dragRef.current = {
        active: true,
        sx: clientX,
        sy: clientY,
        ox: pan.x,
        oy: pan.y,
      };
      setIsDragging(true);
      return true;
    },
    [disabled, canPan, pan.x, pan.y]
  );

  const movePan = useCallback(
    (clientX: number, clientY: number, paneRect?: DOMRect) => {
      if (!dragRef.current.active) return false;
      const nx = dragRef.current.ox + (clientX - dragRef.current.sx);
      const ny = dragRef.current.oy + (clientY - dragRef.current.sy);
      setPan(
        clampPan(
          nx,
          ny,
          effectiveScale,
          paneRect?.width ?? viewport.width,
          paneRect?.height ?? viewport.height
        )
      );
      return true;
    },
    [clampPan, effectiveScale, viewport.width, viewport.height]
  );

  const endPan = useCallback(() => {
    if (dragRef.current.active) {
      dragRef.current.active = false;
      setIsDragging(false);
    }
  }, []);

  return {
    containerRef,
    viewport,
    zoom,
    pan,
    fitScale,
    effectiveScale,
    zoomPercent,
    canPan,
    isDragging,
    resetToFit,
    zoomToAtPoint,
    zoomIn,
    zoomOut,
    handleWheel,
    handleDoubleClick,
    startPan,
    movePan,
    endPan,
  };
}
