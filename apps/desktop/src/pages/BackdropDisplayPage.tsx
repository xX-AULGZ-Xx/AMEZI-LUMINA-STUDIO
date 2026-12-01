import React, { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Maximize2, Sparkles } from "lucide-react";
import { studioApi, type BackdropSlideshowFeed } from "../api/client";

/**
 * Phase 52: SiKram-Style Fullscreen Live Slideshow Display (/backdrop-display)
 * Fullscreen Hero Photo (100%) + Floating Frosted-Glass Immich Album QR Card at bottom-right.
 * Designed to run on a 2nd monitor, TV, or projector at weddings & live events.
 */
export const BackdropDisplayPage: React.FC = () => {
  const [feed, setFeed] = useState<BackdropSlideshowFeed | null>(null);
  const [idx, setIdx] = useState(0);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const lastRevRef = useRef<number>(-1);

  // Poll live slideshow feed every 1.5s
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const res = await studioApi.getBackdropSlideshowFeed();
        if (!alive) return;
        setFeed(res);
        // Jump immediately to newest photo whenever a new shot is approved!
        if (res.revision !== lastRevRef.current && res.photos.length > 0) {
          lastRevRef.current = res.revision;
          setIdx(0);
        }
      } catch {
        // ignore transient network errors
      }
    };
    void poll();
    const timer = window.setInterval(poll, 1500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  // Auto-cycle through approved event photos when idle
  useEffect(() => {
    const count = feed?.photos.length ?? 0;
    if (count <= 1) return;
    const ms = Math.max(2000, (feed?.intervalSec ?? 6) * 1000);
    const t = window.setInterval(() => {
      setIdx((prev) => (prev + 1) % count);
    }, ms);
    return () => window.clearInterval(t);
  }, [feed?.photos.length, feed?.intervalSec]);

  // Offline crisp QR Code from Immich Shared Album link
  useEffect(() => {
    const url = feed?.shareUrl?.trim();
    if (!url) {
      setQrDataUrl("");
      return;
    }
    QRCode.toDataURL(url, { width: 260, margin: 2, color: { dark: "#0f172a", light: "#ffffff" } })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(""));
  }, [feed?.shareUrl]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      void document.exitFullscreen?.().catch(() => {});
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "f") toggleFullscreen();
      if (e.key === "ArrowRight" && feed && feed.photos.length > 0) {
        setIdx((p) => (p + 1) % feed.photos.length);
      }
      if (e.key === "ArrowLeft" && feed && feed.photos.length > 0) {
        setIdx((p) => (p - 1 + feed.photos.length) % feed.photos.length);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [feed]);

  const activePhoto = feed && feed.photos.length > 0 ? feed.photos[idx % feed.photos.length] : null;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "#05070c",
        color: "#f8fafc",
        overflow: "hidden",
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      {/* Fullscreen Hero Photo */}
      {activePhoto ? (
        <div
          key={activePhoto.id}
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            animation: "backdropFadeIn 0.65s ease-out",
          }}
        >
          {/* Subtle blurred ambient backdrop fill */}
          <img
            src={studioApi.backdropRenderUrl(activePhoto.imageUrl)}
            alt=""
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              filter: "blur(36px) brightness(0.32)",
              transform: "scale(1.08)",
            }}
          />
          <img
            src={studioApi.backdropRenderUrl(activePhoto.imageUrl)}
            alt={activePhoto.fileName}
            style={{
              position: "relative",
              maxWidth: "100%",
              maxHeight: "100%",
              objectFit: "contain",
              boxShadow: "0 24px 80px rgba(0,0,0,0.7)",
            }}
          />
        </div>
      ) : (
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 14,
            background: "radial-gradient(circle at center, #111827 0%, #05070c 100%)",
          }}
        >
          <Sparkles size={42} color="#38bdf8" />
          <div style={{ fontSize: 32, fontWeight: 800, letterSpacing: "-0.02em" }}>
            {feed?.eventName || "AMEZI Lumina Live Backdrop"}
          </div>
          <div style={{ fontSize: 16, color: "#94a3b8" }}>
            Waiting for the first live photo...
          </div>
        </div>
      )}

      {/* Subtle top-left Event Badge */}
      <div
        style={{
          position: "absolute",
          top: 20,
          left: 24,
          padding: "8px 16px",
          borderRadius: 999,
          background: "rgba(15, 23, 42, 0.55)",
          backdropFilter: "blur(14px)",
          border: "1px solid rgba(255,255,255,0.14)",
          display: "flex",
          alignItems: "center",
          gap: 10,
          fontSize: 13,
          fontWeight: 600,
        }}
      >
        <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#22c55e", boxShadow: "0 0 10px #22c55e" }} />
        <span>{feed?.eventName || "Live Backdrop"}</span>
        {feed && feed.total > 0 && (
          <span style={{ color: "#94a3b8", fontWeight: 500 }}>· {feed.total} photos</span>
        )}
      </div>

      {/* Subtle Fullscreen toggle top-right */}
      <button
        onClick={toggleFullscreen}
        title="Toggle Fullscreen (F)"
        style={{
          position: "absolute",
          top: 20,
          right: 24,
          padding: "8px 12px",
          borderRadius: 999,
          background: "rgba(15, 23, 42, 0.45)",
          backdropFilter: "blur(12px)",
          border: "1px solid rgba(255,255,255,0.14)",
          color: "#e2e8f0",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          gap: 6,
          fontSize: 12,
        }}
      >
        <Maximize2 size={14} /> Fullscreen
      </button>

      {/* Floating Frosted-Glass QR Card at Bottom-Right */}
      {qrDataUrl && (
        <div
          style={{
            position: "absolute",
            right: 26,
            bottom: 26,
            padding: 14,
            borderRadius: 18,
            background: "rgba(15, 23, 42, 0.68)",
            backdropFilter: "blur(18px)",
            border: "1px solid rgba(255,255,255,0.2)",
            boxShadow: "0 18px 48px rgba(0,0,0,0.55)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 8,
            maxWidth: 210,
          }}
        >
          <img
            src={qrDataUrl}
            alt="Scan to download photos"
            style={{ width: 164, height: 164, borderRadius: 10, background: "#fff", padding: 4, display: "block" }}
          />
          <div style={{ fontSize: 13, fontWeight: 700, textAlign: "center", color: "#fff" }}>
            สแกนรับรูปทันที
          </div>
          <div style={{ fontSize: 11, color: "#cbd5e1", textAlign: "center", lineHeight: 1.3 }}>
            {feed?.albumName || feed?.eventName || "Scan QR to Download"}
          </div>
        </div>
      )}

      <style>{`
        @keyframes backdropFadeIn {
          from { opacity: 0; transform: scale(1.015); }
          to { opacity: 1; transform: scale(1); }
        }
      `}</style>
    </div>
  );
};
