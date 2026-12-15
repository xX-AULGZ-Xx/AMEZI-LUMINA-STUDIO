import React, { useMemo, useState } from "react";
import {
  Camera,
  ChevronDown,
  ChevronRight,
  Flag,
  Folder,
  FolderOpen,
  HardDrive,
  Images,
  Layers,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Usb,
  X,
} from "lucide-react";
import type { FolderEntry } from "../stores/studioStore";
import type { CollectionItem } from "../types/studio";

export interface LocalDriveItem {
  name: string;
  label: string;
  path: string;
  driveType: string;
}

interface FolderTreeNode {
  key: string;
  name: string;
  fullPath: string;
  folder?: FolderEntry;
  children: FolderTreeNode[];
  totalCount: number;
}

interface DriveGroup {
  driveKey: string;
  displayName: string;
  drivePath: string;
  isRemovable: boolean;
  totalCount: number;
  children: FolderTreeNode[];
}

function normalizeWinPath(p: string): string {
  return p.replace(/\//g, "\\").replace(/\\+$/, "");
}

function extractDriveKey(normPath: string): { driveKey: string; parts: string[] } {
  const m = /^([A-Za-z]:)(?:\\(.*))?$/.exec(normPath);
  if (m) {
    const driveKey = m[1].toUpperCase();
    const rest = m[2] ? m[2].split("\\").filter(Boolean) : [];
    return { driveKey, parts: rest };
  }
  const parts = normPath.split("\\").filter(Boolean);
  return { driveKey: "OTHER", parts };
}

function compressTreeNode(node: FolderTreeNode): FolderTreeNode {
  const compressedChildren = node.children.map(compressTreeNode);
  // Collapse redundant single-child intermediate folders that have no direct photos
  if (!node.folder && compressedChildren.length === 1) {
    return compressedChildren[0];
  }
  compressedChildren.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
  );
  const childSum = compressedChildren.reduce((acc, c) => acc + c.totalCount, 0);
  return {
    ...node,
    children: compressedChildren,
    totalCount: (node.folder?.count ?? 0) + childSum,
  };
}

function buildDriveFolderTree(
  folders: FolderEntry[],
  localDrives: LocalDriveItem[],
  query: string
): DriveGroup[] {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? folders.filter(
        (f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)
      )
    : folders;

  const driveLookup = new Map<string, LocalDriveItem>();
  for (const d of localDrives) {
    const norm = normalizeWinPath(d.path);
    const { driveKey } = extractDriveKey(norm);
    driveLookup.set(driveKey, d);
  }

  const rootMap = new Map<string, Map<string, FolderTreeNode>>();
  const driveDirectRoots = new Map<string, FolderTreeNode[]>();

  for (const f of filtered) {
    const norm = normalizeWinPath(f.path);
    const { driveKey, parts } = extractDriveKey(norm);
    if (!rootMap.has(driveKey)) {
      rootMap.set(driveKey, new Map());
      driveDirectRoots.set(driveKey, []);
    }
    const nodesByPath = rootMap.get(driveKey)!;
    const topNodes = driveDirectRoots.get(driveKey)!;

    if (parts.length === 0) {
      // Folder is the drive root itself
      const existing = nodesByPath.get(driveKey);
      if (existing) {
        existing.folder = f;
        existing.totalCount += f.count;
      } else {
        const rootNode: FolderTreeNode = {
          key: norm,
          name: f.name || driveKey,
          fullPath: f.path,
          folder: f,
          children: [],
          totalCount: f.count,
        };
        nodesByPath.set(driveKey, rootNode);
        topNodes.push(rootNode);
      }
      continue;
    }

    let parent: FolderTreeNode | null = null;
    let curPath = driveKey === "OTHER" ? "" : driveKey;
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      curPath = curPath ? `${curPath}\\${seg}` : seg;
      const isLast = i === parts.length - 1;
      let node = nodesByPath.get(curPath.toLowerCase());
      if (!node) {
        node = {
          key: curPath,
          name: isLast ? f.name || seg : seg,
          fullPath: isLast ? f.path : curPath,
          folder: isLast ? f : undefined,
          children: [],
          totalCount: isLast ? f.count : 0,
        };
        nodesByPath.set(curPath.toLowerCase(), node);
        if (parent) {
          parent.children.push(node);
        } else {
          topNodes.push(node);
        }
      } else if (isLast) {
        node.folder = f;
        node.fullPath = f.path;
        node.name = f.name || seg;
      }
      parent = node;
    }
  }

  const groups: DriveGroup[] = [];
  for (const [driveKey, rawTop] of driveDirectRoots.entries()) {
    const compressedTop = rawTop
      .map(compressTreeNode)
      .sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" })
      );
    const totalCount = compressedTop.reduce((acc, n) => acc + n.totalCount, 0);
    const matchedDrive = driveLookup.get(driveKey);
    const displayName = matchedDrive
      ? matchedDrive.name
      : driveKey === "OTHER"
        ? "Catalog Folders"
        : `Drive (${driveKey})`;
    groups.push({
      driveKey,
      displayName,
      drivePath: matchedDrive?.path ?? `${driveKey}\\`,
      isRemovable: matchedDrive?.driveType === "removable",
      totalCount,
      children: compressedTop,
    });
  }

  groups.sort((a, b) => a.driveKey.localeCompare(b.driveKey));
  return groups;
}

