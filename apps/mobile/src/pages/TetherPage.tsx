import React, { useEffect, useRef, useState } from "react";
import CameraAltRoundedIcon from "@mui/icons-material/CameraAltRounded";
import FolderOpenRoundedIcon from "@mui/icons-material/FolderOpenRounded";
import QrCode2RoundedIcon from "@mui/icons-material/QrCode2Rounded";
import RefreshRoundedIcon from "@mui/icons-material/RefreshRounded";
import SensorsRoundedIcon from "@mui/icons-material/SensorsRounded";
import UploadFileRoundedIcon from "@mui/icons-material/UploadFileRounded";
import UsbRoundedIcon from "@mui/icons-material/UsbRounded";
import WifiRoundedIcon from "@mui/icons-material/WifiRounded";
import {
  AppBar,
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Chip,
  FormControl,
  FormControlLabel,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Toolbar,
  Typography,
} from "@mui/material";
import QRCode from "qrcode";
import { MobileTether } from "../plugins/mobileTether";
import { useMobileStore } from "../stores/mobileStore";
import type { TetherChannel, TetherFileFilter } from "../types/mobile";

export const TetherPage: React.FC = () => {
  const {
    tether,
    updateTether,
    rawEngine,
    pcHybrid,
    updatePcHybrid,
    transferQueueCount,
    presets,
    immich,
    photos,
    addPhotosFromFiles,
    setActivePhotoId,
    setActiveTab,
    showToast,
  } = useMobileStore();
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [deviceIps, setDeviceIps] = useState<string[]>([]);
  const [usbCameras, setUsbCameras] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const testInputRef = useRef<HTMLInputElement | null>(null);

  const refreshHardware = async () => {
    try {
      const [ips, cams] = await Promise.all([
        MobileTether.getDeviceIps(),
        MobileTether.listUsbCameras(),
      ]);
      setDeviceIps(ips);
      setUsbCameras(cams);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void refreshHardware();
  }, [tether.channel]);

  useEffect(() => {
    if (!immich.shareUrl) {
      setQrDataUrl("");
      return;
    }
    void QRCode.toDataURL(immich.shareUrl, { width: 220, margin: 2 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(""));
  }, [immich.shareUrl]);

  const handleToggleTether = async () => {
    setBusy(true);
    try {
      if (tether.active) {
        await MobileTether.stopTether();
        updateTether({ active: false, statusDetail: "Stopped" });
        showToast("Tether stopped", "info");
      } else {
        const res = await MobileTether.startTether({
          channel: tether.channel,
          fileFilter: tether.fileFilter,
          rawDecodeMode: rawEngine.decodeMode,
          rawMaxPreviewEdge: tether.fastTetherMode ? 1600 : rawEngine.previewMaxEdge,
          rawMinEmbeddedEdge: rawEngine.minEmbeddedEdge,
          autoRotateExif: rawEngine.autoRotateExif,
          ftpPort: tether.ftpPort,
          ftpUser: tether.ftpUser,
          ftpPass: tether.ftpPass,
          ccapiHost: tether.ccapiHost,
          watchedFolder: tether.watchedFolder,
        });
        updateTether({
          active: res.active,
          statusDetail:
            tether.channel === "wifi_ftp"
              ? `FTP :${res.boundPort || tether.ftpPort} active`
              : `Listening (${tether.channel})`,
        });
        showToast(`Tether started (${tether.channel.replace("_", " ").toUpperCase()})`, "success");
        void refreshHardware();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to toggle tether", "error");
    } finally {
      setBusy(false);
    }
  };

  const handleReconnectUsb = async () => {
    setBusy(true);
    try {
      await MobileTether.stopTether();
      updateTether({ active: false, statusDetail: "Reconnecting USB-C OTG..." });
      await new Promise((r) => window.setTimeout(r, 350));
      const res = await MobileTether.startTether({
        channel: "usb_otg",
        fileFilter: tether.fileFilter,
        rawDecodeMode: rawEngine.decodeMode,
        rawMaxPreviewEdge: tether.fastTetherMode ? 1600 : rawEngine.previewMaxEdge,
        rawMinEmbeddedEdge: rawEngine.minEmbeddedEdge,
        autoRotateExif: rawEngine.autoRotateExif,
        ftpPort: tether.ftpPort,
        ftpUser: tether.ftpUser,
        ftpPass: tether.ftpPass,
        ccapiHost: tether.ccapiHost,
        watchedFolder: tether.watchedFolder,
      });
      updateTether({
        active: res.active,
        statusDetail: "Reconnecting USB-C OTG...",
      });
      showToast("Reconnecting USB-C OTG camera...", "info");
      void refreshHardware();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "USB reconnect failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const tetherPhotos = photos.filter((p) => p.source !== "gallery");

  const channels: Array<{ id: TetherChannel; label: string; desc: string; icon: React.ReactElement }> = [
    {
      id: "wifi_ftp",
      label: "WiFi FTP / CCAPI",
      desc: `Built-in FTP :${tether.ftpPort} + Canon / Sony / Nikon WiFi`,
      icon: <WifiRoundedIcon sx={{ fontSize: 20 }} />,
    },
    {
      id: "usb_otg",
      label: "USB-C OTG",
      desc: "Direct PTP/MTP Sony · Canon · Nikon · Fuji",
      icon: <UsbRoundedIcon sx={{ fontSize: 20 }} />,
    },
    {
      id: "watched_folder",
      label: "Watched Folder",
      desc: "Auto-pull from DCIM / SD Reader / Camera App",
      icon: <FolderOpenRoundedIcon sx={{ fontSize: 20 }} />,
    },
  ];

  const primaryIp = deviceIps[0] ?? "192.168.43.1";

  return (
    <Box sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <AppBar position="static">
        <Toolbar variant="dense" sx={{ justifyContent: "space-between", gap: 1 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
            <SensorsRoundedIcon
              sx={{ fontSize: 20, color: tether.active ? "success.main" : "primary.main", flexShrink: 0 }}
            />
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="h6" noWrap sx={{ lineHeight: 1.2 }}>
                Tether Studio
              </Typography>
              <Typography
                variant="caption"
                noWrap
                sx={{
                  display: "block",
                  fontSize: 10,
                  color: tether.active ? "success.main" : "text.secondary",
                }}
              >
                {tether.active ? tether.statusDetail || "Listening..." : "Ready · Background Foreground Service"}
              </Typography>
            </Box>
          </Stack>

          <Stack direction="row" spacing={0.75} alignItems="center" sx={{ flexShrink: 0 }}>
            {transferQueueCount > 0 && (
              <Chip label={`Queue: ${transferQueueCount}`} color="primary" variant="outlined" sx={{ height: 24 }} />
            )}
            <Button
              variant={tether.active ? "outlined" : "contained"}
              color={tether.active ? "error" : "primary"}
              disabled={busy}
              onClick={() => void handleToggleTether()}
              sx={{ px: 1.5 }}
            >
              {busy ? "..." : tether.active ? "Stop Tether" : "Start Tether"}
            </Button>
          </Stack>
        </Toolbar>
      </AppBar>

      <div className="scroll-body">
        <div className="landscape-two-col">
          {/* Channel Selector */}
          <Card>
            <CardContent>
              <Stack spacing={1.25}>
                <Typography variant="overline" color="text.secondary">
                  Connection Channel
                </Typography>

                <Stack spacing={0.75}>
                  {channels.map(({ id, label, desc, icon }) => {
                    const active = tether.channel === id;
                    return (
                      <Card
                        key={id}
                        variant="outlined"
                        sx={{
                          borderColor: active ? "primary.main" : "divider",
                          bgcolor: active ? "rgba(56, 189, 248, 0.12)" : "background.default",
                          opacity: tether.active && !active ? 0.55 : 1,
                        }}
                      >
                        <CardActionArea
                          disabled={tether.active}
                          onClick={() => updateTether({ channel: id })}
                          sx={{ px: 1.5, py: 1 }}
                        >
                          <Stack direction="row" spacing={1.25} alignItems="center">
                            <Box sx={{ color: active ? "primary.main" : "text.secondary", display: "flex" }}>
                              {icon}
                            </Box>
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <Typography variant="subtitle2" sx={{ fontSize: 13 }}>
                                {label}
                              </Typography>
                              <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontSize: 11 }}>
                                {desc}
                              </Typography>
                            </Box>
                          </Stack>
                        </CardActionArea>
                      </Card>
                    );
                  })}
                </Stack>

                <Box>
                  <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, display: "block", mb: 0.6 }}>
                    Tether File Filter (Native Skip)
                  </Typography>
                  <ToggleButtonGroup
                    exclusive
                    fullWidth
                    disabled={tether.active}
                    value={tether.fileFilter}
                    onChange={(_, val: TetherFileFilter | null) => {
                      if (val) updateTether({ fileFilter: val });
                    }}
                  >
                    <ToggleButton value="all">All (RAW+JPG)</ToggleButton>
                    <ToggleButton value="jpeg_only">JPEG Only</ToggleButton>
                    <ToggleButton value="raw_only">RAW Only</ToggleButton>
                  </ToggleButtonGroup>
                </Box>
              </Stack>
            </CardContent>
          </Card>

          {/* Channel-Specific Setup */}
          {tether.channel === "wifi_ftp" && (
            <Card>
              <CardContent>
                <Stack spacing={1.25}>
                  <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <Typography variant="overline" color="text.secondary">
                      Camera FTP Settings
                    </Typography>
                    <Button
                      variant="outlined"
                      startIcon={<RefreshRoundedIcon sx={{ fontSize: 14 }} />}
                      onClick={() => void refreshHardware()}
                    >
                      Refresh IP
                    </Button>
                  </Box>

                  <Box
                    sx={{
                      p: 1.25,
                      borderRadius: 2,
                      bgcolor: "background.default",
                      border: "1px solid",
                      borderColor: "divider",
                      fontFamily: "monospace",
                      fontSize: 12,
                      color: "primary.main",
                    }}
                  >
                    Host: {primaryIp} · Port: {tether.ftpPort}
                    <br />
                    User: {tether.ftpUser} · Pass: {tether.ftpPass}
                  </Box>

                  <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 0.75 }}>
                    <TextField
                      label="Port"
                      type="number"
                      value={tether.ftpPort}
                      onChange={(e) => updateTether({ ftpPort: Number(e.target.value) || 2121 })}
                    />
                    <TextField
                      label="User"
                      value={tether.ftpUser}
                      onChange={(e) => updateTether({ ftpUser: e.target.value })}
                    />
                    <TextField
                      label="Password"
                      value={tether.ftpPass}
                      onChange={(e) => updateTether({ ftpPass: e.target.value })}
                    />
                  </Box>

                  <TextField
                    label="Canon CCAPI Camera IP (Optional)"
                    placeholder="e.g. 192.168.1.2 (leave blank for FTP only)"
                    value={tether.ccapiHost}
                    onChange={(e) => updateTether({ ccapiHost: e.target.value })}
                    fullWidth
                  />

                  <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.45 }}>
                    Nikon Z6II / Z7II / Z8 / Z9 / Zf / D6 / D780: ตั้งค่า <b>Connect to FTP Server</b> บนตัวกล้องให้ชี้มาที่ Host &amp; Port ด้านบนเพื่อส่งภาพเข้าแอปแบบไร้สายได้ทันที
                  </Typography>
                </Stack>
              </CardContent>
            </Card>
          )}

          {tether.channel === "usb_otg" && (
            <Card>
              <CardContent>
                <Stack spacing={1.25}>
                  <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <Typography variant="overline" color="text.secondary">
                      USB-C OTG Cameras (Anti-BUSY)
                    </Typography>
                    <Button
                      variant="outlined"
                      startIcon={<RefreshRoundedIcon sx={{ fontSize: 14 }} />}
                      onClick={() => void refreshHardware()}
                    >
                      Scan USB
                    </Button>
                  </Box>

                  {usbCameras.length === 0 ? (
                    <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5 }}>
                      Plug your camera via USB-C OTG cable, then tap Scan USB or Start Tether.
                      <br />• <b>Sony Alpha/ZV/FX:</b> ตั้ง <b>USB Connection Mode → PC Remote</b> (และ{" "}
                      <b>Save Dest. → PC+Camera</b>) หากจอกล้องขึ้นให้กด <b>Pairing / OK</b> ให้กดยืนยันที่ตัวกล้อง (แอปรอได้ 30 วิ) หน้าจอ <code>-PC-</code> จะเปลี่ยนเป็นสีขาวและดึงภาพสดอัตโนมัติ
                      <br />• <b>Canon EOS (Zero-BUSY) &amp; Nikon (PTP 0x90C7):</b> ทำงานอัตโนมัติโดยไม่ล็อกชัตเตอร์
                    </Typography>
                  ) : (
                    <Stack direction="row" spacing={0.75} flexWrap="wrap">
                      {usbCameras.map((cam, idx) => (
                        <Chip
                          key={idx}
                          icon={<UsbRoundedIcon sx={{ fontSize: 14 }} />}
                          label={cam}
                          color="success"
                          variant="outlined"
                        />
                      ))}
                    </Stack>
                  )}

                  {/* Live USB / Sony / Nikon PTP Diagnostic Status */}
                  {tether.statusDetail && tether.statusDetail !== "Idle" && (
                    <Box
                      sx={{
                        px: 1.15,
                        py: 0.75,
                        borderRadius: 1.5,
                        border: "1px solid",
                        borderColor: /failed|error|ended|denied/i.test(tether.statusDetail)
                          ? "error.main"
                          : /-PC- White|Nikon PTP Ready|connected/i.test(tether.statusDetail)
                            ? "success.main"
                            : "warning.main",
                        bgcolor: /failed|error|ended|denied/i.test(tether.statusDetail)
                          ? "rgba(239,68,68,0.12)"
                          : /-PC- White|Nikon PTP Ready|connected/i.test(tether.statusDetail)
                            ? "rgba(34,197,94,0.12)"
                            : "rgba(245,158,11,0.12)",
                      }}
                    >
                      <Typography
                        variant="caption"
                        sx={{
                          fontFamily: "monospace",
                          fontSize: 11,
                          fontWeight: 600,
                          color: /failed|error|ended|denied/i.test(tether.statusDetail)
                            ? "error.light"
                            : /-PC- White|Nikon PTP Ready|connected/i.test(tether.statusDetail)
                              ? "success.light"
                              : "warning.light",
                          wordBreak: "break-word",
                        }}
                      >
                        PTP Status: {tether.statusDetail}
                      </Typography>
                    </Box>
                  )}

                  {tether.active && (
                    <Stack spacing={0.75}>
                      <Stack direction="row" spacing={1}>
                        <Button
                          fullWidth
                          variant="contained"
                          startIcon={<CameraAltRoundedIcon sx={{ fontSize: 15 }} />}
                          onClick={async () => {
                            const ok = await MobileTether.triggerShutter();
                            showToast(
                              ok ? "Remote Shutter triggered!" : "Remote Shutter requires Sony PC Remote or Nikon PTP",
                              ok ? "success" : "info"
                            );
                          }}
                        >
                          Remote Shutter
                        </Button>
                        <Button
                          fullWidth
                          variant="outlined"
                          startIcon={<RefreshRoundedIcon sx={{ fontSize: 15 }} />}
                          onClick={async () => {
                            const n = await MobileTether.pullUsbNow();
                            showToast(n > 0 ? `Pulled ${n} new shot${n > 1 ? "s" : ""}` : "No new shots found", "info");
                          }}
                        >
                          Pull Now
                        </Button>
                      </Stack>
                      <Button
                        fullWidth
                        size="small"
                        variant="outlined"
                        color="warning"
                        disabled={busy}
                        startIcon={<UsbRoundedIcon sx={{ fontSize: 15 }} />}
                        onClick={() => void handleReconnectUsb()}
                      >
                        Reconnect USB (Reset Sony / Nikon PTP)
                      </Button>
                    </Stack>
                  )}
                </Stack>
              </CardContent>
            </Card>
          )}

          {tether.channel === "watched_folder" && (
            <Card>
              <CardContent>
                <TextField
                  label="Folder Name Filter (blank = all new Gallery photos)"
                  placeholder="e.g. DCIM/Camera or CreatorsApp"
                  value={tether.watchedFolder}
                  onChange={(e) => updateTether({ watchedFolder: e.target.value })}
                  fullWidth
                />
              </CardContent>
            </Card>
          )}

          {/* Automation Pipeline */}
          <Card>
            <CardContent>
              <Stack spacing={1.25}>
                <Typography variant="overline" color="text.secondary">
                  Auto-Shoot Pipeline
                </Typography>

                <FormControl size="small" fullWidth>
                  <InputLabel>Auto-Apply Preset on Arrival</InputLabel>
                  <Select
                    label="Auto-Apply Preset on Arrival"
                    value={tether.autoPresetId}
                    onChange={(e) => updateTether({ autoPresetId: e.target.value })}
                  >
                    <MenuItem value="">None (As Shot)</MenuItem>
                    {presets.map((p) => (
                      <MenuItem key={p.id} value={p.id}>
                        {p.name} ({p.category})
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>

                <FormControlLabel
                  control={
                    <Switch
                      disabled={tether.active}
                      checked={tether.fastTetherMode}
                      onChange={(e) => updateTether({ fastTetherMode: e.target.checked })}
                    />
                  }
                  label={<Typography variant="body2">Fast Tether Mode (1600px Burst · Zero-Lag)</Typography>}
                />

                <FormControlLabel
                  control={
                    <Switch
                      checked={tether.autoUploadImmich}
                      onChange={(e) => updateTether({ autoUploadImmich: e.target.checked })}
                    />
                  }
                  label={<Typography variant="body2">Auto-Upload incoming shots to Immich Album</Typography>}
                />

                <FormControlLabel
                  control={
                    <Switch
                      checked={pcHybrid.autoSyncTetherToPc}
                      onChange={(e) => updatePcHybrid({ autoSyncTetherToPc: e.target.checked })}
                    />
                  }
                  label={<Typography variant="body2">Auto-Send incoming tether shots to PC Studio</Typography>}
                />

                <Button
                  variant="outlined"
                  startIcon={<UploadFileRoundedIcon fontSize="small" />}
                  onClick={() => testInputRef.current?.click()}
                >
                  Test Tether Drop (Simulate Camera Shot)
                </Button>
                <input
                  ref={testInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  style={{ display: "none" }}
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void addPhotosFromFiles(Array.from(e.target.files), tether.channel);
                      e.target.value = "";
                    }
                  }}
                />
              </Stack>
            </CardContent>
          </Card>

          {/* Guest Immich QR */}
          {qrDataUrl && (
            <Card>
              <CardContent sx={{ textAlign: "center" }}>
                <Stack spacing={1} alignItems="center">
                  <Stack direction="row" spacing={0.75} alignItems="center">
                    <QrCode2RoundedIcon sx={{ fontSize: 18, color: "primary.main" }} />
                    <Typography variant="subtitle2">Client / Guest Immich Album QR</Typography>
                  </Stack>
                  <img
                    src={qrDataUrl}
                    alt="Immich Album QR"
                    style={{ width: 170, height: 170, borderRadius: 10, background: "#fff", padding: 6 }}
                  />
                  <Typography variant="caption" color="text.secondary" sx={{ wordBreak: "break-all" }}>
                    {immich.shareUrl}
                  </Typography>
                </Stack>
              </CardContent>
            </Card>
          )}

          {tetherPhotos.length > 0 && (
            <Card>
              <CardContent>
                <Stack spacing={1}>
                  <Typography variant="subtitle2">Recent Tether Shots ({tetherPhotos.length})</Typography>
                  <div className="photo-grid">
                    {tetherPhotos.slice(0, 9).map((p) => (
                      <div
                        key={p.id}
                        className="photo-tile"
                        onClick={() => {
                          setActivePhotoId(p.id);
                          setActiveTab("develop");
                        }}
                      >
                        <img
                          src={p.thumbUrl || p.previewUrl}
                          alt={p.fileName}
                          loading="lazy"
                          decoding="async"
                        />
                      </div>
                    ))}
                  </div>
                </Stack>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </Box>
  );
};
