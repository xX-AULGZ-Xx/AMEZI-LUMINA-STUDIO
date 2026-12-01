import React, { useEffect, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  Rocket,
  X,
} from "lucide-react";
import {
  studioApi,
  type UpdateCheckResult,
  type UpdateDownloadStatus,
} from "../api/client";

interface UpdateModalProps {
  open: boolean;
  updateInfo: UpdateCheckResult | null;
  checking: boolean;
  onCheckNow: () => void;
  onSkipVersion: (version: string) => void;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({
  open,
  updateInfo,
  checking,
  onCheckNow,
  onSkipVersion,
  onClose,
}) => {
  const [dl, setDl] = useState<UpdateDownloadStatus>({
    status: "idle",
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    filePath: null,
    error: null,
  });
  const [launchNotice, setLaunchNotice] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // Hydrate current download status when modal opens
  useEffect(() => {
    if (!open) return;
    setLaunchNotice(null);
    setLaunchError(null);
    studioApi
      .getUpdateDownloadStatus()
      .then(setDl)
      .catch(() => {});
  }, [open]);

  // Poll progress while downloading
  useEffect(() => {
    if (!open || dl.status !== "downloading") return;
    const timer = window.setInterval(() => {
      studioApi
        .getUpdateDownloadStatus()
        .then(setDl)
        .catch(() => {});
    }, 450);
    return () => window.clearInterval(timer);
  }, [open, dl.status]);

  if (!open) return null;

  const hasUpdate = updateInfo?.status === "update_available";
  const canDirectDownload = Boolean(updateInfo?.downloadUrl);

  const handleStartDownload = async () => {
    if (!updateInfo?.downloadUrl) return;
    setLaunchError(null);
    setLaunchNotice(null);
    try {
      const next = await studioApi.startUpdateDownload(
        updateInfo.downloadUrl,
        updateInfo.assetName
      );
      setDl(next);
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : "Failed to start download.");
    }
  };

  const handleCancelDownload = async () => {
    try {
      const next = await studioApi.cancelUpdateDownload();
      setDl(next);
    } catch {
      // ignore
    }
  };

