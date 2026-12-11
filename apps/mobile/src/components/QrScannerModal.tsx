import React, { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import CameraAltRoundedIcon from "@mui/icons-material/CameraAltRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import ImageRoundedIcon from "@mui/icons-material/ImageRounded";
import QrCodeScannerRoundedIcon from "@mui/icons-material/QrCodeScannerRounded";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import jsQR from "jsqr";

interface QrScannerModalProps {
  open: boolean;
  title?: string;
  onScan: (rawText: string) => void;
  onClose: () => void;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<Array<{ rawValue?: string }>>;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  open,
  title = "Scan PC Pairing QR Code",
  onScan,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scannedRef = useRef(false);
  const [cameraError, setCameraError] = useState<string>("");
  const [statusText, setStatusText] = useState<string>("Starting rear camera...");

  useEffect(() => {
    if (!open) return;
    scannedRef.current = false;
    setCameraError("");
    setStatusText("Starting rear camera...");

    let stream: MediaStream | null = null;
    let timerId: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    const finishScan = (value: string) => {
      if (scannedRef.current || !value.trim()) return;
      scannedRef.current = true;
      if (Capacitor.isNativePlatform()) {
        void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
      }
      onScan(value.trim());
    };

    const startCamera = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError("Camera API not available in this WebView. Use 'Scan from Image' below.");
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        setStatusText("Point camera at the QR code on PC Studio");

        let detector: BarcodeDetectorLike | null = null;
        try {
          const BD = (
            window as unknown as {
              BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
            }
          ).BarcodeDetector;
          if (BD) {
            detector = new BD({ formats: ["qr_code"] });
          }
        } catch {
          detector = null;
        }

        timerId = globalThis.setInterval(async () => {
          if (cancelled || scannedRef.current) return;
          const v = videoRef.current;
          if (!v || v.readyState < 2 || v.videoWidth <= 0) return;

          if (detector) {
            try {
              const hits = await detector.detect(v);
              if (hits && hits.length > 0 && hits[0].rawValue) {
                finishScan(hits[0].rawValue);
                return;
              }
            } catch {
              detector = null;
            }
          }

          const c = canvasRef.current;
          if (!c) return;
          const maxW = 640;
          const scale = Math.min(1, maxW / Math.max(v.videoWidth, v.videoHeight));
          const w = Math.max(1, Math.round(v.videoWidth * scale));
          const h = Math.max(1, Math.round(v.videoHeight * scale));
          if (c.width !== w || c.height !== h) {
            c.width = w;
            c.height = h;
          }
          const ctx = c.getContext("2d", { willReadFrequently: true });
          if (!ctx) return;
          ctx.drawImage(v, 0, 0, w, h);
          const imgData = ctx.getImageData(0, 0, w, h);
          const code = jsQR(imgData.data, w, h, { inversionAttempts: "attemptBoth" });
          if (code && code.data) {
            finishScan(code.data);
          }
        }, 140);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Camera permission denied";
        setCameraError(`Unable to open camera (${msg}). You can pick a QR screenshot instead.`);
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      if (timerId !== null) globalThis.clearInterval(timerId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [open, onScan]);

  const handleImageFile = async (file: File | null) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((res, rej) => {
        const el = new Image();
        el.onload = () => res(el);
        el.onerror = () => rej(new Error("Failed to decode image"));
        el.src = url;
      });
      const maxEdge = 1024;
      const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight, 1));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);
      const code = jsQR(imgData.data, w, h, { inversionAttempts: "attemptBoth" });
      if (code && code.data) {
        onScan(code.data.trim());
      } else {
        setCameraError("No QR code found in the selected image.");
      }
    } catch {
      setCameraError("Failed to read QR image.");
    } finally {
      URL.revokeObjectURL(url);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle
        sx={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          py: 1.25,
          px: 2,
          borderBottom: "1px solid",
          borderColor: "divider",
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center">
          <QrCodeScannerRoundedIcon sx={{ color: "primary.main", fontSize: 20 }} />
          <Typography variant="h6" sx={{ fontSize: 15 }}>
            {title}
          </Typography>
        </Stack>
        <IconButton onClick={onClose}>
          <CloseRoundedIcon fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ p: 0, bgcolor: "#000", position: "relative" }}>
        <Box
          sx={{
            position: "relative",
            width: "100%",
            aspectRatio: "4 / 3",
            minHeight: 260,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            overflow: "hidden",
          }}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
          <canvas ref={canvasRef} style={{ display: "none" }} />

          {!cameraError && (
            <Box
              sx={{
                position: "absolute",
                width: 210,
                height: 210,
                border: "2px solid",
                borderColor: "primary.main",
                borderRadius: 3,
                boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
                pointerEvents: "none",
              }}
            />
          )}

          {cameraError && (
            <Box sx={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", p: 2 }}>
              <Alert
                severity="warning"
                icon={<CameraAltRoundedIcon />}
                sx={{ maxWidth: 320, borderRadius: 2 }}
              >
                {cameraError}
              </Alert>
            </Box>
          )}
        </Box>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{
            display: "block",
            textAlign: "center",
            py: 1,
            px: 1.5,
            bgcolor: "background.paper",
            borderTop: "1px solid",
            borderColor: "divider",
          }}
        >
          {statusText}
        </Typography>
      </DialogContent>

      <DialogActions sx={{ px: 2, py: 1.25, gap: 1 }}>
        <Button
          fullWidth
          variant="outlined"
          startIcon={<ImageRoundedIcon fontSize="small" />}
          onClick={() => fileInputRef.current?.click()}
        >
          Scan from Image
        </Button>
        <Button variant="outlined" onClick={onClose}>
          Cancel
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => void handleImageFile(e.target.files?.[0] ?? null)}
        />
      </DialogActions>
    </Dialog>
  );
};
