import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Crop, Sparkles, Star } from "lucide-react";
import { studioApi } from "../api/client";
import { useStudioStore } from "../stores/studioStore";
import type { CatalogItem } from "../types/studio";
import { getRecipeEditStatus } from "../utils/recipeBadges";

interface FilmstripProps {
  items: CatalogItem[];
  activeId: string | null;
  selectedIds: string[];
  height: number;
  onSelect: (id: string, multi: boolean, range?: boolean) => void;
  onContextMenu?: (e: React.MouseEvent, item: CatalogItem) => void;
}

interface FilmstripCardProps {
  item: CatalogItem;
  isActive: boolean;
  isSelected: boolean;
  editedThumbUrl?: string;
  thumbSize: number;
  leftPx: number;
  onCardClick: (id: string, e: React.MouseEvent) => void;
  onCardContextMenu: (item: CatalogItem, e: React.MouseEvent) => void;
}

const FilmstripCard = React.memo<FilmstripCardProps>(
  ({ item, isActive, isSelected, editedThumbUrl, thumbSize, leftPx, onCardClick, onCardContextMenu }) => {
    const editBadge = getRecipeEditStatus(item.recipe);
    return (
      <div
        className={`filmstrip-item ${isActive ? "active" : isSelected ? "selected" : ""} ${
          item.pickFlag === "reject" ? "rejected" : ""
        }`}
        style={{
          position: "absolute",
          top: 0,
          left: leftPx,
          height: thumbSize,
          width: thumbSize,
        }}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData("text/amezi-photo-id", item.id);
          e.dataTransfer.effectAllowed = "copyMove";
        }}
        onClick={(e) => onCardClick(item.id, e)}
        onPointerEnter={() => studioApi.prefetchImage(studioApi.proxyUrl(item.id))}
        onContextMenu={(e) => onCardContextMenu(item, e)}
        title={`${item.fileName} (${item.copyName})${
          editBadge.anyEdited ? ` • ${editBadge.summary}` : ""
        } — Ctrl+Click toggle • Shift+Click range select`}
      >
        <img
          src={editedThumbUrl || studioApi.thumbUrl(item.id)}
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
        {editBadge.anyEdited && (
          <span
            title={editBadge.summary}
            style={{
              position: "absolute",
              bottom: 3,
              right: 3,
              display: "inline-flex",
              alignItems: "center",
              gap: 2,
              padding: "0px 3px",
              borderRadius: 3,
              background: "rgba(15, 23, 42, 0.82)",
              border: "1px solid rgba(255,255,255,0.22)",
              color: "#f8fafc",
              fontSize: 9,
              fontWeight: 800,
              lineHeight: "13px",
              pointerEvents: "none",
            }}
          >
            {editBadge.hasDevelop && <span>±</span>}
            {editBadge.hasCrop && <Crop size={8} color="#7dd3fc" />}
            {editBadge.hasMaskOrAi && <Sparkles size={8} color="#fbbf24" />}
          </span>
        )}
      </div>
    );
  }
);

const GAP_PX = 8;
const OVERSCAN = 8;

export const Filmstrip: React.FC<FilmstripProps> = React.memo(({
  items,
  activeId,
  selectedIds,
  height,
  onSelect,
  onContextMenu,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const editedThumbById = useStudioStore((s) => s.editedThumbById);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(1200);
  const dragRef = useRef<{
    down: boolean;
    dragging: boolean;
    startX: number;
    startScroll: number;
  }>({ down: false, dragging: false, startX: 0, startScroll: 0 });

  const thumbSize = Math.max(54, height - 26);
  const stride = thumbSize + GAP_PX;

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const activeIndex = useMemo(
    () => (activeId ? items.findIndex((it) => it.id === activeId) : -1),
    [items, activeId]
  );

  // Track filmstrip viewport width for horizontal virtualization
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 0) setViewportWidth(w);
    };
    updateWidth();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", updateWidth);
    return () => window.removeEventListener("resize", updateWidth);
  }, []);

  // Auto-center active photo directly via scrollLeft (O(1), zero scrollIntoView layout reflow!)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || activeIndex < 0) return;
    const viewW = el.clientWidth || viewportWidth;
    const itemCenter = activeIndex * stride + thumbSize * 0.5;
    const targetLeft = Math.max(0, Math.min(Math.max(0, items.length * stride - viewW), itemCenter - viewW * 0.5));
    // Only scroll if active item is outside the comfortable inner 60% zone
    const itemLeft = activeIndex * stride;
    const itemRight = itemLeft + thumbSize;
    const curLeft = el.scrollLeft;
    const curRight = curLeft + viewW;
    const margin = Math.min(viewW * 0.2, stride * 2);
    if (itemLeft < curLeft + margin || itemRight > curRight - margin) {
      el.scrollLeft = targetLeft;
      setScrollLeft(targetLeft);
    }
  }, [activeIndex, items.length, stride, thumbSize, viewportWidth]);

  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    setScrollLeft(e.currentTarget.scrollLeft);
  }, []);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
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
    window.setTimeout(() => {
      dragRef.current.dragging = false;
    }, 30);
  };

  const nudgeScroll = (deltaPx: number) => {
    scrollRef.current?.scrollBy({ left: deltaPx, behavior: "smooth" });
  };

  const handleCardClick = useCallback(
    (id: string, e: React.MouseEvent) => {
      if (dragRef.current.dragging) return;
      onSelect(id, e.ctrlKey || e.metaKey, e.shiftKey);
    },
    [onSelect]
  );

  const handleCardContextMenu = useCallback(
    (item: CatalogItem, e: React.MouseEvent) => {
      if (!onContextMenu) return;
      e.preventDefault();
      e.stopPropagation();
      onContextMenu(e, item);
    },
    [onContextMenu]
  );

  // Horizontal virtualization window: mount ONLY visible items (~25-35 instead of 2,000+!)
  const totalWidth = Math.max(0, items.length * stride - (items.length > 0 ? GAP_PX : 0));
  const startIdx = Math.max(0, Math.floor(scrollLeft / stride) - OVERSCAN);
  const endIdx = Math.min(items.length - 1, Math.ceil((scrollLeft + viewportWidth) / stride) + OVERSCAN);

  const visibleSlice: React.ReactNode[] = [];
  for (let i = startIdx; i <= endIdx; i++) {
    const item = items[i];
    visibleSlice.push(
      <FilmstripCard
        key={item.id}
        item={item}
        isActive={item.id === activeId}
        isSelected={selectedSet.has(item.id)}
        editedThumbUrl={editedThumbById[item.id]}
        thumbSize={thumbSize}
        leftPx={i * stride}
        onCardClick={handleCardClick}
        onCardContextMenu={handleCardContextMenu}
      />
    );
  }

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
        onScroll={handleScroll}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
      >
        <div
          style={{
            position: "relative",
            width: totalWidth,
            height: thumbSize,
            flexShrink: 0,
          }}
        >
          {visibleSlice}
        </div>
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
