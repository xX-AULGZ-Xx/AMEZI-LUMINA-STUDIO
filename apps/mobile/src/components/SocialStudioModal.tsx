import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppBar,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  IconButton,
  LinearProgress,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Toolbar,
  Typography,
} from "@mui/material";
import ArrowBackRoundedIcon from "@mui/icons-material/ArrowBackRounded";
import AutoAwesomeRoundedIcon from "@mui/icons-material/AutoAwesomeRounded";
import BookmarkAddRoundedIcon from "@mui/icons-material/BookmarkAddRounded";
import ChevronLeftRoundedIcon from "@mui/icons-material/ChevronLeftRounded";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import FilterFramesRoundedIcon from "@mui/icons-material/FilterFramesRounded";
import GridViewRoundedIcon from "@mui/icons-material/GridViewRounded";
import RestartAltRoundedIcon from "@mui/icons-material/RestartAltRounded";
import ShareRoundedIcon from "@mui/icons-material/ShareRounded";
import UploadFileRoundedIcon from "@mui/icons-material/UploadFileRounded";
import { StudioSlider } from "./StudioSlider";
import { loadHtmlImage, renderRecipeToJpegBlob, saveExportedBlob } from "../services/exportService";
import {
  BUILTIN_SOCIAL_PRESETS,
  COLLAGE_TEMPLATES,
  DEFAULT_COLLAGE_CONFIG,
  DEFAULT_FRAME_CONFIG,
  FRAME_STYLES,
  deleteUserSocialPreset,
  exportCanvasToJpegBlob,
  loadUserSocialPresets,
  parseMobilePhotoExif,
  renderCollageCanvas,
  renderFramedCanvas,
  saveUserSocialPreset,
  type CollageAspectRatio,
  type CollageBgMode,
  type CollageFramingMode,
  type CollageSlotOffset,
  type SlotRect,
  type SocialCollageConfig,
  type SocialFrameConfig,
  type SocialPreset,
} from "../services/socialStudioEngine";
import { useMobileStore } from "../stores/mobileStore";
import type { MobilePhoto } from "../types/mobile";

interface SocialStudioModalProps {
  open: boolean;
  photos: MobilePhoto[];
  initialMode: "frames" | "collage";
  onClose: () => void;
}

const SWATCH_COLORS = ["#ffffff", "#f5f5f4", "#111317", "#1e2024", "#0f172a", "#1c1917", "#fef3c7", "#dbeafe"];
const ASPECT_OPTIONS: CollageAspectRatio[] = ["4:5", "9:16", "1:1", "4:6", "6:4"];

type FrameSubTab = "style" | "exif" | "design" | "presets";
type CollageSubTab = "layout" | "slot" | "style";

