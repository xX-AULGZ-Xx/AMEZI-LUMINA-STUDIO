import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Upload,
  Usb,
  X,
} from "lucide-react";
import { studioApi } from "../api/client";
import { useStudioStore } from "../stores/studioStore";
import type { ImportOptions } from "../types/studio";

const ACCEPT_ATTR = "image/*,.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2,.pef";

interface FsRootItem {
  name: string;
  path: string;
  driveType?: string;
}

interface FsDirNode {
  name: string;
  path: string;
  hasChildren: boolean;
  photoCount: number;
}

interface ScannedMediaFile {
  path: string;
  fileName: string;
  ext: string;
  isRaw: boolean;
  sizeBytes: number;
  mtimeIso: string;
  captureDate: string;
  alreadyImported: boolean;
}

const fmtBytes = (b: number) => {
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
};

const normPathKey = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();

const getFolderBaseName = (p: string) => {
  const trimmed = p.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
};

const getParentFolderName = (filePath: string) => {
  const parts = filePath.split(/[\\/]/).filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2] : "";
};

export const ImportModal: React.FC = () => {
  const {
    importModalOpen,
    importInitialPath,
    setImportModalOpen,
    presets,
    importJob,
    startPathImport,
    startFileUploadImport,
    refreshCatalog,
    studioSettings,
  } = useStudioStore();

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Left: Local Filesystem Roots & Expandable Tree (Phase 72: Ctrl/Shift Multi-Select Folders)
  const [quickAccess, setQuickAccess] = useState<FsRootItem[]>([]);
  const [drives, setDrives] = useState<FsRootItem[]>([]);
  const [expandedPaths, setExpandedPaths] = useState<Record<string, boolean>>({});
  const [childrenByPath, setChildrenByPath] = useState<Record<string, FsDirNode[]>>({});
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [anchorPath, setAnchorPath] = useState<string>("");
  const [manualPath, setManualPath] = useState<string>("");
  const [includeSubfolders, setIncludeSubfolders] = useState(false);
  const scanSeqRef = useRef(0);

  const activePath = selectedPaths[selectedPaths.length - 1] ?? "";
  const selectedPathSet = useMemo(
    () => new Set(selectedPaths.map(normPathKey)),
    [selectedPaths]
  );

  // Ordered flat list of currently visible tree folders for exact Shift+Click range selection
  const visibleTreePaths = useMemo(() => {
    const out: string[] = [];
    const walk = (parentPath: string) => {
      const nodes = childrenByPath[parentPath];
      if (!nodes) return;
      for (const n of nodes) {
        out.push(n.path);
        if (expandedPaths[n.path]) walk(n.path);
      }
    };
    for (const q of quickAccess) {
      out.push(q.path);
      if (expandedPaths[q.path]) walk(q.path);
    }
    for (const d of drives) {
      out.push(d.path);
      if (expandedPaths[d.path]) walk(d.path);
    }
    return out;
  }, [quickAccess, drives, childrenByPath, expandedPaths]);

  // Center: Scanned Preview Grid
  const [scanning, setScanning] = useState(false);
  const [scannedFiles, setScannedFiles] = useState<ScannedMediaFile[]>([]);
  const [checkedPaths, setCheckedPaths] = useState<Record<string, boolean>>({});
  const [gridFilter, setGridFilter] = useState<"all" | "new">("all");

  // Right: Lightroom File Handling & Automation
  const [importMode, setImportMode] = useState<"add" | "copy" | "move">("add");
  const [destinationDir, setDestinationDir] = useState<string>("");
  const [organizeBy, setOrganizeBy] = useState<"flat" | "date_ymd" | "date_flat" | "custom">("date_ymd");
  const [customSubfolder, setCustomSubfolder] = useState<string>("");
  const [renameMode, setRenameMode] = useState<"original" | "custom">("original");
  const [renameTemplate, setRenameTemplate] = useState<string>("{custom}_{seq}");
  const [customName, setCustomName] = useState<string>("StudioShoot");
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [presetId, setPresetId] = useState<string>("");
  const [keywordsText, setKeywordsText] = useState("");
  const [busy, setBusy] = useState(false);

  const loadDirs = useCallback(async (path: string) => {
    try {
      const res = await studioApi.listFsDirs(path);
      setChildrenByPath((prev) => ({ ...prev, [path]: res.dirs }));
    } catch {
      setChildrenByPath((prev) => ({ ...prev, [path]: [] }));
    }
  }, []);

  const scanFolders = useCallback(async (paths: string[], sub: boolean) => {
    const cleanPaths = paths.filter(Boolean);
    if (cleanPaths.length === 0) {
      setScannedFiles([]);
      setCheckedPaths({});
      return;
    }
    const seq = ++scanSeqRef.current;
    setScanning(true);
    try {
      const results = await Promise.all(
        cleanPaths.map((p) => studioApi.scanFsFolder(p, sub).catch(() => ({ files: [] as ScannedMediaFile[] })))
      );
      if (seq !== scanSeqRef.current) return;
      const seen = new Set<string>();
      const merged: ScannedMediaFile[] = [];
      for (const res of results) {
        for (const f of res.files) {
          const k = f.path.toLowerCase();
          if (!seen.has(k)) {
            seen.add(k);
            merged.push(f);
          }
        }
      }
      setScannedFiles(merged);
      const nextChecked: Record<string, boolean> = {};
      for (const f of merged) {
        nextChecked[f.path] = !f.alreadyImported;
      }
      setCheckedPaths(nextChecked);
    } catch {
      if (seq !== scanSeqRef.current) return;
      setScannedFiles([]);
      setCheckedPaths({});
    } finally {
      if (seq === scanSeqRef.current) setScanning(false);
    }
  }, []);

  const loadRoots = useCallback(async () => {
    try {
      const res = await studioApi.getFsRoots();
      setQuickAccess(res.quickAccess);
      setDrives(res.drives);
      const pics = res.quickAccess.find((q) => q.name === "Pictures") ?? res.quickAccess[0] ?? res.drives[0];
      if (pics && !destinationDir) {
        setDestinationDir(pics.path);
      }
      const startPath = importInitialPath || activePath || pics?.path || "";
      if (startPath) {
        setSelectedPaths((prev) =>
          importInitialPath || prev.length === 0 ? [startPath] : prev
        );
        setAnchorPath(startPath);
        setManualPath(startPath);
        setExpandedPaths((prev) => ({ ...prev, [startPath]: true }));
        void loadDirs(startPath);
      }
    } catch {
      // ignore
    }
  }, [importInitialPath, activePath, destinationDir, loadDirs]);

  useEffect(() => {
    if (importModalOpen) {
      setImportMode(studioSettings.defaultImportMode || "add");
      setOrganizeBy(studioSettings.defaultOrganizeBy || "date_ymd");
      void loadRoots();
    }
  }, [importModalOpen, importInitialPath, studioSettings.defaultImportMode, studioSettings.defaultOrganizeBy]);

  const selectedPathsKey = useMemo(() => selectedPaths.join("|"), [selectedPaths]);

  useEffect(() => {
    if (importModalOpen && selectedPaths.length > 0) {
      void scanFolders(selectedPaths, includeSubfolders);
    }
  }, [importModalOpen, selectedPathsKey, includeSubfolders, scanFolders]);

  useEffect(() => {
    if (!importModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setImportModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [importModalOpen, setImportModalOpen]);

  const visibleFiles = useMemo(
    () => (gridFilter === "new" ? scannedFiles.filter((f) => !f.alreadyImported) : scannedFiles),
    [scannedFiles, gridFilter]
  );

  const selectedList = useMemo(
    () => scannedFiles.filter((f) => checkedPaths[f.path]).map((f) => f.path),
    [scannedFiles, checkedPaths]
  );

  const newCount = useMemo(
    () => scannedFiles.filter((f) => !f.alreadyImported).length,
    [scannedFiles]
  );

  if (!importModalOpen) return null;

  const selectFolder = (path: string, e?: React.MouseEvent) => {
    const key = normPathKey(path);
    if (e && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      setSelectedPaths((prev) => {
        const exists = prev.some((p) => normPathKey(p) === key);
        if (exists) {
          return prev.length > 1 ? prev.filter((p) => normPathKey(p) !== key) : prev;
        }
        return [...prev, path];
      });
      setAnchorPath(path);
    } else if (e && e.shiftKey && anchorPath) {
      e.preventDefault();
      const aIdx = visibleTreePaths.findIndex((p) => normPathKey(p) === normPathKey(anchorPath));
      const bIdx = visibleTreePaths.findIndex((p) => normPathKey(p) === key);
      if (aIdx >= 0 && bIdx >= 0) {
        const lo = Math.min(aIdx, bIdx);
        const hi = Math.max(aIdx, bIdx);
        const slice = visibleTreePaths.slice(lo, hi + 1);
        const dedup: string[] = [];
        const seen = new Set<string>();
        for (const p of slice) {
          const pk = normPathKey(p);
          if (!seen.has(pk)) {
            seen.add(pk);
            dedup.push(p);
          }
        }
        setSelectedPaths(dedup);
      } else {
        setSelectedPaths([path]);
        setAnchorPath(path);
      }
    } else {
      setSelectedPaths([path]);
      setAnchorPath(path);
    }
    setManualPath(path);
    if (!childrenByPath[path]) {
      void loadDirs(path);
    }
  };

  const removeSelectedFolder = (path: string) => {
    const key = normPathKey(path);
    setSelectedPaths((prev) => {
      const next = prev.filter((p) => normPathKey(p) !== key);
      return next.length > 0 ? next : prev;
    });
  };

  const toggleExpand = (path: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = !expandedPaths[path];
    setExpandedPaths((prev) => ({ ...prev, [path]: next }));
    if (next && !childrenByPath[path]) {
      void loadDirs(path);
    }
  };

  const buildOptions = (): ImportOptions => ({
    skipDuplicates,
    presetId: presetId || null,
    keywords: keywordsText
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean),
    importMode,
    destinationDir: importMode === "add" ? null : destinationDir.trim() || null,
    organizeBy,
    customSubfolder: customSubfolder.trim() || null,
    renameMode,
    renameTemplate,
    customName,
  });

  const handleImportChecked = async () => {
    if (selectedList.length === 0) return;
    setBusy(true);
    try {
      await startPathImport(selectedList, buildOptions());
      window.setTimeout(() => {
        void refreshCatalog();
        if (selectedPaths.length > 0) void scanFolders(selectedPaths, includeSubfolders);
      }, 900);
    } finally {
      setBusy(false);
    }
  };

  const handleUploadFallback = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    try {
      await startFileUploadImport(Array.from(fileList), buildOptions());
    } finally {
      setBusy(false);
    }
  };

  const setAllChecked = (val: boolean) => {
    const next = { ...checkedPaths };
    for (const f of visibleFiles) {
      if (val && skipDuplicates && f.alreadyImported) {
        next[f.path] = false;
      } else {
        next[f.path] = val;
      }
    }
    setCheckedPaths(next);
  };

  const renderTreeNodes = (parentPath: string, depth: number): React.ReactNode => {
    const nodes = childrenByPath[parentPath];
    if (!nodes || nodes.length === 0) return null;
    return nodes.map((node) => {
      const isExp = !!expandedPaths[node.path];
      const isSel = selectedPathSet.has(normPathKey(node.path));
      const isPrimary = normPathKey(activePath) === normPathKey(node.path);
      return (
        <React.Fragment key={node.path}>
          <div
            onClick={(e) => selectFolder(node.path, e)}
            style={{
              display: "flex",
              alignItems: "center",
              gap: 4,
              padding: "4px 6px",
              paddingLeft: 8 + depth * 14,
              borderRadius: 5,
              cursor: "pointer",
              userSelect: "none",
              fontSize: 11.5,
              background: isPrimary
                ? "rgba(56, 189, 248, 0.22)"
                : isSel
                  ? "rgba(56, 189, 248, 0.13)"
                  : "transparent",
              color: isSel ? "var(--text-0)" : "var(--text-1)",
            }}
            title={node.path}
          >
            <span
              onClick={(e) => toggleExpand(node.path, e)}
              style={{ width: 14, display: "inline-flex", justifyContent: "center", flexShrink: 0 }}
            >
              {node.hasChildren ? (isExp ? <ChevronDown size={11} /> : <ChevronRight size={11} />) : null}
            </span>
            {isExp ? (
              <FolderOpen size={12} color="var(--accent)" style={{ flexShrink: 0 }} />
            ) : (
              <Folder size={12} color="var(--text-2)" style={{ flexShrink: 0 }} />
            )}
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
              {node.name}
            </span>
            {node.photoCount > 0 && (
              <span style={{ fontSize: 10, color: "var(--accent)", fontVariantNumeric: "tabular-nums" }}>
                {node.photoCount}
              </span>
            )}
          </div>
          {isExp && renderTreeNodes(node.path, depth + 1)}
        </React.Fragment>
      );
    });
  };

  const pct =
    importJob && importJob.total > 0 ? Math.round((importJob.current / importJob.total) * 100) : 0;

  return (
    <div className="modal-backdrop" onClick={() => setImportModalOpen(false)}>
      <div
        className="modal-card"
        style={{
          width: "min(1260px, 95vw)",
          height: "min(820px, 90vh)",
          padding: 0,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar: Mode Switcher (ADD | COPY | MOVE) */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "10px 14px",
            borderBottom: "1px solid var(--border)",
            background: "var(--bg-1)",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <strong style={{ fontSize: 14 }}>Import Studio</strong>
            <span style={{ fontSize: 11, color: "var(--text-2)" }}>Local Drives · SD Cards · RAW &amp; JPG</span>
          </div>

          <div style={{ display: "inline-flex", gap: 4, background: "var(--bg-0)", padding: 3, borderRadius: 7 }}>
            {(
              [
                ["add", "ADD (Zero-Copy)"],
                ["copy", "COPY"],
                ["move", "MOVE"],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                className={`btn ${importMode === m ? "btn-primary" : ""}`}
                style={{ fontSize: 11, padding: "4px 10px" }}
                onClick={() => setImportMode(m)}
              >
                {label}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPT_ATTR}
              style={{ display: "none" }}
              onChange={(e) => {
                void handleUploadFallback(e.target.files);
                e.target.value = "";
              }}
            />
            <button
              className="btn"
              style={{ fontSize: 11, padding: "4px 8px" }}
              onClick={() => fileInputRef.current?.click()}
              title="Upload files via browser picker"
            >
              <Upload size={12} /> Upload Files
            </button>
            <button
              className="btn"
              style={{ padding: "4px 6px" }}
              onClick={() => void loadRoots()}
              title="Refresh Local Drives & SD Cards"
            >
              <RefreshCw size={13} />
            </button>
            <button className="btn" style={{ padding: "4px 6px" }} onClick={() => setImportModalOpen(false)}>
              <X size={14} />
            </button>
          </div>
        </div>

        {/* 3-Column Body */}
        <div style={{ display: "flex", flex: 1, minHeight: 0, overflow: "hidden" }}>
          {/* LEFT COLUMN: Source Drives & Expandable Folder Tree */}
          <aside
            style={{
              width: 265,
              borderRight: "1px solid var(--border)",
              background: "var(--bg-1)",
              display: "flex",
              flexDirection: "column",
              overflowY: "auto",
              padding: 10,
              gap: 10,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 4 }}>
              <span style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", color: "var(--text-2)" }}>
                From (Source)
              </span>
              <span style={{ fontSize: 9.5, color: "var(--text-2)", opacity: 0.85 }} title="Hold Ctrl or Shift while clicking folders to select multiple">
                Ctrl / Shift+Click
              </span>
            </div>

            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11.5, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={includeSubfolders}
                onChange={(e) => setIncludeSubfolders(e.target.checked)}
              />
              <span>Include Subfolders</span>
            </label>

            <div>
              <div style={{ fontSize: 10, fontWeight: 700, color: "var(--text-2)", marginBottom: 4 }}>QUICK ACCESS</div>
              {quickAccess.map((q) => {
                const isExp = !!expandedPaths[q.path];
                const isSel = selectedPathSet.has(normPathKey(q.path));
                const isPrimary = normPathKey(activePath) === normPathKey(q.path);
                return (
                  <React.Fragment key={q.path}>
                    <div
                      onClick={(e) => selectFolder(q.path, e)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "4px 6px",
                        borderRadius: 5,
                        cursor: "pointer",
                        userSelect: "none",
                        fontSize: 11.5,
                        background: isPrimary
                          ? "rgba(56, 189, 248, 0.22)"
                          : isSel
                            ? "rgba(56, 189, 248, 0.13)"
                            : "transparent",
                      }}
                    >
                      <span
                        onClick={(e) => toggleExpand(q.path, e)}
                        style={{ width: 14, display: "inline-flex", justifyContent: "center" }}
                      >
                        {isExp ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                      </span>
                      <Folder size={12} color="var(--accent)" />
                      <span>{q.name}</span>
                    </div>
                    {isExp && renderTreeNodes(q.path, 1)}
                  </React.Fragment>
                );
              })}
            </div>

            <div>
              <div style={{ fontSize: 10, fontWeight: 700, color: "var(--text-2)", marginBottom: 4 }}>
                LOCAL DRIVES &amp; SD CARDS
              </div>
              {drives.map((d) => {
                const isExp = !!expandedPaths[d.path];
                const isSel = selectedPathSet.has(normPathKey(d.path));
                const isPrimary = normPathKey(activePath) === normPathKey(d.path);
                const isRemovable = d.driveType === "removable";
                return (
                  <React.Fragment key={d.path}>
                    <div
                      onClick={(e) => selectFolder(d.path, e)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "5px 6px",
                        borderRadius: 5,
                        cursor: "pointer",
                        userSelect: "none",
                        fontSize: 11.5,
                        background: isPrimary
                          ? "rgba(56, 189, 248, 0.22)"
                          : isSel
                            ? "rgba(56, 189, 248, 0.13)"
                            : "transparent",
                      }}
                    >
                      <span
                        onClick={(e) => toggleExpand(d.path, e)}
                        style={{ width: 14, display: "inline-flex", justifyContent: "center" }}
                      >
                        {isExp ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                      </span>
                      {isRemovable ? (
                        <Usb size={13} color="#fbbf24" />
                      ) : (
                        <HardDrive size={13} color="var(--text-1)" />
                      )}
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                        {d.name}
                      </span>
                      {isRemovable && (
                        <span
                          style={{
                            fontSize: 9,
                            fontWeight: 700,
                            padding: "1px 5px",
                            borderRadius: 4,
                            background: "rgba(251, 191, 36, 0.18)",
                            color: "#fbbf24",
                          }}
                        >
                          SD/USB
                        </span>
                      )}
                    </div>
                    {isExp && renderTreeNodes(d.path, 1)}
                  </React.Fragment>
                );
              })}
            </div>
          </aside>

          {/* CENTER COLUMN: Visual Thumbnail Preview Grid */}
          <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, background: "#121316" }}>
            {/* Path & Filter Bar */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "8px 10px",
                borderBottom: "1px solid var(--border)",
                background: "var(--bg-0)",
                flexWrap: "wrap",
              }}
            >
              <input
                className="input"
                style={{ flex: 1, minWidth: 200, fontSize: 11.5 }}
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && manualPath.trim()) {
                    selectFolder(manualPath.trim());
                  }
                }}
                placeholder="Type or select a local folder path..."
              />
              <button
                className={`btn ${gridFilter === "all" ? "btn-primary" : ""}`}
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => setGridFilter("all")}
              >
                All ({scannedFiles.length})
              </button>
              <button
                className={`btn ${gridFilter === "new" ? "btn-primary" : ""}`}
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => setGridFilter("new")}
              >
                New ({newCount})
              </button>
              <button
                className="btn"
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => setAllChecked(true)}
              >
                Check All
              </button>
              <button
                className="btn"
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => setAllChecked(false)}
              >
                Uncheck All
              </button>
            </div>

            {/* Phase 72: Selected Multi-Folder Chip Bar */}
            {selectedPaths.length > 1 && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 5,
                  padding: "6px 10px",
                  borderBottom: "1px solid var(--border)",
                  background: "rgba(56, 189, 248, 0.06)",
                  fontSize: 11,
                }}
              >
                <span style={{ fontWeight: 600, color: "var(--accent)", marginRight: 2 }}>
                  {selectedPaths.length} folders selected:
                </span>
                {selectedPaths.map((p) => (
                  <span
                    key={p}
                    title={p}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 4,
                      padding: "2px 6px",
                      borderRadius: 4,
                      background: "rgba(56, 189, 248, 0.16)",
                      border: "1px solid rgba(56, 189, 248, 0.32)",
                      color: "var(--text-0)",
                      fontSize: 10.5,
                    }}
                  >
                    <Folder size={10} color="var(--accent)" />
                    <span>{getFolderBaseName(p)}</span>
                    <button
                      type="button"
                      onClick={() => removeSelectedFolder(p)}
                      style={{
                        background: "none",
                        border: "none",
                        color: "var(--text-2)",
                        cursor: "pointer",
                        padding: 0,
                        display: "inline-flex",
                      }}
                      title="Remove folder from selection"
                    >
                      <X size={10} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* Thumbnail Grid */}
            <div style={{ flex: 1, overflowY: "auto", padding: 12 }}>
              {scanning ? (
                <div style={{ textAlign: "center", padding: 48, color: "var(--text-2)", fontSize: 12.5 }}>
                  {selectedPaths.length > 1
                    ? `Scanning ${selectedPaths.length} selected folders...`
                    : "Scanning local folder..."}
                </div>
              ) : visibleFiles.length === 0 ? (
                <div style={{ textAlign: "center", padding: 48, color: "var(--text-2)", fontSize: 12.5 }}>
                  No supported photos or RAW files found in this folder.
                  {!includeSubfolders && " Try enabling 'Include Subfolders' on the left."}
                </div>
              ) : (
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))",
                    gap: 10,
                  }}
                >
                  {visibleFiles.map((f) => {
                    const isChecked = !!checkedPaths[f.path];
                    return (
                      <div
                        key={f.path}
                        onClick={() =>
                          setCheckedPaths((prev) => ({ ...prev, [f.path]: !prev[f.path] }))
                        }
                        style={{
                          position: "relative",
                          borderRadius: 6,
                          overflow: "hidden",
                          border: isChecked ? "2px solid var(--accent)" : "1px solid var(--border)",
                          background: "var(--bg-1)",
                          opacity: f.alreadyImported && !isChecked ? 0.48 : 1,
                          cursor: "pointer",
                          contentVisibility: "auto",
                          containIntrinsicSize: "140px 165px",
                        }}
                      >
                        <div
                          style={{
                            height: 118,
                            background: "#0c0d10",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            position: "relative",
                          }}
                        >
                          <img
                            src={studioApi.fsThumbUrl(f.path)}
                            alt={f.fileName}
                            loading="lazy"
                            decoding="async"
                            style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }}
                          />
                          {/* Checkbox badge */}
                          <span
                            style={{
                              position: "absolute",
                              top: 6,
                              left: 6,
                              width: 18,
                              height: 18,
                              borderRadius: 4,
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              background: isChecked ? "var(--accent)" : "rgba(0,0,0,0.65)",
                              border: "1px solid rgba(255,255,255,0.4)",
                              color: "#0b1120",
                            }}
                          >
                            {isChecked && <Check size={12} strokeWidth={3} />}
                          </span>
                          {/* RAW / EXT badge */}
                          <span
                            style={{
                              position: "absolute",
                              top: 6,
                              right: 6,
                              fontSize: 9,
                              fontWeight: 700,
                              padding: "1px 5px",
                              borderRadius: 4,
                              background: f.isRaw ? "rgba(249, 115, 22, 0.88)" : "rgba(30, 41, 59, 0.85)",
                              color: "#fff",
                            }}
                          >
                            {f.ext}
                          </span>
                          {f.alreadyImported && (
                            <span
                              style={{
                                position: "absolute",
                                bottom: 5,
                                left: 6,
                                fontSize: 9,
                                fontWeight: 700,
                                padding: "1px 5px",
                                borderRadius: 4,
                                background: "rgba(16, 185, 129, 0.85)",
                                color: "#022c22",
                              }}
                            >
                              IMPORTED
                            </span>
                          )}
                        </div>
                        <div style={{ padding: "5px 6px", fontSize: 10.5 }}>
                          <div
                            style={{
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                              fontWeight: 500,
                            }}
                            title={f.fileName}
                          >
                            {f.fileName}
                          </div>
                          <div style={{ fontSize: 9.5, color: "var(--text-2)", marginTop: 1 }}>
                            {fmtBytes(f.sizeBytes)} · {f.captureDate}
                          </div>
                          {selectedPaths.length > 1 && (
                            <div
                              style={{
                                fontSize: 9,
                                color: "#7dd3fc",
                                marginTop: 1,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                              title={f.path}
                            >
                              {getParentFolderName(f.path)}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT COLUMN: Destination, Organize, Rename & Automation */}
          <aside
            style={{
              width: 300,
              borderLeft: "1px solid var(--border)",
              background: "var(--bg-1)",
              display: "flex",
              flexDirection: "column",
              overflowY: "auto",
              padding: 12,
              gap: 12,
            }}
          >
            {importMode !== "add" && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", color: "var(--text-2)" }}>
                  Destination ({importMode.toUpperCase()})
                </div>
                <label style={{ fontSize: 11, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                  Target Root Folder
                  <input
                    className="input"
                    value={destinationDir}
                    onChange={(e) => setDestinationDir(e.target.value)}
                    placeholder="D:\Studio_Photos"
                  />
                </label>
                <label style={{ fontSize: 11, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                  Organize Subfolders
                  <select
                    className="select"
                    value={organizeBy}
                    onChange={(e) =>
                      setOrganizeBy(e.target.value as "flat" | "date_ymd" | "date_flat" | "custom")
                    }
                  >
                    <option value="date_ymd">By Date (YYYY / YYYY-MM-DD)</option>
                    <option value="date_flat">By Date Flat (YYYY-MM-DD)</option>
                    <option value="flat">Into One Folder</option>
                    <option value="custom">Custom Subfolder</option>
                  </select>
                </label>
                {organizeBy === "custom" && (
                  <input
                    className="input"
                    value={customSubfolder}
                    onChange={(e) => setCustomSubfolder(e.target.value)}
                    placeholder="e.g. Wedding_ClientA"
                  />
                )}

                <label style={{ fontSize: 11, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                  File Renaming
                  <select
                    className="select"
                    value={renameMode}
                    onChange={(e) => setRenameMode(e.target.value as "original" | "custom")}
                  >
                    <option value="original">Keep Original Filename</option>
                    <option value="custom">Custom Template</option>
                  </select>
                </label>
                {renameMode === "custom" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <input
                      className="input"
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="Custom shoot name"
                    />
                    <select
                      className="select"
                      value={renameTemplate}
                      onChange={(e) => setRenameTemplate(e.target.value)}
                    >
                      <option value="{custom}_{seq}">{customName || "Shoot"}_001.ext</option>
                      <option value="{date}_{orig}">20261126_IMG_0001.ext</option>
                      <option value="{date}_{custom}_{seq}">20261126_{customName || "Shoot"}_001.ext</option>
                    </select>
                  </div>
                )}
                <hr style={{ border: "none", borderTop: "1px solid var(--border)", margin: "2px 0" }} />
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", color: "var(--text-2)" }}>
                Apply During Import
              </div>
              <label style={{ fontSize: 11, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                Develop Preset
                <select className="select" value={presetId} onChange={(e) => setPresetId(e.target.value)}>
                  <option value="">None (As Shot)</option>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.category})
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ fontSize: 11, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
                Keywords (comma-separated)
                <input
                  className="input"
                  placeholder="wedding, portrait, clientA"
                  value={keywordsText}
                  onChange={(e) => setKeywordsText(e.target.value)}
                />
              </label>

              <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 11.5, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                />
                <span>Don&apos;t Import Suspected Duplicates</span>
              </label>
            </div>

            {importJob && (
              <div
                style={{
                  padding: 8,
                  borderRadius: 6,
                  background: "var(--bg-0)",
                  border: "1px solid var(--border)",
                  fontSize: 11,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                  <span>
                    {importJob.status.toUpperCase()} ({importJob.current}/{importJob.total})
                  </span>
                  <span style={{ color: "var(--accent)" }}>+{importJob.importedCount}</span>
                </div>
                <div className="progress-bar">
                  <div className="progress-fill" style={{ width: `${pct}%` }} />
                </div>
              </div>
            )}

            <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
              <button
                className="btn btn-primary"
                style={{ width: "100%", justifyContent: "center", padding: "9px 12px", fontWeight: 600 }}
                disabled={busy || selectedList.length === 0 || (importMode !== "add" && !destinationDir.trim())}
                onClick={() => void handleImportChecked()}
              >
                {busy
                  ? "Importing..."
                  : `Import ${selectedList.length} Selected Photo${selectedList.length === 1 ? "" : "s"}`}
              </button>
              <button
                className="btn"
                style={{ width: "100%", justifyContent: "center" }}
                onClick={() => setImportModalOpen(false)}
              >
                Close
              </button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
};
