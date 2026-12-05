import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  Check,
  Copy,
  Download,
  FolderOpen,
  RefreshCw,
  Smartphone,
  Usb,
  Wifi,
  X,
} from "lucide-react";
import {
  studioApi,
  type MobileSyncStatus,
  type MobileUsbDevice,
} from "../api/client";
import { useStudioStore } from "../stores/studioStore";
import { useToastStore } from "../stores/toastStore";
import { FolderPickerModal } from "./FolderPickerModal";

interface MobileSyncModalProps {
  open: boolean;
  status: MobileSyncStatus | null;
  onStatusChange: (st: MobileSyncStatus) => void;
  onOpenPhoto?: (vcId: string) => void;
  onClose: () => void;
}

export const MobileSyncModal: React.FC<MobileSyncModalProps> = ({
  open,
  status,
  onStatusChange,
  onOpenPhoto,
  onClose,
}) => {
  const { bootstrap } = useStudioStore();
  const pushToast = useToastStore((s) => s.pushToast);
  const addToast = (title: string, kind: "success" | "info" | "warning" | "error" = "info") =>
    pushToast({ title, kind });
  const [tab, setTab] = useState<"wifi" | "usb">("wifi");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [selectedIp, setSelectedIp] = useState("");
  const [destFolder, setDestFolder] = useState("");
  const [sessionName, setSessionName] = useState("");
  const [organizeByDate, setOrganizeByDate] = useState(true);
  const [autoCollection, setAutoCollection] = useState(true);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [saving, setSaving] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);

  // USB Android Pull state
  const [usbDevices, setUsbDevices] = useState<MobileUsbDevice[]>([]);
  const [selectedDevice, setSelectedDevice] = useState("");
  const [folderHint, setFolderHint] = useState("AMEZI_Lumina");
  const [scanningUsb, setScanningUsb] = useState(false);
  const [pullingUsb, setPullingUsb] = useState(false);

  const loadStatus = async () => {
    try {
      const st = await studioApi.getMobileSyncStatus();
      onStatusChange(st);
      setDestFolder(st.destFolder);
      setSessionName(st.sessionName || "");
      setOrganizeByDate(st.organizeByDate);
      setAutoCollection(st.autoCollection);
      setSkipDuplicates(st.skipDuplicates);
      if (!selectedIp && st.lanIps.length > 0) {
        setSelectedIp(st.lanIps[0]);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!open) return;
    void loadStatus();
  }, [open]);

  const activeUrl =
    selectedIp && status
      ? `http://${selectedIp}:${status.port}`
      : status?.primaryUrl || "http://127.0.0.1:8765";

  useEffect(() => {
    if (!open || !activeUrl) return;
    const payload = JSON.stringify({
      type: "amezi_pc_pair",
      url: activeUrl,
      pinRequired: Boolean(status?.pinEnabled),
    });
    void QRCode.toDataURL(payload, { width: 200, margin: 2 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(""));
  }, [open, activeUrl, status?.pinEnabled]);

  const scanUsbDevices = async () => {
    setScanningUsb(true);
    try {
      const res = await studioApi.listMobileUsbDevices();
      setUsbDevices(res.devices || []);
      if (res.devices && res.devices.length > 0 && !selectedDevice) {
        setSelectedDevice(res.devices[0].name);
      }
    } catch {
      addToast("Failed to scan USB Android devices", "error");
    } finally {
      setScanningUsb(false);
    }
  };

  useEffect(() => {
    if (open && tab === "usb") {
      void scanUsbDevices();
    }
  }, [open, tab]);

  if (!open) return null;

  const handleSaveConfig = async () => {
    setSaving(true);
    try {
      const updated = await studioApi.updateMobileSyncConfig({
        destFolder,
        sessionName,
        organizeByDate,
        autoCollection,
        skipDuplicates,
      });
      onStatusChange(updated);
      addToast("Mobile Sync inbox settings saved", "success");
    } catch (err) {
      addToast(err instanceof Error ? err.message : "Failed to save settings", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(activeUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 1800);
    } catch {
      // ignore
    }
  };

  const handlePullUsb = async () => {
    if (!selectedDevice) {
      addToast("Select a connected Android phone first", "error");
      return;
    }
    setPullingUsb(true);
    try {
      const res = await studioApi.pullMobileUsbPhotos({
        deviceName: selectedDevice,
        folderHint,
        maxFiles: 100,
      });
      addToast(
        `Imported ${res.importedCount} photo${res.importedCount === 1 ? "" : "s"} from ${selectedDevice}`,
        res.importedCount > 0 ? "success" : "info"
      );
      await loadStatus();
      await bootstrap();
    } catch (err) {
      addToast(err instanceof Error ? err.message : "USB pull failed", "error");
    } finally {
      setPullingUsb(false);
    }
  };

  const recent = status?.recentUploads ?? [];

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1200,
        background: "rgba(5, 8, 14, 0.78)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 18,
      }}
      onClick={onClose}
    >
      <div
        className="panel"
        style={{
          width: "min(860px, 95vw)",
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          borderRadius: 12,
          border: "1px solid var(--border)",
          background: "var(--bg-1, #121720)",
          overflow: "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "12px 16px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Smartphone size={18} color="var(--accent, #26d0ce)" />
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Receive from Mobile App (AMEZI Mobile Sync)</div>
              <div style={{ fontSize: 11.5, color: "var(--text-2)" }}>
                รับภาพ RAW/JPEG + ค่าแต่งภาพ (EditRecipe) + Pick/Rating จากแอปมือถือเข้า PC Catalog อัตโนมัติ
              </div>
            </div>
          </div>
          <button className="btn" onClick={onClose} title="Close">
            <X size={15} />
          </button>
        </div>

        {/* Mode Tabs */}
        <div
          style={{
            display: "flex",
            gap: 8,
            padding: "10px 16px",
            borderBottom: "1px solid var(--border)",
            background: "rgba(0,0,0,0.2)",
          }}
        >
          <button
            className={`btn ${tab === "wifi" ? "btn-primary" : ""}`}
            onClick={() => setTab("wifi")}
          >
            <Wifi size={14} /> Wi-Fi LAN / Tailscale Live Receiver
          </button>
          <button
            className={`btn ${tab === "usb" ? "btn-primary" : ""}`}
            onClick={() => setTab("usb")}
          >
            <Usb size={14} /> USB Android Phone Pull
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: 16, overflowY: "auto", display: "flex", flexDirection: "column", gap: 14 }}>
          {tab === "wifi" ? (
            <div style={{ display: "grid", gridTemplateColumns: "230px 1fr", gap: 16, alignItems: "start" }}>
              {/* Left: Pairing QR & URL */}
              <div
                style={{
                  padding: 12,
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "rgba(0,0,0,0.25)",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 8,
                  textAlign: "center",
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 700 }}>Pairing QR / Server URL</div>
                {qrDataUrl && (
                  <img
                    src={qrDataUrl}
                    alt="Pair Mobile App"
                    style={{ width: 180, height: 180, borderRadius: 8, background: "#fff", padding: 6 }}
                  />
                )}
                {status && status.lanIps.length > 1 && (
                  <select
                    className="input"
                    style={{ fontSize: 11.5, padding: "4px 6px" }}
                    value={selectedIp}
                    onChange={(e) => setSelectedIp(e.target.value)}
                  >
                    {status.lanIps.map((ip) => (
                      <option key={ip} value={ip}>
                        {ip}
                      </option>
                    ))}
                  </select>
                )}
                <div
                  style={{
                    width: "100%",
                    padding: "6px 8px",
                    borderRadius: 6,
                    background: "#0a0d12",
                    fontFamily: "monospace",
                    fontSize: 11.5,
                    color: "var(--accent, #26d0ce)",
                    wordBreak: "break-all",
                  }}
                >
                  {activeUrl}
                </div>
                <button className="btn" style={{ width: "100%", fontSize: 11.5 }} onClick={() => void handleCopyUrl()}>
                  {copiedUrl ? <Check size={13} /> : <Copy size={13} />}
                  {copiedUrl ? "Copied URL!" : "Copy PC Server URL"}
                </button>
                <div style={{ fontSize: 10.5, color: "var(--text-2)" }}>
                  ใส่ URL นี้ในแอปมือถือแท็บ <b>Settings → Immich &amp; AI → Hybrid PC Server</b>
                  {status?.pinEnabled ? " (ต้องใส่ Studio PIN ด้วย)" : ""}
                </div>
              </div>

              {/* Right: Inbox Config & Live Feed */}
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    border: "1px solid var(--border)",
                    background: "rgba(0,0,0,0.2)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 12.5, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                    <FolderOpen size={14} color="var(--accent, #26d0ce)" /> PC Destination &amp; Catalog Rules
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 3 }}>
                      <span>Destination Folder</span>
                      <div style={{ display: "flex", gap: 6 }}>
                        <input
                          className="input"
                          style={{ flex: 1 }}
                          value={destFolder}
                          onChange={(e) => setDestFolder(e.target.value)}
                          placeholder="C:\Users\...\Pictures\AMEZI_Mobile_Inbox"
                        />
                        <button
                          type="button"
                          className="btn"
                          style={{ whiteSpace: "nowrap" }}
                          onClick={() => setFolderPickerOpen(true)}
                        >
                          <FolderOpen size={13} /> Select Folder...
                        </button>
                      </div>
                    </div>
                    <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 3 }}>
                      Session Name (optional)
                      <input
                        className="input"
                        value={sessionName}
                        onChange={(e) => setSessionName(e.target.value)}
                        placeholder="e.g. Wedding_A"
                      />
                    </label>
                  </div>
                  <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12 }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={organizeByDate}
                        onChange={(e) => setOrganizeByDate(e.target.checked)}
                      />
                      Organize by Date (YYYY-MM-DD)
                    </label>
                    <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={autoCollection}
                        onChange={(e) => setAutoCollection(e.target.checked)}
                      />
                      Auto Collection (&ldquo;Mobile Sync · ...&rdquo;)
                    </label>
                    <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={skipDuplicates}
                        onChange={(e) => setSkipDuplicates(e.target.checked)}
                      />
                      Skip Duplicates
                    </label>
                  </div>
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button className="btn btn-primary" disabled={saving} onClick={() => void handleSaveConfig()}>
                      {saving ? "Saving..." : "Save Inbox Settings"}
                    </button>
                  </div>
                </div>

                {/* Live Incoming Feed */}
                <div
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    border: "1px solid var(--border)",
                    background: "rgba(0,0,0,0.2)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{ fontSize: 12.5, fontWeight: 700 }}>
                      Live Incoming Photos ({status?.receivedCount ?? 0})
                    </span>
                    <button className="btn" style={{ padding: "3px 8px", fontSize: 11 }} onClick={() => void loadStatus()}>
                      <RefreshCw size={11} /> Refresh
                    </button>
                  </div>
                  {recent.length === 0 ? (
                    <div style={{ fontSize: 12, color: "var(--text-2)", padding: "12px 0", textAlign: "center" }}>
                      Waiting for photos from AMEZI Lumina Mobile... กดปุ่ม <b>Send to PC</b> บนแอปมือถือได้เลย
                    </div>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 220, overflowY: "auto" }}>
                      {recent.map((u, i) => (
                        <div
                          key={`${u.fileName}_${u.receivedAt}_${i}`}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 10,
                            padding: "6px 10px",
                            borderRadius: 8,
                            background: "#0b0f17",
                            border: "1px solid var(--border)",
                            fontSize: 12,
                          }}
                        >
                          {u.id && (
                            <img
                              src={studioApi.thumbUrl(u.id)}
                              alt={u.fileName}
                              style={{
                                width: 42,
                                height: 42,
                                borderRadius: 6,
                                objectFit: "cover",
                                background: "#141a24",
                                flexShrink: 0,
                              }}
                            />
                          )}
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {u.fileName}
                            </div>
                            <div style={{ fontSize: 10.5, color: "var(--text-2)" }}>
                              {u.deviceName} · {u.isRaw ? "RAW" : "JPEG"}
                              {u.hasRecipe ? " · +EditRecipe" : u.isBaked ? " · Baked" : ""}
                              {u.pickFlag === "pick" ? " · ★ Pick" : ""}
                              {u.rating > 0 ? ` · ${u.rating}★` : ""}
                            </div>
                          </div>
                          {u.id && onOpenPhoto && (
                            <button
                              className="btn btn-primary"
                              style={{ padding: "4px 8px", fontSize: 11 }}
                              onClick={() => {
                                onOpenPhoto(u.id!);
                                onClose();
                              }}
                            >
                              Develop
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            /* Tab 2: USB Android Phone Pull */
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div
                style={{
                  padding: 14,
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "rgba(0,0,0,0.2)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ fontSize: 13, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                    <Usb size={15} color="var(--accent, #26d0ce)" /> Connected Android Phones (USB-C MTP)
                  </div>
                  <button className="btn" disabled={scanningUsb} onClick={() => void scanUsbDevices()}>
                    <RefreshCw size={12} /> {scanningUsb ? "Scanning..." : "Scan USB Devices"}
                  </button>
                </div>
                <div style={{ fontSize: 12, color: "var(--text-2)" }}>
                  เสียบสาย USB มือถือ Android เข้ากับ PC แล้วเลือกโหมด <b>File Transfer (MTP)</b> บนมือถือ
                </div>

                {usbDevices.length === 0 ? (
                  <div style={{ padding: 12, borderRadius: 8, background: "#0b0f17", fontSize: 12, color: "var(--text-2)" }}>
                    No USB MTP phone detected yet. Plug in your Android phone and tap Scan USB Devices.
                  </div>
                ) : (
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                      Select Android Device
                      <select
                        className="input"
                        value={selectedDevice}
                        onChange={(e) => setSelectedDevice(e.target.value)}
                      >
                        {usbDevices.map((d) => (
                          <option key={d.instanceId} value={d.name}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={{ fontSize: 11.5, display: "flex", flexDirection: "column", gap: 4 }}>
                      Phone Source Folder
                      <select
                        className="input"
                        value={folderHint}
                        onChange={(e) => setFolderHint(e.target.value)}
                      >
                        <option value="AMEZI_Lumina">AMEZI_Lumina (App Exports)</option>
                        <option value="Pictures">Pictures</option>
                        <option value="DCIM">DCIM (Camera)</option>
                        <option value="All">All Phone Image Folders</option>
                      </select>
                    </label>
                  </div>
                )}

                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button
                    className="btn btn-primary"
                    disabled={pullingUsb || !selectedDevice}
                    onClick={() => void handlePullUsb()}
                  >
                    <Download size={14} /> {pullingUsb ? "Pulling Photos from Phone..." : "Pull Photos to PC Catalog"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      <FolderPickerModal
        open={folderPickerOpen}
        initialPath={destFolder}
        onClose={() => setFolderPickerOpen(false)}
        onSelect={(pickedPath) => {
          setDestFolder(pickedPath);
          setFolderPickerOpen(false);
          void studioApi
            .updateMobileSyncConfig({
              destFolder: pickedPath,
              sessionName,
              organizeByDate,
              autoCollection,
              skipDuplicates,
            })
            .then((updated) => {
              onStatusChange(updated);
              addToast(`Destination folder updated`, "success");
            })
            .catch(() => {});
        }}
      />
    </div>
  );
};
