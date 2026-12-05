import React, { useEffect, useState } from "react";
import { Cloud, Cpu, Download, Link2, QrCode, RefreshCw, Server, Trash2 } from "lucide-react";
import { OnnxAi, type OnnxModelInfo } from "../plugins/onnxAi";
import {
  createImmichAlbum,
  createImmichSharedLink,
  listImmichAlbums,
  testImmichConnection,
  type ImmichAlbum,
} from "../services/immichService";
import { syncPresetsFromPc, testPcServerConnection } from "../services/pcHybridClient";
import { checkForMobileUpdate, MOBILE_APP_VERSION, type MobileUpdateInfo } from "../services/mobileUpdater";
import { useMobileStore } from "../stores/mobileStore";

export const SettingsPage: React.FC = () => {
  const { immich, updateImmich, pcHybrid, updatePcHybrid, mergeSyncedPresets, showToast } = useMobileStore();

  const [testingImmich, setTestingImmich] = useState(false);
  const [albums, setAlbums] = useState<ImmichAlbum[]>([]);
  const [newAlbumName, setNewAlbumName] = useState("");
  const [testingPc, setTestingPc] = useState(false);
  const [syncingPresets, setSyncingPresets] = useState(false);
  const [models, setModels] = useState<OnnxModelInfo[]>([]);
  const [dlProgress, setDlProgress] = useState<Record<string, number>>({});
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<MobileUpdateInfo | null>(null);

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const info = await checkForMobileUpdate();
      setUpdateInfo(info);
      if (info.offline) {
        showToast("Offline — unable to check GitHub updates", "info");
      } else if (info.updateAvailable) {
        showToast(`New version v${info.latestVersion} available!`, "success");
      } else {
        showToast(`You're up to date (v${info.currentVersion})`, "success");
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const refreshModels = async () => {
    try {
      const list = await OnnxAi.listModels();
      setModels(list);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void refreshModels();
    let handle: { remove: () => Promise<void> } | null = null;
    void OnnxAi.onDownloadProgress((ev) => {
      setDlProgress((prev) => ({ ...prev, [ev.modelId]: ev.progress }));
    }).then((h) => {
      handle = h;
    });
    return () => {
      void handle?.remove();
    };
  }, []);

  const handleDownloadModel = async (modelId: string) => {
    setDlProgress((prev) => ({ ...prev, [modelId]: 1 }));
    try {
      await OnnxAi.downloadModel(modelId);
      showToast("ONNX AI Model downloaded!", "success");
      await refreshModels();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Download failed", "error");
    } finally {
      setDlProgress((prev) => {
        const next = { ...prev };
        delete next[modelId];
        return next;
      });
    }
  };

  const handleDeleteModel = async (modelId: string) => {
    await OnnxAi.deleteModel(modelId);
    showToast("Removed model from device storage", "info");
    await refreshModels();
  };

  const handleTestImmich = async () => {
    setTestingImmich(true);
    try {
      const res = await testImmichConnection(immich.serverUrl, immich.apiKey);
      showToast(res.message, res.ok ? "success" : "error");
      if (res.ok) {
        const list = await listImmichAlbums(immich.serverUrl, immich.apiKey);
        setAlbums(list);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to connect", "error");
    } finally {
      setTestingImmich(false);
    }
  };

  const handleCreateAlbum = async () => {
    if (!newAlbumName.trim()) return;
    try {
      const created = await createImmichAlbum(immich.serverUrl, immich.apiKey, newAlbumName);
      setAlbums((prev) => [created, ...prev]);
      updateImmich({ albumId: created.id, albumName: created.albumName });
      setNewAlbumName("");
      showToast(`Created album: ${created.albumName}`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create album", "error");
    }
  };

  const handleCreateShareLink = async () => {
    if (!immich.albumId) {
      showToast("Select or create an Immich album first", "error");
      return;
    }
    try {
      const url = await createImmichSharedLink(immich.serverUrl, immich.apiKey, immich.albumId);
      updateImmich({ shareUrl: url });
      showToast("Generated Guest QR Share Link!", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create share link", "error");
    }
  };

  const handleTestPc = async () => {
    setTestingPc(true);
    try {
      const res = await testPcServerConnection(pcHybrid.serverUrl, pcHybrid.pin);
      updatePcHybrid({
        connected: res.ok,
        serverVersion: res.version,
        lastCheckedAt: new Date().toISOString(),
      });
      showToast(res.message, res.ok ? "success" : "error");
    } finally {
      setTestingPc(false);
    }
  };

  const handleSyncPcPresets = async () => {
    setSyncingPresets(true);
    try {
      const pcPresets = await syncPresetsFromPc(pcHybrid.serverUrl, pcHybrid.pin);
      mergeSyncedPresets(pcPresets);
      showToast(`Synced ${pcPresets.length} presets from PC`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Preset sync failed", "error");
    } finally {
      setSyncingPresets(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <header className="mobile-header">
        <h1>Immich · AI · Hybrid PC</h1>
        <span className="badge accent">v{MOBILE_APP_VERSION}</span>
      </header>

      <div className="scroll-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {/* Immich Direct Upload Card */}
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5 }}>
            <Cloud size={16} color="var(--accent)" /> Immich Direct Upload
          </div>
          <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
            Immich Server URL
            <input
              className="input"
              placeholder="http://192.168.1.100:2283 or https://photos.yourdomain.com"
              value={immich.serverUrl}
              onChange={(e) => updateImmich({ serverUrl: e.target.value })}
            />
          </label>
          <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
            API Key
            <input
              className="input"
              type="password"
              placeholder="Paste Immich API Key"
              value={immich.apiKey}
              onChange={(e) => updateImmich({ apiKey: e.target.value })}
            />
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
            <input
              type="checkbox"
              checked={immich.uploadEdited}
              onChange={(e) => updateImmich({ uploadEdited: e.target.checked })}
            />
            <span>Render 16-bit WebGL2 Edits before uploading</span>
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-primary" style={{ flex: 1 }} disabled={testingImmich} onClick={() => void handleTestImmich()}>
              <Link2 size={14} /> {testingImmich ? "Testing..." : "Test & Load Albums"}
            </button>
            <button className="btn" onClick={() => void handleCreateShareLink()}>
              <QrCode size={14} /> Guest QR
            </button>
          </div>

          {albums.length > 0 && (
            <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
              Target Album
              <select
                className="select"
                value={immich.albumId}
                onChange={(e) => {
                  const found = albums.find((a) => a.id === e.target.value);
                  updateImmich({ albumId: e.target.value, albumName: found?.albumName ?? "" });
                }}
              >
                <option value="">Timeline Only (No Album)</option>
                {albums.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.albumName}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div style={{ display: "flex", gap: 6 }}>
            <input
              className="input"
              placeholder="New album name (e.g. Wedding_Dec05)"
              value={newAlbumName}
              onChange={(e) => setNewAlbumName(e.target.value)}
            />
            <button className="btn" onClick={() => void handleCreateAlbum()}>
              Create
            </button>
          </div>
        </div>

        {/* Hybrid PC Server Card */}
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5 }}>
              <Server size={16} color="var(--accent)" /> Hybrid PC Server (LAN / Tailscale)
            </div>
            <span className={`badge ${pcHybrid.connected ? "ok" : ""}`}>
              {pcHybrid.connected ? "Connected" : "Offline"}
            </span>
          </div>
          <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
            AMEZI Desktop Backend URL
            <input
              className="input"
              placeholder="http://100.x.y.z:8765 or http://192.168.1.50:8765"
              value={pcHybrid.serverUrl}
              onChange={(e) => updatePcHybrid({ serverUrl: e.target.value })}
            />
          </label>
          <label style={{ fontSize: 11.5, color: "var(--text-1)", display: "flex", flexDirection: "column", gap: 4 }}>
            Studio PIN (Optional)
            <input
              className="input"
              type="password"
              placeholder="Leave blank if no PIN"
              value={pcHybrid.pin}
              onChange={(e) => updatePcHybrid({ pin: e.target.value })}
            />
          </label>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-primary" style={{ flex: 1 }} disabled={testingPc} onClick={() => void handleTestPc()}>
              {testingPc ? "Checking..." : "Test PC Connection"}
            </button>
            <button
              className="btn"
              disabled={!pcHybrid.connected || syncingPresets}
              onClick={() => void handleSyncPcPresets()}
            >
              <RefreshCw size={14} /> Sync Presets
            </button>
          </div>
        </div>

        {/* On-Device ONNX AI Model Manager */}
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5 }}>
              <Cpu size={16} color="var(--accent)" /> On-Device ONNX AI Models
            </div>
            <span className="badge">NNAPI / GPU</span>
          </div>
          <div style={{ fontSize: 11.5, color: "var(--text-2)" }}>
            Download only the AI models you need for 100% offline Android masking. Auto-unloads after 30s idle.
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {models.map((m) => {
              const pct = dlProgress[m.id];
              const isDownloading = pct !== undefined;
              return (
                <div
                  key={m.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "var(--bg-0)",
                    border: "1px solid var(--border)",
                  }}
                >
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 12.5, fontWeight: 700 }}>{m.name}</div>
                    <div style={{ fontSize: 10.5, color: "var(--text-2)" }}>
                      {m.installed
                        ? `Installed (${(m.sizeBytes / (1024 * 1024)).toFixed(1)} MB)`
                        : isDownloading
                          ? `Downloading ${pct}%...`
                          : `~${m.approxMb} MB · On-demand`}
                    </div>
                  </div>
                  {m.installed ? (
                    <button className="btn" style={{ padding: "6px 8px" }} onClick={() => void handleDeleteModel(m.id)}>
                      <Trash2 size={13} />
                    </button>
                  ) : (
                    <button
                      className="btn btn-primary"
                      style={{ padding: "6px 10px", fontSize: 11.5 }}
                      disabled={isDownloading}
                      onClick={() => void handleDownloadModel(m.id)}
                    >
                      <Download size={13} /> {isDownloading ? `${pct}%` : "Get"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* App Updates Card */}
        <div className="card">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 700, fontSize: 13.5 }}>
              <Download size={16} color="var(--accent)" /> App Updates
            </div>
            <span className="badge">v{MOBILE_APP_VERSION}</span>
          </div>
          <div style={{ fontSize: 12, color: "var(--text-2)" }}>
            {updateInfo
              ? updateInfo.offline
                ? "Offline — connect to internet to check GitHub Releases."
                : updateInfo.updateAvailable
                  ? `New release v${updateInfo.latestVersion} is ready to download!`
                  : `AMEZI Lumina Mobile v${updateInfo.currentVersion} is up to date.`
              : "Check GitHub Releases (mobile-v*) for the latest signed Android APK."}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              className="btn"
              style={{ flex: 1 }}
              disabled={checkingUpdate}
              onClick={() => void handleCheckUpdate()}
            >
              <RefreshCw size={14} /> {checkingUpdate ? "Checking..." : "Check for Updates"}
            </button>
            {updateInfo?.updateAvailable && (
              <a
                className="btn btn-primary"
                style={{ flex: 1, textDecoration: "none" }}
                href={updateInfo.apkUrl || updateInfo.releaseUrl}
                target="_blank"
                rel="noreferrer"
              >
                <Download size={14} /> Download v{updateInfo.latestVersion}
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
