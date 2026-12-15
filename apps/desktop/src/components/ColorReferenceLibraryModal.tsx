import React, { useMemo, useRef, useState } from "react";
import {
  Camera,
  Check,
  Columns2,
  Palette,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  studioApi,
  type ColorReferenceCategory,
  type ColorReferenceItem,
} from "../api/client";

export const REF_CATEGORIES: { id: ColorReferenceCategory; label: string }[] = [
  { id: "portrait", label: "Portrait" },
  { id: "film", label: "Film" },
  { id: "wedding", label: "Wedding" },
  { id: "night", label: "Night" },
  { id: "cosplay", label: "Cosplay" },
  { id: "custom", label: "Custom" },
];

export interface ColorReferenceLibraryModalProps {
  open: boolean;
  references: ColorReferenceItem[];
  activeReferencePath: string | null;
  canSaveCurrent: boolean;
  savingCurrent: boolean;
  onClose: () => void;
  onApplyReference: (ref: ColorReferenceItem) => void;
  onCompareReference: (ref: ColorReferenceItem) => void;
  onUploadFiles: (files: File[], category: ColorReferenceCategory) => Promise<void>;
  onSaveCurrentPhoto: (category: ColorReferenceCategory) => Promise<void>;
  onUpdateReference: (
    filename: string,
    patch: { name?: string; category?: ColorReferenceCategory; favorite?: boolean }
  ) => Promise<void>;
  onDeleteReference: (filename: string) => Promise<void>;
}

