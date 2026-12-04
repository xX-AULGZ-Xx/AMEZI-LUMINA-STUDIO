import React, { useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Filter,
  Flag,
  RotateCcw,
  Search,
  Star,
  X,
} from "lucide-react";
import {
  useStudioStore,
  type CatalogSortBy,
  type FilterEditedMode,
  type FilterFileTypeMode,
} from "../stores/studioStore";

const COLOR_SWATCHES: { key: string; hex: string; label: string }[] = [
  { key: "red", hex: "#ef4444", label: "Red (6)" },
  { key: "yellow", hex: "#eab308", label: "Yellow (7)" },
  { key: "green", hex: "#22c55e", label: "Green (8)" },
  { key: "blue", hex: "#3b82f6", label: "Blue (9)" },
  { key: "purple", hex: "#a855f7", label: "Purple" },
];

/**
 * Phase 73: Lightroom Classic-style Compact Filmstrip Filter Bar for Develop.
 * Syncs globally with Library via studioStore (Flag, 1-5★, 5 Colors, Edited/Unedited,
 * RAW/JPG, Filename Search, Sort + Direction, Count Badge & 1-Click Reset).
 */
export const FilmstripFilterBar: React.FC = () => {
  const {
    items,
    totalCatalogCount,
    filterFlag,
    filterRating,
    filterColor,
    filterEdited,
    filterFileType,
    searchQuery,
    sortBy,
    sortDir,
    setFilter,
    resetFilters,
  } = useStudioStore();

  const [searchDraft, setSearchDraft] = useState(searchQuery);

  useEffect(() => {
    setSearchDraft(searchQuery);
  }, [searchQuery]);

  // Debounce search query so typing stays snappy
  useEffect(() => {
    if (searchDraft === searchQuery) return;
    const t = window.setTimeout(() => {
      setFilter({ search: searchDraft });
    }, 180);
    return () => window.clearTimeout(t);
  }, [searchDraft, searchQuery, setFilter]);

  const hasActiveFilter =
    Boolean(filterFlag) ||
    filterRating > 0 ||
    Boolean(filterColor) ||
    filterEdited !== "all" ||
    filterFileType !== "all" ||
    Boolean(searchQuery.trim());

  const totalDenom = Math.max(totalCatalogCount, items.length);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        padding: "4px 10px",
        background: "var(--bg-1)",
        borderTop: "1px solid var(--border)",
        borderBottom: "1px solid var(--border)",
        fontSize: 10.5,
        flexWrap: "nowrap",
        overflowX: "auto",
        scrollbarWidth: "none",
      }}
    >
      {/* Left: Filter Icon + Count Badge + Flag + Stars + Color Swatches */}
      <div style={{ display: "inline-flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            fontWeight: 600,
            color: hasActiveFilter ? "var(--accent)" : "var(--text-2)",
            fontVariantNumeric: "tabular-nums",
          }}
          title="Showing filtered photos / total catalog photos (Ctrl+L to reset)"
        >
          <Filter size={11} />
          <span>
            {items.length}
            {hasActiveFilter && totalDenom > 0 ? ` / ${totalDenom}` : ""}
          </span>
        </span>

        <span style={{ width: 1, height: 14, background: "var(--border)" }} />

        {/* Flags: Pick / Unflagged / Reject */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
          <button
            type="button"
            className={`btn ${filterFlag === "pick" ? "btn-primary" : ""}`}
            style={{ padding: "2px 6px", fontSize: 10, gap: 3 }}
            onClick={() => setFilter({ flag: filterFlag === "pick" ? "" : "pick" })}
            title="Filter: Picked (P)"
          >
            <Flag size={10} /> Pick
          </button>
          <button
            type="button"
            className={`btn ${filterFlag === "unflagged" ? "btn-primary" : ""}`}
            style={{ padding: "2px 6px", fontSize: 10 }}
            onClick={() => setFilter({ flag: filterFlag === "unflagged" ? "" : "unflagged" })}
            title="Filter: Unflagged (U)"
          >
            Unflag
          </button>
          <button
            type="button"
            className={`btn ${filterFlag === "reject" ? "btn-primary" : ""}`}
            style={{ padding: "2px 6px", fontSize: 10 }}
            onClick={() => setFilter({ flag: filterFlag === "reject" ? "" : "reject" })}
            title="Filter: Rejected (X)"
          >
            Reject
          </button>
        </div>

        <span style={{ width: 1, height: 14, background: "var(--border)" }} />

        {/* Star Rating >= N */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 1 }} title="Minimum Star Rating (click active star to clear)">
          {[1, 2, 3, 4, 5].map((star) => {
            const active = filterRating >= star;
            return (
              <button
                key={star}
                type="button"
                onClick={() => setFilter({ rating: filterRating === star ? 0 : star })}
                style={{
                  background: "none",
                  border: "none",
                  padding: "2px 1.5px",
                  cursor: "pointer",
                  display: "inline-flex",
                  color: active ? "#fbbf24" : "var(--text-2)",
                  opacity: active ? 1 : 0.45,
                }}
                title={filterRating === star ? "Clear star filter" : `Rating ≥ ${star}★`}
              >
                <Star size={11} fill={active ? "#fbbf24" : "none"} />
              </button>
            );
          })}
        </div>

        <span style={{ width: 1, height: 14, background: "var(--border)" }} />

        {/* 5 Color Label Swatches */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
          {COLOR_SWATCHES.map((sw) => {
            const isSel = filterColor === sw.key;
            return (
              <button
                key={sw.key}
                type="button"
                onClick={() => setFilter({ color: isSel ? "" : sw.key })}
                title={isSel ? `Clear ${sw.label} filter` : `Filter: ${sw.label}`}
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 3,
                  background: sw.hex,
                  border: isSel ? "2px solid #fff" : "1px solid rgba(255,255,255,0.25)",
                  boxShadow: isSel ? `0 0 0 1px ${sw.hex}` : "none",
                  opacity: filterColor && !isSel ? 0.35 : 0.95,
                  cursor: "pointer",
                  padding: 0,
                }}
              />
            );
          })}
        </div>

        <span style={{ width: 1, height: 14, background: "var(--border)" }} />

        {/* Edit Status: All / Edited / Unedited */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
          {(
            [
              ["all", "All"],
              ["edited", "Edited"],
              ["unedited", "Unedited"],
            ] as [FilterEditedMode, string][]
          ).map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              className={`btn ${filterEdited === val ? "btn-primary" : ""}`}
              style={{ padding: "2px 6px", fontSize: 10 }}
              onClick={() => setFilter({ edited: val })}
            >
              {lbl}
            </button>
          ))}
        </div>

        <span style={{ width: 1, height: 14, background: "var(--border)" }} />

        {/* File Type: All / RAW / JPG */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
          {(
            [
              ["all", "All"],
              ["raw", "RAW"],
              ["jpg", "JPG"],
            ] as [FilterFileTypeMode, string][]
          ).map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              className={`btn ${filterFileType === val ? "btn-primary" : ""}`}
              style={{ padding: "2px 6px", fontSize: 10 }}
              onClick={() => setFilter({ fileType: val })}
            >
              {lbl}
            </button>
          ))}
        </div>
      </div>

      {/* Right: Search + Sort + Reset */}
      <div style={{ display: "inline-flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
        <div style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
          <Search
            size={11}
            style={{ position: "absolute", left: 6, color: "var(--text-2)", pointerEvents: "none" }}
          />
          <input
            type="text"
            className="input"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder="Search filename..."
            style={{
              height: 22,
              width: 132,
              padding: "0 20px 0 22px",
              fontSize: 10.5,
            }}
          />
          {searchDraft && (
            <button
              type="button"
              onClick={() => {
                setSearchDraft("");
                setFilter({ search: "" });
              }}
              style={{
                position: "absolute",
                right: 4,
                background: "none",
                border: "none",
                color: "var(--text-2)",
                cursor: "pointer",
                padding: 0,
                display: "inline-flex",
              }}
              title="Clear search"
            >
              <X size={10} />
            </button>
          )}
        </div>

        <select
          className="select"
          value={sortBy}
          onChange={(e) => setFilter({ sortBy: e.target.value as CatalogSortBy })}
          style={{ height: 22, fontSize: 10.5, padding: "0 6px", width: "auto" }}
          title="Sort filmstrip"
        >
          <option value="added">Added</option>
          <option value="captured">Capture Time</option>
          <option value="filename">Filename</option>
          <option value="rating">Rating</option>
        </select>

        <button
          type="button"
          className="btn"
          style={{ padding: "2px 5px", height: 22 }}
          onClick={() => setFilter({ sortDir: sortDir === "asc" ? "desc" : "asc" })}
          title={sortDir === "asc" ? "Ascending (click to reverse)" : "Descending (click to reverse)"}
        >
          {sortDir === "asc" ? <ArrowUp size={11} /> : <ArrowDown size={11} />}
        </button>

        {hasActiveFilter && (
          <button
            type="button"
            className="btn"
            style={{
              padding: "2px 7px",
              height: 22,
              fontSize: 10,
              color: "#f87171",
              borderColor: "rgba(248,113,113,0.4)",
            }}
            onClick={() => {
              setSearchDraft("");
              resetFilters();
            }}
            title="Clear all active filters (Ctrl+L)"
          >
            <RotateCcw size={10} /> Reset
          </button>
        )}
      </div>
    </div>
  );
};
