import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AddPhotoAlternateRoundedIcon from "@mui/icons-material/AddPhotoAlternateRounded";
import AutoAwesomeRoundedIcon from "@mui/icons-material/AutoAwesomeRounded";
import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import CheckBoxRoundedIcon from "@mui/icons-material/CheckBoxRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import CloudUploadRoundedIcon from "@mui/icons-material/CloudUploadRounded";
import ContentPasteRoundedIcon from "@mui/icons-material/ContentPasteRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import DnsRoundedIcon from "@mui/icons-material/DnsRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import FilterFramesRoundedIcon from "@mui/icons-material/FilterFramesRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import StarRoundedIcon from "@mui/icons-material/StarRounded";
import {
  AppBar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  IconButton,
  InputAdornment,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Toolbar,
  Typography,
} from "@mui/material";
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
        src={photo.editedThumbUrl || photo.thumbUrl || photo.previewUrl}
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
            <CheckRoundedIcon sx={{ fontSize: 10 }} />
          </span>
        )}
      </div>
      <div style={{ position: "absolute", top: 4, right: 4, display: "flex", gap: 4 }}>
        {(photo.rating ?? 0) > 0 && (
          <span className="badge" style={{ background: "rgba(0,0,0,0.78)", color: "#f59e0b" }}>
            <StarRoundedIcon sx={{ fontSize: 10, color: "#f59e0b" }} /> {photo.rating}
          </span>
        )}
        {photo.immichStatus === "uploading" && (
          <span className="badge accent">
            <CircularProgress size={9} color="inherit" />
          </span>
        )}
        {photo.immichStatus === "uploaded" && (
          <span className="badge ok">
            <CheckCircleRoundedIcon sx={{ fontSize: 11 }} />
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
    openSocialStudio,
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
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <AppBar position="static">
        <Toolbar variant="dense" sx={{ justifyContent: "space-between", gap: 1 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
            <AutoAwesomeRoundedIcon sx={{ fontSize: 19, color: "primary.main", flexShrink: 0 }} />
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="h6" noWrap sx={{ lineHeight: 1.2 }}>
                AMEZI Lumina
              </Typography>
              <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block", fontSize: 10 }}>
                {photos.length} photos · {pcHybrid.connected ? "PC Hybrid ON" : "Offline 16-bit"}
              </Typography>
            </Box>
          </Stack>

          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexShrink: 0 }}>
            {photos.length > 0 && (
              <Button
                variant={selectMode ? "contained" : "outlined"}
                startIcon={<CheckBoxRoundedIcon sx={{ fontSize: 15 }} />}
                onClick={() => {
                  setSelectMode((v) => !v);
                  setSelectedIds([]);
                }}
                sx={{ px: 1.1, fontSize: 11.5 }}
              >
                {selectMode ? "Done" : "Select"}
              </Button>
            )}
            <Button
              variant="contained"
              startIcon={<AddPhotoAlternateRoundedIcon sx={{ fontSize: 16 }} />}
              onClick={() => fileRef.current?.click()}
              sx={{ px: 1.25, fontSize: 11.5 }}
            >
              Import
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*,.arw,.cr3,.cr2,.nef,.dng,.raf,.orf,.rw2"
              multiple
              style={{ display: "none" }}
              onChange={(e) => void handleFiles(e.target.files)}
            />
          </Stack>
        </Toolbar>
      </AppBar>

      {/* Filter Strip */}
      {photos.length > 0 && (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            px: 1.5,
            py: 0.75,
            bgcolor: "background.default",
            borderBottom: "1px solid",
            borderColor: "divider",
            gap: 0.75,
            flexWrap: "wrap",
          }}
        >
          <Stack direction="row" spacing={0.6} alignItems="center">
            {(
              [
                ["all", `All (${photos.length})`],
                ["picked", `Picked (${pickedCount})`],
                ["pending_immich", "Pending"],
              ] as const
            ).map(([id, label]) => (
              <Chip
                key={id}
                label={label}
                clickable
                color={filter === id ? "primary" : "default"}
                variant={filter === id ? "filled" : "outlined"}
                onClick={() => setFilter(id)}
                sx={{ height: 26, fontSize: 11 }}
              />
            ))}
          </Stack>

          <Stack direction="row" spacing={0.6} alignItems="center">
            <Chip
              label={display.libraryFit === "contain" ? "Fit" : "Fill"}
              clickable
              variant="outlined"
              onClick={() =>
                updateDisplay({ libraryFit: display.libraryFit === "contain" ? "cover" : "contain" })
              }
              sx={{ height: 26, fontSize: 11 }}
            />
            {pcHybrid.serverUrl && pickedCount > 0 && (
              <Chip
                icon={<DnsRoundedIcon sx={{ fontSize: 13 }} />}
                label="→ PC"
                clickable
                variant="outlined"
                onClick={() => void sendPickedToPc()}
                sx={{ height: 26, fontSize: 11 }}
              />
            )}
            {immich.serverUrl && pickedCount > 0 && (
              <Chip
                icon={<CloudUploadRoundedIcon sx={{ fontSize: 13 }} />}
                label="Send Picked"
                clickable
                variant="outlined"
                onClick={() => void uploadPickedToImmich()}
                sx={{ height: 26, fontSize: 11 }}
              />
            )}
          </Stack>
        </Box>
      )}

      {/* Search, Format & Sort Strip */}
      {photos.length > 0 && (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            px: 1.5,
            py: 0.65,
            bgcolor: "background.paper",
            borderBottom: "1px solid",
            borderColor: "divider",
            gap: 0.75,
          }}
        >
          <TextField
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search filename..."
            sx={{
              flex: 1,
              minWidth: 0,
              "& .MuiOutlinedInput-input": { py: 0.55, fontSize: 12 },
            }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start" sx={{ mr: 0.5 }}>
                  <SearchRoundedIcon sx={{ fontSize: 15, color: "text.disabled" }} />
                </InputAdornment>
              ),
              endAdornment: searchQuery ? (
                <InputAdornment position="end">
                  <IconButton size="small" onClick={() => setSearchQuery("")} edge="end">
                    <CloseRoundedIcon sx={{ fontSize: 14 }} />
                  </IconButton>
                </InputAdornment>
              ) : undefined,
            }}
          />

          <ToggleButtonGroup
            exclusive
            value={formatFilter}
            onChange={(_, val) => {
              if (val) setFormatFilter(val);
            }}
            sx={{ flexShrink: 0 }}
          >
            <ToggleButton value="all" sx={{ px: 0.8, py: 0.35, fontSize: 10.5 }}>
              All
            </ToggleButton>
            <ToggleButton value="raw" sx={{ px: 0.8, py: 0.35, fontSize: 10.5 }}>
              RAW
            </ToggleButton>
            <ToggleButton value="jpg" sx={{ px: 0.8, py: 0.35, fontSize: 10.5 }}>
              JPG
            </ToggleButton>
          </ToggleButtonGroup>

          <Select
            value={minRating}
            onChange={(e) => setMinRating(Number(e.target.value))}
            sx={{
              flexShrink: 0,
              fontSize: 11,
              "& .MuiSelect-select": { py: 0.5, pl: 1, pr: "24px !important" },
            }}
          >
            <MenuItem value={0}>★ All</MenuItem>
            <MenuItem value={1}>1★+</MenuItem>
            <MenuItem value={3}>3★+</MenuItem>
            <MenuItem value={4}>4★+</MenuItem>
            <MenuItem value={5}>5★</MenuItem>
          </Select>

          <Select
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
            sx={{
              flexShrink: 0,
              fontSize: 11,
              "& .MuiSelect-select": { py: 0.5, pl: 1, pr: "24px !important" },
            }}
          >
            <MenuItem value="newest">Newest</MenuItem>
            <MenuItem value="oldest">Oldest</MenuItem>
            <MenuItem value="name">Name A–Z</MenuItem>
          </Select>
        </Box>
      )}

      <div
        ref={scrollRef}
        className="scroll-body"
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        {visiblePhotos.length === 0 ? (
          <Card sx={{ mt: 3 }}>
            <CardContent sx={{ textAlign: "center", py: 4, px: 2.5 }}>
              <AddPhotoAlternateRoundedIcon sx={{ fontSize: 44, color: "primary.main", mb: 1 }} />
              <Typography variant="h6" sx={{ mb: 0.75 }}>
                {photos.length === 0 ? "Import Photos or Start Tethering" : "No Photos Match Filter"}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2, lineHeight: 1.5 }}>
                Edit with the exact same 16-bit WebGL2 Bradford WB &amp; Capture One 4-Zone HDR engine as AMEZI Desktop,
                with persistent local storage and auto-retry Immich upload.
              </Typography>
              <Stack direction="row" spacing={1} justifyContent="center">
                <Button
                  variant="contained"
                  startIcon={<AddPhotoAlternateRoundedIcon fontSize="small" />}
                  onClick={() => fileRef.current?.click()}
                >
                  Pick from Gallery
                </Button>
                <Button variant="outlined" onClick={() => setActiveTab("tether")}>
                  Open Tether Studio
                </Button>
              </Stack>
            </CardContent>
          </Card>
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
        <Paper
          square
          elevation={6}
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-around",
            px: 1,
            py: 0.9,
            bgcolor: "#272a30",
            borderTop: "1px solid",
            borderColor: "primary.main",
            gap: 0.6,
          }}
        >
          <Button
            variant="outlined"
            startIcon={<CheckRoundedIcon sx={{ fontSize: 14 }} />}
            onClick={() => {
              for (const id of selectedIds) setPhotoFlag(id, "pick");
              setSelectMode(false);
              setSelectedIds([]);
            }}
            sx={{ px: 1, fontSize: 11.5 }}
          >
            Pick ({selectedIds.length})
          </Button>
          <Button
            variant="outlined"
            startIcon={<ContentPasteRoundedIcon sx={{ fontSize: 14 }} />}
            disabled={!copiedRecipe}
            onClick={() => {
              pasteRecipeToPhotos(selectedIds);
              setSelectMode(false);
              setSelectedIds([]);
            }}
            sx={{ px: 1, fontSize: 11.5 }}
          >
            Paste
          </Button>
          <Button
            variant="contained"
            startIcon={<DownloadRoundedIcon sx={{ fontSize: 14 }} />}
            onClick={() => setBatchExportOpen(true)}
            sx={{ px: 1, fontSize: 11.5 }}
          >
            Export
          </Button>
          <Button
            variant="outlined"
            startIcon={<FilterFramesRoundedIcon sx={{ fontSize: 14 }} />}
            onClick={() => {
              const chosen = photos.filter((p) => selectedIds.includes(p.id));
              openSocialStudio(chosen, chosen.length >= 2 ? "collage" : "frames");
              setSelectMode(false);
              setSelectedIds([]);
            }}
            sx={{ px: 1, fontSize: 11.5 }}
          >
            Frame
          </Button>
          {pcHybrid.serverUrl && (
            <Button
              variant="outlined"
              startIcon={<DnsRoundedIcon sx={{ fontSize: 14 }} />}
              onClick={() => void handleBatchSendPc()}
              sx={{ px: 1, fontSize: 11.5 }}
            >
              PC
            </Button>
          )}
          <Button
            variant="outlined"
            startIcon={<CloudUploadRoundedIcon sx={{ fontSize: 14 }} />}
            onClick={() => void handleBatchUpload()}
            sx={{ px: 1, fontSize: 11.5 }}
          >
            Immich
          </Button>
          <IconButton
            color="error"
            onClick={() => {
              deletePhotos(selectedIds);
              setSelectMode(false);
              setSelectedIds([]);
            }}
          >
            <DeleteOutlineRoundedIcon fontSize="small" />
          </IconButton>
        </Paper>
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
    </Box>
  );
};
