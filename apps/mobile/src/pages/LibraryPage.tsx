import React, { useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  CheckSquare,
  Clipboard,
  CloudUpload,
  Download,
  ImagePlus,
  Loader2,
  Server,
  Sparkles,
  Trash2,
} from "lucide-react";
import { ExportModal } from "../components/ExportModal";
import { useMobileStore } from "../stores/mobileStore";

type LibFilter = "all" | "picked" | "pending_immich";

export const LibraryPage: React.FC = () => {
  const fileRef = useRef<HTMLInputElement | null>(null);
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
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchExportOpen, setBatchExportOpen] = useState(false);

  const visiblePhotos = useMemo(() => {
    if (filter === "picked") return photos.filter((p) => p.pickFlag === "pick");
    if (filter === "pending_immich") return photos.filter((p) => p.immichStatus !== "uploaded");
    return photos;
  }, [photos, filter]);

  const pickedCount = useMemo(() => photos.filter((p) => p.pickFlag === "pick").length, [photos]);

  const handleFiles = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    await addPhotosFromFiles(Array.from(list), "gallery");
    if (fileRef.current) fileRef.current.value = "";
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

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

      <div className="scroll-body">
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
          <div
            className="photo-grid"
            style={
              {
                "--grid-cols": String(display.libraryColumns),
                "--grid-cols-landscape": String(Math.min(6, display.libraryColumns + 2)),
              } as React.CSSProperties
            }
          >
            {visiblePhotos.map((photo) => {
              const isSelected = selectMode ? selectedIds.includes(photo.id) : photo.id === activePhotoId;
              const rawBadgeLabel =
                photo.rawSource === "pc_demosaic"
                  ? "RAW·PC"
                  : photo.rawSource === "image_decoder"
                  ? "RAW·DEC"
                  : "RAW";
              return (
                <div
                  key={photo.id}
                  className={`photo-tile ${isSelected ? "selected" : ""}`}
                  style={{ opacity: photo.pickFlag === "reject" ? 0.45 : 1 }}
                  onClick={() => {
                    if (selectMode) {
                      toggleSelect(photo.id);
                    } else {
                      setActivePhotoId(photo.id);
                      setActiveTab("develop");
                    }
                  }}
                >
                  <img
                    src={photo.thumbUrl || photo.previewUrl}
                    alt={photo.fileName}
                    loading="lazy"
                    decoding="async"
                    style={{
                      objectFit: display.libraryFit,
                      background: display.libraryFit === "contain" ? "#0b0f17" : undefined,
                    }}
                  />
                  <div style={{ position: "absolute", top: 4, left: 4, display: "flex", gap: 3 }}>
                    {photo.isRaw && (
                      <span className="badge accent" style={{ background: "rgba(0,0,0,0.75)" }}>
                        {display.showRawSourceBadge ? rawBadgeLabel : "RAW"}
                      </span>
                    )}
                    {photo.pickFlag === "pick" && (
                      <span className="badge ok" style={{ background: "rgba(0,0,0,0.75)" }}>
                        <Check size={9} />
                      </span>
                    )}
                  </div>
                  <div style={{ position: "absolute", top: 4, right: 4, display: "flex", gap: 4 }}>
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
            })}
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
