import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  Camera,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  ClipboardPaste,
  Crop,
  Folder,
  FolderPlus,
  Grid2X2,
  HardDrive,
  LayoutGrid,
  Maximize2,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  Star,
  Tag,
  Trash2,
  Upload,
  Usb,
  X,
} from "lucide-react";
import { studioApi } from "../api/client";
import { AiBatchMatchModal } from "../components/AiBatchMatchModal";
import { LoupeInfoOverlay } from "../components/LoupeInfoOverlay";
import { PhotoContextMenu, type PhotoContextMenuState } from "../components/PhotoContextMenu";
import { ResizeHandle } from "../components/ResizeHandle";
import { useZoomPan } from "../hooks/useZoomPan";
import { computeEffectiveWidths, useLayoutStore } from "../stores/layoutStore";
import { useStudioStore, type CatalogSortBy } from "../stores/studioStore";
import { useToastStore } from "../stores/toastStore";
import { getPhysicalKey, isEditableTarget } from "../utils/shortcuts";
import { getRecipeEditStatus, getRecipeSignature } from "../utils/recipeBadges";

const COLOR_LABEL_HEX: Record<string, string> = {
  red: "#ef4444",
  yellow: "#eab308",
  green: "#22c55e",
  blue: "#3b82f6",
  purple: "#a855f7",
};

