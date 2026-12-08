import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  CheckSquare,
  Clipboard,
  CloudUpload,
  Download,
  ImagePlus,
  Loader2,
  Search,
  Server,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { ExportModal } from "../components/ExportModal";
import { useMobileStore } from "../stores/mobileStore";
import type { MobilePhoto } from "../types/mobile";

type LibFilter = "all" | "picked" | "pending_immich";
type FormatFilter = "all" | "raw" | "jpg";
type SortMode = "newest" | "oldest" | "name";

const GRID_GAP = 6;
const OVERSCAN_ROWS = 3;

const LibraryTile = React.memo<{
  photo: MobilePhoto;
  isSelected: boolean;
  libraryFit: "contain" | "cover";
  showRawSourceBadge: boolean;
  onTap: (id: string) => void;
}>(({ photo, isSelected, libraryFit, showRawSourceBadge, onTap }) => {
  const rawBadgeLabel =
    photo.rawSource === "pc_demosaic"
      ? "RAW·PC"
      : photo.rawSource === "image_decoder"
      ? "RAW·DEC"
      : "RAW";
  return (
    <div
      className={`photo-tile ${isSelected ? "selected" : ""}`}
      style={{ opacity: photo.pickFlag === "reject" ? 0.45 : 1 }}
      onClick={() => onTap(photo.id)}
    >
      <img
        src={photo.thumbUrl || photo.previewUrl}
        alt={photo.fileName}
        loading="lazy"
        decoding="async"
        onError={(e) => {
          const img = e.currentTarget;
          if (photo.previewUrl && img.src !== photo.previewUrl) {
            img.src = photo.previewUrl;
          }
        }}
        style={{
          objectFit: libraryFit,
          background: libraryFit === "contain" ? "#121316" : undefined,
        }}
      />
      <div style={{ position: "absolute", top: 4, left: 4, display: "flex", gap: 3 }}>
        {photo.isRaw && (
          <span className="badge accent" style={{ background: "rgba(0,0,0,0.75)" }}>
            {showRawSourceBadge ? rawBadgeLabel : "RAW"}
          </span>
        )}
        {photo.pickFlag === "pick" && (
          <span className="badge ok" style={{ background: "rgba(0,0,0,0.75)" }}>
            <Check size={9} />
          </span>
        )}
      </div>
      <div style={{ position: "absolute", top: 4, right: 4, display: "flex", gap: 4 }}>
        {(photo.rating ?? 0) > 0 && (
          <span className="badge" style={{ background: "rgba(0,0,0,0.78)", color: "#f59e0b" }}>
            <Star size={9} fill="#f59e0b" /> {photo.rating}
          </span>
        )}
        {photo.immichStatus === "uploading" && (
          <span className="badge accent">
            <Loader2 size={10} />
          </span>
        )}
        {photo.immichStatus === "uploaded" && (
          <span className="badge ok">
            <CheckCircle2 size={10} />
          </span>
        )}
        {photo.immichStatus === "error" && <span className="badge err">!</span>}
      </div>
    </div>
  );
});

