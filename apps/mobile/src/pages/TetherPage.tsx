import React, { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import { Camera, FolderSearch, QrCode, Radio, RefreshCw, Usb, Wifi, Upload, type LucideIcon } from "lucide-react";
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

  const tetherPhotos = photos.filter((p) => p.source !== "gallery");

  const channels: Array<{ id: TetherChannel; label: string; desc: string; Icon: LucideIcon }> = [
    { id: "wifi_ftp", label: "WiFi FTP / CCAPI", desc: `Built-in FTP :${tether.ftpPort} + Canon / Sony / Nikon WiFi`, Icon: Wifi },
    { id: "usb_otg", label: "USB-C OTG", desc: "Direct PTP/MTP Sony · Canon · Nikon · Fuji", Icon: Usb },
    { id: "watched_folder", label: "Watched Folder", desc: "Auto-pull from DCIM / SD Reader / Camera App", Icon: FolderSearch },
  ];

  const primaryIp = deviceIps[0] ?? "192.168.43.1";

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <header className="mobile-header">
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <Radio size={17} color={tether.active ? "var(--ok)" : "var(--accent)"} />
          <div style={{ minWidth: 0 }}>
            <h1>Tether Studio</h1>
            <div
              style={{
                fontSize: 10,
                color: tether.active ? "var(--ok)" : "var(--text-2)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {tether.active ? tether.statusDetail || "Listening..." : "Ready · Background Foreground Service"}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {transferQueueCount > 0 && (
            <span className="badge accent">Queue: {transferQueueCount}</span>
          )}
          <button
            className={`btn ${tether.active ? "" : "btn-primary"}`}
            disabled={busy}
            onClick={() => void handleToggleTether()}
          >
            {busy ? "..." : tether.active ? "Stop Tether" : "Start Tether"}
          </button>
        </div>
      </header>

      <div className="scroll-body">
        <div className="landscape-two-col">
        {/* Channel Selector */}
        <div className="card">
          <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
            Connection Channel
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {channels.map(({ id, label, desc, Icon }) => {
              const active = tether.channel === id;
              return (
                <button
                  key={id}
                  className="btn"
                  disabled={tether.active}
                  style={{
                    justifyContent: "flex-start",
                    padding: "10px 12px",
                    borderColor: active ? "var(--accent)" : "var(--border)",
                    background: active ? "var(--accent-dim)" : "var(--bg-0)",
                    textAlign: "left",
                  }}
                  onClick={() => updateTether({ channel: id })}
                >
                  <Icon size={18} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>{label}</div>
                    <div style={{ fontSize: 11, color: "var(--text-2)", fontWeight: 400 }}>{desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
          {/* Native File Filter */}
          <div style={{ marginTop: 4 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-2)", marginBottom: 5 }}>
              Tether File Filter (Native Skip)
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
              {(
                [
                  ["all", "All (RAW+JPG)"],
                  ["jpeg_only", "JPEG Only"],
                  ["raw_only", "RAW Only"],
                ] as Array<[TetherFileFilter, string]>
              ).map(([fid, flabel]) => (
                <button
                  key={fid}
                  className={`btn ${tether.fileFilter === fid ? "btn-primary" : ""}`}
                  disabled={tether.active}
                  style={{ padding: "6px 6px", fontSize: 11 }}
                  onClick={() => updateTether({ fileFilter: fid })}
                >
                  {flabel}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Channel-Specific Setup */}
        {tether.channel === "wifi_ftp" && (
          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
                Camera FTP Settings
              </span>
              <button className="btn" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => void refreshHardware()}>
                <RefreshCw size={12} /> Refresh IP
              </button>
            </div>
            <div
              style={{
                padding: "8px 10px",
                borderRadius: 8,
                background: "var(--bg-0)",
                border: "1px solid var(--border)",
                fontFamily: "monospace",
                fontSize: 12,
                color: "var(--accent)",
              }}
            >
              Host: {primaryIp} · Port: {tether.ftpPort}
              <br />
              User: {tether.ftpUser} · Pass: {tether.ftpPass}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
              <label style={{ fontSize: 11, display: "flex", flexDirection: "column", gap: 3 }}>
                Port
                <input
                  className="input"
                  type="number"
                  value={tether.ftpPort}
                  onChange={(e) => updateTether({ ftpPort: Number(e.target.value) || 2121 })}
                />
              </label>
              <label style={{ fontSize: 11, display: "flex", flexDirection: "column", gap: 3 }}>
                User
                <input
                  className="input"
                  value={tether.ftpUser}
                  onChange={(e) => updateTether({ ftpUser: e.target.value })}
                />
              </label>
              <label style={{ fontSize: 11, display: "flex", flexDirection: "column", gap: 3 }}>
                Password
                <input
                  className="input"
                  value={tether.ftpPass}
                  onChange={(e) => updateTether({ ftpPass: e.target.value })}
                />
              </label>
            </div>
            <label style={{ fontSize: 11, display: "flex", flexDirection: "column", gap: 3 }}>
              Canon CCAPI Camera IP (Optional)
              <input
                className="input"
                placeholder="e.g. 192.168.1.2 (leave blank for FTP only)"
                value={tether.ccapiHost}
                onChange={(e) => updateTether({ ccapiHost: e.target.value })}
              />
            </label>
            <div style={{ fontSize: 11, color: "var(--text-2)", lineHeight: 1.45 }}>
              Nikon Z6II / Z7II / Z8 / Z9 / Zf / D6 / D780: ตั้งค่า <b>Connect to FTP Server</b> บนตัวกล้องให้ชี้มาที่ Host &amp; Port ด้านบนเพื่อส่งภาพเข้าแอปแบบไร้สายได้ทันที
            </div>
          </div>
        )}

        {tether.channel === "usb_otg" && (
          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
                USB-C OTG Cameras (Anti-BUSY)
              </span>
              <button className="btn" style={{ padding: "4px 8px", fontSize: 11 }} onClick={() => void refreshHardware()}>
                <RefreshCw size={12} /> Scan USB
              </button>
            </div>
            {usbCameras.length === 0 ? (
              <div style={{ fontSize: 12, color: "var(--text-2)", lineHeight: 1.45 }}>
                Plug your camera via USB-C OTG cable, then tap Scan USB or Start Tether.
                <br />• <b>Sony Alpha/ZV/FX:</b> ตั้ง <b>USB Connection Mode → PC Remote</b> (และ <b>Save Dest. → PC+Camera</b>) หากจอกล้องขึ้นให้กด <b>Pairing / OK</b> ให้กดยืนยันที่ตัวกล้อง (แอปรอได้ 30 วิ) หน้าจอ <code>-PC-</code> จะเปลี่ยนเป็นสีขาวและดึงภาพสดอัตโนมัติ
                <br />• <b>Canon EOS (Zero-BUSY) &amp; Nikon (PTP 0x90C7):</b> ทำงานอัตโนมัติโดยไม่ล็อกชัตเตอร์
              </div>
            ) : (
              usbCameras.map((cam, idx) => (
                <div key={idx} className="badge ok" style={{ padding: "6px 10px", fontSize: 12 }}>
                  <Usb size={13} /> {cam}
                </div>
              ))
            )}
            {tether.active && (
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  className="btn btn-primary"
                  style={{ flex: 1, fontSize: 12 }}
                  onClick={async () => {
                    const ok = await MobileTether.triggerShutter();
                    showToast(
                      ok ? "Remote Shutter triggered!" : "Remote Shutter requires Sony PC Remote mode",
                      ok ? "success" : "info"
                    );
                  }}
                >
                  <Camera size={13} /> Remote Shutter
                </button>
                <button
                  className="btn"
                  style={{ flex: 1, fontSize: 12 }}
                  onClick={async () => {
                    const n = await MobileTether.pullUsbNow();
                    showToast(n > 0 ? `Pulled ${n} new shot${n > 1 ? "s" : ""}` : "No new shots found", "info");
                  }}
                >
                  <RefreshCw size={13} /> Pull Now
                </button>
              </div>
            )}
          </div>
        )}

        {tether.channel === "watched_folder" && (
          <div className="card">
            <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
              Folder Name Filter (leave blank to watch all new Gallery photos)
              <input
                className="input"
                placeholder="e.g. DCIM/Camera or CreatorsApp"
                value={tether.watchedFolder}
                onChange={(e) => updateTether({ watchedFolder: e.target.value })}
              />
            </label>
          </div>
        )}

        {/* Automation Pipeline */}
        <div className="card">
          <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-2)", textTransform: "uppercase" }}>
            Auto-Shoot Pipeline
          </div>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
            Auto-Apply Preset on Arrival
            <select
              className="select"
              value={tether.autoPresetId}
              onChange={(e) => updateTether({ autoPresetId: e.target.value })}
            >
              <option value="">None (As Shot)</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.category})
                </option>
              ))}
            </select>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
            <input
              type="checkbox"
              disabled={tether.active}
              checked={tether.fastTetherMode}
              onChange={(e) => updateTether({ fastTetherMode: e.target.checked })}
            />
            <span>Fast Tether Mode (1600px Burst Preview · Zero-Lag)</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={tether.autoUploadImmich}
              onChange={(e) => updateTether({ autoUploadImmich: e.target.checked })}
            />
            <span>Auto-Upload incoming shots to Immich Album</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
            <input
              type="checkbox"
              checked={pcHybrid.autoSyncTetherToPc}
              onChange={(e) => updatePcHybrid({ autoSyncTetherToPc: e.target.checked })}
            />
            <span>Auto-Send incoming tether shots to PC Studio</span>
          </label>
          <button className="btn" onClick={() => testInputRef.current?.click()}>
            <Upload size={14} /> Test Tether Drop (Simulate Camera Shot)
          </button>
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
        </div>

        {/* Guest Immich QR */}
        {qrDataUrl && (
          <div className="card" style={{ alignItems: "center", textAlign: "center" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 700 }}>
              <QrCode size={15} color="var(--accent)" /> Client / Guest Immich Album QR
            </div>
            <img
              src={qrDataUrl}
              alt="Immich Album QR"
              style={{ width: 170, height: 170, borderRadius: 10, background: "#fff", padding: 6 }}
            />
            <div style={{ fontSize: 11, color: "var(--text-2)", wordBreak: "break-all" }}>{immich.shareUrl}</div>
          </div>
        )}

        {tetherPhotos.length > 0 && (
          <div className="card">
            <div style={{ fontSize: 12, fontWeight: 700 }}>Recent Tether Shots ({tetherPhotos.length})</div>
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
          </div>
        )}
        </div>
      </div>
    </div>
  );
};