  const handleLaunchInstaller = async () => {
    setLaunchError(null);
    try {
      await studioApi.launchUpdateInstaller();
      setLaunchNotice(
        "Installer launched! Follow the Windows Setup wizard to finish updating AMEZI Lumina Studio."
      );
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : "Failed to launch installer.");
    }
  };

  const publishedDate = updateInfo?.publishedAt
    ? new Date(updateInfo.publishedAt).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "";

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (dl.status !== "downloading") onClose();
      }}
    >
      <div
        className="modal-card"
        style={{ width: "min(540px, 94vw)", gap: 12 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Download size={16} color={hasUpdate ? "#34d399" : "var(--accent)"} />
            <div>
              <h3 style={{ fontSize: 15, margin: 0 }}>
                {hasUpdate ? "Software Update Available" : "Software Update"}
              </h3>
              <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 2 }}>
                AMEZI Lumina Studio · GitHub Releases
              </div>
            </div>
          </div>
          <button
            className="btn"
            onClick={onClose}
            disabled={dl.status === "downloading"}
            title="Close"
          >
            <X size={14} />
          </button>
        </div>

        {/* Version Comparison Banner */}
        {updateInfo && (
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              border: hasUpdate
                ? "1px solid rgba(52, 211, 153, 0.45)"
                : "1px solid var(--border)",
              background: hasUpdate
                ? "rgba(16, 185, 129, 0.1)"
                : "rgba(255, 255, 255, 0.03)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
              <span style={{ color: "var(--text-2)" }}>v{updateInfo.currentVersion}</span>
              {hasUpdate && (
                <>
                  <ArrowRight size={13} color="#34d399" />
                  <strong style={{ color: "#34d399", fontSize: 13.5 }}>
                    v{updateInfo.latestVersion}
                  </strong>
                </>
              )}
              {!hasUpdate && updateInfo.status === "up_to_date" && (
                <span
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 4,
                    color: "#4ade80",
                    fontSize: 11.5,
                    fontWeight: 600,
                  }}
                >
                  <CheckCircle2 size={13} /> Up to date
                </span>
              )}
            </div>
            <div style={{ fontSize: 11, color: "var(--text-2)" }}>
              {publishedDate || updateInfo.message}
            </div>
          </div>
        )}

        {/* Release Notes */}
        {hasUpdate && updateInfo && (
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-1)", marginBottom: 6 }}>
              What&apos;s New in {updateInfo.releaseName}
            </div>
            <div
              style={{
                maxHeight: 200,
                overflowY: "auto",
                padding: "10px 12px",
                borderRadius: 6,
                border: "1px solid var(--border)",
                background: "rgba(0, 0, 0, 0.28)",
                fontSize: 11.5,
                lineHeight: 1.55,
                color: "var(--text-1)",
                whiteSpace: "pre-wrap",
              }}
            >
              {updateInfo.releaseNotes || "Includes latest improvements and bug fixes."}
            </div>
          </div>
        )}

        {/* Download Progress Bar */}
        {dl.status === "downloading" && (
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 6,
              border: "1px solid rgba(56, 189, 248, 0.4)",
              background: "rgba(56, 189, 248, 0.08)",
              display: "flex",
              flexDirection: "column",
              gap: 6,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                fontSize: 11.5,
                color: "#7dd3fc",
              }}
            >
              <span>Downloading {updateInfo?.assetName ?? "installer"}...</span>
              <strong>
                {formatBytes(dl.downloadedBytes)}
                {dl.totalBytes > 0 ? ` / ${formatBytes(dl.totalBytes)}` : ""} ({dl.percent.toFixed(0)}%)
              </strong>
            </div>
            <div
              style={{
                height: 7,
                borderRadius: 999,
                background: "rgba(255,255,255,0.12)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${Math.max(2, Math.min(100, dl.percent))}%`,
                  height: "100%",
                  background: "linear-gradient(90deg, #38bdf8, #34d399)",
                  transition: "width 0.25s ease",
                }}
              />
            </div>
          </div>
        )}

        {dl.status === "ready" && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 6,
              border: "1px solid rgba(52, 211, 153, 0.5)",
              background: "rgba(16, 185, 129, 0.12)",
              color: "#6ee7b7",
              fontSize: 11.5,
            }}
          >
            Installer downloaded and ready! Click <strong>Install Now</strong> to launch the setup wizard.
          </div>
        )}

        {(dl.error || launchError) && (
          <div
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              border: "1px solid rgba(248, 113, 113, 0.45)",
              background: "rgba(248, 113, 113, 0.12)",
              color: "#fca5a5",
              fontSize: 11.5,
            }}
          >
            {launchError || dl.error}
          </div>
        )}

        {launchNotice && (
          <div
            style={{
              padding: "8px 10px",
              borderRadius: 6,
              border: "1px solid rgba(56, 189, 248, 0.45)",
              background: "rgba(56, 189, 248, 0.12)",
              color: "#bae6fd",
              fontSize: 11.5,
            }}
          >
            {launchNotice}
          </div>
        )}

        {/* Footer Actions */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8,
            flexWrap: "wrap",
            marginTop: 4,
          }}
        >
          <div style={{ display: "flex", gap: 6 }}>
            {hasUpdate && updateInfo && dl.status !== "downloading" && (
              <button
                className="btn"
                style={{ fontSize: 11, color: "var(--text-2)" }}
                onClick={() => {
                  onSkipVersion(updateInfo.latestVersion);
                  onClose();
                }}
              >
                Skip This Version
              </button>
            )}
            {!hasUpdate && (
              <button
                className="btn"
                style={{ fontSize: 11 }}
                disabled={checking}
                onClick={onCheckNow}
              >
                <RefreshCw size={12} /> {checking ? "Checking..." : "Check Again"}
              </button>
            )}
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            {dl.status === "downloading" ? (
              <button className="btn" onClick={() => void handleCancelDownload()}>
                Cancel Download
              </button>
            ) : (
              <button className="btn" onClick={onClose}>
                {hasUpdate ? "Later" : "Close"}
              </button>
            )}

            {hasUpdate && updateInfo && dl.status === "ready" && (
              <button
                className="btn btn-primary"
                style={{ background: "#10b981", borderColor: "#10b981" }}
                onClick={() => void handleLaunchInstaller()}
              >
                <Rocket size={13} /> Install Now
              </button>
            )}

            {hasUpdate && updateInfo && dl.status !== "downloading" && dl.status !== "ready" && (
              <>
                {canDirectDownload ? (
                  <>
                    <a
                      className="btn"
                      href={updateInfo.releaseUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{ textDecoration: "none", fontSize: 11 }}
                    >
                      <ExternalLink size={12} /> GitHub
                    </a>
                    <button
                      className="btn btn-primary"
                      onClick={() => void handleStartDownload()}
                    >
                      <Download size={13} /> Download &amp; Install
                      {updateInfo.assetSize > 0 ? ` (${formatBytes(updateInfo.assetSize)})` : ""}
                    </button>
                  </>
                ) : (
                  <a
                    className="btn btn-primary"
                    href={updateInfo.releaseUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{ textDecoration: "none" }}
                  >
                    <ExternalLink size={13} /> Open Release Page on GitHub
                  </a>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
