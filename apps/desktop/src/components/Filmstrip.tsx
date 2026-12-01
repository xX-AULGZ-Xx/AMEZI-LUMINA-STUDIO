import React, { useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight, Star } from "lucide-react";
import { studioApi } from "../api/client";
import type { CatalogItem } from "../types/studio";

interface FilmstripProps {
  items: CatalogItem[];
  activeId: string | null;
  selectedIds: string[];
  height: number;
  onSelect: (id: string, multi: boolean, range?: boolean) => void;
  onContextMenu?: (e: React.MouseEvent, item: CatalogItem) => void;
}

export const Filmstrip: React.FC<FilmstripProps> = React.memo(({
  items,
  activeId,
  selectedIds,
  height,
  onSelect,
  onContextMenu,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const dragRef = useRef<{
    down: boolean;
    dragging: boolean;
    startX: number;
    startScroll: number;
  }>({ down: false, dragging: false, startX: 0, startScroll: 0 });

  // Auto-center active photo whenever activeId changes OR initial items finish loading on reload
  useEffect(() => {
    if (!activeId || items.length === 0) return;
    const raf = window.requestAnimationFrame(() => {
      const el = itemRefs.current[activeId];
      if (el) {
        el.scrollIntoView({ behavior: "auto", inline: "center", block: "nearest" });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [activeId, items.length]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    // Convert vertical mouse wheel into smooth horizontal filmstrip scroll
    if (Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
      e.preventDefault();
      el.scrollLeft += e.deltaY * 1.4;
    }
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = scrollRef.current;
    if (!el) return;
    dragRef.current = {
      down: true,
      dragging: false,
      startX: e.clientX,
      startScroll: el.scrollLeft,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragRef.current.down || !scrollRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    if (Math.abs(dx) > 6) {
      dragRef.current.dragging = true;
      scrollRef.current.scrollLeft = dragRef.current.startScroll - dx;
    }
  };

  const handleMouseUp = () => {
    dragRef.current.down = false;
    // Keep dragging flag briefly so onClick can ignore accidental click after drag
    window.setTimeout(() => {
      dragRef.current.dragging = false;
    }, 30);
  };

  const nudgeScroll = (deltaPx: number) => {
    scrollRef.current?.scrollBy({ left: deltaPx, behavior: "smooth" });
  };

  const thumbSize = Math.max(54, height - 26);

  return (
    <div className="filmstrip-shell" style={{ height }}>
      <button
        className="filmstrip-nav-btn"
        onClick={() => nudgeScroll(-Math.max(260, thumbSize * 3))}
        title="Scroll Filmstrip Left"
      >
        <ChevronLeft size={16} />
      </button>

      <div
        ref={scrollRef}
        className="filmstrip-track"
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        {items.map((item) => {
          const isActive = item.id === activeId;
          const isSel = selectedIds.includes(item.id);
          return (
            <div
              key={item.id}
              ref={(el) => {
                itemRefs.current[item.id] = el;
              }}
              className={`filmstrip-item ${isActive ? "active" : isSel ? "selected" : ""} ${
                item.pickFlag === "reject" ? "rejected" : ""
              }`}
              style={{ height: thumbSize, width: thumbSize }}
              onClick={(e) => {
                if (dragRef.current.dragging) return;
                onSelect(item.id, e.ctrlKey || e.metaKey, e.shiftKey);
              }}
              onContextMenu={(e) => {
                if (!onContextMenu) return;
                e.preventDefault();
                e.stopPropagation();
                onContextMenu(e, item);
              }}
              title={`${item.fileName} (${item.copyName}) — Ctrl+Click toggle • Shift+Click range select`}
            >
              <img
                src={studioApi.thumbUrl(item.id)}
                alt={item.fileName}
                loading="lazy"
                decoding="async"
                draggable={false}
              />
              {item.pickFlag !== "unflagged" && (
                <span className={`filmstrip-flag ${item.pickFlag}`}>
                  {item.pickFlag === "pick" ? "P" : "X"}
                </span>
              )}
              {item.rating > 0 && (
                <span className="filmstrip-stars">
                  <Star size={9} fill="currentColor" />
                  {item.rating}
                </span>
              )}
            </div>
          );
        })}
      </div>

      <button
        className="filmstrip-nav-btn"
        onClick={() => nudgeScroll(Math.max(260, thumbSize * 3))}
        title="Scroll Filmstrip Right"
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
});