export const LibraryView: React.FC = () => {
  const [ctxMenu, setCtxMenu] = useState<PhotoContextMenuState | null>(null);
  const {
    leftWidth,
    rightWidth,
    leftOpen,
    rightOpen,
    viewportWidth,
    setLeftWidth,
    setRightWidth,
    toggleLeft,
    toggleRight,
  } = useLayoutStore();
  const { effectiveLeft, effectiveRight } = computeEffectiveWidths(
    viewportWidth,
    leftWidth,
    rightWidth,
    leftOpen,
    rightOpen
  );
  const {
    items,
    folders,
    collections,
    activeId,
    selectedIds,
    activeCollectionId,
    activeFolder,
    filterRating,
    filterFlag,
    filterColor,
    sortBy,
    sortDir,
    searchQuery,
    importJob,
    setFilter,
    setMode,
    setActiveId,
    setImportModalOpen,
    setExportModalOpen,
    setSyncModalOpen,
    toggleSelectId,
    setSelectedIds,
    stepSelection,
    batchUpdateCulling,
    rotateItems90,
    startFileUploadImport,
    removeItems,
    deleteRejectedItems,
    updateCulling,
    addKeyword,
    createCollection,
    addSelectedToCollection,
    removeSelectedFromCollection,
    deleteCollection,
    createVirtualCopy,
    copiedSettings,
    setCopyModalOpen,
    pasteSettingsToSelection,
    refreshCatalog,
    presets,
  } = useStudioStore();

  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const [aiMatchModalOpen, setAiMatchModalOpen] = useState(false);
  const [syncingFolder, setSyncingFolder] = useState<string | null>(null);
  const [localDrives, setLocalDrives] = useState<
    { name: string; label: string; path: string; driveType: string }[]
  >([]);
  const [cullBusy, setCullBusy] = useState(false);
  const [cullFilter, setCullFilter] = useState<"all" | "sharp" | "soft" | "blink" | "best_burst">("all");
  const [cullNotice, setCullNotice] = useState<string | null>(null);

  // Phase 23: Client Proofing Gallery state
  const [galleryModalOpen, setGalleryModalOpen] = useState(false);
  const [galleryTitle, setGalleryTitle] = useState("Client Proofing Gallery");
  const [galleryPin, setGalleryPin] = useState("");
  const [galleryWatermark, setGalleryWatermark] = useState("PROOF · AMEZI STUDIO");
  const [galleries, setGalleries] = useState<
    { id: string; token: string; title: string; hasPin: boolean; watermarkText: string; itemCount: number }[]
  >([]);
  const [galleryCopied, setGalleryCopied] = useState<string | null>(null);

  useEffect(() => {
    studioApi.getFsRoots().then((r) => setLocalDrives(r.drives)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!galleryModalOpen) return;
    studioApi
      .listGalleries()
      .then((res) => setGalleries(res.galleries))
      .catch(() => {});
  }, [galleryModalOpen]);

  const [isDragging, setIsDragging] = useState(false);
  const [newColName, setNewColName] = useState("");
  const [newColSmart, setNewColSmart] = useState(false);
  const [newKeyword, setNewKeyword] = useState("");
  const [thumbBust, setThumbBust] = useState(0);
  const [refreshingThumbs, setRefreshingThumbs] = useState(false);

  // Safe Remove / Delete Rejected Modal state
  const [deleteDialog, setDeleteDialog] = useState<{
    mode: "selected" | "rejected";
    count: number;
  } | null>(null);
  const [deleteFromDisk, setDeleteFromDisk] = useState(false);
  const [deletingBusy, setDeletingBusy] = useState(false);

  // Display state: Grid vs Loupe vs Survey (N), Thumbnail size, and Cursor-Anchored Zoom/Pan for Loupe
  const infoOverlayMode = useLayoutStore((s) => s.infoOverlayMode);
  const cycleInfoOverlay = useLayoutStore((s) => s.cycleInfoOverlay);
  const [viewMode, setViewMode] = useState<"grid" | "loupe" | "survey">("grid");
  const [surveyZoom, setSurveyZoom] = useState(1.0);
  const [surveyPan, setSurveyPan] = useState({ x: 0, y: 0 });
  const [surveyDragging, setSurveyDragging] = useState(false);
  const surveyDragRef = useRef<{ active: boolean; sx: number; sy: number; ox: number; oy: number; w: number; h: number }>({
    active: false,
    sx: 0,
    sy: 0,
    ox: 0,
    oy: 0,
    w: 400,
    h: 300,
  });
  const surveyItems = useMemo(() => {
    const picked = items.filter((it) => selectedIds.includes(it.id));
    if (picked.length > 0) return picked;
    if (activeId) {
      const act = items.find((it) => it.id === activeId);
      if (act) return [act];
    }
    return items.length > 0 ? [items[0]] : [];
  }, [items, selectedIds, activeId]);
  const surveyCols =
    surveyItems.length <= 1
      ? 1
      : surveyItems.length <= 4
        ? 2
        : surveyItems.length <= 9
          ? 3
          : surveyItems.length <= 16
            ? 4
            : 5;

  // Reset Survey zoom/pan when leaving Survey mode
  useEffect(() => {
    if (viewMode !== "survey") {
      setSurveyZoom(1.0);
      setSurveyPan({ x: 0, y: 0 });
    }
  }, [viewMode]);

  const setSurveyZoomClamped = (nextZoom: number) => {
    const clamped = Math.max(1.0, Math.min(4.0, Number(nextZoom.toFixed(2))));
    setSurveyZoom(clamped);
    if (clamped <= 1.01) {
      setSurveyPan({ x: 0, y: 0 });
    } else {
      const maxOff = (clamped - 1) / (2 * clamped);
      setSurveyPan((p) => ({
        x: Math.max(-maxOff, Math.min(maxOff, p.x)),
        y: Math.max(-maxOff, Math.min(maxOff, p.y)),
      }));
    }
  };
  const gridScrollRef = useRef<HTMLDivElement | null>(null);
  const marqueeJustDraggedRef = useRef(false);
  const [marqueeRect, setMarqueeRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const handleGridMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, select, textarea, a")) return;
    const startX = e.clientX;
    const startY = e.clientY;
    const additive = e.ctrlKey || e.metaKey || e.shiftKey;
    const baseIds = [...selectedIds];
    let active = false;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!active && Math.hypot(dx, dy) < 8) return;
      active = true;
      marqueeJustDraggedRef.current = true;
      const rx0 = Math.min(startX, ev.clientX);
      const ry0 = Math.min(startY, ev.clientY);
      const rx1 = Math.max(startX, ev.clientX);
      const ry1 = Math.max(startY, ev.clientY);
      setMarqueeRect({ x: rx0, y: ry0, w: rx1 - rx0, h: ry1 - ry0 });

      const container = gridScrollRef.current;
      if (!container) return;
      const cards = container.querySelectorAll<HTMLElement>("[data-photo-id]");
      const hits: string[] = [];
      cards.forEach((card) => {
        const r = card.getBoundingClientRect();
        if (r.right >= rx0 && r.left <= rx1 && r.bottom >= ry0 && r.top <= ry1) {
          const pid = card.dataset.photoId;
          if (pid) hits.push(pid);
        }
      });
      setSelectedIds(additive ? [...baseIds, ...hits] : hits);
    };

    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      setMarqueeRect(null);
      if (active) {
        window.setTimeout(() => {
          marqueeJustDraggedRef.current = false;
        }, 40);
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };
  const [thumbSize, setThumbSize] = useState(190);
  const [loupeImgSize, setLoupeImgSize] = useState({ width: 0, height: 0 });
  const rejectedCount = items.filter((it) => it.pickFlag === "reject").length;
  const hasCullData = items.some((it) => Boolean(it.cullInfo));
  const visibleItems = items.filter((it) => {
    if (cullFilter === "all") return true;
    const ci = it.cullInfo;
    if (!ci) return false;
    if (cullFilter === "sharp") return ci.status === "sharp";
    if (cullFilter === "soft") return ci.status === "soft";
    if (cullFilter === "blink") return ci.status === "blink" || ci.eyesClosed;
    if (cullFilter === "best_burst") return ci.status === "sharp" && (ci.burstSize <= 1 || ci.burstRank === 1);
    return true;
  });

  const handleRunAiCull = async () => {
    if (cullBusy || items.length === 0) return;
    setCullBusy(true);
    try {
      const targetIds = selectedIds.length > 1 ? selectedIds : undefined;
      const res = await studioApi.runAiCull(targetIds);
      await refreshCatalog();
      setCullNotice(
        `AI Cull: ${res.sharp} Sharp · ${res.soft} Soft · ${res.blink} Blink${
          res.burstGroups > 0 ? ` · ${res.burstGroups} Bursts` : ""
        }`
      );
      setTimeout(() => setCullNotice(null), 5000);
    } finally {
      setCullBusy(false);
    }
  };

  const handleAutoFlagCull = async () => {
    if (cullBusy) return;
    setCullBusy(true);
    try {
      const targetIds = selectedIds.length > 1 ? selectedIds : undefined;
      const res = await studioApi.autoFlagAiCull(targetIds);
      await refreshCatalog();
      setCullNotice(`Auto-Flagged: ${res.picked} Picks · ${res.rejected} Rejects`);
      setTimeout(() => setCullNotice(null), 4000);
    } finally {
      setCullBusy(false);
    }
  };
  const activeCollectionObj = collections.find((c) => c.id === activeCollectionId) ?? null;
  const zoomPan = useZoomPan({
    minScale: 0.1,
    maxScale: 8.0,
    contentWidth: loupeImgSize.width,
    contentHeight: loupeImgSize.height,
    disabled: viewMode !== "loupe",
  });

  const activeIndex = items.findIndex((i) => i.id === activeId);
  const activeItem = activeIndex >= 0 ? items[activeIndex] : null;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const editedThumbById = useStudioStore((s) => s.editedThumbById);

  // Non-passive wheel listener for smooth cursor-anchored Loupe zoom
  useEffect(() => {
    const el = zoomPan.containerRef.current;
    if (!el || viewMode !== "loupe") return;
    const onWheel = (e: WheelEvent) => zoomPan.handleWheel(e);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [viewMode, zoomPan.containerRef, zoomPan.handleWheel]);

  // Reset Loupe zoom/pan when switching photo
  useEffect(() => {
    zoomPan.resetToFit();
    setLoupeFullSrc(null);
    setLoupeHdStatus("idle");
  }, [activeId, zoomPan.resetToFit]);

  // Instant ±3 Neighbor Proxy Pre-Cache in Loupe mode so ←/→ culling follows your fingers at 0ms
  useEffect(() => {
    if (viewMode !== "loupe" || activeIndex < 0 || items.length < 2) return;
    const timer = window.setTimeout(() => {
      for (const offset of [1, -1, 2, -2, 3, -3]) {
        const neighbor = items[activeIndex + offset];
        if (neighbor) studioApi.prefetchImage(studioApi.proxyUrl(neighbor.id));
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [viewMode, activeIndex, items]);

  // Phase 64: Lightroom Classic 1:1 Progressive Zoom in Library Loupe
  const [loupeFullSrc, setLoupeFullSrc] = useState<string | null>(null);
  const [loupeEditedSrc, setLoupeEditedSrc] = useState<string | null>(null);
  const [loupeHdStatus, setLoupeHdStatus] = useState<"idle" | "loading" | "ready">("idle");

  // Phase 110: Progressive 2-Stage WYSIWYG for edited photos in Library Loupe
  const activeIsEdited = activeItem ? getRecipeEditStatus(activeItem.recipe).anyEdited : false;
  const activeRecipeSig = activeItem ? getRecipeSignature(activeItem.recipe) : "0";
  useEffect(() => {
    setLoupeEditedSrc(null);
    if (viewMode !== "loupe" || !activeItem || !activeIsEdited) return;
    let cancelled = false;
    const url = studioApi.exportPreviewUrl(activeItem.id, 1920, activeRecipeSig);
    const img = new Image();
    img.onload = () => {
      if (!cancelled) setLoupeEditedSrc(url);
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [viewMode, activeItem?.id, activeIsEdited, activeRecipeSig]);

  useEffect(() => {
    if (viewMode !== "loupe" || !activeItem || activeIsEdited) return;
    if (zoomPan.zoom === "fit" || zoomPan.effectiveScale < 0.75) return;
    if (loupeFullSrc) return;
    const curLong = Math.max(loupeImgSize.width, loupeImgSize.height);
    const origLong = Math.max(activeItem.width || 0, activeItem.height || 0);
    if (curLong >= 5800 || (origLong > 0 && origLong <= curLong + 64)) {
      setLoupeHdStatus("ready");
      return;
    }

    let cancelled = false;
    const url = studioApi.fullPreviewUrl(activeItem.id, 6144);
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setLoupeHdStatus("loading");
      const preload = new Image();
      preload.onload = () => {
        if (cancelled) return;
        setLoupeFullSrc(url);
        setLoupeHdStatus("ready");
      };
      preload.onerror = () => {
        if (!cancelled) setLoupeHdStatus("idle");
      };
      preload.src = url;
    }, 160);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    viewMode,
    activeItem?.id,
    activeItem?.width,
    activeItem?.height,
    zoomPan.zoom,
    zoomPan.effectiveScale,
    loupeImgSize.width,
    loupeImgSize.height,
    loupeFullSrc,
  ]);

  // Phase 56: Lightroom Classic Library shortcuts (100% EN + TH layout via e.code)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditableTarget(document.activeElement)) return;

      const key = getPhysicalKey(e);
      const ctrl = e.ctrlKey || e.metaKey;

      // Ctrl+A (Select All visible) / Ctrl+D (Deselect to active)
      if (ctrl && !e.altKey && !e.shiftKey) {
        if (key === "a") {
          e.preventDefault();
          if (visibleItems.length > 0) {
            setSelectedIds(visibleItems.map((it) => it.id));
          }
          return;
        }
        if (key === "d") {
          e.preventDefault();
          setSelectedIds(activeId ? [activeId] : []);
          return;
        }
        if (viewMode === "loupe") {
          if (key === "0") {
            e.preventDefault();
            zoomPan.resetToFit();
            return;
          }
          if (key === "1") {
            e.preventDefault();
            zoomPan.zoomToAtPoint(1.0);
            return;
          }
        }
        if (viewMode === "survey") {
          if (key === "0") {
            e.preventDefault();
            setSurveyZoomClamped(1.0);
            return;
          }
          if (key === "1") {
            e.preventDefault();
            setSurveyZoomClamped(2.0);
            return;
          }
        }
        return;
      }

      if (e.altKey) return;

      if (key === "i") {
        e.preventDefault();
        cycleInfoOverlay();
        return;
      }
      if (key === "g") {
        setViewMode("grid");
        return;
      }
      if (key === "n") {
        if (items.length > 0) {
          setViewMode((m) => (m === "survey" ? "grid" : "survey"));
        }
        return;
      }
      if (key === "e" || key === "space") {
        if (items.length > 0) {
          e.preventDefault();
          if (!activeId) setActiveId(items[0].id);
          setViewMode((m) => (key === "space" ? (m === "grid" ? "loupe" : "grid") : "loupe"));
        }
        return;
      }
      if (viewMode === "loupe") {
        if (key === "z") {
          if (zoomPan.zoom === "fit") zoomPan.zoomToAtPoint(1.0);
          else zoomPan.resetToFit();
          return;
        }
        if (key === "=") {
          e.preventDefault();
          zoomPan.zoomIn();
          return;
        }
        if (key === "-") {
          e.preventDefault();
          zoomPan.zoomOut();
          return;
        }
      }
      if (viewMode === "survey") {
        if (key === "z") {
          e.preventDefault();
          setSurveyZoomClamped(surveyZoom > 1.05 ? 1.0 : 2.0);
          return;
        }
        if (key === "=" || key === "+") {
          e.preventDefault();
          setSurveyZoomClamped(surveyZoom * 1.25);
          return;
        }
        if (key === "-") {
          e.preventDefault();
          setSurveyZoomClamped(surveyZoom / 1.25);
          return;
        }
        if ((key === "arrowright" || key === "arrowleft" || key === "arrowdown" || key === "arrowup") && surveyItems.length > 0) {
          e.preventDefault();
          const curIdx = surveyItems.findIndex((it) => it.id === activeId);
          const cols = surveyCols;
          const delta =
            key === "arrowright" ? 1 : key === "arrowleft" ? -1 : key === "arrowdown" ? cols : -cols;
          const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + surveyItems.length) % surveyItems.length;
          setActiveId(surveyItems[nextIdx].id);
          return;
        }
      }
      if (key === "arrowright" && items.length > 0) {
        e.preventDefault();
        stepSelection(1, e.shiftKey);
        return;
      }
      if (key === "arrowleft" && items.length > 0) {
        e.preventDefault();
        stepSelection(-1, e.shiftKey);
        return;
      }

      const targetIds =
        viewMode === "survey"
          ? activeId
            ? [activeId]
            : []
          : selectedIds.length > 0
            ? selectedIds
            : activeId
              ? [activeId]
              : [];
      if (targetIds.length === 0) return;
      if (key >= "0" && key <= "5" && !e.shiftKey) {
        void batchUpdateCulling(targetIds, { rating: Number(key) });
      } else if (key === "6" && !e.shiftKey) {
        void batchUpdateCulling(targetIds, { colorLabel: activeItem?.colorLabel === "red" ? "none" : "red" });
      } else if (key === "7" && !e.shiftKey) {
        void batchUpdateCulling(targetIds, { colorLabel: activeItem?.colorLabel === "yellow" ? "none" : "yellow" });
      } else if (key === "8" && !e.shiftKey) {
        void batchUpdateCulling(targetIds, { colorLabel: activeItem?.colorLabel === "green" ? "none" : "green" });
      } else if (key === "9" && !e.shiftKey) {
        void batchUpdateCulling(targetIds, { colorLabel: activeItem?.colorLabel === "blue" ? "none" : "blue" });
      } else if (key === "p") {
        void batchUpdateCulling(targetIds, { pickFlag: "pick" });
      } else if (key === "x") {
        void batchUpdateCulling(targetIds, { pickFlag: "reject" });
      } else if (key === "u") {
        void batchUpdateCulling(targetIds, { pickFlag: "unflagged" });
      } else if (key === "d") {
        setMode("develop");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    activeId,
    activeIndex,
    items,
    visibleItems,
    selectedIds,
    viewMode,
    setActiveId,
    setSelectedIds,
    stepSelection,
    batchUpdateCulling,
    updateCulling,
    setMode,
    zoomPan.zoom,
    zoomPan.zoomToAtPoint,
    zoomPan.resetToFit,
    zoomPan.zoomIn,
    zoomPan.zoomOut,
    surveyZoom,
    surveyItems,
  ]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      void startFileUploadImport(files, {
        skipDuplicates: true,
        presetId: null,
        keywords: [],
      });
    }
  };

  return (
    <div
      className="workspace-body"
      style={{ position: "relative" }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsDragging(false);
      }}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="drop-overlay">
          <Upload size={36} color="var(--accent)" />
          <div style={{ fontSize: 16, fontWeight: 600 }}>Drop Photos or RAW Files to Import</div>
          <div style={{ color: "var(--text-1)" }}>
            Duplicate files are skipped automatically via SHA256
          </div>
        </div>
      )}

      {/* Left Sidebar: Catalog & Collections */}
      {leftOpen && (
        <aside className="sidebar-left" style={{ width: effectiveLeft }}>
        <div className="panel-section">
          <div className="panel-title">Catalog</div>
          <div
            className={`list-item ${activeCollectionId === null && activeFolder === null ? "active" : ""}`}
            onClick={() => setFilter({ collectionId: null, folder: null })}
          >
            <span>All Photographs</span>
            <span>{items.length}</span>
          </div>
          <button
            className="btn"
            style={{ width: "100%", justifyContent: "center", marginTop: 8, fontSize: 11 }}
            disabled={refreshingThumbs || items.length === 0}
            onClick={async () => {
              setRefreshingThumbs(true);
              try {
                await studioApi.refreshCameraThumbs();
                setThumbBust((b) => b + 1);
              } finally {
                setRefreshingThumbs(false);
              }
            }}
            title="Update all RAW thumbnails in Library to match exact back-of-camera LCD colors"
          >
            <Camera size={13} />{" "}
            {refreshingThumbs ? "Refreshing Camera Thumbs..." : "Refresh Camera Thumbs"}
          </button>
          <button
            className="btn"
            style={{
              width: "100%",
              justifyContent: "center",
              marginTop: 6,
              fontSize: 11,
              color: rejectedCount > 0 ? "#f87171" : "var(--text-2)",
            }}
            disabled={rejectedCount === 0}
            onClick={() => {
              setDeleteFromDisk(false);
              setDeleteDialog({ mode: "rejected", count: rejectedCount });
            }}
            title="Remove all X-rejected photos from catalog"
          >
            <Trash2 size={12} /> Delete Rejected ({rejectedCount})
          </button>
        </div>

        {/* Real Disk Folders Panel */}
        <div className="panel-section">
          <div className="panel-title">Folders ({folders.length})</div>
          {folders.length === 0 ? (
            <div style={{ fontSize: 11, color: "var(--text-2)" }}>No folders imported yet.</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 2, maxHeight: 150, overflowY: "auto" }}>
              {folders.map((f) => (
                <div
                  key={f.path}
                  className={`list-item ${activeFolder === f.path ? "active" : ""}`}
                  onClick={() =>
                    setFilter({
                      folder: activeFolder === f.path ? null : f.path,
                      collectionId: null,
                    })
                  }
                  title={f.path}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    <Folder size={12} color="var(--accent)" style={{ flexShrink: 0 }} />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{f.name}</span>
                  </span>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                    <span style={{ fontSize: 10, color: "var(--text-2)" }}>{f.count}</span>
                    <button
                      className="btn"
                      style={{ padding: "1px 3px", border: "none", background: "transparent", color: "var(--text-2)" }}
                      disabled={syncingFolder === f.path}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSyncingFolder(f.path);
                        void studioApi
                          .syncFolder(f.path, false, false)
                          .then(async (res) => {
                            await refreshCatalog();
                            if (res.added > 0) {
                              window.dispatchEvent(new CustomEvent("amezi:preview-queue-wake"));
                            }
                            const msg =
                              res.added > 0
                                ? `Synced +${res.added} new photo${res.added > 1 ? "s" : ""} from ${f.name}`
                                : `${f.name} is already up to date`;
                            useToastStore.getState().pushToast({
                              kind: res.added > 0 ? "success" : "info",
                              title: "Folder Synced",
                              message: msg,
                              sound: true,
                            });
                          })
                          .finally(() => setSyncingFolder(null));
                      }}
                      title={`Synchronize Folder "${f.name}" — detect & import new photos on disk`}
                    >
                      <RefreshCw size={10} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {localDrives.length > 0 && (
            <div style={{ marginTop: 10, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
              <div style={{ fontSize: 10, fontWeight: 700, color: "var(--text-2)", marginBottom: 4 }}>
                LOCAL DRIVES &amp; SD CARDS
              </div>
              {localDrives.map((d) => (
                <div
                  key={d.path}
                  className="list-item"
                  onClick={() => setImportModalOpen(true, d.path)}
                  title={`Open Import Studio at ${d.path}`}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {d.driveType === "removable" ? (
                      <Usb size={12} color="#fbbf24" style={{ flexShrink: 0 }} />
                    ) : (
                      <HardDrive size={12} color="var(--text-2)" style={{ flexShrink: 0 }} />
                    )}
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{d.name}</span>
                  </span>
                  {d.driveType === "removable" && (
                    <span style={{ fontSize: 9, color: "#fbbf24", fontWeight: 700 }}>SD</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel-section">
          <div className="panel-title">Collections &amp; Smart</div>
          {collections.map((c) => (
            <div
              key={c.id}
              className={`list-item ${activeCollectionId === c.id ? "active" : ""}`}
              onClick={() => setFilter({ collectionId: c.id, folder: null })}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {c.name}
              </span>
              <div style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                <span style={{ fontSize: 9, color: c.isSmart ? "var(--accent)" : "var(--text-2)" }}>
                  {c.isSmart ? "SMART" : "SET"}
                </span>
                {!c.isSmart && selectedIds.length > 0 && (
                  <button
                    className="btn"
                    style={{ padding: "1px 4px", fontSize: 10, border: "none", background: "transparent", color: "var(--accent)" }}
                    onClick={(e) => {
                      e.stopPropagation();
                      void addSelectedToCollection(c.id);
                    }}
                    title={`Add ${selectedIds.length} selected photo(s) to "${c.name}"`}
                  >
                    <Plus size={11} />
                  </button>
                )}
                <button
                  className="btn"
                  style={{ padding: "1px 3px", fontSize: 10, border: "none", background: "transparent", color: "#f87171" }}
                  onClick={(e) => {
                    e.stopPropagation();
                    void deleteCollection(c.id);
                  }}
                  title={`Delete collection "${c.name}"`}
                >
                  <X size={11} />
                </button>
              </div>
            </div>
          ))}
          {activeCollectionObj && !activeCollectionObj.isSmart && selectedIds.length > 0 && (
            <button
              className="btn"
              style={{ width: "100%", justifyContent: "center", marginTop: 6, fontSize: 10 }}
              onClick={() => void removeSelectedFromCollection(activeCollectionObj.id)}
            >
              Remove Selected ({selectedIds.length}) from "{activeCollectionObj.name}"
            </button>
          )}
          <div style={{ display: "flex", gap: 4, marginTop: 8 }}>
            <input
              className="input"
              placeholder={newColSmart ? "New 4★ Smart Set..." : "New Manual Set..."}
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
            />
            <button
              className={`btn ${newColSmart ? "btn-primary" : ""}`}
              style={{ padding: "3px 6px", fontSize: 10 }}
              onClick={() => setNewColSmart((v) => !v)}
              title="Toggle Manual Collection vs 4★ Smart Collection"
            >
              {newColSmart ? "4★" : "Set"}
            </button>
            <button
              className="btn"
              onClick={() => {
                if (!newColName.trim()) return;
                void createCollection(
                  newColName.trim(),
                  newColSmart,
                  newColSmart ? { minRating: 4 } : undefined
                );
                setNewColName("");
              }}
              title="Create Collection"
            >
              <Plus size={13} />
            </button>
          </div>
        </div>
      </aside>
      )}

      <ResizeHandle
        direction="vertical"
        side="left"
        isOpen={leftOpen}
        onResize={(dx) => setLeftWidth(leftWidth + dx)}
        onToggleOpen={toggleLeft}
        onResetSize={() => setLeftWidth(240)}
      />

      {/* Center: Filter Bar + Grid OR Loupe OR Survey View */}
      <main className="center-stage">
        <div className="grid-toolbar" style={{ flexWrap: "wrap", rowGap: 6, height: "auto", minHeight: 38, padding: "5px 10px" }}>
          <div className="mode-tabs" style={{ marginRight: 4 }}>
            <button
              className={`mode-tab ${viewMode === "grid" ? "active" : ""}`}
              onClick={() => setViewMode("grid")}
              title="Grid View (G)"
              style={{ padding: "3px 8px", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              <Grid2X2 size={13} /> Grid
            </button>
            <button
              className={`mode-tab ${viewMode === "loupe" ? "active" : ""}`}
              onClick={() => setViewMode("loupe")}
              title="Loupe View (E / Space)"
              style={{ padding: "3px 8px", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              <Maximize2 size={13} /> Loupe
            </button>
            <button
              className={`mode-tab ${viewMode === "survey" ? "active" : ""}`}
              onClick={() => setViewMode("survey")}
              title="Survey Mode — compare 2-6 selected photos side-by-side (N)"
              style={{ padding: "3px 8px", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              <LayoutGrid size={13} /> Survey
            </button>
          </div>

          <Search size={14} color="var(--text-2)" />
          <input
            className="input"
            style={{ width: 135 }}
            placeholder="Search..."
            value={searchQuery}
            onChange={(e) => setFilter({ search: e.target.value })}
          />
          <select
            className="select"
            style={{ width: 88 }}
            value={filterRating}
            onChange={(e) => setFilter({ rating: Number(e.target.value) })}
          >
            <option value={0}>Rating</option>
            <option value={1}>1★+</option>
            <option value={3}>3★+</option>
            <option value={4}>4★+</option>
            <option value={5}>5★</option>
          </select>
          <select
            className="select"
            style={{ width: 88 }}
            value={filterFlag}
            onChange={(e) => setFilter({ flag: e.target.value })}
          >
            <option value="">Flags</option>
            <option value="pick">Pick (P)</option>
            <option value="reject">Reject (X)</option>
            <option value="unflagged">Unflagged</option>
          </select>
          <select
            className="select"
            style={{ width: 84 }}
            value={filterColor}
            onChange={(e) => setFilter({ color: e.target.value })}
            title="Filter by Color Label (Keys 6-9)"
          >
            <option value="">Colors</option>
            <option value="red">Red (6)</option>
            <option value="yellow">Yellow (7)</option>
            <option value="green">Green (8)</option>
            <option value="blue">Blue (9)</option>
            <option value="purple">Purple</option>
          </select>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
            <select
              className="select"
              style={{ width: 92 }}
              value={sortBy}
              onChange={(e) => setFilter({ sortBy: e.target.value as CatalogSortBy })}
              title="Sort Catalog"
            >
              <option value="added">Added</option>
              <option value="filename">Filename</option>
              <option value="rating">Rating</option>
              <option value="captured">Captured</option>
            </select>
            <button
              className="btn"
              style={{ padding: "3px 5px" }}
              onClick={() => setFilter({ sortDir: sortDir === "asc" ? "desc" : "asc" })}
              title={`Sort direction: ${sortDir.toUpperCase()}`}
            >
              <ArrowDownUp size={12} />
            </button>
          </div>

          {/* Phase 21: AI Smart Culling Controls */}
          <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <button
              className="btn btn-primary"
              style={{ padding: "3px 8px", fontSize: 11 }}
              disabled={cullBusy || items.length === 0}
              onClick={() => void handleRunAiCull()}
              title="Run AI Smart Culling (Focus/Sharpness, Eye-Blink & Burst Grouping)"
            >
              <Sparkles size={12} /> {cullBusy ? "Culling..." : "AI Cull"}
            </button>
            {hasCullData && (
              <>
                <select
                  className="select"
                  style={{ width: 96 }}
                  value={cullFilter}
                  onChange={(e) =>
                    setCullFilter(e.target.value as "all" | "sharp" | "soft" | "blink" | "best_burst")
                  }
                  title="Filter by AI Smart Cull Quality"
                >
                  <option value="all">AI: All</option>
                  <option value="sharp">Sharp ✓</option>
                  <option value="best_burst">Best Picks</option>
                  <option value="soft">Soft ⚠</option>
                  <option value="blink">Blink 👁️</option>
                </select>
                <button
                  className="btn"
                  style={{ padding: "3px 7px", fontSize: 11 }}
                  disabled={cullBusy}
                  onClick={() => void handleAutoFlagCull()}
                  title="Non-destructively set Pick/Reject flags from AI Cull results (never deletes files)"
                >
                  Auto-Flag
                </button>
              </>
            )}
            {cullNotice && (
              <span style={{ fontSize: 10.5, color: "var(--accent)", fontWeight: 500 }}>
                {cullNotice}
              </span>
            )}
            <button
              className="btn"
              style={{ padding: "3px 7px", fontSize: 11 }}
              onClick={() => setGalleryModalOpen(true)}
              title="Share Client Proofing Web Gallery (/gallery/{token})"
            >
              <Share2 size={12} /> Client Gallery
            </button>
          </div>
          {(activeId || selectedIds.length > 0) && (
            <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <button
                className="btn"
                style={{ padding: "3px 7px", fontSize: 11 }}
                disabled={!activeId}
                onClick={() => activeId && setCopyModalOpen(true)}
                title="Copy Develop Settings from active photo (Ctrl+Shift+C)"
              >
                <ClipboardCopy size={12} /> Copy
              </button>
              <button
                className={`btn ${copiedSettings ? "btn-primary" : ""}`}
                style={{ padding: "3px 7px", fontSize: 11 }}
                disabled={!copiedSettings}
                onClick={() => {
                  void pasteSettingsToSelection().then((count) => {
                    if (count > 0) {
                      setPasteNotice(`Pasted to ${count} photo${count > 1 ? "s" : ""}`);
                      setTimeout(() => setPasteNotice(null), 2500);
                    }
                  });
                }}
                title={
                  copiedSettings
                    ? `Paste settings from ${copiedSettings.sourceName} onto ${selectedIds.length || 1} photo(s) (Ctrl+Shift+V)`
                    : "Copy settings first (Ctrl+Shift+C)"
                }
              >
                <ClipboardPaste size={12} /> Paste
                {selectedIds.length > 1 ? ` (${selectedIds.length})` : ""}
              </button>
              <button
                className="btn"
                style={{ padding: "3px 7px", fontSize: 11 }}
                disabled={!activeId || items.length < 2}
                onClick={() => setAiMatchModalOpen(true)}
                title="AI Batch Match Exposure, White Balance & Skin Tone from active Anchor photo"
              >
                <Sparkles size={12} /> AI Match
              </button>
              {pasteNotice && (
                <span style={{ fontSize: 10.5, color: "var(--accent)", fontWeight: 500 }}>
                  {pasteNotice}
                </span>
              )}
            </div>
          )}
          {selectedIds.length === 1 && (
            <button
              className="btn"
              style={{ padding: "3px 7px", fontSize: 11, color: "#f87171" }}
              onClick={() => {
                setDeleteFromDisk(false);
                setDeleteDialog({ mode: "selected", count: selectedIds.length });
              }}
              title="Remove selected photo from catalog"
            >
              <Trash2 size={12} />
            </button>
          )}

          {viewMode === "grid" ? (
            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6 }}>
              <span
                style={{ color: "var(--text-2)", fontSize: 11, cursor: "pointer", userSelect: "none" }}
                title="Double-click to reset thumbnail size"
                onDoubleClick={() => setThumbSize(190)}
              >
                Size
              </span>
              <input
                type="range"
                min={120}
                max={320}
                step={10}
                value={thumbSize}
                onChange={(e) => setThumbSize(Number(e.target.value))}
                onDoubleClick={() => setThumbSize(190)}
                title="Double-click to reset thumbnail size"
                style={{ width: 90, accentColor: "var(--accent)" }}
              />
            </div>
          ) : (
            <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 4 }}>
              <span
                style={{
                  fontSize: 11,
                  color: "var(--text-2)",
                  fontVariantNumeric: "tabular-nums",
                  minWidth: 42,
                  textAlign: "right",
                  paddingRight: 2,
                }}
              >
                {zoomPan.zoomPercent}%
              </span>
              <button
                className={`btn ${zoomPan.zoom === "fit" ? "btn-primary" : ""}`}
                style={{ padding: "3px 7px", fontSize: 11 }}
                onClick={zoomPan.resetToFit}
              >
                Fit
              </button>
              <button
                className={`btn ${typeof zoomPan.zoom === "number" && Math.abs(zoomPan.zoom - 1) < 0.02 ? "btn-primary" : ""}`}
                style={{ padding: "3px 7px", fontSize: 11 }}
                onClick={() => zoomPan.zoomToAtPoint(1.0)}
              >
                100%
              </button>
              <button
                className={`btn ${typeof zoomPan.zoom === "number" && Math.abs(zoomPan.zoom - 2) < 0.02 ? "btn-primary" : ""}`}
                style={{ padding: "3px 7px", fontSize: 11 }}
                onClick={() => zoomPan.zoomToAtPoint(2.0)}
              >
                200%
              </button>
              <button
                className={`btn ${typeof zoomPan.zoom === "number" && Math.abs(zoomPan.zoom - 4) < 0.02 ? "btn-primary" : ""}`}
                style={{ padding: "3px 7px", fontSize: 11 }}
                onClick={() => zoomPan.zoomToAtPoint(4.0)}
              >
                400%
              </button>
            </div>
          )}
        </div>

        {importJob && importJob.status === "running" && (
          <div className="import-banner">
            <span style={{ color: "var(--accent)", fontWeight: 600 }}>
              Importing {importJob.current}/{importJob.total}
            </span>
            <span style={{ color: "var(--text-1)" }}>{importJob.currentFile}</span>
            <div className="progress-bar" style={{ flex: 1 }}>
              <div
                className="progress-fill"
                style={{
                  width: `${
                    importJob.total > 0 ? Math.round((importJob.current / importJob.total) * 100) : 0
                  }%`,
                }}
              />
            </div>
            <span style={{ color: "var(--text-2)" }}>
              +{importJob.importedCount} added • {importJob.skippedDuplicates} dupes skipped
            </span>
          </div>
        )}

        {viewMode === "grid" ? (
          <div
            ref={gridScrollRef}
            className="photo-grid-scroll"
            style={{ position: "relative", userSelect: marqueeRect ? "none" : undefined }}
            onMouseDown={handleGridMouseDown}
          >
            <div
              className="photo-grid"
              style={{ "--thumb-size": `${thumbSize}px` } as React.CSSProperties}
            >
            {visibleItems.length === 0 ? (
              <div
                style={{
                  gridColumn: "1 / -1",
                  textAlign: "center",
                  padding: 60,
                  color: "var(--text-2)",
                }}
              >
                {items.length === 0 ? (
                  <>
                    No photographs in catalog yet. Click <strong>Import Photos / Folder</strong> or drag
                    &amp; drop JPG, PNG, or RAW files here.
                  </>
                ) : (
                  <>No photos match the current AI Cull filter.</>
                )}
              </div>
            ) : (
              visibleItems.map((item) => {
                const isSelected = selectedSet.has(item.id);
                return (
                  <div
                    key={item.id}
                    data-photo-id={item.id}
                    className={`photo-card ${isSelected ? "selected" : ""} ${
                      item.pickFlag === "reject" ? "rejected" : ""
                    }`}
                    onClick={(e) => {
                      if (marqueeJustDraggedRef.current) return;
                      toggleSelectId(item.id, e.ctrlKey || e.metaKey, e.shiftKey);
                    }}
                    onPointerEnter={() => studioApi.prefetchImage(studioApi.proxyUrl(item.id))}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!selectedIds.includes(item.id)) {
                        toggleSelectId(item.id, false);
                      }
                      setCtxMenu({ x: e.clientX, y: e.clientY, item });
                    }}
                    onDoubleClick={() => {
                      toggleSelectId(item.id, false);
                      setViewMode("loupe");
                    }}
                  >
                    <div className="photo-card-thumb">
                      <img
                        src={editedThumbById[item.id] || studioApi.thumbUrl(item.id, thumbBust)}
                        alt={item.fileName}
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                      />
                      {/* Top-Left Multi-Select Checkbox (1-click toggle or Shift+Click range) */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelectId(item.id, !e.shiftKey, e.shiftKey);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                        title={isSelected ? "Deselect photo" : "Select photo (Shift+Click for range)"}
                        style={{
                          position: "absolute",
                          top: 6,
                          left: 6,
                          zIndex: 4,
                          width: 18,
                          height: 18,
                          borderRadius: 4,
                          border: isSelected ? "1.5px solid #38bdf8" : "1.5px solid rgba(255,255,255,0.65)",
                          background: isSelected ? "#0284c7" : "rgba(0,0,0,0.45)",
                          color: "#fff",
                          fontSize: 11,
                          fontWeight: 800,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          cursor: "pointer",
                          padding: 0,
                          opacity: isSelected || selectedIds.length > 1 ? 1 : 0.72,
                        }}
                      >
                        {isSelected ? "✓" : ""}
                      </button>
                      {item.pickFlag !== "unflagged" && (
                        <span className={`flag-badge ${item.pickFlag}`}>
                          {item.pickFlag === "pick" ? "PICK" : "REJECT"}
                        </span>
                      )}
                      {item.cullInfo && (
                        <span
                          style={{
                            position: "absolute",
                            bottom: 26,
                            left: 6,
                            padding: "1px 5px",
                            borderRadius: 4,
                            fontSize: 9.5,
                            fontWeight: 600,
                            background:
                              item.cullInfo.status === "blink"
                                ? "rgba(239,68,68,0.88)"
                                : item.cullInfo.status === "soft"
                                ? "rgba(245,158,11,0.88)"
                                : "rgba(16,185,129,0.88)",
                            color: "#fff",
                            pointerEvents: "none",
                            boxShadow: "0 1px 4px rgba(0,0,0,0.45)",
                          }}
                          title={`Sharpness: ${item.cullInfo.sharpness}/100${
                            item.cullInfo.eyesClosed ? " • Eyes Closed" : ""
                          }${
                            item.cullInfo.burstGroup
                              ? ` • Burst #${item.cullInfo.burstGroup} (Rank ${item.cullInfo.burstRank}/${item.cullInfo.burstSize})`
                              : ""
                          }`}
                        >
                          {item.cullInfo.status === "blink"
                            ? "Blink"
                            : item.cullInfo.status === "soft"
                            ? `Soft ${Math.round(item.cullInfo.sharpness)}`
                            : `Sharp ${Math.round(item.cullInfo.sharpness)}`}
                          {item.cullInfo.burstGroup && item.cullInfo.burstSize > 1
                            ? ` · B${item.cullInfo.burstRank}/${item.cullInfo.burstSize}`
                            : ""}
                        </span>
                      )}
                      {item.colorLabel && COLOR_LABEL_HEX[item.colorLabel] && (
                        <span
                          style={{
                            position: "absolute",
                            top: 6,
                            right: 6,
                            width: 9,
                            height: 9,
                            borderRadius: "50%",
                            background: COLOR_LABEL_HEX[item.colorLabel],
                            border: "1px solid rgba(0,0,0,0.7)",
                            boxShadow: "0 0 6px rgba(0,0,0,0.6)",
                          }}
                          title={`Color Label: ${item.colorLabel}`}
                        />
                      )}
                      {/* Phase 62: Lightroom Classic Edit Status Badges (± Develop, Crop, Mask/AI) */}
                      {(() => {
                        const editBadge = getRecipeEditStatus(item.recipe);
                        if (!editBadge.anyEdited) return null;
                        return (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveId(item.id);
                              setMode("develop");
                            }}
                            onDoubleClick={(e) => e.stopPropagation()}
                            title={`${editBadge.summary} — Click to open in Develop`}
                            style={{
                              position: "absolute",
                              bottom: 26,
                              right: 6,
                              zIndex: 4,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 3,
                              padding: "1px 5px",
                              borderRadius: 4,
                              border: "1px solid rgba(255,255,255,0.22)",
                              background: "rgba(15, 23, 42, 0.78)",
                              backdropFilter: "blur(4px)",
                              color: "#e2e8f0",
                              fontSize: 10,
                              fontWeight: 700,
                              lineHeight: 1.2,
                              cursor: "pointer",
                              boxShadow: "0 1px 4px rgba(0,0,0,0.5)",
                            }}
                          >
                            {editBadge.hasDevelop && (
                              <span style={{ fontSize: 11, fontWeight: 800, color: "#f8fafc" }}>±</span>
                            )}
                            {editBadge.hasCrop && <Crop size={10} color="#7dd3fc" />}
                            {editBadge.hasMaskOrAi && <Sparkles size={10} color="#fbbf24" />}
                          </button>
                        );
                      })()}
                      {/* Hover Quick-Cull Action Bar */}
                      <div
                        className="photo-card-actions"
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                          <button
                            className={`btn ${item.pickFlag === "pick" ? "btn-primary" : ""}`}
                            style={{ padding: "1px 5px", fontSize: 10 }}
                            onClick={() =>
                              void updateCulling(item.id, {
                                pickFlag: item.pickFlag === "pick" ? "unflagged" : "pick",
                              })
                            }
                            title="Pick (P)"
                          >
                            P
                          </button>
                          <button
                            className="btn"
                            style={{
                              padding: "1px 5px",
                              fontSize: 10,
                              color: item.pickFlag === "reject" ? "#f87171" : undefined,
                            }}
                            onClick={() =>
                              void updateCulling(item.id, {
                                pickFlag: item.pickFlag === "reject" ? "unflagged" : "reject",
                              })
                            }
                            title="Reject (X)"
                          >
                            X
                          </button>
                        </div>
                        <button
                          className="btn btn-primary"
                          style={{ padding: "1px 6px", fontSize: 10 }}
                          onClick={() => {
                            setActiveId(item.id);
                            setMode("develop");
                          }}
                          title="Open in Develop (D)"
                        >
                          Edit
                        </button>
                      </div>
                    </div>
                    <div className="photo-card-meta">
                      <span
                        style={{
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          maxWidth: thumbSize - 64,
                        }}
                        title={item.fileName}
                      >
                        {item.fileName} {!item.isMaster ? `(${item.copyName})` : ""}
                      </span>
                      <span style={{ color: "var(--accent-warm)", display: "inline-flex", gap: 1 }}>
                        {Array.from({ length: item.rating }).map((_, idx) => (
                          <Star key={idx} size={10} fill="currentColor" />
                        ))}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
            </div>
            {/* Marquee Drag-Box Selection Rectangle */}
            {marqueeRect && (
              <div
                style={{
                  position: "fixed",
                  left: marqueeRect.x,
                  top: marqueeRect.y,
                  width: marqueeRect.w,
                  height: marqueeRect.h,
                  border: "1px solid #38bdf8",
                  background: "rgba(56, 189, 248, 0.16)",
                  pointerEvents: "none",
                  zIndex: 999,
                  borderRadius: 2,
                }}
              />
            )}

            {/* Floating Multi-Select Batch Action Bar */}
            {selectedIds.length > 1 && (
              <div
                style={{
                  position: "sticky",
                  bottom: 14,
                  margin: "0 auto",
                  width: "fit-content",
                  zIndex: 40,
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 6,
                  padding: "7px 12px",
                  borderRadius: 999,
                  background: "rgba(15, 23, 42, 0.92)",
                  backdropFilter: "blur(12px)",
                  border: "1px solid rgba(56, 189, 248, 0.45)",
                  boxShadow: "0 10px 30px rgba(0,0,0,0.6)",
                  fontSize: 11,
                }}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <span style={{ fontWeight: 700, color: "#38bdf8", paddingRight: 4 }}>
                  {selectedIds.length} selected
                </span>
                <button
                  className="btn"
                  style={{ padding: "2px 7px", fontSize: 10 }}
                  onClick={() => setSelectedIds(visibleItems.map((it) => it.id))}
                >
                  All ({visibleItems.length})
                </button>
                <div style={{ display: "inline-flex", gap: 2 }}>
                  {[1, 2, 3, 4, 5].map((r) => (
                    <button
                      key={r}
                      className="btn"
                      style={{ padding: "2px 5px", fontSize: 10, color: "#fbbf24" }}
                      onClick={() => void batchUpdateCulling(selectedIds, { rating: r })}
                      title={`Rate ${r} stars`}
                    >
                      {r}★
                    </button>
                  ))}
                </div>
                <button
                  className="btn"
                  style={{ padding: "2px 7px", fontSize: 10, color: "#4ade80" }}
                  onClick={() => void batchUpdateCulling(selectedIds, { pickFlag: "pick" })}
                >
                  Pick
                </button>
                <button
                  className="btn"
                  style={{ padding: "2px 7px", fontSize: 10, color: "#f87171" }}
                  onClick={() => void batchUpdateCulling(selectedIds, { pickFlag: "reject" })}
                >
                  Reject
                </button>
                <button
                  className="btn"
                  style={{ padding: "2px 7px", fontSize: 10 }}
                  onClick={() => void rotateItems90(selectedIds, 90)}
                >
                  Rotate 90°
                </button>
                <button
                  className="btn"
                  style={{ padding: "2px 8px", fontSize: 10, color: "#fbbf24" }}
                  onClick={() => setSyncModalOpen(true)}
                  title="Synchronize Develop Settings (Ctrl+Shift+S)"
                >
                  Sync...
                </button>
                <button
                  className="btn btn-primary"
                  style={{ padding: "2px 9px", fontSize: 10 }}
                  onClick={() => setExportModalOpen(true)}
                >
                  Export ({selectedIds.length})
                </button>
                <button
                  className="btn"
                  style={{ padding: "2px 7px", fontSize: 10, color: "#f87171" }}
                  onClick={() => setDeleteDialog({ mode: "selected", count: selectedIds.length })}
                >
                  Remove
                </button>
                <button
                  className="btn"
                  style={{ padding: "2px 7px", fontSize: 10 }}
                  onClick={() => setSelectedIds(activeId ? [activeId] : [])}
                >
                  Clear
                </button>
              </div>
            )}
          </div>
        ) : viewMode === "survey" ? (
          /* Phase 121 Pro Survey Mode (N Key): Exact selected photos, Synced Zoom/Pan, EXIF & Full Culling */
          (() => {
            const cols = surveyCols;
            const pickedInSurvey = surveyItems.filter((it) => it.pickFlag === "pick");
            const colorDots: { key: string; hex: string }[] = [
              { key: "red", hex: "#ef4444" },
              { key: "yellow", hex: "#eab308" },
              { key: "green", hex: "#22c55e" },
              { key: "blue", hex: "#3b82f6" },
              { key: "purple", hex: "#a855f7" },
            ];
            return (
              <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "#121212" }}>
                {/* Pro Survey Synced Zoom & Culling Toolbar */}
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "6px 12px",
                    borderBottom: "1px solid var(--border)",
                    background: "var(--bg-1)",
                    flexShrink: 0,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 11.5 }}>
                    <strong style={{ color: "var(--sem-library, var(--accent))" }}>
                      Survey ({surveyItems.length} selected)
                    </strong>
                    <span style={{ color: "var(--text-2)", fontSize: 10.5 }}>
                      Wheel / Drag to Synced Zoom &amp; Pan · Arrows to focus · P/X/1-5 to cull
                    </span>
                  </div>
                  <div style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                    <button
                      className="btn"
                      style={{ padding: "2px 7px", fontSize: 11 }}
                      onClick={() => setSurveyZoomClamped(surveyZoom / 1.25)}
                      disabled={surveyZoom <= 1.01}
                      title="Zoom Out (-)"
                    >
                      −
                    </button>
                    {([1.0, 1.5, 2.0, 3.0] as const).map((z) => {
                      const isCur = Math.abs(surveyZoom - z) < 0.06;
                      return (
                        <button
                          key={z}
                          className={`btn ${isCur ? "btn-primary" : ""}`}
                          style={{ padding: "2px 7px", fontSize: 10.5 }}
                          onClick={() => setSurveyZoomClamped(z)}
                        >
                          {z === 1.0 ? "Fit" : `${Math.round(z * 100)}%`}
                        </button>
                      );
                    })}
                    <button
                      className="btn"
                      style={{ padding: "2px 7px", fontSize: 11 }}
                      onClick={() => setSurveyZoomClamped(surveyZoom * 1.25)}
                      disabled={surveyZoom >= 3.99}
                      title="Zoom In (+)"
                    >
                      +
                    </button>
                    {(Math.abs(surveyPan.x) > 0.001 || Math.abs(surveyPan.y) > 0.001) && (
                      <button
                        className="btn"
                        style={{ padding: "2px 7px", fontSize: 10.5 }}
                        onClick={() => setSurveyPan({ x: 0, y: 0 })}
                        title="Center synced pan"
                      >
                        Center
                      </button>
                    )}
                    <span style={{ width: 1, height: 16, background: "var(--border)", margin: "0 2px" }} />
                    <button
                      className="btn"
                      style={{ padding: "2px 8px", fontSize: 10.5, color: pickedInSurvey.length > 0 ? "#4ade80" : undefined }}
                      disabled={pickedInSurvey.length === 0 || pickedInSurvey.length === surveyItems.length}
                      onClick={() => {
                        const ids = pickedInSurvey.map((p) => p.id);
                        setSelectedIds(ids);
                        if (ids.length > 0 && !ids.includes(activeId ?? "")) {
                          setActiveId(ids[0]);
                        }
                      }}
                      title="Keep only Picked (P) photos in Survey"
                    >
                      Keep Only Picked ({pickedInSurvey.length})
                    </button>
                    <button
                      className="btn"
                      style={{ padding: "2px 8px", fontSize: 10.5 }}
                      onClick={() => setViewMode("grid")}
                      title="Return to Library Grid (G)"
                    >
                      Grid (G)
                    </button>
                  </div>
                </div>

                {/* Survey Grid */}
                <div
                  style={{
                    flex: 1,
                    minHeight: 0,
                    padding: 10,
                    display: "grid",
                    gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                    gridAutoRows: "minmax(220px, 1fr)",
                    gap: 10,
                    overflow: "auto",
                  }}
                >
                  {surveyItems.map((it) => {
                    const isAct = it.id === activeId;
                    const exifParts = [
                      it.iso ? `ISO ${it.iso}` : null,
                      it.aperture ? `f/${it.aperture}` : null,
                      it.shutter ? it.shutter : null,
                      it.focalLength ? `${Math.round(it.focalLength)}mm` : null,
                    ].filter(Boolean);
                    const isEdited = getRecipeEditStatus(it.recipe).anyEdited;
                    const previewEdge = surveyZoom > 1.2 ? 2048 : 1200;
                    return (
                      <div
                        key={it.id}
                        onClick={() => setActiveId(it.id)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!selectedIds.includes(it.id)) {
                            setActiveId(it.id);
                          }
                          setCtxMenu({ x: e.clientX, y: e.clientY, item: it });
                        }}
                        style={{
                          position: "relative",
                          display: "flex",
                          flexDirection: "column",
                          background: "#1a1c21",
                          borderRadius: 7,
                          overflow: "hidden",
                          border: isAct ? "2px solid var(--accent)" : "1px solid var(--border)",
                          boxShadow: isAct ? "0 0 0 1px rgba(56, 189, 248, 0.3)" : undefined,
                          opacity: it.pickFlag === "reject" ? 0.48 : 1,
                          cursor: surveyZoom > 1.01 ? (surveyDragging ? "grabbing" : "grab") : "pointer",
                        }}
                      >
                        <div
                          onWheel={(e) => {
                            e.preventDefault();
                            const factor = e.deltaY < 0 ? 1.16 : 1 / 1.16;
                            setSurveyZoomClamped(surveyZoom * factor);
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setSurveyZoomClamped(surveyZoom > 1.05 ? 1.0 : 2.0);
                          }}
                          onMouseDown={(e) => {
                            if (e.button !== 0 || surveyZoom <= 1.01) return;
                            const target = e.target as HTMLElement | null;
                            if (target?.closest("button")) return;
                            e.preventDefault();
                            const rect = e.currentTarget.getBoundingClientRect();
                            surveyDragRef.current = {
                              active: true,
                              sx: e.clientX,
                              sy: e.clientY,
                              ox: surveyPan.x,
                              oy: surveyPan.y,
                              w: Math.max(100, rect.width),
                              h: Math.max(100, rect.height),
                            };
                            setSurveyDragging(true);
                            const onMove = (ev: MouseEvent) => {
                              if (!surveyDragRef.current.active) return;
                              const maxOff = (surveyZoom - 1) / (2 * surveyZoom);
                              const dxNorm = (ev.clientX - surveyDragRef.current.sx) / (surveyDragRef.current.w * surveyZoom);
                              const dyNorm = (ev.clientY - surveyDragRef.current.sy) / (surveyDragRef.current.h * surveyZoom);
                              setSurveyPan({
                                x: Math.max(-maxOff, Math.min(maxOff, surveyDragRef.current.ox + dxNorm)),
                                y: Math.max(-maxOff, Math.min(maxOff, surveyDragRef.current.oy + dyNorm)),
                              });
                            };
                            const onUp = () => {
                              surveyDragRef.current.active = false;
                              setSurveyDragging(false);
                              window.removeEventListener("mousemove", onMove);
                              window.removeEventListener("mouseup", onUp);
                            };
                            window.addEventListener("mousemove", onMove);
                            window.addEventListener("mouseup", onUp);
                          }}
                          style={{
                            flex: 1,
                            minHeight: 150,
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            padding: 6,
                            background: "#101114",
                            position: "relative",
                            overflow: "hidden",
                            userSelect: "none",
                          }}
                        >
                          <img
                            src={
                              isEdited
                                ? studioApi.exportPreviewUrl(it.id, previewEdge, getRecipeSignature(it.recipe))
                                : studioApi.proxyUrl(it.id)
                            }
                            alt={it.fileName}
                            draggable={false}
                            style={{
                              maxWidth: "100%",
                              maxHeight: "100%",
                              objectFit: "contain",
                              transform:
                                surveyZoom > 1.01
                                  ? `scale(${surveyZoom}) translate(${surveyPan.x * 100}%, ${surveyPan.y * 100}%)`
                                  : "none",
                              transformOrigin: "center center",
                              willChange: "transform",
                              pointerEvents: "none",
                            }}
                          />
                          <div style={{ position: "absolute", top: 6, right: 6, display: "flex", gap: 4 }}>
                            <button
                              className="btn"
                              style={{ padding: "2px 6px", fontSize: 10, background: "rgba(15,17,22,0.78)" }}
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveId(it.id);
                                setMode("develop");
                              }}
                              title="Open in Develop Studio"
                            >
                              Develop
                            </button>
                            {surveyItems.length > 1 && (
                              <button
                                className="btn"
                                style={{ padding: 3, background: "rgba(15,17,22,0.78)" }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleSelectId(it.id, true);
                                }}
                                title="Dismiss from Survey"
                              >
                                <X size={12} />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* EXIF + Full Culling Footer */}
                        <div
                          style={{
                            padding: "6px 9px",
                            display: "flex",
                            flexDirection: "column",
                            gap: 4,
                            fontSize: 11,
                            borderTop: "1px solid var(--border)",
                            background: "var(--bg-1)",
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                            <span
                              style={{
                                fontWeight: isAct ? 600 : 500,
                                color: isAct ? "var(--text-0)" : "var(--text-1)",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                              title={it.lensModel ? `${it.fileName} — ${it.lensModel}` : it.fileName}
                            >
                              {it.fileName}
                            </span>
                            {exifParts.length > 0 && (
                              <span
                                style={{
                                  fontSize: 10,
                                  color: "var(--text-2)",
                                  whiteSpace: "nowrap",
                                  fontVariantNumeric: "tabular-nums",
                                }}
                              >
                                {exifParts.join(" · ")}
                              </span>
                            )}
                          </div>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                            {/* Color Labels */}
                            <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                              {colorDots.map((cd) => {
                                const on = it.colorLabel === cd.key;
                                return (
                                  <button
                                    key={cd.key}
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void updateCulling(it.id, { colorLabel: on ? "none" : (cd.key as any) });
                                    }}
                                    title={`Color Label: ${cd.key}`}
                                    style={{
                                      width: 10,
                                      height: 10,
                                      borderRadius: "50%",
                                      border: on ? "1.5px solid #fff" : "1px solid rgba(255,255,255,0.22)",
                                      background: cd.hex,
                                      opacity: on ? 1 : 0.35,
                                      cursor: "pointer",
                                      padding: 0,
                                    }}
                                  />
                                );
                              })}
                            </div>
                            {/* Stars + Pick + Reject */}
                            <div style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                              {[1, 2, 3, 4, 5].map((st) => (
                                <Star
                                  key={st}
                                  size={11}
                                  style={{ cursor: "pointer", color: "var(--accent-warm)" }}
                                  fill={st <= it.rating ? "currentColor" : "none"}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void updateCulling(it.id, { rating: it.rating === st ? 0 : st });
                                  }}
                                />
                              ))}
                              <button
                                className="btn"
                                style={{
                                  padding: "1px 6px",
                                  fontSize: 10,
                                  marginLeft: 3,
                                  background: it.pickFlag === "pick" ? "rgba(34, 197, 94, 0.25)" : undefined,
                                  borderColor: it.pickFlag === "pick" ? "rgba(74, 222, 128, 0.6)" : undefined,
                                  color: it.pickFlag === "pick" ? "#86efac" : undefined,
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void updateCulling(it.id, { pickFlag: it.pickFlag === "pick" ? "unflagged" : "pick" });
                                }}
                                title="Pick (P)"
                              >
                                P
                              </button>
                              <button
                                className="btn"
                                style={{
                                  padding: "1px 6px",
                                  fontSize: 10,
                                  background: it.pickFlag === "reject" ? "rgba(239, 68, 68, 0.25)" : undefined,
                                  borderColor: it.pickFlag === "reject" ? "rgba(248, 113, 113, 0.6)" : undefined,
                                  color: it.pickFlag === "reject" ? "#fca5a5" : undefined,
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void updateCulling(it.id, { pickFlag: it.pickFlag === "reject" ? "unflagged" : "reject" });
                                }}
                                title="Reject (X)"
                              >
                                X
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()
        ) : (
          /* Loupe Single View with Cursor-Anchored Zoom/Pan & Arrow Navigation */
          <div
            ref={zoomPan.containerRef}
            className="loupe-stage"
            style={{
              cursor: zoomPan.isDragging
                ? "grabbing"
                : zoomPan.canPan
                  ? "grab"
                  : "zoom-in",
              userSelect: "none",
            }}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              zoomPan.startPan(e.clientX, e.clientY);
            }}
            onMouseMove={(e) => zoomPan.movePan(e.clientX, e.clientY)}
            onMouseUp={zoomPan.endPan}
            onMouseLeave={zoomPan.endPan}
            onDoubleClick={(e) => zoomPan.handleDoubleClick(e.clientX, e.clientY)}
          >
            {activeItem ? (
              <>
                <img
                  src={
                    activeIsEdited
                      ? (loupeEditedSrc ?? editedThumbById[activeItem.id] ?? studioApi.proxyUrl(activeItem.id))
                      : (loupeFullSrc ?? studioApi.proxyUrl(activeItem.id))
                  }
                  alt={activeItem.fileName}
                  draggable={false}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    setLoupeImgSize({ width: img.naturalWidth, height: img.naturalHeight });
                  }}
                  style={{
                    transform: `translate(${zoomPan.pan.x}px, ${zoomPan.pan.y}px) scale(${zoomPan.effectiveScale})`,
                    transformOrigin: "center center",
                    maxWidth: "none",
                    maxHeight: "none",
                    boxShadow: "0 12px 44px rgba(0,0,0,0.7)",
                    willChange: "transform",
                  }}
                />

                {/* Phase 64: Lightroom Classic 1:1 Loupe Zoom HUD Badge */}
                {(loupeHdStatus === "loading" ||
                  (loupeHdStatus === "ready" && zoomPan.zoom !== "fit")) && (
                  <div
                    style={{
                      position: "absolute",
                      bottom: 54,
                      left: 14,
                      zIndex: 20,
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "3px 8px",
                      borderRadius: 999,
                      background: "rgba(15, 23, 42, 0.84)",
                      backdropFilter: "blur(6px)",
                      border:
                        loupeHdStatus === "loading"
                          ? "1px solid rgba(56, 189, 248, 0.6)"
                          : "1px solid rgba(52, 211, 153, 0.55)",
                      color: loupeHdStatus === "loading" ? "#7dd3fc" : "#6ee7b7",
                      fontSize: 10.5,
                      fontWeight: 700,
                      pointerEvents: "none",
                    }}
                  >
                    <span
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: "50%",
                        background: loupeHdStatus === "loading" ? "#38bdf8" : "#34d399",
                      }}
                    />
                    {loupeHdStatus === "loading"
                      ? "Loading 1:1..."
                      : `1:1 HD · ${loupeImgSize.width}×${loupeImgSize.height}`}
                  </div>
                )}

                {/* Lightroom Classic 3-State Loupe Info Overlay (I Key) */}
                <LoupeInfoOverlay
                  mode={infoOverlayMode}
                  item={activeItem}
                  zoomLabel={
                    zoomPan.zoom === "fit"
                      ? `Fit (${Math.round(zoomPan.effectiveScale * 100)}%)`
                      : `${Math.round(zoomPan.effectiveScale * 100)}%`
                  }
                  onCycle={cycleInfoOverlay}
                />

                {/* Prev / Next Navigation Buttons */}
                <button
                  className="btn"
                  style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)" }}
                  disabled={activeIndex <= 0}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (activeIndex > 0) setActiveId(items[activeIndex - 1].id);
                  }}
                >
                  <ChevronLeft size={18} />
                </button>
                <button
                  className="btn"
                  style={{ position: "absolute", right: 14, top: "50%", transform: "translateY(-50%)" }}
                  disabled={activeIndex < 0 || activeIndex >= items.length - 1}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (activeIndex < items.length - 1) setActiveId(items[activeIndex + 1].id);
                  }}
                >
                  <ChevronRight size={18} />
                </button>

                {/* Bottom Loupe HUD */}
                <div className="loupe-hud" onClick={(e) => e.stopPropagation()}>
                  <strong>
                    {activeIndex + 1} / {items.length}
                  </strong>
                  <span>{activeItem.fileName}</span>
                  <span style={{ color: "var(--accent-warm)", display: "inline-flex", gap: 2 }}>
                    {[1, 2, 3, 4, 5].map((star) => (
                      <Star
                        key={star}
                        size={12}
                        style={{ cursor: "pointer" }}
                        fill={star <= activeItem.rating ? "currentColor" : "none"}
                        onClick={() => void updateCulling(activeItem.id, { rating: star })}
                      />
                    ))}
                  </span>
                  <span style={{ color: "var(--text-2)" }}>
                    {zoomPan.zoom === "fit" ? `Fit (${zoomPan.zoomPercent}%)` : `${zoomPan.zoomPercent}%`} • Keys: ←/→ • Z/+/- Zoom •
                    G Grid • D Develop
                  </span>
                </div>
              </>
            ) : (
              <div style={{ color: "var(--text-2)" }}>Select a photograph to inspect.</div>
            )}
          </div>
        )}
      </main>

      <ResizeHandle
        direction="vertical"
        side="right"
        isOpen={rightOpen}
        onResize={(dx) => setRightWidth(rightWidth - dx)}
        onToggleOpen={toggleRight}
        onResetSize={() => setRightWidth(300)}
      />

      {/* Right Sidebar: EXIF Metadata & Keyword Tagger */}
      {rightOpen && (
        <aside className="sidebar-right" style={{ width: effectiveRight }}>
        <div className="panel-section">
          <div className="panel-title">Metadata &amp; EXIF</div>
          {activeItem ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 6, color: "var(--text-1)" }}>
              <div>
                <strong>File:</strong> {activeItem.fileName} ({activeItem.copyName})
              </div>
              <div>
                <strong>Dimensions:</strong> {activeItem.width} × {activeItem.height}
              </div>
              <div>
                <strong>Camera:</strong> {activeItem.cameraModel ?? "—"}
              </div>
              <div>
                <strong>Lens:</strong> {activeItem.lensModel ?? "—"}
              </div>
              <div>
                <strong>Exposure:</strong>{" "}
                {[
                  activeItem.iso ? `ISO ${activeItem.iso}` : null,
                  activeItem.aperture ? `f/${activeItem.aperture}` : null,
                  activeItem.shutter ? `${activeItem.shutter}s` : null,
                  activeItem.focalLength ? `${activeItem.focalLength}mm` : null,
                ]
                  .filter(Boolean)
                  .join(" • ") || "—"}
              </div>
                {activeItem.clientNote && (
                  <div
                    style={{
                      padding: "6px 8px",
                      borderRadius: 6,
                      background: "rgba(250,204,21,0.12)",
                      border: "1px solid rgba(250,204,21,0.35)",
                      color: "#fde68a",
                      fontSize: 11.5,
                    }}
                  >
                    <strong>Client Retouch Note:</strong> {activeItem.clientNote}
                  </div>
                )}
              <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                <button className="btn" onClick={() => void createVirtualCopy(activeItem.id)}>
                  Create Virtual Copy
                </button>
                <button className="btn btn-primary" onClick={() => setMode("develop")}>
                  Develop →
                </button>
              </div>
            </div>
          ) : (
            <div style={{ color: "var(--text-2)" }}>Select a photo to inspect metadata.</div>
          )}
        </div>

        <div className="panel-section">
          <div className="panel-title">Keywords</div>
          {activeItem && (
            <>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginBottom: 8 }}>
                {activeItem.keywords.map((kw) => (
                  <span
                    key={kw}
                    style={{
                      padding: "2px 7px",
                      borderRadius: 999,
                      background: "var(--bg-2)",
                      border: "1px solid var(--border)",
                      fontSize: 11,
                    }}
                  >
                    #{kw}
                  </span>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  className="input"
                  placeholder="Add keyword (e.g. wedding)"
                  value={newKeyword}
                  onChange={(e) => setNewKeyword(e.target.value)}
                />
                <button
                  className="btn"
                  onClick={() => {
                    if (!newKeyword.trim()) return;
                    void addKeyword(activeItem.assetId, newKeyword.trim());
                    setNewKeyword("");
                  }}
                >
                  <Tag size={13} />
                </button>
              </div>
            </>
          )}
        </div>
      </aside>
      )}
      {/* Safe Remove / Delete Rejected Confirmation Modal */}
      {deleteDialog && (
        <div
          className="modal-backdrop"
          onClick={() => !deletingBusy && setDeleteDialog(null)}
        >
          <div
            className="modal-card"
            style={{ width: 410 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <span>
                {deleteDialog.mode === "rejected"
                  ? `Delete Rejected Photos (${deleteDialog.count})`
                  : `Remove Selected Photos (${deleteDialog.count})`}
              </span>
              <button
                className="btn"
                style={{ padding: 4 }}
                onClick={() => setDeleteDialog(null)}
                disabled={deletingBusy}
              >
                <X size={14} />
              </button>
            </div>
            <div style={{ padding: "12px 0", fontSize: 12, color: "var(--text-1)", lineHeight: 1.5 }}>
              <p style={{ margin: "0 0 12px" }}>
                By default, photos are only removed from this catalog — your original RAW/JPEG files on disk remain completely untouched.
              </p>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 10px",
                  borderRadius: 6,
                  background: deleteFromDisk ? "rgba(239,68,68,0.14)" : "rgba(255,255,255,0.04)",
                  border: deleteFromDisk ? "1px solid rgba(239,68,68,0.45)" : "1px solid var(--border)",
                  cursor: "pointer",
                  fontSize: 12,
                  color: deleteFromDisk ? "#fca5a5" : "var(--text-1)",
                }}
              >
                <input
                  type="checkbox"
                  checked={deleteFromDisk}
                  onChange={(e) => setDeleteFromDisk(e.target.checked)}
                />
                <span>Also permanently delete original file(s) from disk</span>
              </label>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
              <button
                className="btn"
                disabled={deletingBusy}
                onClick={() => setDeleteDialog(null)}
              >
                Cancel
              </button>
              <button
                className="btn btn-primary"
                style={deleteFromDisk ? { background: "#dc2626", borderColor: "#ef4444" } : undefined}
                disabled={deletingBusy}
                onClick={async () => {
                  setDeletingBusy(true);
                  try {
                    if (deleteDialog.mode === "rejected") {
                      await deleteRejectedItems(deleteFromDisk);
                    } else {
                      await removeItems(selectedIds, deleteFromDisk);
                    }
                    setDeleteDialog(null);
                  } finally {
                    setDeletingBusy(false);
                  }
                }}
              >
                {deletingBusy
                  ? "Removing..."
                  : deleteFromDisk
                    ? "Delete from Disk"
                    : "Remove from Catalog"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Phase 23: Client Proofing Web Gallery Modal */}
      {galleryModalOpen && (
        <div className="modal-backdrop" onClick={() => setGalleryModalOpen(false)}>
          <div className="modal-card" style={{ width: 500, gap: 10 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0, fontSize: 15, display: "flex", alignItems: "center", gap: 6 }}>
                <Share2 size={15} color="var(--accent)" /> Client Proofing Web Gallery
              </h3>
              <button className="btn" style={{ padding: 4 }} onClick={() => setGalleryModalOpen(false)}>
                <X size={14} />
              </button>
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-2)" }}>
              Create a mobile-friendly proofing link for {selectedIds.length > 0 ? `${selectedIds.length} selected photo(s)` : `all ${items.length} visible photo(s)`}. Client ♥ Picks, ★ Stars &amp; Retouch Notes sync straight back into your Catalog.
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 120px", gap: 8 }}>
              <div>
                <label className="label-sm">Gallery Title</label>
                <input
                  className="input"
                  value={galleryTitle}
                  onChange={(e) => setGalleryTitle(e.target.value)}
                />
              </div>
              <div>
                <label className="label-sm">PIN (Optional)</label>
                <input
                  className="input"
                  value={galleryPin}
                  onChange={(e) => setGalleryPin(e.target.value)}
                  placeholder="e.g. 1234"
                />
              </div>
            </div>
            <div>
              <label className="label-sm">Proofing Watermark Text</label>
              <input
                className="input"
                value={galleryWatermark}
                onChange={(e) => setGalleryWatermark(e.target.value)}
              />
            </div>
            <button
              className="btn btn-primary"
              style={{ justifyContent: "center" }}
              disabled={items.length === 0}
              onClick={async () => {
                const targetIds = selectedIds.length > 0 ? selectedIds : items.map((i) => i.id);
                const created = await studioApi.createGallery({
                  title: galleryTitle,
                  itemIds: targetIds,
                  pin: galleryPin,
                  watermarkText: galleryWatermark,
                });
                setGalleries((prev) => [created, ...prev]);
              }}
            >
              Generate Client Proofing Link
            </button>

            {galleries.length > 0 && (
              <div style={{ borderTop: "1px solid var(--border)", paddingTop: 8, maxHeight: 200, overflowY: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
                {galleries.map((g) => {
                  const url = studioApi.galleryPublicUrl(g.token);
                  return (
                    <div
                      key={g.id}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        padding: "6px 8px",
                        borderRadius: 6,
                        background: "rgba(255,255,255,0.04)",
                        border: "1px solid var(--border)",
                        fontSize: 11.5,
                      }}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ fontWeight: 600 }}>
                          {g.title} ({g.itemCount} photos{g.hasPin ? " · PIN" : ""})
                        </div>
                        <div style={{ fontSize: 10, color: "var(--text-2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {url}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button
                          className="btn"
                          style={{ fontSize: 10.5, padding: "3px 7px" }}
                          onClick={() => {
                            void navigator.clipboard?.writeText(url);
                            setGalleryCopied(g.id);
                            setTimeout(() => setGalleryCopied(null), 1800);
                          }}
                        >
                          {galleryCopied === g.id ? "Copied!" : "Copy"}
                        </button>
                        <a
                          className="btn"
                          style={{ fontSize: 10.5, padding: "3px 7px", textDecoration: "none" }}
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open
                        </a>
                        <button
                          className="btn"
                          style={{ fontSize: 10.5, padding: "3px 6px", color: "#f87171" }}
                          onClick={async () => {
                            await studioApi.deleteGallery(g.id);
                            setGalleries((prev) => prev.filter((x) => x.id !== g.id));
                          }}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      <AiBatchMatchModal
        open={aiMatchModalOpen}
        onClose={() => setAiMatchModalOpen(false)}
        anchorItem={items.find((it) => it.id === activeId) ?? items[0] ?? null}
        targetItems={(() => {
          const anchor = items.find((it) => it.id === activeId) ?? items[0] ?? null;
          if (!anchor) return [];
          const selectedTargets = visibleItems.filter(
            (it) => it.id !== anchor.id && selectedIds.includes(it.id)
          );
          return selectedTargets.length > 0
            ? selectedTargets
            : visibleItems.filter((it) => it.id !== anchor.id);
        })()}
      />

      <PhotoContextMenu
        menu={ctxMenu}
        surface="library"
        onClose={() => setCtxMenu(null)}
      />
    </div>
  );
};