export const LibraryPage: React.FC = () => {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const {
    photos,
    activePhotoId,
    copiedRecipe,
    setActivePhotoId,
    setActiveTab,
    addPhotosFromFiles,
    pasteRecipeToPhotos,
    setPhotoFlag,
    uploadPhotoToImmich,
    uploadPickedToImmich,
    sendPhotoToPc,
    sendPickedToPc,
    deletePhotos,
    immich,
    pcHybrid,
    display,
    updateDisplay,
  } = useMobileStore();

  const [filter, setFilter] = useState<LibFilter>("all");
  const [formatFilter, setFormatFilter] = useState<FormatFilter>("all");
  const [minRating, setMinRating] = useState<number>(0);
  const [sortMode, setSortMode] = useState<SortMode>("newest");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchExportOpen, setBatchExportOpen] = useState(false);

  // Virtualized grid viewport metrics
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState({ w: 360, h: 640 });

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      setViewport({ w: el.clientWidth || 360, h: el.clientHeight || 640 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visiblePhotos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = photos;
    if (filter === "picked") {
      list = list.filter((p) => p.pickFlag === "pick");
    } else if (filter === "pending_immich") {
      list = list.filter((p) => p.immichStatus !== "uploaded");
    }
    if (formatFilter === "raw") {
      list = list.filter((p) => p.isRaw);
    } else if (formatFilter === "jpg") {
      list = list.filter((p) => !p.isRaw);
    }
    if (minRating > 0) {
      list = list.filter((p) => (p.rating ?? 0) >= minRating);
    }
    if (q) {
      list = list.filter((p) => p.fileName.toLowerCase().includes(q));
    }
    if (sortMode === "oldest") {
      return [...list].sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
    }
    if (sortMode === "name") {
      return [...list].sort((a, b) => a.fileName.localeCompare(b.fileName));
    }
    return list;
  }, [photos, filter, formatFilter, minRating, sortMode, searchQuery]);

  const pickedCount = useMemo(() => photos.filter((p) => p.pickFlag === "pick").length, [photos]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const isLandscapeWide = viewport.w >= 540;
  const cols = isLandscapeWide
    ? Math.min(6, display.libraryColumns + 2)
    : display.libraryColumns;
  const innerWidth = Math.max(120, viewport.w - 24);
  const tileSize = Math.max(48, (innerWidth - GRID_GAP * (cols - 1)) / cols);
  const rowStride = tileSize + GRID_GAP;
  const totalRows = Math.ceil(visiblePhotos.length / cols);
  const startRow = Math.max(0, Math.floor(scrollTop / rowStride) - OVERSCAN_ROWS);
  const endRow = Math.min(
    totalRows,
    Math.ceil((scrollTop + viewport.h) / rowStride) + OVERSCAN_ROWS
  );
  const startIndex = startRow * cols;
  const endIndex = Math.min(visiblePhotos.length, endRow * cols);
  const windowedPhotos = visiblePhotos.slice(startIndex, endIndex);
  const topPad = startRow * rowStride;
  const bottomPad = Math.max(0, (totalRows - endRow) * rowStride);

  const handleFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    await addPhotosFromFiles(Array.from(list), "gallery");
    if (fileRef.current) fileRef.current.value = "";
  };

  const handleTileTap = useCallback(
    (id: string) => {
      if (selectMode) {
        setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
      } else {
        setActivePhotoId(id);
        setActiveTab("develop");
      }
    },
    [selectMode, setActivePhotoId, setActiveTab]
  );

  const handleBatchUpload = async () => {
    for (const id of selectedIds) {
      await uploadPhotoToImmich(id);
    }
    setSelectMode(false);
    setSelectedIds([]);
  };

  const handleBatchSendPc = async () => {
    for (const id of selectedIds) {
      await sendPhotoToPc(id);
    }
    setSelectMode(false);
    setSelectedIds([]);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <header className="mobile-header">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Sparkles size={17} color="var(--accent)" />
          <div>
            <h1>AMEZI Lumina</h1>
            <div style={{ fontSize: 10, color: "var(--text-2)" }}>
              {photos.length} photos · {pcHybrid.connected ? "PC Hybrid ON" : "Offline 16-bit"}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          {photos.length > 0 && (
            <button
              className={`btn ${selectMode ? "btn-primary" : ""}`}
              style={{ padding: "7px 9px", fontSize: 11.5 }}
              onClick={() => {
                setSelectMode((v) => !v);
                setSelectedIds([]);
              }}
            >
              <CheckSquare size={14} /> {selectMode ? "Done" : "Select"}
            </button>
          )}
          <button className="btn btn-primary" onClick={() => fileRef.current?.click()}>
            <ImagePlus size={14} /> Import
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,.arw,.cr3,.cr2,.nef,.dng,.raf,.orf,.rw2"
            multiple
            style={{ display: "none" }}
            onChange={(e) => void handleFiles(e.target.files)}
          />
        </div>
      </header>

      {/* Filter Strip */}
      {photos.length > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "6px 12px",
            background: "var(--bg-0)",
            borderBottom: "1px solid var(--border)",
            gap: 6,
          }}
        >
          <div style={{ display: "flex", gap: 5 }}>
            {(
              [
                ["all", `All (${photos.length})`],
                ["picked", `Picked (${pickedCount})`],
                ["pending_immich", "Pending"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                className={`btn ${filter === id ? "btn-primary" : ""}`}
                style={{ padding: "3px 9px", fontSize: 11 }}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
            <button
              className="btn"
              style={{ padding: "3px 8px", fontSize: 11 }}
              title="Toggle Fit (Full Portrait) / Fill (Square Crop)"
              onClick={() => updateDisplay({ libraryFit: display.libraryFit === "contain" ? "cover" : "contain" })}
            >
              {display.libraryFit === "contain" ? "Fit" : "Fill"}
            </button>
            {pcHybrid.serverUrl && pickedCount > 0 && (
              <button
                className="btn"
                style={{ padding: "3px 8px", fontSize: 11 }}
                onClick={() => void sendPickedToPc()}
                title="Send Picked photos + recipes to PC Studio"
              >
                <Server size={12} /> → PC
              </button>
            )}
            {immich.serverUrl && pickedCount > 0 && (
              <button
                className="btn"
                style={{ padding: "3px 8px", fontSize: 11 }}
                onClick={() => void uploadPickedToImmich()}
              >
                <CloudUpload size={12} /> Send Picked
              </button>
            )}
          </div>
        </div>
      )}

      {/* Search, Format & Sort Strip */}
      {photos.length > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            padding: "5px 12px",
            background: "var(--bg-1)",
            borderBottom: "1px solid var(--border)",
            gap: 6,
          }}
        >
          <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
            <Search
              size={12}
              color="var(--text-2)"
              style={{ position: "absolute", left: 8, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }}
            />
            <input
              className="input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search filename..."
              style={{ padding: "4px 22px 4px 24px", fontSize: 11.5 }}
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchQuery("")}
                style={{
                  position: "absolute",
                  right: 4,
                  top: "50%",
                  transform: "translateY(-50%)",
                  background: "transparent",
                  border: "none",
                  color: "var(--text-2)",
                  padding: 2,
                  cursor: "pointer",
                  display: "flex",
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>
          <div style={{ display: "flex", gap: 3, flexShrink: 0 }}>
            {(
              [
                ["all", "All"],
                ["raw", "RAW"],
                ["jpg", "JPG"],
              ] as const
            ).map(([fmt, label]) => (
              <button
                key={fmt}
                className={`btn ${formatFilter === fmt ? "btn-primary" : ""}`}
                style={{ padding: "3px 7px", fontSize: 10.5 }}
                onClick={() => setFormatFilter(fmt)}
              >
                {label}
              </button>
            ))}
          </div>
          <select
            className="select"
            value={minRating}
            onChange={(e) => setMinRating(Number(e.target.value))}
            style={{ width: "auto", padding: "3px 5px", fontSize: 10.5, flexShrink: 0 }}
            title="Filter by Star Rating"
          >
            <option value={0}>★ All</option>
            <option value={1}>1★+</option>
            <option value={3}>3★+</option>
            <option value={4}>4★+</option>
            <option value={5}>5★</option>
          </select>
          <select
            className="select"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
            style={{ width: "auto", padding: "3px 6px", fontSize: 11, flexShrink: 0 }}
          >
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
            <option value="name">Name A–Z</option>
          </select>
        </div>
      )}

      <div
        ref={scrollRef}
        className="scroll-body"
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        {visiblePhotos.length === 0 ? (
          <div
            className="card"
            style={{
              marginTop: 28,
              alignItems: "center",
              textAlign: "center",
              padding: "32px 18px",
            }}
          >
            <ImagePlus size={40} color="var(--accent)" />
            <div style={{ fontSize: 15, fontWeight: 700 }}>
              {photos.length === 0 ? "Import Photos or Start Tethering" : "No Photos Match Filter"}
            </div>
            <div style={{ fontSize: 12.5, color: "var(--text-2)", lineHeight: 1.5 }}>
              Edit with the exact same 16-bit WebGL2 Bradford WB &amp; Capture One 4-Zone HDR engine as AMEZI Desktop,
              with persistent local storage and auto-retry Immich upload.
            </div>
            <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
              <button className="btn btn-primary" onClick={() => fileRef.current?.click()}>
                <ImagePlus size={15} /> Pick from Gallery
              </button>
              <button className="btn" onClick={() => setActiveTab("tether")}>
                Open Tether Studio
              </button>
            </div>
          </div>
        ) : (
          <div style={{ paddingTop: topPad, paddingBottom: bottomPad }}>
            <div
              className="photo-grid"
              style={{
                gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                gap: GRID_GAP,
              }}
            >
              {windowedPhotos.map((photo) => {
                const isSelected = selectMode ? selectedSet.has(photo.id) : photo.id === activePhotoId;
                return (
                  <LibraryTile
                    key={photo.id}
                    photo={photo}
                    isSelected={isSelected}
                    libraryFit={display.libraryFit}
                    showRawSourceBadge={display.showRawSourceBadge}
                    onTap={handleTileTap}
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Multi-Select Floating Batch Bar */}
      {selectMode && selectedIds.length > 0 && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-around",
            padding: "8px 10px",
            background: "var(--bg-2)",
            borderTop: "1px solid var(--accent)",
            gap: 6,
          }}
        >
          <button
            className="btn"
            style={{ fontSize: 11.5, padding: "6px 8px" }}
            onClick={() => {
              for (const id of selectedIds) setPhotoFlag(id, "pick");
              setSelectMode(false);
              setSelectedIds([]);
            }}
          >
            <Check size={13} /> Pick ({selectedIds.length})
          </button>
          <button
            className="btn"
            style={{ fontSize: 11.5, padding: "6px 8px" }}
            disabled={!copiedRecipe}
            onClick={() => {
              pasteRecipeToPhotos(selectedIds);
              setSelectMode(false);
              setSelectedIds([]);
            }}
          >
            <Clipboard size={13} /> Paste
          </button>
          <button
            className="btn btn-primary"
            style={{ fontSize: 11.5, padding: "6px 8px" }}
            onClick={() => setBatchExportOpen(true)}
          >
            <Download size={13} /> Export
          </button>
          {pcHybrid.serverUrl && (
            <button
              className="btn"
              style={{ fontSize: 11.5, padding: "6px 8px" }}
              onClick={() => void handleBatchSendPc()}
            >
              <Server size={13} /> PC
            </button>
          )}
          <button
            className="btn"
            style={{ fontSize: 11.5, padding: "6px 8px" }}
            onClick={() => void handleBatchUpload()}
          >
            <CloudUpload size={13} /> Immich
          </button>
          <button
            className="btn"
            style={{ fontSize: 11.5, padding: "6px 8px", color: "var(--danger)" }}
            onClick={() => {
              deletePhotos(selectedIds);
              setSelectMode(false);
              setSelectedIds([]);
            }}
          >
            <Trash2 size={13} />
          </button>
        </div>
      )}
      <ExportModal
        open={batchExportOpen}
        photos={photos.filter((p) => selectedIds.includes(p.id))}
        onClose={() => {
          setBatchExportOpen(false);
          setSelectMode(false);
          setSelectedIds([]);
        }}
      />
    </div>
  );
};
