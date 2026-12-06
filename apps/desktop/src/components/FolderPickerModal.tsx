import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Folder, FolderPlus, HardDrive, X } from "lucide-react";
import { studioApi } from "../api/client";
import { isNativeDesktop, pickNativeFolder } from "../utils/nativeBridge";

interface RootEntry {
  name: string;
  path: string;
  driveType?: string;
}

interface DirEntry {
  name: string;
  path: string;
  hasChildren: boolean;
  photoCount: number;
}

interface FolderPickerModalProps {
  open: boolean;
  initialPath: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}

export const FolderPickerModal: React.FC<FolderPickerModalProps> = ({
  open,
  initialPath,
  onSelect,
  onClose,
}) => {
  const [quickAccess, setQuickAccess] = useState<RootEntry[]>([]);
  const [drives, setDrives] = useState<RootEntry[]>([]);
  const [currentPath, setCurrentPath] = useState(initialPath);
  const [dirs, setDirs] = useState<DirEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const initialPathRef = useRef(initialPath);
  initialPathRef.current = initialPath;
  const nativeDialogActiveRef = useRef(false);

  const loadFolder = useCallback(async (targetPath: string) => {
    setLoading(true);
    setErr(null);
    try {
      const res = await studioApi.listFsDirs(targetPath);
      setCurrentPath(res.path);
      setDirs(res.dirs);
    } catch {
      setDirs([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      nativeDialogActiveRef.current = false;
      return;
    }
    if (isNativeDesktop()) {
      // Strictly edge-triggered on open=true: ignore parent re-renders while Windows Explorer dialog is open
      if (nativeDialogActiveRef.current) return;
      nativeDialogActiveRef.current = true;
      void pickNativeFolder(initialPathRef.current, "Select Folder").then((picked) => {
        nativeDialogActiveRef.current = false;
        if (picked) {
          onSelectRef.current(picked);
        }
        onCloseRef.current();
      });
      return;
    }
    let cancelled = false;
    void studioApi
      .getFsRoots()
      .then((res) => {
        if (cancelled) return;
        setQuickAccess(res.quickAccess);
        setDrives(res.drives);
        const start =
          initialPathRef.current?.trim() ||
          res.quickAccess.find((q) => q.name === "Pictures")?.path ||
          res.quickAccess[0]?.path ||
          res.drives[0]?.path ||
          "C:\\";
        void loadFolder(start);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, loadFolder]);

  if (!open || isNativeDesktop()) return null;

  const goParent = () => {
    const clean = currentPath.replace(/[\\/]+$/, "");
    if (/^[A-Za-z]:$/.test(clean) || clean === "") return;
    const idx = Math.max(clean.lastIndexOf("\\"), clean.lastIndexOf("/"));
    if (idx <= 0) return;
    const parent = idx === 2 && clean[1] === ":" ? `${clean.slice(0, 2)}\\` : clean.slice(0, idx);
    void loadFolder(parent);
  };

  const handleCreateFolder = async () => {
    const clean = newFolderName.trim();
    if (!clean || !currentPath) return;
    setErr(null);
    try {
      const res = await studioApi.createFsDir(currentPath, clean);
      setNewFolderName("");
      setCreating(false);
      await loadFolder(res.path);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create folder");
    }
  };

  return (
    <div
      className="modal-backdrop"
      style={{ zIndex: 1200, background: "rgba(0,0,0,0.62)" }}
      onClick={onClose}
    >
      <div
        className="modal-card"
        style={{
          width: "min(680px, 92vw)",
          height: "min(500px, 82vh)",
          display: "flex",
          flexDirection: "column",
          gap: 10,
          padding: 14,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
            <Folder size={15} color="var(--accent)" /> Select Export Destination Folder
          </div>
          <button className="btn" onClick={onClose} style={{ padding: "3px 7px" }}>
            <X size={13} />
          </button>
        </div>

        {/* Path Navigation Bar */}
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <button className="btn" onClick={goParent} title="Up one folder" style={{ padding: "5px 8px" }}>
            <ArrowUp size={13} />
          </button>
          <input
            className="input"
            value={currentPath}
            onChange={(e) => setCurrentPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void loadFolder(currentPath);
            }}
            style={{ flex: 1, fontSize: 11.5 }}
            placeholder="C:\Users\...\Exports"
          />
          <button
            className="btn"
            onClick={() => setCreating((v) => !v)}
            title="Create a new subfolder here"
          >
            <FolderPlus size={13} /> New Folder
          </button>
        </div>

        {creating && (
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input
              className="input"
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleCreateFolder();
                if (e.key === "Escape") setCreating(false);
              }}
              placeholder="New folder name (e.g. Client_Delivery_2026)"
              style={{ flex: 1, fontSize: 11.5 }}
            />
            <button className="btn btn-primary" onClick={() => void handleCreateFolder()}>
              Create
            </button>
            <button className="btn" onClick={() => setCreating(false)}>
              Cancel
            </button>
          </div>
        )}

        {err && <div style={{ fontSize: 11, color: "var(--reject)" }}>{err}</div>}

        {/* 2-Column Browser */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "185px 1fr",
            gap: 10,
            flex: 1,
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              borderRight: "1px solid var(--border)",
              paddingRight: 8,
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 4,
            }}
          >
            <div style={{ fontSize: 10, fontWeight: 700, color: "var(--text-2)", letterSpacing: "0.06em" }}>
              QUICK ACCESS
            </div>
            {quickAccess.map((q) => (
              <button
                key={q.path}
                className="btn"
                style={{
                  justifyContent: "flex-start",
                  fontSize: 11.5,
                  padding: "5px 8px",
                  background: currentPath === q.path ? "rgba(56,189,248,0.16)" : undefined,
                }}
                onClick={() => void loadFolder(q.path)}
              >
                <Folder size={12} /> {q.name}
              </button>
            ))}
            <div
              style={{
                fontSize: 10,
                fontWeight: 700,
                color: "var(--text-2)",
                letterSpacing: "0.06em",
                marginTop: 8,
              }}
            >
              DRIVES
            </div>
            {drives.map((d) => (
              <button
                key={d.path}
                className="btn"
                style={{
                  justifyContent: "flex-start",
                  fontSize: 11.5,
                  padding: "5px 8px",
                  background: currentPath === d.path ? "rgba(56,189,248,0.16)" : undefined,
                }}
                onClick={() => void loadFolder(d.path)}
              >
                <HardDrive size={12} /> {d.name}
              </button>
            ))}
          </div>

          <div
            style={{
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 3,
              background: "var(--bg-0)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              padding: 6,
            }}
          >
            {loading ? (
              <div style={{ fontSize: 11.5, color: "var(--text-2)", padding: 12 }}>Loading folders...</div>
            ) : dirs.length === 0 ? (
              <div style={{ fontSize: 11.5, color: "var(--text-2)", padding: 12 }}>
                No subfolders here — click &ldquo;Select This Folder&rdquo; or create a new folder.
              </div>
            ) : (
              dirs.map((d) => (
                <button
                  key={d.path}
                  className="btn"
                  style={{
                    justifyContent: "space-between",
                    fontSize: 12,
                    padding: "6px 9px",
                    background: "transparent",
                    border: "1px solid transparent",
                  }}
                  onClick={() => void loadFolder(d.path)}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                    <Folder size={13} color="var(--accent)" />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {d.name}
                    </span>
                  </span>
                  {d.photoCount > 0 && (
                    <span style={{ fontSize: 10, color: "var(--text-2)" }}>{d.photoCount} photos</span>
                  )}
                </button>
              ))
            )}
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!currentPath.trim()}
            onClick={() => {
              onSelect(currentPath.trim());
              onClose();
            }}
          >
            Select This Folder
          </button>
        </div>
      </div>
    </div>
  );
};
