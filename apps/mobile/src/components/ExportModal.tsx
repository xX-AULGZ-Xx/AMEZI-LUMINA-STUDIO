import React, { useRef, useState } from "react";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import DownloadRoundedIcon from "@mui/icons-material/DownloadRounded";
import FilterFramesRoundedIcon from "@mui/icons-material/FilterFramesRounded";
import FolderOpenRoundedIcon from "@mui/icons-material/FolderOpenRounded";
import ImageRoundedIcon from "@mui/icons-material/ImageRounded";
import TitleRoundedIcon from "@mui/icons-material/TitleRounded";
import {
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Drawer,
  FormControl,
  FormControlLabel,
  IconButton,
  InputLabel,
  LinearProgress,
  MenuItem,
  Select,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { ExportFolder } from "../plugins/exportFolder";
import { renderRecipeToJpegBlob, saveExportedBlob } from "../services/exportService";
import { useMobileStore } from "../stores/mobileStore";
import type { ExportFormat, MobilePhoto, WatermarkPosition } from "../types/mobile";
import { StudioSlider } from "./StudioSlider";
import { WatermarkPreviewCanvas } from "./WatermarkPreviewCanvas";

interface ExportModalProps {
  open: boolean;
  photos: MobilePhoto[];
  onClose: () => void;
}

const SIZE_PRESETS: Array<{ label: string; value: number }> = [
  { label: "Original", value: 0 },
  { label: "4096px", value: 4096 },
  { label: "2048px", value: 2048 },
  { label: "1600px", value: 1600 },
  { label: "1080px", value: 1080 },
];

const POS_GRID: WatermarkPosition[] = [
  "top-left", "top-center", "top-right",
  "mid-left", "center", "mid-right",
  "bottom-left", "bottom-center", "bottom-right",
];

export const ExportModal: React.FC<ExportModalProps> = ({ open, photos, onClose }) => {
  const { exportSettings, updateExportSettings, showToast, openSocialStudio } = useMobileStore();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [progressPct, setProgressPct] = useState(0);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const wm = exportSettings.watermark;

  const handlePickSafFolder = async () => {
    try {
      const picked = await ExportFolder.pickFolder();
      updateExportSettings({
        locationMode: "saf",
        safTreeUri: picked.treeUri,
        safDisplayName: picked.displayName,
      });
      showToast(`Folder: ${picked.displayName}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Folder picker cancelled", "info");
    }
  };

  const handlePickLogo = async (file: File | null) => {
    if (!file) return;
    try {
      const reader = new FileReader();
      const dataUrl = await new Promise<string>((res, rej) => {
        reader.onload = () => res(String(reader.result || ""));
        reader.onerror = () => rej(new Error("Failed to read PNG logo"));
        reader.readAsDataURL(file);
      });
      updateExportSettings({
        watermark: { ...wm, mode: "logo", logoDataUrl: dataUrl },
      });
      showToast(`Loaded logo: ${file.name}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Invalid logo file", "error");
    }
  };

  const handleExport = async () => {
    if (photos.length === 0) return;
    setBusy(true);
    setProgressPct(0);
    let okCount = 0;
    try {
      for (let i = 0; i < photos.length; i++) {
        const p = photos[i];
        setProgress(`Exporting ${i + 1}/${photos.length}...`);
        setProgressPct(Math.round(((i + 0.5) / photos.length) * 100));
        const blob = await renderRecipeToJpegBlob(
          p.previewUrl,
          p.recipe,
          exportSettings.quality / 100,
          exportSettings.maxEdge,
          {
            maxEdge: exportSettings.maxEdge,
            format: exportSettings.format,
            quality: exportSettings.quality / 100,
            watermark: wm.mode !== "off" ? wm : undefined,
            photoId: p.id,
          }
        );
        await saveExportedBlob(blob, p.fileName, exportSettings);
        okCount++;
        setProgressPct(Math.round(((i + 1) / photos.length) * 100));
      }
      const destLabel =
        exportSettings.locationMode === "saf" && exportSettings.safDisplayName
          ? exportSettings.safDisplayName
          : `${exportSettings.locationMode.toUpperCase()}/AMEZI_Lumina${exportSettings.subfolder ? "/" + exportSettings.subfolder : ""}`;
      showToast(`Exported ${okCount} photo${okCount > 1 ? "s" : ""} → ${destLabel}`, "success");
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Export failed", "error");
    } finally {
      setBusy(false);
      setProgress("");
      setProgressPct(0);
    }
  };

  return (
    <Drawer
      anchor="bottom"
      open={open && photos.length > 0}
      onClose={busy ? undefined : onClose}
      PaperProps={{
        sx: {
          maxHeight: "88vh",
          display: "flex",
          flexDirection: "column",
          pb: "var(--safe-bottom)",
        },
      }}
    >
      {/* Drag Handle Pill */}
      <Box sx={{ display: "flex", justifyContent: "center", pt: 1, pb: 0.25 }}>
        <Box sx={{ width: 36, height: 4, borderRadius: 999, bgcolor: "divider" }} />
      </Box>

      {/* Header */}
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          px: 2,
          py: 1,
          borderBottom: "1px solid",
          borderColor: "divider",
        }}
      >
        <Box>
          <Typography variant="h6" sx={{ fontSize: 15 }}>
            Export {photos.length} Photo{photos.length > 1 ? "s" : ""}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Auto-saved Size · Format · Watermark · Location
          </Typography>
        </Box>
        <IconButton onClick={onClose} disabled={busy}>
          <CloseRoundedIcon fontSize="small" />
        </IconButton>
      </Box>

      <Box className="scroll-body" sx={{ display: "flex", flexDirection: "column", gap: 1.5, p: 1.5 }}>
        {/* 1. Size & Format */}
        <Card>
          <CardContent>
            <Stack spacing={1.25}>
              <Typography variant="overline" color="text.secondary">
                Size &amp; Format
              </Typography>
              <Box sx={{ display: "flex", gap: 0.75, flexWrap: "wrap" }}>
                {SIZE_PRESETS.map((s) => (
                  <Button
                    key={s.value}
                    variant={exportSettings.maxEdge === s.value ? "contained" : "outlined"}
                    onClick={() => updateExportSettings({ maxEdge: s.value })}
                    sx={{ px: 1.25, py: 0.4, fontSize: 11.5 }}
                  >
                    {s.label}
                  </Button>
                ))}
              </Box>
              <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1 }}>
                <TextField
                  label="Custom Long Edge (0 = Full)"
                  type="number"
                  inputProps={{ min: 0, max: 8192 }}
                  value={exportSettings.maxEdge}
                  onChange={(e) =>
                    updateExportSettings({ maxEdge: Math.max(0, Number(e.target.value) || 0) })
                  }
                />
                <FormControl size="small" fullWidth>
                  <InputLabel>Format</InputLabel>
                  <Select
                    label="Format"
                    value={exportSettings.format}
                    onChange={(e) => updateExportSettings({ format: e.target.value as ExportFormat })}
                  >
                    <MenuItem value="jpeg">JPEG (.jpg)</MenuItem>
                    <MenuItem value="webp">WebP (.webp)</MenuItem>
                    <MenuItem value="png">PNG Lossless (.png)</MenuItem>
                  </Select>
                </FormControl>
              </Box>
              {exportSettings.format !== "png" && (
                <StudioSlider
                  label="Quality"
                  value={exportSettings.quality}
                  min={60}
                  max={100}
                  step={1}
                  defaultValue={92}
                  formatValue={(v) => `${Math.round(v)}%`}
                  onChange={(v) => updateExportSettings({ quality: v })}
                />
              )}
            </Stack>
          </CardContent>
        </Card>

        {/* 2. Select Location */}
        <Card>
          <CardContent>
            <Stack spacing={1.25}>
              <Typography variant="overline" color="text.secondary">
                Select Location
              </Typography>
              <ToggleButtonGroup
                exclusive
                fullWidth
                value={exportSettings.locationMode !== "saf" ? exportSettings.locationMode : null}
                onChange={(_, val) => {
                  if (val) updateExportSettings({ locationMode: val });
                }}
              >
                <ToggleButton value="pictures">Pictures</ToggleButton>
                <ToggleButton value="dcim">DCIM</ToggleButton>
                <ToggleButton value="download">Download</ToggleButton>
              </ToggleButtonGroup>
              <Button
                fullWidth
                variant={exportSettings.locationMode === "saf" ? "contained" : "outlined"}
                startIcon={<FolderOpenRoundedIcon fontSize="small" />}
                onClick={() => void handlePickSafFolder()}
              >
                {exportSettings.locationMode === "saf" && exportSettings.safDisplayName
                  ? `Custom Folder: ${exportSettings.safDisplayName}`
                  : "Browse Any Folder / SD Card (Android SAF)"}
              </Button>
              <TextField
                label="Subfolder Name (Optional)"
                placeholder="Leave blank for root folder"
                value={exportSettings.subfolder}
                onChange={(e) => updateExportSettings({ subfolder: e.target.value })}
                fullWidth
              />
            </Stack>
          </CardContent>
        </Card>

        {/* 3. Watermark */}
        <Card>
          <CardContent>
            <Stack spacing={1.25}>
              <Typography variant="overline" color="text.secondary">
                Watermark
              </Typography>
              <ToggleButtonGroup
                exclusive
                fullWidth
                value={wm.mode}
                onChange={(_, val) => {
                  if (val) updateExportSettings({ watermark: { ...wm, mode: val } });
                }}
              >
                <ToggleButton value="off">Off</ToggleButton>
                <ToggleButton value="text" sx={{ gap: 0.5 }}>
                  <TitleRoundedIcon sx={{ fontSize: 15 }} /> Text
                </ToggleButton>
                <ToggleButton value="logo" sx={{ gap: 0.5 }}>
                  <ImageRoundedIcon sx={{ fontSize: 15 }} /> PNG Logo
                </ToggleButton>
              </ToggleButtonGroup>

              {wm.mode === "text" && (
                <Stack direction="row" spacing={1} alignItems="center">
                  <TextField
                    fullWidth
                    placeholder="© Your Studio Name"
                    value={wm.text}
                    onChange={(e) =>
                      updateExportSettings({ watermark: { ...wm, text: e.target.value } })
                    }
                  />
                  <input
                    type="color"
                    value={wm.textColor || "#ffffff"}
                    onChange={(e) =>
                      updateExportSettings({ watermark: { ...wm, textColor: e.target.value } })
                    }
                    style={{
                      width: 40,
                      height: 36,
                      borderRadius: 8,
                      border: "1px solid var(--border)",
                      background: "transparent",
                      cursor: "pointer",
                      flexShrink: 0,
                    }}
                  />
                </Stack>
              )}

              {wm.mode === "logo" && (
                <Stack direction="row" spacing={1} alignItems="center">
                  <Button
                    variant="outlined"
                    fullWidth
                    startIcon={<ImageRoundedIcon fontSize="small" />}
                    onClick={() => logoInputRef.current?.click()}
                  >
                    {wm.logoDataUrl ? "Change PNG Logo" : "Pick Transparent PNG Logo"}
                  </Button>
                  {wm.logoDataUrl && (
                    <img
                      src={wm.logoDataUrl}
                      alt="Logo preview"
                      style={{
                        width: 44,
                        height: 36,
                        objectFit: "contain",
                        background: "#1e2633",
                        borderRadius: 6,
                        padding: 3,
                      }}
                    />
                  )}
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/webp"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      void handlePickLogo(e.target.files?.[0] ?? null);
                      e.target.value = "";
                    }}
                  />
                </Stack>
              )}

              {wm.mode !== "off" && (
                <>
                  <WatermarkPreviewCanvas
                    previewUrl={photos[0]?.previewUrl}
                    watermark={wm}
                    maxHeight={170}
                    onOffsetChange={(offsetXPct, offsetYPct) =>
                      updateExportSettings({ watermark: { ...wm, offsetXPct, offsetYPct } })
                    }
                  />
                  <Stack direction="row" spacing={1.5} alignItems="center">
                    <Typography variant="caption" color="text.secondary" sx={{ width: 64 }}>
                      Position
                    </Typography>
                    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 30px)", gap: 0.5 }}>
                      {POS_GRID.map((pos) => (
                        <Button
                          key={pos}
                          variant={wm.position === pos ? "contained" : "outlined"}
                          onClick={() =>
                            updateExportSettings({
                              watermark: { ...wm, position: pos, offsetXPct: 0, offsetYPct: 0 },
                            })
                          }
                          title={pos}
                          sx={{ minWidth: 30, width: 30, height: 24, p: 0, fontSize: 12 }}
                        >
                          •
                        </Button>
                      ))}
                    </Box>
                  </Stack>

                  <StudioSlider
                    label="Size"
                    value={wm.sizePct}
                    min={wm.mode === "logo" ? 5 : 2}
                    max={wm.mode === "logo" ? 45 : 14}
                    step={1}
                    defaultValue={wm.mode === "logo" ? 18 : 4}
                    formatValue={(v) => `${Math.round(v)}%`}
                    onChange={(v) => updateExportSettings({ watermark: { ...wm, sizePct: v } })}
                  />
                  <StudioSlider
                    label="Opacity"
                    value={wm.opacity}
                    min={10}
                    max={100}
                    step={5}
                    defaultValue={80}
                    formatValue={(v) => `${Math.round(v)}%`}
                    onChange={(v) => updateExportSettings({ watermark: { ...wm, opacity: v } })}
                  />
                  <StudioSlider
                    label="Margin"
                    value={wm.marginPct}
                    min={0}
                    max={12}
                    step={1}
                    defaultValue={3}
                    formatValue={(v) => `${Math.round(v)}%`}
                    onChange={(v) => updateExportSettings({ watermark: { ...wm, marginPct: v } })}
                  />
                  <StudioSlider
                    label="Position X"
                    value={wm.offsetXPct ?? 0}
                    min={-50}
                    max={50}
                    step={1}
                    defaultValue={0}
                    formatValue={(v) => `${v > 0 ? `+${Math.round(v)}` : Math.round(v)}%`}
                    onChange={(v) => updateExportSettings({ watermark: { ...wm, offsetXPct: v } })}
                  />
                  <StudioSlider
                    label="Position Y"
                    value={wm.offsetYPct ?? 0}
                    min={-50}
                    max={50}
                    step={1}
                    defaultValue={0}
                    formatValue={(v) => `${v > 0 ? `+${Math.round(v)}` : Math.round(v)}%`}
                    onChange={(v) => updateExportSettings({ watermark: { ...wm, offsetYPct: v } })}
                  />
                  <FormControlLabel
                    control={
                      <Checkbox
                        size="small"
                        checked={wm.applyOnImmich}
                        onChange={(e) =>
                          updateExportSettings({ watermark: { ...wm, applyOnImmich: e.target.checked } })
                        }
                      />
                    }
                    label={
                      <Typography variant="caption" color="text.secondary">
                        Also apply Watermark &amp; Resize on Immich Upload
                      </Typography>
                    }
                  />
                </>
              )}
            </Stack>
          </CardContent>
        </Card>
      </Box>

      {/* Sticky Footer CTA */}
      <Box sx={{ px: 2, py: 1.25, borderTop: "1px solid", borderColor: "divider" }}>
        {busy && <LinearProgress variant="determinate" value={progressPct} sx={{ mb: 1, borderRadius: 1 }} />}
        <Button
          fullWidth
          variant="contained"
          size="medium"
          startIcon={<DownloadRoundedIcon />}
          disabled={busy}
          onClick={() => void handleExport()}
          sx={{ py: 1.1, fontSize: 13.5 }}
        >
          {busy ? progress || "Exporting..." : `Export ${photos.length} Photo${photos.length > 1 ? "s" : ""}`}
        </Button>
        <Button
          fullWidth
          variant="outlined"
          size="small"
          startIcon={<FilterFramesRoundedIcon />}
          disabled={busy || photos.length === 0}
          onClick={() => {
            onClose();
            openSocialStudio(photos, photos.length >= 2 ? "collage" : "frames");
          }}
          sx={{ mt: 0.75, py: 0.75, fontSize: 12, textTransform: "none" }}
        >
          Open in Print &amp; Social Studio (Frames / Collage)
        </Button>
      </Box>
    </Drawer>
  );
};
