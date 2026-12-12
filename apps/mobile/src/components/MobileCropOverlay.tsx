import React, { useRef, useState } from "react";
import type { EditRecipe } from "@studio-types/studio";

export type CropGuideMode = "thirds" | "golden" | "diagonal" | "none";

type DragHandle = "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w";

interface MobileCropOverlayProps {
  crop: EditRecipe["crop"];
  /** Locked target aspect ratio in pixel space (W / H), or null for Free crop. */
  aspectRatio?: number | null;
  /** Full uncropped (rotated) image aspect ratio (rotW / rotH). */
  imageAspect?: number;
  guide?: CropGuideMode;
  onChange: (next: EditRecipe["crop"]) => void;
}

const MIN_SIZE = 0.08;

export const MobileCropOverlay: React.FC<MobileCropOverlayProps> = ({
  crop,
  aspectRatio = null,
  imageAspect = 1.5,
  guide = "thirds",
  onChange,
}) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<{
    handle: DragHandle;
    startX: number;
    startY: number;
    orig: { x: number; y: number; w: number; h: number };
  } | null>(null);

  const cx = Math.max(0, Math.min(1 - MIN_SIZE, crop.x ?? 0));
  const cy = Math.max(0, Math.min(1 - MIN_SIZE, crop.y ?? 0));
  const cw = Math.max(MIN_SIZE, Math.min(1 - cx, crop.w ?? 1));
  const ch = Math.max(MIN_SIZE, Math.min(1 - cy, crop.h ?? 1));

  const startDrag = (handle: DragHandle) => (e: React.PointerEvent) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({
      handle,
      startX: e.clientX,
      startY: e.clientY,
      orig: { x: cx, y: cy, w: cw, h: ch },
    });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!drag || !boxRef.current) return;
    e.stopPropagation();
    const r = boxRef.current.getBoundingClientRect();
    if (r.width <= 10 || r.height <= 10) return;

    const dx = (e.clientX - drag.startX) / r.width;
    const dy = (e.clientY - drag.startY) / r.height;
    let { x, y, w, h } = drag.orig;

    // Desired w/h in normalized [0..1] coordinates when aspect ratio is locked
    const safeImgAspect = Math.max(0.05, imageAspect || 1.5);
    const normRatio = aspectRatio && aspectRatio > 0 ? aspectRatio / safeImgAspect : null;

    if (drag.handle === "move") {
      x = Math.max(0, Math.min(1 - w, x + dx));
      y = Math.max(0, Math.min(1 - h, y + dy));
    } else if (!normRatio) {
      // Free-form 8-handle resize
      const right = x + w;
      const bottom = y + h;
      if (drag.handle.includes("w")) {
        x = Math.max(0, Math.min(right - MIN_SIZE, x + dx));
        w = right - x;
      }
      if (drag.handle.includes("e")) {
        w = Math.max(MIN_SIZE, Math.min(1 - x, w + dx));
      }
      if (drag.handle.includes("n")) {
        y = Math.max(0, Math.min(bottom - MIN_SIZE, y + dy));
        h = bottom - y;
      }
      if (drag.handle.includes("s")) {
        h = Math.max(MIN_SIZE, Math.min(1 - y, h + dy));
      }
    } else {
      // Aspect-ratio locked resize (exact in pixel space)
      const right = x + w;
      const bottom = y + h;
      const centerX = x + w / 2;
      const centerY = y + h / 2;

      const isCorner = drag.handle.length === 2;
      if (isCorner) {
        const anchorRight = drag.handle.includes("w");
        const anchorBottom = drag.handle.includes("n");
        const candW = anchorRight ? right - (x + dx) : w + dx;
        const candH = anchorBottom ? bottom - (y + dy) : h + dy;

        // Drive from whichever axis moved proportionally further
        let nextW = Math.abs(dx) >= Math.abs(dy) ? candW : candH * normRatio;
        let nextH = nextW / normRatio;

        const maxW = anchorRight ? right : 1 - x;
        const maxH = anchorBottom ? bottom : 1 - y;
        const clampedMaxW = Math.min(maxW, maxH * normRatio);
        const minW = Math.max(MIN_SIZE, MIN_SIZE * normRatio);
        nextW = Math.max(minW, Math.min(clampedMaxW, nextW));
        nextH = nextW / normRatio;

        w = nextW;
        h = nextH;
        x = anchorRight ? right - w : x;
        y = anchorBottom ? bottom - h : y;
      } else if (drag.handle === "e" || drag.handle === "w") {
        // Horizontal edge resize keeping vertical center & ratio locked
        const anchorRight = drag.handle === "w";
        const maxWByX = anchorRight ? right : 1 - x;
        const maxHByCenter = Math.min(centerY, 1 - centerY) * 2;
        const maxW = Math.min(maxWByX, Math.max(MIN_SIZE, maxHByCenter) * normRatio, normRatio);
        const minW = Math.max(MIN_SIZE, MIN_SIZE * normRatio);
        let nextW = anchorRight ? right - (x + dx) : w + dx;
        nextW = Math.max(minW, Math.min(maxW, nextW));
        const nextH = nextW / normRatio;
        w = nextW;
        h = nextH;
        x = anchorRight ? right - w : x;
        y = Math.max(0, Math.min(1 - h, centerY - h / 2));
      } else {
        // Vertical edge resize (n / s) keeping horizontal center & ratio locked
        const anchorBottom = drag.handle === "n";
        const maxHByY = anchorBottom ? bottom : 1 - y;
        const maxWByCenter = Math.min(centerX, 1 - centerX) * 2;
        const maxH = Math.min(maxHByY, Math.max(MIN_SIZE, maxWByCenter) / normRatio, 1 / normRatio);
        const minH = Math.max(MIN_SIZE, MIN_SIZE / normRatio);
        let nextH = anchorBottom ? bottom - (y + dy) : h + dy;
        nextH = Math.max(minH, Math.min(maxH, nextH));
        const nextW = nextH * normRatio;
        h = nextH;
        w = nextW;
        y = anchorBottom ? bottom - h : y;
        x = Math.max(0, Math.min(1 - w, centerX - w / 2));
      }
    }

    onChange({
      ...crop,
      x: Number(Math.max(0, Math.min(1 - MIN_SIZE, x)).toFixed(4)),
      y: Number(Math.max(0, Math.min(1 - MIN_SIZE, y)).toFixed(4)),
      w: Number(Math.max(MIN_SIZE, Math.min(1, w)).toFixed(4)),
      h: Number(Math.max(MIN_SIZE, Math.min(1, h)).toFixed(4)),
    });
  };

  const endDrag = (e: React.PointerEvent) => {
    if (!drag) return;
    e.stopPropagation();
    setDrag(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const cornerHitStyle: React.CSSProperties = {
    position: "absolute",
    width: 28,
    height: 28,
    touchAction: "none",
    zIndex: 6,
  };

  const edgeBarColor = "rgba(255, 255, 255, 0.92)";

  return (
    <div
      ref={boxRef}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 10,
        touchAction: "none",
      }}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {/* Active Crop Frame with outer darkened mask & Composition Guide */}
      <div
        onPointerDown={startDrag("move")}
        style={{
          position: "absolute",
          left: `${cx * 100}%`,
          top: `${cy * 100}%`,
          width: `${cw * 100}%`,
          height: `${ch * 100}%`,
          border: "1.5px solid #ffffff",
          boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.62)",
          touchAction: "none",
        }}
      >
        {/* Composition Guides */}
        {guide === "thirds" && (
          <>
            <div style={{ position: "absolute", left: "33.33%", top: 0, bottom: 0, width: 1, background: "rgba(255,255,255,0.34)", pointerEvents: "none" }} />
            <div style={{ position: "absolute", left: "66.66%", top: 0, bottom: 0, width: 1, background: "rgba(255,255,255,0.34)", pointerEvents: "none" }} />
            <div style={{ position: "absolute", top: "33.33%", left: 0, right: 0, height: 1, background: "rgba(255,255,255,0.34)", pointerEvents: "none" }} />
            <div style={{ position: "absolute", top: "66.66%", left: 0, right: 0, height: 1, background: "rgba(255,255,255,0.34)", pointerEvents: "none" }} />
          </>
        )}
        {guide === "golden" && (
          <>
            <div style={{ position: "absolute", left: "38.2%", top: 0, bottom: 0, width: 1, background: "rgba(56,189,248,0.45)", pointerEvents: "none" }} />
            <div style={{ position: "absolute", left: "61.8%", top: 0, bottom: 0, width: 1, background: "rgba(56,189,248,0.45)", pointerEvents: "none" }} />
            <div style={{ position: "absolute", top: "38.2%", left: 0, right: 0, height: 1, background: "rgba(56,189,248,0.45)", pointerEvents: "none" }} />
            <div style={{ position: "absolute", top: "61.8%", left: 0, right: 0, height: 1, background: "rgba(56,189,248,0.45)", pointerEvents: "none" }} />
          </>
        )}
        {guide === "diagonal" && (
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }}
          >
            <line x1="0" y1="0" x2="100" y2="100" stroke="rgba(255,255,255,0.36)" strokeWidth="0.6" />
            <line x1="100" y1="0" x2="0" y2="100" stroke="rgba(255,255,255,0.36)" strokeWidth="0.6" />
          </svg>
        )}

        {/* 4 Corner L-brackets */}
        <div
          onPointerDown={startDrag("nw")}
          style={{ ...cornerHitStyle, top: -6, left: -6, borderTop: "3px solid var(--accent)", borderLeft: "3px solid var(--accent)", borderTopLeftRadius: 3 }}
        />
        <div
          onPointerDown={startDrag("ne")}
          style={{ ...cornerHitStyle, top: -6, right: -6, borderTop: "3px solid var(--accent)", borderRight: "3px solid var(--accent)", borderTopRightRadius: 3 }}
        />
        <div
          onPointerDown={startDrag("sw")}
          style={{ ...cornerHitStyle, bottom: -6, left: -6, borderBottom: "3px solid var(--accent)", borderLeft: "3px solid var(--accent)", borderBottomLeftRadius: 3 }}
        />
        <div
          onPointerDown={startDrag("se")}
          style={{ ...cornerHitStyle, bottom: -6, right: -6, borderBottom: "3px solid var(--accent)", borderRight: "3px solid var(--accent)", borderBottomRightRadius: 3 }}
        />

        {/* 4 Edge Midpoint Handles (28px touch target with crisp white bar) */}
        <div
          onPointerDown={startDrag("n")}
          style={{
            position: "absolute",
            top: -12,
            left: "50%",
            transform: "translateX(-50%)",
            width: 36,
            height: 24,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            touchAction: "none",
            zIndex: 5,
          }}
        >
          <div style={{ width: 22, height: 3, borderRadius: 2, background: edgeBarColor }} />
        </div>
        <div
          onPointerDown={startDrag("s")}
          style={{
            position: "absolute",
            bottom: -12,
            left: "50%",
            transform: "translateX(-50%)",
            width: 36,
            height: 24,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            touchAction: "none",
            zIndex: 5,
          }}
        >
          <div style={{ width: 22, height: 3, borderRadius: 2, background: edgeBarColor }} />
        </div>
        <div
          onPointerDown={startDrag("w")}
          style={{
            position: "absolute",
            left: -12,
            top: "50%",
            transform: "translateY(-50%)",
            width: 24,
            height: 36,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            touchAction: "none",
            zIndex: 5,
          }}
        >
          <div style={{ width: 3, height: 22, borderRadius: 2, background: edgeBarColor }} />
        </div>
        <div
          onPointerDown={startDrag("e")}
          style={{
            position: "absolute",
            right: -12,
            top: "50%",
            transform: "translateY(-50%)",
            width: 24,
            height: 36,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            touchAction: "none",
            zIndex: 5,
          }}
        >
          <div style={{ width: 3, height: 22, borderRadius: 2, background: edgeBarColor }} />
        </div>
      </div>
    </div>
  );
};
