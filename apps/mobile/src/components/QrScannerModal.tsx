import React, { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import jsQR from "jsqr";
import { Camera, Image as ImageIcon, QrCode, X } from "lucide-react";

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

        // Try Chromium native BarcodeDetector if present, with jsQR fallback
        let detector: BarcodeDetectorLike | null = null;
        try {
          const BD = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike })
            .BarcodeDetector;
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
              detector = null; // fall back to jsQR cleanly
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

  if (!open) return null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1100,
        background: "rgba(4, 7, 12, 0.96)",
        display: "flex",
        flexDirection: "column",
        paddingTop: "var(--safe-top)",
        paddingBottom: "var(--safe-bottom)",
      }}
    >
      <header className="mobile-header">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <QrCode size={17} color="var(--accent)" />
          <h1>{title}</h1>
        </div>
        <button className="btn" style={{ padding: "6px 8px" }} onClick={onClose}>
          <X size={15} />
        </button>
      </header>

      <div
        style={{
          flex: 1,
          minHeight: 0,
          position: "relative",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          background: "#000",
        }}
      >
        <video
          ref={videoRef}
          playsInline
          muted
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
        <canvas ref={canvasRef} style={{ display: "none" }} />

        {/* Viewfinder Reticle */}
        {!cameraError && (
          <div
            style={{
              position: "absolute",
              width: "min(68vw, 68vh, 260px)",
              height: "min(68vw, 68vh, 260px)",
              border: "2px solid var(--accent)",
              borderRadius: 16,
              boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.45)",
              pointerEvents: "none",
            }}
          />
        )}

        {cameraError && (
          <div
            className="card"
            style={{
              position: "absolute",
              maxWidth: 320,
              margin: 16,
              alignItems: "center",
              textAlign: "center",
            }}
          >
            <Camera size={28} color="var(--accent)" />
            <div style={{ fontSize: 12.5, color: "var(--text-1)", lineHeight: 1.5 }}>{cameraError}</div>
          </div>
        )}
      </div>

      <div
        style={{
          padding: "12px 14px",
          background: "var(--bg-1)",
          borderTop: "1px solid var(--border)",
          display: "flex",
          flexDirection: "column",
          gap: 8,
          alignItems: "center",
        }}
      >
        <div style={{ fontSize: 12, color: "var(--text-2)" }}>{statusText}</div>
        <div style={{ display: "flex", gap: 8, width: "100%", maxWidth: 360 }}>
          <button className="btn" style={{ flex: 1 }} onClick={() => fileInputRef.current?.click()}>
            <ImageIcon size={14} /> Scan from Image
          </button>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => void handleImageFile(e.target.files?.[0] ?? null)}
        />
      </div>
    </div>
  );
};