export interface LibraryLeftSidebarProps {
  width: number;
  totalCatalogCount: number;
  currentItemsCount: number;
  pickedCount: number;
  editedCount: number;
  rejectedCount: number;
  folders: FolderEntry[];
  localDrives: LocalDriveItem[];
  collections: CollectionItem[];
  activeCollectionId: string | null;
  activeFolder: string | null;
  filterFlag: string;
  filterEdited: "all" | "edited" | "unedited";
  selectedIds: string[];
  refreshingThumbs: boolean;
  syncingFolder: string | null;
  onSelectAllPhotos: () => void;
  onSelectPicked: () => void;
  onSelectEdited: () => void;
  onSelectRejected: () => void;
  onRefreshCameraThumbs: () => void;
  onDeleteRejected: () => void;
  onSelectFolder: (folderPath: string | null) => void;
  onSyncFolder: (folder: FolderEntry) => void;
  onOpenImportAt: (drivePath?: string) => void;
  onSelectCollection: (collectionId: string) => void;
  onAddSelectedToCollection: (collectionId: string) => void;
  onRemoveSelectedFromCollection: (collectionId: string) => void;
  onDeleteCollection: (collectionId: string) => void;
  onCreateCollection: (name: string, isSmart: boolean) => void;
}

export const LibraryLeftSidebar: React.FC<LibraryLeftSidebarProps> = ({
  width,
  totalCatalogCount,
  currentItemsCount,
  pickedCount,
  editedCount,
  rejectedCount,
  folders,
  localDrives,
  collections,
  activeCollectionId,
  activeFolder,
  filterFlag,
  filterEdited,
  selectedIds,
  refreshingThumbs,
  syncingFolder,
  onSelectAllPhotos,
  onSelectPicked,
  onSelectEdited,
  onSelectRejected,
  onRefreshCameraThumbs,
  onDeleteRejected,
  onSelectFolder,
  onSyncFolder,
  onOpenImportAt,
  onSelectCollection,
  onAddSelectedToCollection,
  onRemoveSelectedFromCollection,
  onDeleteCollection,
  onCreateCollection,
}) => {
  const [catalogOpen, setCatalogOpen] = useState(true);
  const [foldersOpen, setFoldersOpen] = useState(true);
  const [collectionsOpen, setCollectionsOpen] = useState(true);
  const hasRemovable = localDrives.some((d) => d.driveType === "removable");
  const [drivesOpen, setDrivesOpen] = useState(false);

  const [folderQuery, setFolderQuery] = useState("");
  const [collapsedDrives, setCollapsedDrives] = useState<Record<string, boolean>>({});
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});

  const [showNewColForm, setShowNewColForm] = useState(false);
  const [newColName, setNewColName] = useState("");
  const [newColSmart, setNewColSmart] = useState(false);

  const driveGroups = useMemo(
    () => buildDriveFolderTree(folders, localDrives, folderQuery),
    [folders, localDrives, folderQuery]
  );

  const activeCollectionObj = useMemo(
    () => collections.find((c) => c.id === activeCollectionId) ?? null,
    [collections, activeCollectionId]
  );

  const isAllPhotosActive =
    activeCollectionId === null &&
    activeFolder === null &&
    filterFlag === "" &&
    filterEdited === "all";
  const isPickedActive =
    activeCollectionId === null && activeFolder === null && filterFlag === "pick";
  const isEditedActive =
    activeCollectionId === null && activeFolder === null && filterEdited === "edited";
  const isRejectedActive =
    activeCollectionId === null && activeFolder === null && filterFlag === "reject";

  const toggleDrive = (key: string) =>
    setCollapsedDrives((prev) => ({ ...prev, [key]: !prev[key] }));

  const toggleNode = (key: string) =>
    setCollapsedNodes((prev) => ({ ...prev, [key]: !prev[key] }));

  const handleCreateColSubmit = () => {
    const trimmed = newColName.trim();
    if (!trimmed) return;
    onCreateCollection(trimmed, newColSmart);
    setNewColName("");
    setShowNewColForm(false);
  };

  const renderTreeNode = (node: FolderTreeNode, depth: number): React.ReactNode => {
    const hasChildren = node.children.length > 0;
    const isExpanded = folderQuery.trim().length > 0 || !collapsedNodes[node.key];
    const isActive = Boolean(node.folder && activeFolder === node.folder.path);
    const isSyncing = Boolean(node.folder && syncingFolder === node.folder.path);
    const indentPx = 12 + depth * 14;

    return (
      <React.Fragment key={node.key}>
        <div
          className={`lr-row ${isActive ? "active" : ""} ${isSyncing ? "busy" : ""}`}
          style={{ paddingLeft: indentPx }}
          title={node.fullPath}
          onClick={() => {
            if (node.folder) {
              onSelectFolder(isActive ? null : node.folder.path);
            } else if (hasChildren) {
              toggleNode(node.key);
            }
          }}
        >
          <span className="lr-row-left">
            {hasChildren ? (
              <button
                type="button"
                className="lr-tree-toggle"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleNode(node.key);
                }}
                aria-label={isExpanded ? "Collapse folder" : "Expand folder"}
              >
                {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              </button>
            ) : (
              <span style={{ width: 10, flexShrink: 0 }} />
            )}
            {isActive || (hasChildren && isExpanded) ? (
              <FolderOpen
                size={13}
                color={isActive ? "#60a5fa" : "#94a3b8"}
                style={{ flexShrink: 0 }}
              />
            ) : (
              <Folder
                size={13}
                color={node.folder ? "#94a3b8" : "#64748b"}
                style={{ flexShrink: 0 }}
              />
            )}
            <span className="lr-row-label">{node.name}</span>
          </span>

          <span className="lr-row-right">
            {node.folder && (
              <span className="lr-row-actions">
                <button
                  type="button"
                  className="lr-icon-btn"
                  disabled={isSyncing}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (node.folder) onSyncFolder(node.folder);
                  }}
                  title={`Synchronize Folder "${node.name}" — detect & import new photos on disk`}
                >
                  <RefreshCw size={10} className={isSyncing ? "lr-spin" : undefined} />
                </button>
              </span>
            )}
            <span className="lr-count">{node.totalCount}</span>
          </span>
        </div>
        {hasChildren &&
          isExpanded &&
          node.children.map((child) => renderTreeNode(child, depth + 1))}
      </React.Fragment>
    );
  };

  const effectiveDrivesOpen = drivesOpen || hasRemovable;

  return (
    <aside className="sidebar-left lr-sidebar" style={{ width }}>
      {/* ===== 1. CATALOG ===== */}
      <section className="lr-panel">
        <div
          className="lr-panel-header"
          onClick={() => setCatalogOpen((v) => !v)}
        >
          <span className="lr-panel-title-wrap">
            {catalogOpen ? (
              <ChevronDown size={12} className="lr-panel-chevron" />
            ) : (
              <ChevronRight size={12} className="lr-panel-chevron" />
            )}
            <span>Catalog</span>
          </span>
          <span
            className="lr-panel-header-actions"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="lr-icon-btn"
              disabled={refreshingThumbs || totalCatalogCount === 0}
              onClick={onRefreshCameraThumbs}
              title={
                refreshingThumbs
                  ? "Refreshing Camera Thumbs..."
                  : "Refresh Camera Thumbs — update RAW thumbnails to match camera LCD colors"
              }
            >
              <Camera size={12} className={refreshingThumbs ? "lr-spin" : undefined} />
            </button>
          </span>
        </div>

        {catalogOpen && (
          <div className="lr-panel-body">
            <div
              className={`lr-row ${isAllPhotosActive ? "active" : ""}`}
              onClick={onSelectAllPhotos}
              title="Show all photographs in catalog"
            >
              <span className="lr-row-left">
                <Images size={13} color={isAllPhotosActive ? "#60a5fa" : "#94a3b8"} style={{ flexShrink: 0 }} />
                <span className="lr-row-label">All Photographs</span>
              </span>
              <span className="lr-count">{totalCatalogCount || currentItemsCount}</span>
            </div>

            <div
              className={`lr-row ${isPickedActive ? "active" : ""}`}
              onClick={onSelectPicked}
              title="Filter Picked (Flagged) photos (P)"
            >
              <span className="lr-row-left">
                <Flag size={12} color={isPickedActive ? "#4ade80" : "#86efac"} style={{ flexShrink: 0 }} />
                <span className="lr-row-label">Picked Photos</span>
              </span>
              <span className="lr-count">{pickedCount}</span>
            </div>

            <div
              className={`lr-row ${isEditedActive ? "active" : ""}`}
              onClick={onSelectEdited}
              title="Filter Edited photos"
            >
              <span className="lr-row-left">
                <SlidersHorizontal size={12} color={isEditedActive ? "#fbbf24" : "#94a3b8"} style={{ flexShrink: 0 }} />
                <span className="lr-row-label">Edited Photos</span>
              </span>
              <span className="lr-count">{editedCount}</span>
            </div>

            <div
              className={`lr-row ${isRejectedActive ? "active" : ""}`}
              onClick={onSelectRejected}
              title="Filter Rejected photos (X)"
            >
              <span className="lr-row-left">
                <Trash2
                  size={12}
                  color={rejectedCount > 0 ? "#f87171" : "#64748b"}
                  style={{ flexShrink: 0 }}
                />
                <span className="lr-row-label">Rejected Photos</span>
              </span>
              <span className="lr-row-right">
                {rejectedCount > 0 && (
                  <button
                    type="button"
                    className="lr-pill-danger"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteRejected();
                    }}
                    title="Delete all rejected photos from catalog"
                  >
                    Delete
                  </button>
                )}
                <span className="lr-count">{rejectedCount}</span>
              </span>
            </div>
          </div>
        )}
      </section>

      {/* ===== 2. FOLDERS (Drive-Grouped Tree) ===== */}
      <section className="lr-panel">
        <div
          className="lr-panel-header"
          onClick={() => setFoldersOpen((v) => !v)}
        >
          <span className="lr-panel-title-wrap">
            {foldersOpen ? (
              <ChevronDown size={12} className="lr-panel-chevron" />
            ) : (
              <ChevronRight size={12} className="lr-panel-chevron" />
            )}
            <span>Folders</span>
            {folders.length > 0 && (
              <span style={{ fontSize: 10, color: "var(--text-2)", fontWeight: 500 }}>
                ({folders.length})
              </span>
            )}
          </span>
          <span
            className="lr-panel-header-actions"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="lr-icon-btn"
              onClick={() => onOpenImportAt()}
              title="Add / Import Folder..."
            >
              <Plus size={13} />
            </button>
          </span>
        </div>

        {foldersOpen && (
          <div className="lr-panel-body">
            {folders.length > 5 && (
              <div className="lr-filter-wrap">
                <Search size={11} color="var(--text-2)" style={{ flexShrink: 0 }} />
                <input
                  className="lr-filter-input"
                  placeholder="Filter Folders..."
                  value={folderQuery}
                  onChange={(e) => setFolderQuery(e.target.value)}
                />
                {folderQuery && (
                  <button
                    type="button"
                    className="lr-icon-btn"
                    style={{ width: 16, height: 16 }}
                    onClick={() => setFolderQuery("")}
                    title="Clear folder filter"
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            )}

            {folders.length === 0 ? (
              <div style={{ fontSize: 11, color: "var(--text-2)", padding: "4px 12px" }}>
                No folders imported yet.
              </div>
            ) : driveGroups.length === 0 ? (
              <div style={{ fontSize: 11, color: "var(--text-2)", padding: "4px 12px" }}>
                No folders match "{folderQuery}"
              </div>
            ) : (
              driveGroups.map((grp) => {
                const isDriveOpen =
                  folderQuery.trim().length > 0 || !collapsedDrives[grp.driveKey];
                return (
                  <div key={grp.driveKey}>
                    <div
                      className="lr-drive-row"
                      onClick={() => toggleDrive(grp.driveKey)}
                      title={`${grp.displayName} (${grp.totalCount} photos)`}
                    >
                      <span className="lr-row-left">
                        {isDriveOpen ? (
                          <ChevronDown size={11} color="var(--text-2)" style={{ flexShrink: 0 }} />
                        ) : (
                          <ChevronRight size={11} color="var(--text-2)" style={{ flexShrink: 0 }} />
                        )}
                        <span className="lr-drive-dot" />
                        {grp.isRemovable ? (
                          <Usb size={12} color="#fbbf24" style={{ flexShrink: 0 }} />
                        ) : (
                          <HardDrive size={12} color="var(--text-2)" style={{ flexShrink: 0 }} />
                        )}
                        <span className="lr-row-label">{grp.displayName}</span>
                      </span>
                      <span className="lr-count">{grp.totalCount}</span>
                    </div>
                    {isDriveOpen && grp.children.map((n) => renderTreeNode(n, 0))}
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>

      {/* ===== 3. COLLECTIONS ===== */}
      <section className="lr-panel">
        <div
          className="lr-panel-header"
          onClick={() => setCollectionsOpen((v) => !v)}
        >
          <span className="lr-panel-title-wrap">
            {collectionsOpen ? (
              <ChevronDown size={12} className="lr-panel-chevron" />
            ) : (
              <ChevronRight size={12} className="lr-panel-chevron" />
            )}
            <span>Collections</span>
            {collections.length > 0 && (
              <span style={{ fontSize: 10, color: "var(--text-2)", fontWeight: 500 }}>
                ({collections.length})
              </span>
            )}
          </span>
          <span
            className="lr-panel-header-actions"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="lr-icon-btn"
              onClick={() => {
                setCollectionsOpen(true);
                setShowNewColForm((v) => !v);
              }}
              title="Create Collection or Smart Collection"
            >
              <Plus size={13} />
            </button>
          </span>
        </div>

        {collectionsOpen && (
          <div className="lr-panel-body">
            {collections.length === 0 && !showNewColForm && (
              <div
                style={{
                  fontSize: 11,
                  color: "var(--text-2)",
                  padding: "4px 12px",
                  cursor: "pointer",
                }}
                onClick={() => setShowNewColForm(true)}
              >
                Click + to create a collection...
              </div>
            )}

            {collections.map((c) => {
              const isColActive = activeCollectionId === c.id;
              return (
                <div
                  key={c.id}
                  className={`lr-row ${isColActive ? "active" : ""}`}
                  onClick={() => onSelectCollection(c.id)}
                  title={c.isSmart ? `Smart Collection: ${c.name}` : c.name}
                >
                  <span className="lr-row-left">
                    {c.isSmart ? (
                      <Sparkles size={12} color="#a78bfa" style={{ flexShrink: 0 }} />
                    ) : (
                      <Layers size={12} color={isColActive ? "#60a5fa" : "#94a3b8"} style={{ flexShrink: 0 }} />
                    )}
                    <span className="lr-row-label">{c.name}</span>
                  </span>
                  <span className="lr-row-right">
                    <span className="lr-row-actions">
                      {!c.isSmart && selectedIds.length > 0 && (
                        <button
                          type="button"
                          className="lr-icon-btn"
                          style={{ color: "var(--accent)" }}
                          onClick={(e) => {
                            e.stopPropagation();
                            onAddSelectedToCollection(c.id);
                          }}
                          title={`Add ${selectedIds.length} selected photo(s) to "${c.name}"`}
                        >
                          <Plus size={11} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="lr-icon-btn"
                        style={{ color: "#f87171" }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteCollection(c.id);
                        }}
                        title={`Delete collection "${c.name}"`}
                      >
                        <X size={11} />
                      </button>
                    </span>
                    <span
                      style={{
                        fontSize: 9,
                        color: c.isSmart ? "#a78bfa" : "var(--text-2)",
                        fontWeight: 600,
                      }}
                    >
                      {c.isSmart ? "SMART" : "SET"}
                    </span>
                  </span>
                </div>
              );
            })}

            {activeCollectionObj && !activeCollectionObj.isSmart && selectedIds.length > 0 && (
              <div style={{ padding: "4px 10px 0" }}>
                <button
                  type="button"
                  className="btn"
                  style={{ width: "100%", justifyContent: "center", fontSize: 10 }}
                  onClick={() => onRemoveSelectedFromCollection(activeCollectionObj.id)}
                >
                  Remove Selected ({selectedIds.length}) from "{activeCollectionObj.name}"
                </button>
              </div>
            )}

            {showNewColForm && (
              <div style={{ display: "flex", gap: 4, padding: "5px 8px 2px" }}>
                <input
                  className="input"
                  autoFocus
                  style={{ height: 24, fontSize: 11, padding: "2px 6px" }}
                  placeholder={newColSmart ? "New 4★ Smart Set..." : "New Collection..."}
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleCreateColSubmit();
                    if (e.key === "Escape") setShowNewColForm(false);
                  }}
                />
                <button
                  type="button"
                  className={`btn ${newColSmart ? "btn-primary" : ""}`}
                  style={{ padding: "2px 6px", fontSize: 10, height: 24 }}
                  onClick={() => setNewColSmart((v) => !v)}
                  title="Toggle Manual Collection vs 4★ Smart Collection"
                >
                  {newColSmart ? "4★" : "Set"}
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: "2px 6px", height: 24 }}
                  onClick={handleCreateColSubmit}
                  title="Create Collection"
                >
                  <Plus size={12} />
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ===== 4. DEVICES & DRIVES (Quick Import) ===== */}
      {localDrives.length > 0 && (
        <section className="lr-panel">
          <div
            className="lr-panel-header"
            onClick={() => setDrivesOpen((v) => !v)}
          >
            <span className="lr-panel-title-wrap">
              {effectiveDrivesOpen ? (
                <ChevronDown size={12} className="lr-panel-chevron" />
              ) : (
                <ChevronRight size={12} className="lr-panel-chevron" />
              )}
              <span>Devices &amp; Drives</span>
            </span>
            {hasRemovable && (
              <span style={{ fontSize: 9, color: "#fbbf24", fontWeight: 700 }}>
                SD READY
              </span>
            )}
          </div>

          {effectiveDrivesOpen && (
            <div className="lr-panel-body">
              {localDrives.map((d) => (
                <div
                  key={d.path}
                  className="lr-row"
                  onClick={() => onOpenImportAt(d.path)}
                  title={`Open Import Studio at ${d.path}`}
                >
                  <span className="lr-row-left">
                    {d.driveType === "removable" ? (
                      <Usb size={12} color="#fbbf24" style={{ flexShrink: 0 }} />
                    ) : (
                      <HardDrive size={12} color="var(--text-2)" style={{ flexShrink: 0 }} />
                    )}
                    <span className="lr-row-label">{d.name}</span>
                  </span>
                  {d.driveType === "removable" && (
                    <span style={{ fontSize: 9, color: "#fbbf24", fontWeight: 700 }}>
                      SD
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </aside>
  );
};
