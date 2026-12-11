import React, { useState } from "react";
import AddRoundedIcon from "@mui/icons-material/AddRounded";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import DeleteOutlineRoundedIcon from "@mui/icons-material/DeleteOutlineRounded";
import HistoryRoundedIcon from "@mui/icons-material/HistoryRounded";
import {
  Box,
  Button,
  Checkbox,
  Drawer,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { DEFAULT_COPY_SETTINGS_MASK, type CopySettingsMask, type PhotoVersion } from "../types/mobile";

const COPY_MODULES: Array<{ key: keyof CopySettingsMask; label: string }> = [
  { key: "light", label: "Light (Exposure / 4-Zone HDR)" },
  { key: "color", label: "Color & White Balance" },
  { key: "curve", label: "Tone Curve (RGB / R / G / B)" },
  { key: "hsl", label: "8-Band HSL Color Mix" },
  { key: "grading", label: "3-Way Color Grading" },
  { key: "detail", label: "Detail (Texture / Clarity / Dehaze)" },
  { key: "fx", label: "Effects (Vignette / Grain / Glow)" },
  { key: "crop", label: "Crop & Straighten" },
];

export const CopySettingsSheet: React.FC<{
  open: boolean;
  initialMask: CopySettingsMask;
  onConfirm: (mask: CopySettingsMask) => void;
  onClose: () => void;
}> = ({ open, initialMask, onConfirm, onClose }) => {
  const [mask, setMask] = useState<CopySettingsMask>(initialMask);

  return (
    <Drawer
      anchor="bottom"
      open={open}
      onClose={onClose}
      PaperProps={{
        sx: {
          px: 2,
          pt: 1,
          pb: "calc(16px + var(--safe-bottom))",
        },
      }}
    >
      <Box sx={{ display: "flex", justifyContent: "center", pb: 1 }}>
        <Box sx={{ width: 36, height: 4, borderRadius: 999, bgcolor: "divider" }} />
      </Box>

      <Stack spacing={1.25}>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Stack direction="row" spacing={0.75} alignItems="center">
            <ContentCopyRoundedIcon sx={{ fontSize: 17, color: "primary.main" }} />
            <Typography variant="h6" sx={{ fontSize: 14.5 }}>
              Selective Copy Settings
            </Typography>
          </Stack>
          <IconButton onClick={onClose}>
            <CloseRoundedIcon fontSize="small" />
          </IconButton>
        </Box>

        <Stack direction="row" spacing={0.75}>
          <Button
            variant="outlined"
            onClick={() =>
              setMask({
                light: true,
                color: true,
                curve: true,
                hsl: true,
                grading: true,
                detail: true,
                fx: true,
                crop: true,
              })
            }
          >
            Select All
          </Button>
          <Button variant="outlined" onClick={() => setMask({ ...DEFAULT_COPY_SETTINGS_MASK })}>
            Color &amp; Tone Only
          </Button>
        </Stack>

        <List dense disablePadding sx={{ maxHeight: "42vh", overflowY: "auto" }}>
          {COPY_MODULES.map((m) => (
            <ListItem key={m.key} disablePadding sx={{ mb: 0.5 }}>
              <ListItemButton
                dense
                onClick={() => setMask((prev) => ({ ...prev, [m.key]: !prev[m.key] }))}
                sx={{
                  borderRadius: 2,
                  bgcolor: "background.default",
                  border: "1px solid",
                  borderColor: "divider",
                  py: 0.4,
                }}
              >
                <ListItemIcon sx={{ minWidth: 34 }}>
                  <Checkbox edge="start" size="small" checked={mask[m.key]} tabIndex={-1} disableRipple />
                </ListItemIcon>
                <ListItemText
                  primary={m.label}
                  primaryTypographyProps={{ fontSize: 12.5, fontWeight: 500 }}
                />
              </ListItemButton>
            </ListItem>
          ))}
        </List>

        <Button
          fullWidth
          variant="contained"
          size="medium"
          startIcon={<CheckRoundedIcon />}
          onClick={() => {
            onConfirm(mask);
            onClose();
          }}
          sx={{ py: 1 }}
        >
          Copy Selected Settings
        </Button>
      </Stack>
    </Drawer>
  );
};

export const VersionsSheet: React.FC<{
  open: boolean;
  versions: PhotoVersion[];
  onSaveVersion: (name: string) => void;
  onApplyVersion: (versionId: string) => void;
  onDeleteVersion: (versionId: string) => void;
  onClose: () => void;
}> = ({ open, versions, onSaveVersion, onApplyVersion, onDeleteVersion, onClose }) => {
  const [name, setName] = useState("");

  return (
    <Drawer
      anchor="bottom"
      open={open}
      onClose={onClose}
      PaperProps={{
        sx: {
          px: 2,
          pt: 1,
          pb: "calc(16px + var(--safe-bottom))",
        },
      }}
    >
      <Box sx={{ display: "flex", justifyContent: "center", pb: 1 }}>
        <Box sx={{ width: 36, height: 4, borderRadius: 999, bgcolor: "divider" }} />
      </Box>

      <Stack spacing={1.25}>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Stack direction="row" spacing={0.75} alignItems="center">
            <HistoryRoundedIcon sx={{ fontSize: 18, color: "primary.main" }} />
            <Typography variant="h6" sx={{ fontSize: 14.5 }}>
              Photo Versions ({versions.length})
            </Typography>
          </Stack>
          <IconButton onClick={onClose}>
            <CloseRoundedIcon fontSize="small" />
          </IconButton>
        </Box>

        <Stack direction="row" spacing={0.75}>
          <TextField
            fullWidth
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Version name (e.g. Warm Film, B&W)..."
          />
          <Button
            variant="contained"
            startIcon={<AddRoundedIcon />}
            sx={{ flexShrink: 0, px: 1.75 }}
            onClick={() => {
              onSaveVersion(name);
              setName("");
            }}
          >
            Save
          </Button>
        </Stack>

        <List dense disablePadding sx={{ maxHeight: "38vh", overflowY: "auto" }}>
          {versions.length === 0 ? (
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: "block", textAlign: "center", py: 2 }}
            >
              No saved versions yet. Save the current look to compare multiple grades non-destructively.
            </Typography>
          ) : (
            versions.map((v) => (
              <ListItem
                key={v.id}
                disablePadding
                sx={{
                  mb: 0.75,
                  borderRadius: 2,
                  bgcolor: "background.default",
                  border: "1px solid",
                  borderColor: "divider",
                  pr: 0.75,
                }}
                secondaryAction={
                  <Stack direction="row" spacing={0.5} alignItems="center">
                    <Button
                      variant="outlined"
                      sx={{ px: 1, py: 0.3, fontSize: 11 }}
                      onClick={() => {
                        onApplyVersion(v.id);
                        onClose();
                      }}
                    >
                      Load
                    </Button>
                    <IconButton size="small" color="error" onClick={() => onDeleteVersion(v.id)}>
                      <DeleteOutlineRoundedIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                }
              >
                <ListItemButton
                  onClick={() => {
                    onApplyVersion(v.id);
                    onClose();
                  }}
                  sx={{ borderRadius: 2, pr: 11 }}
                >
                  <ListItemText
                    primary={v.name}
                    secondary={new Date(v.createdAt).toLocaleString()}
                    primaryTypographyProps={{ fontSize: 12.5, fontWeight: 600 }}
                    secondaryTypographyProps={{ fontSize: 10 }}
                  />
                </ListItemButton>
              </ListItem>
            ))
          )}
        </List>
      </Stack>
    </Drawer>
  );
};
