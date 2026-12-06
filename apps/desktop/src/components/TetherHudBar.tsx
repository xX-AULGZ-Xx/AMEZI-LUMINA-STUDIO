import React, { useEffect, useState } from "react";
import {
  Camera,
  Download,
  ExternalLink,
  Pause,
  Play,
  Settings2,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import { studioApi } from "../api/client";
import { openNativeSecondaryWindow } from "../utils/nativeBridge";
import type { TetherCopyMode, TetherStatus } from "../types/studio";

interface TetherHudBarProps {
  status: TetherStatus;
  chimeEnabled: boolean;
  onToggleChime: () => void;
  onStatusChange: (st: TetherStatus) => void;
  onOpenSettings: () => void;
}

export const TetherHudBar: React.FC<TetherHudBarProps> = ({
  status,
  chimeEnabled,
  onToggleChime,
  onStatusChange,
  onOpenSettings,
}) => {
  const [capturing, setCapturing] = useState(false);
  const [pullingUsb, setPullingUsb] = useState(false);
  const [captureErr, setCaptureErr] = useState<string | null>(null);
  const [camProps, setCamProps] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!status.active || status.sourceMode !== "digicamcontrol") return;
    let alive = true;
    const poll = () => {
      studioApi
        .getTetherCameraProps()
        .then((res) => {
          if (alive && res.connected) setCamProps(res.props);
        })
        .catch(() => {});
    };
    poll();
    const id = window.setInterval(poll, 4000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [status.active, status.sourceMode]);

  const canRemoteCapture =
    status.sourceMode === "digicamcontrol" ||
    status.sourceMode === "canon_edsdk" ||
    status.sourceMode === "wifi_ccapi" ||
    status.sourceMode === "wifi_ptpip";

  // F12 remote capture shortcut when digiCamControl or Canon CCAPI WiFi tether is active
  useEffect(() => {
    if (!status.active || !canRemoteCapture) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F12") {
        e.preventDefault();
        void handleCapture();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [status.active, canRemoteCapture]);

  if (!status.active) return null;

  const handleCapture = async () => {
    if (capturing) return;
    setCapturing(true);
    setCaptureErr(null);
    try {
      await studioApi.triggerTetherCapture();
    } catch (e) {
      setCaptureErr(String(e));
      window.setTimeout(() => setCaptureErr(null), 4000);
    } finally {
      setCapturing(false);
    }
  };

  const shot = status.lastShot;
  const exifParts: string[] = [];
  if (shot?.focalLength) exifParts.push(`${shot.focalLength}mm`);
  if (shot?.aperture) exifParts.push(`f/${shot.aperture}`);
  if (shot?.shutter) exifParts.push(`${shot.shutter}s`);
  if (shot?.iso) exifParts.push(`ISO ${shot.iso}`);

  const isPaused = Boolean(status.paused);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        padding: "5px 12px",
        background: isPaused ? "rgba(120, 53, 15, 0.35)" : "rgba(6, 78, 59, 0.32)",
        borderBottom: isPaused
          ? "1px solid rgba(251, 191, 36, 0.35)"
          : "1px solid rgba(52, 211, 153, 0.35)",
        fontSize: 11.5,
        flexWrap: "wrap",
      }}
    >
      {/* Left: Live Status + Camera/Session + Shot Count + Live EXIF */}
      <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flexWrap: "wrap" }}>
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            fontWeight: 700,
            color: isPaused ? "#fbbf24" : "#34d399",
            letterSpacing: "0.04em",
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: isPaused ? "#fbbf24" : "#34d399",
              boxShadow: isPaused ? "none" : "0 0 8px #34d399",
            }}
          />
          {isPaused ? "TETHER PAUSED" : "TETHER LIVE"}
        </span>

        {status.cameraName && (
          <span style={{ color: "var(--text-1)", fontWeight: 600 }}>{status.cameraName}</span>
        )}
        {status.sourceMode === "canon_edsdk" && status.edsdkConnected && (
          <span
            style={{
              padding: "1px 6px",
              borderRadius: 4,
              background: "rgba(52,211,153,0.18)",
              border: "1px solid rgba(52,211,153,0.45)",
              color: "#34d399",
              fontSize: 10,
              fontWeight: 700,
            }}
          >
            EOS EDSDK
          </span>
        )}
        {status.sourceMode === "wifi_ptpip" && status.wifiInfo?.sdioReady && (
          <span
            style={{
              padding: "1px 6px",
              borderRadius: 4,
              background: "rgba(52,211,153,0.18)",
              border: "1px solid rgba(52,211,153,0.45)",
              color: "#34d399",
              fontSize: 10,
              fontWeight: 700,
            }}
            title="Sony SDIO PC Remote active (-PC- White)"
          >
            PC-REMOTE
          </span>
        )}
        {status.sessionName && (
          <span style={{ color: "#7dd3fc" }}>· {status.sessionName}</span>
        )}

        <span
          style={{
            padding: "1px 7px",
            borderRadius: 999,
            background: "rgba(255,255,255,0.08)",
            color: "#fff",
            fontWeight: 600,
          }}
        >
          {status.importedCount} shots
        </span>

        {status.lastFile && (
          <span style={{ color: "var(--text-2)" }}>
            Last: <b style={{ color: "var(--text-1)" }}>{status.lastFile}</b>
            {exifParts.length > 0 && (
              <span style={{ marginLeft: 8, color: "#93c5fd" }}>{exifParts.join(" · ")}</span>
            )}
          </span>
        )}

        {captureErr && <span style={{ color: "#f87171" }}>{captureErr}</span>}
      </div>

      {/* Right: Remote Capture / Manual USB Pull + Quick Controls */}
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        {status.sourceMode === "usb_wpd" && status.wpdAutoPoll === false && (
          <button
            className="btn btn-primary"
            style={{ padding: "3px 9px", fontSize: 11 }}
            disabled={pullingUsb || isPaused}
            onClick={async () => {
              setPullingUsb(true);
              try {
                await studioApi.pullUsbTetherShots();
              } catch (e) {
                setCaptureErr(String(e));
                window.setTimeout(() => setCaptureErr(null), 4000);
              } finally {
                setPullingUsb(false);
              }
            }}
            title="Pull newly shot photos from Canon USB camera (Anti-BUSY safe mode)"
          >
            <Download size={12} /> {pullingUsb ? "Pulling..." : "Pull USB"}
          </button>
        )}
        {canRemoteCapture && (
          <>
            {status.sourceMode === "digicamcontrol" && camProps.iso && (
              <span style={{ fontSize: 10.5, color: "var(--text-2)" }}>
                ISO {camProps.iso} · {camProps.aperture || ""} · {camProps.shutter || ""}
              </span>
            )}
            <button
              className="btn btn-primary"
              style={{ padding: "3px 9px", fontSize: 11 }}
              disabled={capturing || isPaused}
              onClick={() => void handleCapture()}
              title="Trigger Remote Camera Shutter (F12)"
            >
              <Camera size={12} /> {capturing ? "Shooting..." : "Capture (F12)"}
            </button>
          </>
        )}

        <select
          className="zoom-select"
          style={{ fontSize: 11, padding: "2px 6px" }}
          title="Next Capture Adjustments"
          value={status.copyMode || "none"}
          onChange={async (e) => {
            const st = await studioApi.updateTetherConfig({
              copyMode: e.target.value as TetherCopyMode,
            });
            onStatusChange(st);
          }}
        >
          <option value="none">Next: None</option>
          <option value="last_shot">Next: Copy Last</option>
          <option value="active_photo">Next: Copy Active</option>
          <option value="preset">Next: Preset</option>
        </select>

        <button
          className={`btn ${status.autoJump ? "btn-primary" : ""}`}
          style={{ padding: "3px 7px", fontSize: 11 }}
          onClick={async () => {
            const st = await studioApi.updateTetherConfig({ autoJump: !status.autoJump });
            onStatusChange(st);
          }}
          title="Auto-Jump to each incoming shot"
        >
          Auto-Jump
        </button>

        <button
          className="btn"
          style={{ padding: "3px 6px" }}
          onClick={onToggleChime}
          title={chimeEnabled ? "Mute shutter chime" : "Enable shutter chime"}
        >
          {chimeEnabled ? <Volume2 size={12} color="#34d399" /> : <VolumeX size={12} />}
        </button>

        <button
          className="btn"
          style={{ padding: "3px 7px", fontSize: 11 }}
          onClick={() => void openNativeSecondaryWindow("tether")}
          title="Open Fullscreen Client Live Monitor (/tether-monitor)"
        >
          <ExternalLink size={11} /> Monitor
        </button>

        <button
          className="btn"
          style={{ padding: "3px 7px", fontSize: 11 }}
          onClick={async () => {
            const st = await studioApi.updateTetherConfig({ paused: !isPaused });
            onStatusChange(st);
          }}
          title={isPaused ? "Resume Tethering" : "Pause Tethering"}
        >
          {isPaused ? <Play size={11} color="#34d399" /> : <Pause size={11} color="#fbbf24" />}
          {isPaused ? "Resume" : "Pause"}
        </button>

        <button
          className="btn"
          style={{ padding: "3px 6px" }}
          onClick={onOpenSettings}
          title="Tether Session Settings"
        >
          <Settings2 size={12} />
        </button>

        <button
          className="btn"
          style={{ padding: "3px 7px", fontSize: 11, color: "#f87171" }}
          onClick={async () => {
            const st = await studioApi.stopTether();
            onStatusChange(st);
          }}
          title="Stop Live Tethering"
        >
          <Square size={10} fill="currentColor" /> Stop
        </button>
      </div>
    </div>
  );
};