export const ColorReferenceLibraryModal: React.FC<ColorReferenceLibraryModalProps> = ({
  open,
  references,
  activeReferencePath,
  canSaveCurrent,
  savingCurrent,
  onClose,
  onApplyReference,
  onCompareReference,
  onUploadFiles,
  onSaveCurrentPhoto,
  onUpdateReference,
  onDeleteReference,
}) => {
  const [filterCat, setFilterCat] = useState<"all" | "favorites" | ColorReferenceCategory>("all");
  const [search, setSearch] = useState("");
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [editingFile, setEditingFile] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const uploadCategory: ColorReferenceCategory =
    filterCat === "all" || filterCat === "favorites" ? "custom" : filterCat;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return references.filter((r) => {
      if (filterCat === "favorites" && !r.favorite) return false;
      if (filterCat !== "all" && filterCat !== "favorites" && r.category !== filterCat) {
        return false;
      }
      if (q && !r.name.toLowerCase().includes(q) && !r.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [references, filterCat, search]);

  if (!open) return null;

  const handleFiles = async (fileList: FileList | File[]) => {
    const imgs = Array.from(fileList).filter((f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp|bmp)$/i.test(f.name));
    if (imgs.length === 0) return;
    setUploading(true);
    try {
      await onUploadFiles(imgs, uploadCategory);
    } finally {
      setUploading(false);
    }
  };

  const commitRename = async (filename: string) => {
    const trimmed = editingName.trim();
    setEditingFile(null);
    if (!trimmed) return;
    await onUpdateReference(filename, { name: trimmed });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        style={{
          width: 840,
          maxWidth: "94vw",
          maxHeight: "84vh",
          display: "flex",
          flexDirection: "column",
          position: "relative",
          overflow: "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          if (!dragging) setDragging(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          setDragging(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files?.length) {
            void handleFiles(e.dataTransfer.files);
          }
        }}
      >
        {dragging && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              zIndex: 30,
              background: "rgba(15, 18, 26, 0.88)",
              border: "2px dashed #c084fc",
              borderRadius: 10,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              pointerEvents: "none",
            }}
          >
            <Upload size={34} color="#c084fc" />
            <div style={{ fontSize: 15, fontWeight: 700, color: "#f3e8ff" }}>
              Drop Reference Photos to Add ({uploadCategory})
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-2)" }}>
              Supports multiple JPEG, PNG, WebP images · Auto 5-color palette extraction
            </div>
          </div>
        )}

        {/* Header */}
        <div
          className="modal-header"
          style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <Palette size={16} color="#c084fc" />
            <span>Color Reference Library</span>
            <span className="ai-active-pill">{references.length}</span>
          </span>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                if (e.target.files?.length) {
                  void handleFiles(e.target.files);
                  e.target.value = "";
                }
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={uploading}
              style={{ fontSize: 11, padding: "4px 10px" }}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={12} /> {uploading ? "Uploading..." : "Upload Photos"}
            </button>
            {canSaveCurrent && (
              <button
                type="button"
                className="btn"
                disabled={savingCurrent}
                style={{ fontSize: 11, padding: "4px 10px" }}
                onClick={() => void onSaveCurrentPhoto(uploadCategory)}
                title="Save the currently edited photo into this Reference Library"
              >
                <Camera size={12} /> {savingCurrent ? "Saving..." : "Save Current Photo"}
              </button>
            )}
            <button
              type="button"
              className="btn"
              style={{ padding: 4 }}
              onClick={onClose}
              title="Close"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Category Pills & Search */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            padding: "8px 14px",
            borderBottom: "1px solid var(--border)",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
            {[
              { id: "all" as const, label: "All" },
              { id: "favorites" as const, label: "★ Favorites" },
              ...REF_CATEGORIES,
            ].map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`ai-mini-pill${filterCat === cat.id ? " on" : ""}`}
                style={{ height: 24, padding: "0 9px", fontSize: 10.5 }}
                onClick={() => setFilterCat(cat.id)}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="lr-filter-wrap" style={{ margin: 0, width: 190 }}>
            <Search size={11} color="var(--text-2)" />
            <input
              className="lr-filter-input"
              placeholder="Search references..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                className="lr-icon-btn"
                style={{ width: 16, height: 16 }}
                onClick={() => setSearch("")}
              >
                <X size={10} />
              </button>
            )}
          </div>
        </div>

        {/* Visual Card Grid */}
        <div style={{ flex: 1, overflowY: "auto", padding: 14 }}>
          {filtered.length === 0 ? (
            <div
              style={{
                padding: "46px 20px",
                textAlign: "center",
                color: "var(--text-2)",
                fontSize: 12,
                border: "1px dashed var(--border)",
                borderRadius: 8,
              }}
            >
              <Palette size={26} color="#64748b" style={{ marginBottom: 8 }} />
              <div style={{ color: "var(--text-1)", fontWeight: 600, marginBottom: 4 }}>
                {references.length === 0
                  ? "No reference photos yet"
                  : "No references match this filter"}
              </div>
              <div>
                Drag &amp; drop images here, click <strong>Upload Photos</strong>, or{" "}
                <strong>Save Current Photo</strong> to build your Color Transfer library.
              </div>
            </div>
          ) : (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(176px, 1fr))",
                gap: 10,
              }}
            >
              {filtered.map((item) => {
                const isActive =
                  Boolean(activeReferencePath) &&
                  activeReferencePath?.toLowerCase() === item.path.toLowerCase();
                const isEditing = editingFile === item.filename;
                return (
                  <div
                    key={item.filename}
                    style={{
                      borderRadius: 7,
                      overflow: "hidden",
                      background: "var(--bg-2)",
                      border: isActive
                        ? "2px solid #c084fc"
                        : "1px solid var(--border)",
                      display: "flex",
                      flexDirection: "column",
                      transition: "border-color 0.12s ease",
                    }}
                  >
                    {/* Thumbnail (click = Apply Color Transfer) */}
                    <div
                      style={{
                        position: "relative",
                        aspectRatio: "4 / 3",
                        background: "#0b0d12",
                        cursor: "pointer",
                        overflow: "hidden",
                      }}
                      onClick={() => onApplyReference(item)}
                      title={`Click to apply "${item.name}" to Color Transfer`}
                    >
                      <img
                        src={studioApi.colorReferenceImageUrl(item.filename)}
                        alt={item.name}
                        loading="lazy"
                        style={{
                          width: "100%",
                          height: "100%",
                          objectFit: "cover",
                          display: "block",
                        }}
                      />

                      {isActive && (
                        <span
                          style={{
                            position: "absolute",
                            top: 5,
                            left: 5,
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 3,
                            padding: "2px 6px",
                            borderRadius: 4,
                            background: "rgba(147, 51, 234, 0.9)",
                            color: "#fff",
                            fontSize: 9.5,
                            fontWeight: 700,
                          }}
                        >
                          <Check size={10} /> Active
                        </span>
                      )}

                      {/* Top-right floating actions */}
                      <div
                        style={{
                          position: "absolute",
                          top: 5,
                          right: 5,
                          display: "inline-flex",
                          gap: 3,
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          title={item.favorite ? "Remove Favorite" : "Star Favorite"}
                          onClick={() =>
                            void onUpdateReference(item.filename, { favorite: !item.favorite })
                          }
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 4,
                            border: "none",
                            background: "rgba(0, 0, 0, 0.68)",
                            color: item.favorite ? "#fbbf24" : "#cbd5e1",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <Star size={11} fill={item.favorite ? "#fbbf24" : "none"} />
                        </button>
                        <button
                          type="button"
                          title="Open in Side-by-Side Ref Compare View"
                          onClick={() => onCompareReference(item)}
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 4,
                            border: "none",
                            background: "rgba(0, 0, 0, 0.68)",
                            color: "#93c5fd",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <Columns2 size={11} />
                        </button>
                        <button
                          type="button"
                          title={`Delete "${item.name}"`}
                          onClick={() => void onDeleteReference(item.filename)}
                          style={{
                            width: 22,
                            height: 22,
                            borderRadius: 4,
                            border: "none",
                            background: "rgba(0, 0, 0, 0.68)",
                            color: "#fca5a5",
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            cursor: "pointer",
                          }}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>

                    {/* 5-Color Dominant Palette Strip */}
                    <div style={{ display: "flex", height: 8, width: "100%" }} title="Dominant 5-Color Palette">
                      {(item.palette.length > 0 ? item.palette : ["#334155", "#64748b", "#94a3b8"]).map(
                        (hex, idx) => (
                          <span
                            key={`${hex}-${idx}`}
                            style={{ flex: 1, background: hex }}
                            title={hex}
                          />
                        )
                      )}
                    </div>

                    {/* Footer: Inline Rename + Category */}
                    <div
                      style={{
                        padding: "6px 7px",
                        display: "flex",
                        flexDirection: "column",
                        gap: 4,
                      }}
                    >
                      {isEditing ? (
                        <input
                          className="input"
                          autoFocus
                          style={{ height: 21, fontSize: 10.5, padding: "1px 5px" }}
                          value={editingName}
                          onChange={(e) => setEditingName(e.target.value)}
                          onBlur={() => void commitRename(item.filename)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void commitRename(item.filename);
                            if (e.key === "Escape") setEditingFile(null);
                          }}
                        />
                      ) : (
                        <div
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            color: "var(--text-0)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            cursor: "text",
                          }}
                          title="Click to rename"
                          onClick={() => {
                            setEditingFile(item.filename);
                            setEditingName(item.name);
                          }}
                        >
                          {item.name}
                        </div>
                      )}

                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 4,
                        }}
                      >
                        <select
                          className="select"
                          style={{
                            height: 20,
                            fontSize: 9.5,
                            padding: "0 4px",
                            width: "auto",
                            flex: 1,
                          }}
                          value={item.category}
                          onChange={(e) =>
                            void onUpdateReference(item.filename, {
                              category: e.target.value as ColorReferenceCategory,
                            })
                          }
                        >
                          {REF_CATEGORIES.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="ai-mini-pill on"
                          style={{ height: 20, padding: "0 7px", fontSize: 9.5 }}
                          onClick={() => onApplyReference(item)}
                        >
                          Apply
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