export const SocialStudioModal: React.FC<SocialStudioModalProps> = ({
  open,
  photos,
  initialMode,
  onClose,
}) => {
  const { exportSettings, showToast } = useMobileStore();
  const [mode, setMode] = useState<"frames" | "collage">(initialMode);
  const [exportMaxEdge, setExportMaxEdge] = useState<2048 | 4096>(2048);
  const [frameTab, setFrameTab] = useState<FrameSubTab>("style");
  const [collageTab, setCollageTab] = useState<CollageSubTab>("layout");

  const [frameCfg, setFrameCfg] = useState<SocialFrameConfig>(DEFAULT_FRAME_CONFIG);
  const [collageCfg, setCollageCfg] = useState<SocialCollageConfig>(DEFAULT_COLLAGE_CONFIG);

  const [orderedPhotos, setOrderedPhotos] = useState<MobilePhoto[]>(photos);
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [activeSlotIdx, setActiveSlotIdx] = useState(0);

  // Pre-rendered edited HTMLImageElements (1280px) for 60fps interactive framing/collage
  const [renderedImgs, setRenderedImgs] = useState<HTMLImageElement[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [logoImg, setLogoImg] = useState<HTMLImageElement | null>(null);
  const [slots, setSlots] = useState<SlotRect[]>([]);
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({ w: 1, h: 1 });

  const [userPresets, setUserPresets] = useState<SocialPreset[]>(() => loadUserSocialPresets());
  const [newPresetName, setNewPresetName] = useState("");
  const [busyExport, setBusyExport] = useState(false);
  const [exportProgress, setExportProgress] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  // Touch drag / pinch gesture state for interactive collage slot pan & zoom
  const touchStateRef = useRef<{
    active: boolean;
    slotIdx: number;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    startPinchDist: number;
    startZoom: number;
    lastTapAt: number;
  }>({
    active: false,
    slotIdx: 0,
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
    startPinchDist: 0,
    startZoom: 1,
    lastTapAt: 0,
  });

  // Sync incoming photos & mode when modal opens
  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setOrderedPhotos(photos);
    setActivePhotoIdx(0);
    setActiveSlotIdx(0);
    // Auto-select matching collage template by photo count
    if (photos.length >= 2) {
      const autoTpl =
        photos.length === 2
          ? "two_up_v"
          : photos.length === 3
            ? "editorial_trio"
            : photos.length === 4
              ? "strip_4"
              : photos.length <= 6
                ? "grid_2x3"
                : "grid_3x3";
      setCollageCfg((c) => ({ ...c, template: autoTpl, slotOffsets: {} }));
    }
  }, [open, photos, initialMode]);

  // Decode & pre-render edited photos at 1280px once on open for 60fps Canvas2D preview
  useEffect(() => {
    if (!open || orderedPhotos.length === 0) {
      setRenderedImgs([]);
      return;
    }
    let cancelled = false;
    const blobUrls: string[] = [];
    setPreparing(true);
    void (async () => {
      try {
        const imgs: HTMLImageElement[] = [];
        const slice = orderedPhotos.slice(0, 9);
        for (const p of slice) {
          if (cancelled) break;
          try {
            const blob = await renderRecipeToJpegBlob(p.previewUrl, p.recipe, 0.9, 1280);
            const url = URL.createObjectURL(blob);
            blobUrls.push(url);
            const img = await loadHtmlImage(url);
            imgs.push(img);
          } catch {
            const fallback = await loadHtmlImage(p.previewUrl);
            imgs.push(fallback);
          }
        }
        if (!cancelled) setRenderedImgs(imgs);
      } finally {
        if (!cancelled) setPreparing(false);
      }
    })();
    return () => {
      cancelled = true;
      for (const u of blobUrls) URL.revokeObjectURL(u);
    };
  }, [open, orderedPhotos]);

  // Load optional PNG Studio Logo
  useEffect(() => {
    if (!frameCfg.logoDataUrl) {
      setLogoImg(null);
      return;
    }
    let cancelled = false;
    void loadHtmlImage(frameCfg.logoDataUrl)
      .then((img) => {
        if (!cancelled) setLogoImg(img);
      })
      .catch(() => {
        if (!cancelled) setLogoImg(null);
      });
    return () => {
      cancelled = true;
    };
  }, [frameCfg.logoDataUrl]);

  const activePhoto = orderedPhotos[activePhotoIdx] ?? orderedPhotos[0] ?? null;
  const activeExif = useMemo(() => parseMobilePhotoExif(activePhoto), [activePhoto]);
  const primaryExif = useMemo(() => parseMobilePhotoExif(orderedPhotos[0]), [orderedPhotos]);

  // Live 60fps Canvas2D preview render
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!open || !canvas || renderedImgs.length === 0) return;

    if (mode === "frames") {
      const img = renderedImgs[activePhotoIdx] ?? renderedImgs[0];
      if (!img) return;
      renderFramedCanvas(img, frameCfg, activeExif, 1100, canvas, logoImg);
      setCanvasDims({ w: canvas.width, h: canvas.height });
      setSlots([]);
    } else {
      const { slots: nextSlots } = renderCollageCanvas(
        renderedImgs,
        collageCfg,
        primaryExif,
        1100,
        canvas
      );
      setCanvasDims({ w: canvas.width, h: canvas.height });
      setSlots(nextSlots);
    }
  }, [open, mode, renderedImgs, activePhotoIdx, frameCfg, collageCfg, activeExif, primaryExif, logoImg]);

  const updateSlotOffset = useCallback((idx: number, patch: Partial<CollageSlotOffset>) => {
    setCollageCfg((prev) => {
      const cur = prev.slotOffsets[idx] ?? { panX: 0, panY: 0, zoom: 1.0 };
      const next: CollageSlotOffset = {
        panX: Math.max(-100, Math.min(100, Math.round(patch.panX ?? cur.panX))),
        panY: Math.max(-100, Math.min(100, Math.round(patch.panY ?? cur.panY))),
        zoom: Math.max(1.0, Math.min(2.5, Number((patch.zoom ?? cur.zoom).toFixed(2)))),
      };
      return { ...prev, slotOffsets: { ...prev.slotOffsets, [idx]: next } };
    });
  }, []);

  const hitTestSlot = (clientX: number, clientY: number): number => {
    const canvas = canvasRef.current;
    if (!canvas || slots.length === 0) return activeSlotIdx;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return activeSlotIdx;
    const cx = ((clientX - rect.left) / rect.width) * canvasDims.w;
    const cy = ((clientY - rect.top) / rect.height) * canvasDims.h;
    // Iterate in reverse so inset_overlap top cards hit first
    for (let i = slots.length - 1; i >= 0; i--) {
      const s = slots[i];
      if (cx >= s.x && cx <= s.x + s.w && cy >= s.y && cy <= s.y + s.h) {
        return s.index;
      }
    }
    return activeSlotIdx;
  };

  const handleCanvasTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (mode !== "collage" || slots.length === 0) return;
    if (e.touches.length === 1) {
      const t = e.touches[0];
      const hit = hitTestSlot(t.clientX, t.clientY);
      setActiveSlotIdx(hit);
      const now = Date.now();
      if (hit === touchStateRef.current.slotIdx && now - touchStateRef.current.lastTapAt < 280) {
        // Double-tap resets slot pan/zoom
        updateSlotOffset(hit, { panX: 0, panY: 0, zoom: 1.0 });
        touchStateRef.current.lastTapAt = 0;
        return;
      }
      const cur = collageCfg.slotOffsets[hit] ?? { panX: 0, panY: 0, zoom: 1.0 };
      touchStateRef.current = {
        active: true,
        slotIdx: hit,
        startX: t.clientX,
        startY: t.clientY,
        startPanX: cur.panX,
        startPanY: cur.panY,
        startPinchDist: 0,
        startZoom: cur.zoom,
        lastTapAt: now,
      };
    } else if (e.touches.length === 2) {
      const a = e.touches[0];
      const b = e.touches[1];
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const cur = collageCfg.slotOffsets[activeSlotIdx] ?? { panX: 0, panY: 0, zoom: 1.0 };
      touchStateRef.current.active = true;
      touchStateRef.current.slotIdx = activeSlotIdx;
      touchStateRef.current.startPinchDist = Math.max(10, dist);
      touchStateRef.current.startZoom = cur.zoom;
    }
  };

  const handleCanvasTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (mode !== "collage" || !touchStateRef.current.active) return;
    const st = touchStateRef.current;
    if (e.touches.length === 2 && st.startPinchDist > 0) {
      const a = e.touches[0];
      const b = e.touches[1];
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const ratio = dist / st.startPinchDist;
      updateSlotOffset(st.slotIdx, { zoom: st.startZoom * ratio });
    } else if (e.touches.length === 1) {
      const t = e.touches[0];
      const dx = t.clientX - st.startX;
      const dy = t.clientY - st.startY;
      updateSlotOffset(st.slotIdx, {
        panX: st.startPanX + dx * 0.65,
        panY: st.startPanY + dy * 0.65,
      });
    }
  };

  const handleCanvasTouchEnd = () => {
    touchStateRef.current.active = false;
    touchStateRef.current.startPinchDist = 0;
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode !== "collage" || e.pointerType === "touch") return;
    const hit = hitTestSlot(e.clientX, e.clientY);
    setActiveSlotIdx(hit);
    const cur = collageCfg.slotOffsets[hit] ?? { panX: 0, panY: 0, zoom: 1.0 };
    touchStateRef.current = {
      active: true,
      slotIdx: hit,
      startX: e.clientX,
      startY: e.clientY,
      startPanX: cur.panX,
      startPanY: cur.panY,
      startPinchDist: 0,
      startZoom: cur.zoom,
      lastTapAt: Date.now(),
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode !== "collage" || e.pointerType === "touch" || !touchStateRef.current.active) return;
    const st = touchStateRef.current;
    updateSlotOffset(st.slotIdx, {
      panX: st.startPanX + (e.clientX - st.startX) * 0.65,
      panY: st.startPanY + (e.clientY - st.startY) * 0.65,
    });
  };

  const handleCanvasPointerUp = () => {
    touchStateRef.current.active = false;
  };

  const swapPhotoOrder = (dir: -1 | 1) => {
    const idx = activeSlotIdx % Math.max(1, orderedPhotos.length);
    const target = idx + dir;
    if (target < 0 || target >= orderedPhotos.length) return;
    setOrderedPhotos((prev) => {
      const next = [...prev];
      const tmp = next[idx];
      next[idx] = next[target];
      next[target] = tmp;
      return next;
    });
    setActiveSlotIdx(target);
  };

  const renderFinalBlob = async (photoList: MobilePhoto[]): Promise<Array<{ blob: Blob; fileName: string }>> => {
    const out: Array<{ blob: Blob; fileName: string }> = [];
    if (mode === "frames") {
      for (let i = 0; i < photoList.length; i++) {
        const p = photoList[i];
        setExportProgress(`Rendering Frame ${i + 1}/${photoList.length}...`);
        const editedBlob = await renderRecipeToJpegBlob(p.previewUrl, p.recipe, 0.95, exportMaxEdge);
        const url = URL.createObjectURL(editedBlob);
        try {
          const img = await loadHtmlImage(url);
          const canvas = renderFramedCanvas(img, frameCfg, parseMobilePhotoExif(p), exportMaxEdge, undefined, logoImg);
          const jpg = await exportCanvasToJpegBlob(canvas, 0.94);
          const stem = p.fileName.replace(/\.[^.]+$/, "");
          out.push({ blob: jpg, fileName: `${stem}_frame_${frameCfg.style}.jpg` });
        } finally {
          URL.revokeObjectURL(url);
        }
      }
    } else {
      setExportProgress("Rendering High-Res Collage...");
      const hiImgs: HTMLImageElement[] = [];
      const urls: string[] = [];
      try {
        for (const p of photoList.slice(0, 9)) {
          const editedBlob = await renderRecipeToJpegBlob(
            p.previewUrl,
            p.recipe,
            0.94,
            Math.min(exportMaxEdge, 2400)
          );
          const u = URL.createObjectURL(editedBlob);
          urls.push(u);
          hiImgs.push(await loadHtmlImage(u));
        }
        const { canvas } = renderCollageCanvas(hiImgs, collageCfg, primaryExif, exportMaxEdge);
        const jpg = await exportCanvasToJpegBlob(canvas, 0.94);
        out.push({ blob: jpg, fileName: `AMEZI_Collage_${collageCfg.template}_${Date.now()}.jpg` });
      } finally {
        for (const u of urls) URL.revokeObjectURL(u);
      }
    }
    return out;
  };

  const handleSave = async () => {
    if (busyExport || orderedPhotos.length === 0) return;
    setBusyExport(true);
    try {
      const results = await renderFinalBlob(orderedPhotos);
      for (let i = 0; i < results.length; i++) {
        setExportProgress(`Saving ${i + 1}/${results.length} to Gallery...`);
        await saveExportedBlob(results[i].blob, results[i].fileName, {
          ...exportSettings,
          format: "jpeg",
        });
      }
      showToast(
        results.length > 1
          ? `Saved ${results.length} framed photos to Gallery`
          : `Saved to Gallery (${exportMaxEdge}px)`,
        "success"
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Save failed", "error");
    } finally {
      setBusyExport(false);
      setExportProgress(null);
    }
  };

  const handleShare = async () => {
    if (busyExport || orderedPhotos.length === 0) return;
    setBusyExport(true);
    try {
      const targetList = mode === "frames" && activePhoto ? [activePhoto] : orderedPhotos;
      const results = await renderFinalBlob(targetList);
      const first = results[0];
      if (!first) return;
      const file = new File([first.blob], first.fileName, { type: "image/jpeg" });
      const nav = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };
      if (typeof nav.share === "function" && (!nav.canShare || nav.canShare({ files: [file] }))) {
        await nav.share({
          files: [file],
          title: "AMEZI Lumina Studio",
        });
      } else {
        await saveExportedBlob(first.blob, first.fileName, { ...exportSettings, format: "jpeg" });
        showToast("Share unavailable on this device — saved to Gallery instead", "info");
      }
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") {
        showToast(err instanceof Error ? err.message : "Share failed", "error");
      }
    } finally {
      setBusyExport(false);
      setExportProgress(null);
    }
  };

  const applyPreset = (preset: SocialPreset) => {
    setMode(preset.mode);
    if (preset.mode === "frames" && preset.frameConfig) {
      setFrameCfg((c) => ({ ...c, ...preset.frameConfig }));
    } else if (preset.mode === "collage" && preset.collageConfig) {
      setCollageCfg((c) => ({ ...c, ...preset.collageConfig }));
    }
    showToast(`Applied "${preset.name}"`, "info");
  };

  const handleSavePreset = () => {
    const name = newPresetName.trim();
    if (!name) return;
    const preset: SocialPreset = {
      id: `user_${Date.now().toString(36)}`,
      name,
      mode,
      frameConfig: mode === "frames" ? { ...frameCfg } : undefined,
      collageConfig: mode === "collage" ? { ...collageCfg, slotOffsets: {} } : undefined,
    };
    setUserPresets(saveUserSocialPreset(preset));
    setNewPresetName("");
    showToast(`Saved preset "${name}"`, "success");
  };

  const handleLogoPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setFrameCfg((c) => ({ ...c, logoDataUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(f);
    e.target.value = "";
  };

  const activeOffset = collageCfg.slotOffsets[activeSlotIdx] ?? { panX: 0, panY: 0, zoom: 1.0 };

  return (
    <Dialog
      fullScreen
      open={open}
      onClose={busyExport ? undefined : onClose}
      PaperProps={{
        sx: {
          bgcolor: "#111317",
          color: "#f0f2f5",
          display: "flex",
          flexDirection: "column",
        },
      }}
    >
      {/* Top Studio Bar */}
      <AppBar
        position="static"
        elevation={0}
        sx={{
          bgcolor: "#16171a",
          borderBottom: "1px solid #2a2d35",
          pt: "env(safe-area-inset-top)",
        }}
      >
        <Toolbar variant="dense" sx={{ gap: 1, minHeight: 50, px: 1 }}>
          <IconButton edge="start" color="inherit" onClick={onClose} disabled={busyExport} size="small">
            <ArrowBackRoundedIcon />
          </IconButton>

          <ToggleButtonGroup
            size="small"
            exclusive
            value={mode}
            onChange={(_, v) => {
              if (v) setMode(v);
            }}
            sx={{
              bgcolor: "#0e1014",
              borderRadius: 2,
              p: 0.25,
              "& .MuiToggleButton-root": {
                border: "none",
                borderRadius: 1.5,
                px: 1.25,
                py: 0.35,
                fontSize: 11.5,
                fontWeight: 700,
                textTransform: "none",
                color: "#94a3b8",
                "&.Mui-selected": {
                  bgcolor: "#252932",
                  color: "#f8fafc",
                },
              },
            }}
          >
            <ToggleButton value="frames">
              <FilterFramesRoundedIcon sx={{ fontSize: 14, mr: 0.5 }} />
              Frames
            </ToggleButton>
            <ToggleButton value="collage">
              <GridViewRoundedIcon sx={{ fontSize: 14, mr: 0.5 }} />
              Collage
            </ToggleButton>
          </ToggleButtonGroup>

          <Box sx={{ flex: 1 }} />

          <Chip
            size="small"
            label={`${exportMaxEdge}px`}
            onClick={() => setExportMaxEdge((v) => (v === 2048 ? 4096 : 2048))}
            sx={{
              height: 24,
              fontSize: 10.5,
              fontWeight: 700,
              bgcolor: "#22252d",
              color: "#38bdf8",
              border: "1px solid rgba(56,189,248,0.35)",
            }}
          />

          <IconButton color="inherit" onClick={() => void handleShare()} disabled={busyExport || preparing} size="small">
            <ShareRoundedIcon fontSize="small" />
          </IconButton>

          <Button
            variant="contained"
            size="small"
            startIcon={<DownloadRoundedIcon sx={{ fontSize: 15 }} />}
            disabled={busyExport || preparing || orderedPhotos.length === 0}
            onClick={() => void handleSave()}
            sx={{
              minWidth: 0,
              px: 1.4,
              py: 0.45,
              fontSize: 11.5,
              fontWeight: 700,
              textTransform: "none",
              borderRadius: 1.5,
            }}
          >
            {mode === "frames" && orderedPhotos.length > 1 ? `Save (${orderedPhotos.length})` : "Save"}
          </Button>
        </Toolbar>
        {(busyExport || preparing) && (
          <Box sx={{ px: 1.5, pb: 0.75 }}>
            <LinearProgress sx={{ borderRadius: 99, height: 3 }} />
            <Typography variant="caption" sx={{ color: "#94a3b8", fontSize: 10.5 }}>
              {exportProgress || "Preparing edited preview..."}
            </Typography>
          </Box>
        )}
      </AppBar>

      {/* Main Responsive Split: Preview Top/Left + Control Deck Bottom/Right */}
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: { xs: "column", md: "row" },
          overflow: "hidden",
        }}
      >
        {/* Live 60fps Canvas Preview Stage */}
        <Box
          sx={{
            flex: { xs: "1 1 52%", md: "1 1 60%" },
            minHeight: 0,
            position: "relative",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            p: 1.5,
            bgcolor: "#0b0d10",
            overflow: "hidden",
          }}
        >
          {preparing && renderedImgs.length === 0 ? (
            <Stack alignItems="center" spacing={1}>
              <CircularProgress size={28} />
              <Typography variant="caption" color="text.secondary">
                Rendering edited photos...
              </Typography>
            </Stack>
          ) : (
            <Box
              sx={{
                position: "relative",
                maxWidth: "100%",
                maxHeight: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <canvas
                ref={canvasRef}
                onTouchStart={handleCanvasTouchStart}
                onTouchMove={handleCanvasTouchMove}
                onTouchEnd={handleCanvasTouchEnd}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                style={{
                  maxWidth: "100%",
                  maxHeight: "46vh",
                  width: "auto",
                  height: "auto",
                  display: "block",
                  borderRadius: 4,
                  boxShadow: "0 12px 32px rgba(0,0,0,0.65)",
                  touchAction: mode === "collage" ? "none" : "auto",
                }}
              />
            </Box>
          )}

          {/* Collage Hint Pill OR Multi-Photo Frames Switcher */}
          {mode === "collage" && slots.length > 0 && (
            <Typography
              variant="caption"
              sx={{
                mt: 1,
                px: 1.25,
                py: 0.35,
                borderRadius: 99,
                bgcolor: "rgba(22,23,26,0.9)",
                border: "1px solid #2b2f38",
                color: "#94a3b8",
                fontSize: 10.5,
              }}
            >
              Slot #{activeSlotIdx + 1} · Drag to pan · Pinch to zoom · Double-tap to reset
            </Typography>
          )}

          {mode === "frames" && orderedPhotos.length > 1 && (
            <Stack
              direction="row"
              spacing={0.75}
              sx={{
                mt: 1,
                maxWidth: "100%",
                overflowX: "auto",
                py: 0.25,
              }}
            >
              {orderedPhotos.map((p, i) => (
                <Box
                  key={p.id}
                  onClick={() => setActivePhotoIdx(i)}
                  sx={{
                    width: 40,
                    height: 40,
                    borderRadius: 1,
                    overflow: "hidden",
                    flexShrink: 0,
                    border: i === activePhotoIdx ? "2px solid #38bdf8" : "1px solid #31353f",
                    cursor: "pointer",
                  }}
                >
                  <img
                    src={p.editedThumbUrl || p.thumbUrl || p.previewUrl}
                    alt={p.fileName}
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                  />
                </Box>
              ))}
            </Stack>
          )}
        </Box>

        {/* Bottom / Right IG-Style Control Deck */}
        <Box
          sx={{
            flex: { xs: "0 0 46%", md: "0 0 380px" },
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            bgcolor: "#16171a",
            borderTop: { xs: "1px solid #2a2d35", md: "none" },
            borderLeft: { xs: "none", md: "1px solid #2a2d35" },
            pb: "env(safe-area-inset-bottom)",
          }}
        >
          {/* Sub-Tab Selector */}
          {mode === "frames" ? (
            <Tabs
              value={frameTab}
              onChange={(_, v) => setFrameTab(v)}
              variant="fullWidth"
              sx={{
                minHeight: 38,
                borderBottom: "1px solid #262930",
                "& .MuiTab-root": { minHeight: 38, fontSize: 11.5, fontWeight: 700, textTransform: "none", py: 0.5 },
              }}
            >
              <Tab value="style" label="Style (12)" />
              <Tab value="exif" label="EXIF" />
              <Tab value="design" label="Design" />
              <Tab value="presets" label="Presets" />
            </Tabs>
          ) : (
            <Tabs
              value={collageTab}
              onChange={(_, v) => setCollageTab(v)}
              variant="fullWidth"
              sx={{
                minHeight: 38,
                borderBottom: "1px solid #262930",
                "& .MuiTab-root": { minHeight: 38, fontSize: 11.5, fontWeight: 700, textTransform: "none", py: 0.5 },
              }}
            >
              <Tab value="layout" label="Layout (12)" />
              <Tab value="slot" label="Slot Pan/Zoom" />
              <Tab value="style" label="Style" />
            </Tabs>
          )}

          {/* Scrollable Active Tab Controls */}
          <Box sx={{ flex: 1, minHeight: 0, overflowY: "auto", p: 1.5 }}>
            {/* FRAMES: STYLE */}
            {mode === "frames" && frameTab === "style" && (
              <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 1 }}>
                {FRAME_STYLES.map((st) => {
                  const selected = frameCfg.style === st.id;
                  return (
                    <Box
                      key={st.id}
                      onClick={() =>
                        setFrameCfg((c) => ({
                          ...c,
                          style: st.id,
                          bgColor: st.darkDefault ? "#0e1014" : "#ffffff",
                          textColor: st.darkDefault ? "#f8fafc" : "#111317",
                        }))
                      }
                      sx={{
                        p: 1,
                        borderRadius: 1.5,
                        cursor: "pointer",
                        bgcolor: selected ? "rgba(56,189,248,0.16)" : "#1e2024",
                        border: selected ? "1.5px solid #38bdf8" : "1px solid #2d313a",
                        textAlign: "center",
                      }}
                    >
                      <Typography sx={{ fontSize: 11.5, fontWeight: 700, color: "#f8fafc" }}>{st.name}</Typography>
                      <Typography sx={{ fontSize: 10, color: "#94a3b8" }}>{st.tag}</Typography>
                    </Box>
                  );
                })}
              </Box>
            )}

            {/* FRAMES: EXIF */}
            {mode === "frames" && frameTab === "exif" && (
              <Stack spacing={1.25}>
                <Stack direction="row" alignItems="center" justifyContent="space-between">
                  <Typography variant="body2" fontWeight={700}>
                    Show Camera EXIF Footer
                  </Typography>
                  <Switch
                    size="small"
                    checked={frameCfg.showExif}
                    onChange={(e) => setFrameCfg((c) => ({ ...c, showExif: e.target.checked }))}
                  />
                </Stack>

                <ToggleButtonGroup
                  size="small"
                  fullWidth
                  exclusive
                  value={frameCfg.exifLayout}
                  onChange={(_, v) => {
                    if (v) setFrameCfg((c) => ({ ...c, exifLayout: v }));
                  }}
                >
                  <ToggleButton value="leica_split" sx={{ textTransform: "none", fontSize: 11.5 }}>
                    Leica Split
                  </ToggleButton>
                  <ToggleButton value="minimal_center" sx={{ textTransform: "none", fontSize: 11.5 }}>
                    Minimal Center
                  </ToggleButton>
                </ToggleButtonGroup>

                <Stack direction="row" flexWrap="wrap" gap={0.75}>
                  {(
                    [
                      ["showCamera", "Camera"],
                      ["showLens", "Lens"],
                      ["showFocal", "Focal"],
                      ["showAperture", "Aperture"],
                      ["showShutter", "Shutter"],
                      ["showIso", "ISO"],
                    ] as const
                  ).map(([key, label]) => (
                    <Chip
                      key={key}
                      size="small"
                      label={label}
                      color={frameCfg[key] ? "primary" : "default"}
                      variant={frameCfg[key] ? "filled" : "outlined"}
                      onClick={() => setFrameCfg((c) => ({ ...c, [key]: !c[key] }))}
                    />
                  ))}
                </Stack>

                <TextField
                  size="small"
                  label="Custom Title / Camera Override"
                  placeholder={activeExif.camera || "AMEZI LUMINA STUDIO"}
                  value={frameCfg.customTitle}
                  onChange={(e) => setFrameCfg((c) => ({ ...c, customTitle: e.target.value }))}
                  fullWidth
                />
                <TextField
                  size="small"
                  label="Custom Subtitle / EXIF Override"
                  placeholder="Optional custom caption"
                  value={frameCfg.customSubtitle}
                  onChange={(e) => setFrameCfg((c) => ({ ...c, customSubtitle: e.target.value }))}
                  fullWidth
                />
              </Stack>
            )}

            {/* FRAMES: DESIGN */}
            {mode === "frames" && frameTab === "design" && (
              <Stack spacing={1.25}>
                <Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.75 }}>
                    Frame Background Color
                  </Typography>
                  <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                    {SWATCH_COLORS.map((hex) => (
                      <Box
                        key={hex}
                        onClick={() =>
                          setFrameCfg((c) => ({
                            ...c,
                            bgColor: hex,
                            textColor: hex === "#ffffff" || hex === "#f5f5f4" || hex === "#fef3c7" || hex === "#dbeafe"
                              ? "#111317"
                              : "#f8fafc",
                          }))
                        }
                        sx={{
                          width: 26,
                          height: 26,
                          borderRadius: "50%",
                          bgcolor: hex,
                          border: frameCfg.bgColor === hex ? "2.5px solid #38bdf8" : "1px solid #475569",
                          cursor: "pointer",
                        }}
                      />
                    ))}
                    <input
                      type="color"
                      value={frameCfg.bgColor}
                      onChange={(e) => setFrameCfg((c) => ({ ...c, bgColor: e.target.value }))}
                      style={{ width: 28, height: 28, border: "none", background: "transparent", cursor: "pointer" }}
                    />
                  </Stack>
                </Box>

                <StudioSlider
                  label="Frame Padding"
                  value={frameCfg.paddingPct}
                  min={2}
                  max={18}
                  step={1}
                  defaultValue={6}
                  unit="%"
                  onChange={(v) => setFrameCfg((c) => ({ ...c, paddingPct: v }))}
                />
                <StudioSlider
                  label="Drop Shadow"
                  value={frameCfg.shadow}
                  min={0}
                  max={100}
                  step={1}
                  defaultValue={24}
                  onChange={(v) => setFrameCfg((c) => ({ ...c, shadow: v }))}
                />
                <StudioSlider
                  label="Corner Radius"
                  value={frameCfg.cornerRadius}
                  min={0}
                  max={48}
                  step={1}
                  defaultValue={6}
                  onChange={(v) => setFrameCfg((c) => ({ ...c, cornerRadius: v }))}
                />
                <StudioSlider
                  label="EXIF Font Scale"
                  value={frameCfg.fontScale}
                  min={0.7}
                  max={1.5}
                  step={0.05}
                  defaultValue={1.0}
                  onChange={(v) => setFrameCfg((c) => ({ ...c, fontScale: v }))}
                />

                <Stack direction="row" spacing={1} alignItems="center">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/webp,image/jpeg"
                    hidden
                    onChange={handleLogoPick}
                  />
                  <Button
                    size="small"
                    variant="outlined"
                    startIcon={<UploadFileRoundedIcon />}
                    onClick={() => logoInputRef.current?.click()}
                    sx={{ textTransform: "none", fontSize: 11.5 }}
                  >
                    {frameCfg.logoDataUrl ? "Change PNG Logo" : "Add PNG Studio Logo"}
                  </Button>
                  {frameCfg.logoDataUrl && (
                    <IconButton
                      size="small"
                      color="error"
                      onClick={() => setFrameCfg((c) => ({ ...c, logoDataUrl: null }))}
                    >
                      <DeleteOutlineRoundedIcon fontSize="small" />
                    </IconButton>
                  )}
                </Stack>
              </Stack>
            )}

            {/* FRAMES: PRESETS */}
            {mode === "frames" && frameTab === "presets" && (
              <Stack spacing={1.25}>
                <Stack direction="row" spacing={1}>
                  <TextField
                    size="small"
                    placeholder="Save current look as preset..."
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    fullWidth
                  />
                  <Button
                    variant="contained"
                    size="small"
                    startIcon={<BookmarkAddRoundedIcon />}
                    disabled={!newPresetName.trim()}
                    onClick={handleSavePreset}
                    sx={{ textTransform: "none", whiteSpace: "nowrap" }}
                  >
                    Save
                  </Button>
                </Stack>

                <Typography variant="caption" color="text.secondary" fontWeight={700}>
                  QUICK PRESETS
                </Typography>
                <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 0.75 }}>
                  {BUILTIN_SOCIAL_PRESETS.map((p) => (
                    <Button
                      key={p.id}
                      variant="outlined"
                      size="small"
                      startIcon={<AutoAwesomeRoundedIcon sx={{ fontSize: 14 }} />}
                      onClick={() => applyPreset(p)}
                      sx={{ justifyContent: "flex-start", textTransform: "none", fontSize: 11.5 }}
                    >
                      {p.name}
                    </Button>
                  ))}
                </Box>

                {userPresets.length > 0 && (
                  <>
                    <Typography variant="caption" color="text.secondary" fontWeight={700}>
                      SAVED PRESETS
                    </Typography>
                    <Stack spacing={0.75}>
                      {userPresets.map((p) => (
                        <Stack
                          key={p.id}
                          direction="row"
                          alignItems="center"
                          justifyContent="space-between"
                          sx={{ px: 1, py: 0.5, borderRadius: 1.5, bgcolor: "#1e2024", border: "1px solid #2d313a" }}
                        >
                          <Button
                            size="small"
                            onClick={() => applyPreset(p)}
                            sx={{ textTransform: "none", color: "#f8fafc", flex: 1, justifyContent: "flex-start" }}
                          >
                            {p.name} ({p.mode})
                          </Button>
                          <IconButton
                            size="small"
                            color="error"
                            onClick={() => setUserPresets(deleteUserSocialPreset(p.id))}
                          >
                            <DeleteOutlineRoundedIcon fontSize="small" />
                          </IconButton>
                        </Stack>
                      ))}
                    </Stack>
                  </>
                )}
              </Stack>
            )}

            {/* COLLAGE: LAYOUT */}
            {mode === "collage" && collageTab === "layout" && (
              <Stack spacing={1.25}>
                <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 0.75 }}>
                  {COLLAGE_TEMPLATES.map((tpl) => {
                    const selected = collageCfg.template === tpl.id;
                    return (
                      <Box
                        key={tpl.id}
                        onClick={() => {
                          setCollageCfg((c) => ({ ...c, template: tpl.id }));
                          setActiveSlotIdx(0);
                        }}
                        sx={{
                          p: 0.85,
                          borderRadius: 1.5,
                          cursor: "pointer",
                          bgcolor: selected ? "rgba(56,189,248,0.16)" : "#1e2024",
                          border: selected ? "1.5px solid #38bdf8" : "1px solid #2d313a",
                          textAlign: "center",
                        }}
                      >
                        <Typography sx={{ fontSize: 11, fontWeight: 700, color: "#f8fafc" }}>{tpl.name}</Typography>
                        <Typography sx={{ fontSize: 9.5, color: "#94a3b8" }}>{tpl.slots} Photos</Typography>
                      </Box>
                    );
                  })}
                </Box>

                <Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>
                    Aspect Ratio
                  </Typography>
                  <Stack direction="row" spacing={0.75} flexWrap="wrap">
                    {ASPECT_OPTIONS.map((ar) => (
                      <Chip
                        key={ar}
                        size="small"
                        label={ar}
                        color={collageCfg.aspectRatio === ar ? "primary" : "default"}
                        variant={collageCfg.aspectRatio === ar ? "filled" : "outlined"}
                        onClick={() => setCollageCfg((c) => ({ ...c, aspectRatio: ar }))}
                      />
                    ))}
                  </Stack>
                </Box>

                <Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>
                    Photo Framing
                  </Typography>
                  <ToggleButtonGroup
                    size="small"
                    fullWidth
                    exclusive
                    value={collageCfg.framing}
                    onChange={(_, v: CollageFramingMode | null) => {
                      if (v) setCollageCfg((c) => ({ ...c, framing: v }));
                    }}
                  >
                    <ToggleButton value="fill_top" sx={{ textTransform: "none", fontSize: 11 }}>
                      Fill · Top-Safe
                    </ToggleButton>
                    <ToggleButton value="fill_center" sx={{ textTransform: "none", fontSize: 11 }}>
                      Fill · Center
                    </ToggleButton>
                    <ToggleButton value="fit" sx={{ textTransform: "none", fontSize: 11 }}>
                      Fit Whole
                    </ToggleButton>
                  </ToggleButtonGroup>
                </Box>
              </Stack>
            )}

            {/* COLLAGE: SLOT PAN/ZOOM */}
            {mode === "collage" && collageTab === "slot" && (
              <Stack spacing={1.1}>
                <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                  {slots.map((s) => (
                    <Chip
                      key={s.index}
                      size="small"
                      label={`#${s.index + 1}`}
                      color={activeSlotIdx === s.index ? "primary" : "default"}
                      variant={activeSlotIdx === s.index ? "filled" : "outlined"}
                      onClick={() => setActiveSlotIdx(s.index)}
                    />
                  ))}
                  <Box sx={{ flex: 1 }} />
                  <IconButton size="small" onClick={() => swapPhotoOrder(-1)} title="Move photo earlier">
                    <ChevronLeftRoundedIcon fontSize="small" />
                  </IconButton>
                  <IconButton size="small" onClick={() => swapPhotoOrder(1)} title="Move photo later">
                    <ChevronRightRoundedIcon fontSize="small" />
                  </IconButton>
                  <IconButton
                    size="small"
                    onClick={() => updateSlotOffset(activeSlotIdx, { panX: 0, panY: 0, zoom: 1.0 })}
                    title="Reset active slot"
                  >
                    <RestartAltRoundedIcon fontSize="small" />
                  </IconButton>
                </Stack>

                <StudioSlider
                  label={`Slot #${activeSlotIdx + 1} Pan X`}
                  value={activeOffset.panX}
                  min={-100}
                  max={100}
                  step={1}
                  defaultValue={0}
                  unit="%"
                  onChange={(v) => updateSlotOffset(activeSlotIdx, { panX: v })}
                />
                <StudioSlider
                  label={`Slot #${activeSlotIdx + 1} Pan Y`}
                  value={activeOffset.panY}
                  min={-100}
                  max={100}
                  step={1}
                  defaultValue={0}
                  unit="%"
                  onChange={(v) => updateSlotOffset(activeSlotIdx, { panY: v })}
                />
                <StudioSlider
                  label={`Slot #${activeSlotIdx + 1} Zoom`}
                  value={activeOffset.zoom}
                  min={1.0}
                  max={2.5}
                  step={0.05}
                  defaultValue={1.0}
                  unit="×"
                  onChange={(v) => updateSlotOffset(activeSlotIdx, { zoom: v })}
                />
              </Stack>
            )}

            {/* COLLAGE: STYLE */}
            {mode === "collage" && collageTab === "style" && (
              <Stack spacing={1.15}>
                <ToggleButtonGroup
                  size="small"
                  fullWidth
                  exclusive
                  value={collageCfg.bgMode}
                  onChange={(_, v: CollageBgMode | null) => {
                    if (v) setCollageCfg((c) => ({ ...c, bgMode: v }));
                  }}
                >
                  <ToggleButton value="solid" sx={{ textTransform: "none", fontSize: 11 }}>
                    Solid Color
                  </ToggleButton>
                  <ToggleButton value="glass_blur" sx={{ textTransform: "none", fontSize: 11 }}>
                    Glass Blur
                  </ToggleButton>
                  <ToggleButton value="ambient_color" sx={{ textTransform: "none", fontSize: 11 }}>
                    Ambient Tone
                  </ToggleButton>
                </ToggleButtonGroup>

                {collageCfg.bgMode === "solid" && (
                  <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap">
                    {SWATCH_COLORS.map((hex) => (
                      <Box
                        key={hex}
                        onClick={() => setCollageCfg((c) => ({ ...c, bgColor: hex }))}
                        sx={{
                          width: 24,
                          height: 24,
                          borderRadius: "50%",
                          bgcolor: hex,
                          border: collageCfg.bgColor === hex ? "2.5px solid #38bdf8" : "1px solid #475569",
                          cursor: "pointer",
                        }}
                      />
                    ))}
                    <input
                      type="color"
                      value={collageCfg.bgColor}
                      onChange={(e) => setCollageCfg((c) => ({ ...c, bgColor: e.target.value }))}
                      style={{ width: 26, height: 26, border: "none", background: "transparent" }}
                    />
                  </Stack>
                )}

                <StudioSlider
                  label="Slot Gap"
                  value={collageCfg.gapPx}
                  min={0}
                  max={48}
                  step={1}
                  defaultValue={18}
                  unit="px"
                  onChange={(v) => setCollageCfg((c) => ({ ...c, gapPx: v }))}
                />
                <StudioSlider
                  label="Outer Margin"
                  value={collageCfg.marginPct}
                  min={0}
                  max={14}
                  step={1}
                  defaultValue={6}
                  unit="%"
                  onChange={(v) => setCollageCfg((c) => ({ ...c, marginPct: v }))}
                />
                <StudioSlider
                  label="Corner Radius"
                  value={collageCfg.cornerRadius}
                  min={0}
                  max={40}
                  step={1}
                  defaultValue={10}
                  onChange={(v) => setCollageCfg((c) => ({ ...c, cornerRadius: v }))}
                />

                <Stack direction="row" alignItems="center" justifyContent="space-between">
                  <Typography variant="caption">Show Studio Caption</Typography>
                  <Switch
                    size="small"
                    checked={collageCfg.showCaption}
                    onChange={(e) => setCollageCfg((c) => ({ ...c, showCaption: e.target.checked }))}
                  />
                </Stack>
                {collageCfg.showCaption && (
                  <TextField
                    size="small"
                    label="Caption Text"
                    value={collageCfg.captionText}
                    onChange={(e) => setCollageCfg((c) => ({ ...c, captionText: e.target.value }))}
                    fullWidth
                  />
                )}
                <Stack direction="row" alignItems="center" justifyContent="space-between">
                  <Typography variant="caption">Show EXIF Line</Typography>
                  <Switch
                    size="small"
                    checked={collageCfg.showExifLine}
                    onChange={(e) => setCollageCfg((c) => ({ ...c, showExifLine: e.target.checked }))}
                  />
                </Stack>
              </Stack>
            )}
          </Box>
        </Box>
      </Box>
    </Dialog>
  );
};
