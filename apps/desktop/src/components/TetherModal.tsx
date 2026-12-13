import React, { useEffect, useState } from "react";
import {
  Camera,
  Check,
  Copy,
  ExternalLink,
  FolderOpen,
  Radio,
  RefreshCw,
  Sliders,
  Upload,
  Usb,
  Volume2,
  Wifi,
  X,
} from "lucide-react";
import { studioApi } from "../api/client";
import { useStudioStore } from "../stores/studioStore";
import type {
  CanonToolsInfo,
  ConnectedCamera,
  DigiCamControlInfo,
  DiscoveredWifiCamera,
  TetherCopyMode,
  TetherFileFilter,
  TetherSourceMode,
  TetherStatus,
} from "../types/studio";
import { FolderPickerModal } from "./FolderPickerModal";

const TETHER_PREFS_KEY = "amezi.tether.prefs.v1";

interface SavedTetherPrefs {
  folder: string;
  sourceMode: TetherSourceMode;
  sessionName: string;
  autoCollection: boolean;
  copyMode: TetherCopyMode;
  presetId: string;
  fileFilter: TetherFileFilter;
  includeSubfolders: boolean;
  autoJump: boolean;
  importExisting: boolean;
  ftpPort: number;
  ftpUser: string;
  ftpPass: string;
  ccapiIp: string;
  ccapiPort: number;
  ptpipIp: string;
  ptpipPort: number;
}

function loadTetherPrefs(): SavedTetherPrefs {
  const today = new Date().toISOString().slice(0, 10);
  const def: SavedTetherPrefs = {
    folder: "C:\\Users\\Administrator\\Pictures\\Tether",
    sourceMode: "wifi_ptpip",
    sessionName: `Studio_${today}`,
    autoCollection: true,
    copyMode: "last_shot",
    presetId: "",
    fileFilter: "all",
    includeSubfolders: false,
    autoJump: true,
    importExisting: false,
    ftpPort: 2121,
    ftpUser: "",
    ftpPass: "",
    ccapiIp: "192.168.1.2",
    ccapiPort: 8080,
    ptpipIp: "192.168.122.1",
    ptpipPort: 15740,
  };
  try {
    const raw = window.localStorage.getItem(TETHER_PREFS_KEY);
    if (!raw) return def;
    return { ...def, ...(JSON.parse(raw) as Partial<SavedTetherPrefs>) };
  } catch {
    return def;
  }
}

interface TetherModalProps {
  open: boolean;
  status: TetherStatus;
  chimeEnabled: boolean;
  onToggleChime: (v: boolean) => void;
  onStatusChange: (st: TetherStatus) => void;
  onClose: () => void;
}

export const TetherModal: React.FC<TetherModalProps> = ({
  open,
  status,
  chimeEnabled,
  onToggleChime,
  onStatusChange,
  onClose,
}) => {
  const { presets, activeId } = useStudioStore();
  const [prefs, setPrefs] = useState<SavedTetherPrefs>(() => loadTetherPrefs());
  const [cameras, setCameras] = useState<ConnectedCamera[]>([]);
  const [selectedCamera, setSelectedCamera] = useState<string>("");
  const [dccInfo, setDccInfo] = useState<DigiCamControlInfo | null>(null);
  const [canonTools, setCanonTools] = useState<CanonToolsInfo | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedIp, setCopiedIp] = useState(false);
  const [copiedUpload, setCopiedUpload] = useState(false);
  const [lanIps, setLanIps] = useState<string[]>([]);
  const [wifiUploadUrl, setWifiUploadUrl] = useState<string>("");
  const [ccapiProbe, setCcapiProbe] = useState<{ ok: boolean; msg: string; model?: string } | null>(null);
  const [probingCcapi, setProbingCcapi] = useState(false);
  const [ptpipProbe, setPtpipProbe] = useState<{ ok: boolean; msg: string; model?: string } | null>(null);
  const [probingPtpip, setProbingPtpip] = useState(false);
  const [wifiCameras, setWifiCameras] = useState<DiscoveredWifiCamera[]>([]);
  const [scanningWifi, setScanningWifi] = useState(false);
  const [showSonyGuide, setShowSonyGuide] = useState(false);

  const scanWifiCameras = async () => {
    setScanningWifi(true);
    try {
      const res = await studioApi.discoverWifiCameras();
      setWifiCameras(res.cameras);
      if (res.lanIps?.length) setLanIps(res.lanIps);
    } catch {
      // ignore
    } finally {
      setScanningWifi(false);
    }
  };

  const scanCameras = async () => {
    setScanning(true);
    try {
      const [res, wifi] = await Promise.all([
        studioApi.listTetherCameras(),
        studioApi.getTetherWifiInfo().catch(() => null),
      ]);
      setCameras(res.cameras);
      setDccInfo(res.digicamcontrol);
      if (res.canonTools) setCanonTools(res.canonTools);
      if (wifi?.lanIps) setLanIps(wifi.lanIps);
      else if (res.lanIps) setLanIps(res.lanIps);
      if (wifi?.uploadUrl) setWifiUploadUrl(wifi.uploadUrl);
      if (res.cameras.length > 0 && !selectedCamera) {
        setSelectedCamera(res.cameras[0].name);
      }
    } catch {
      // Ignore scan failure gracefully
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setErr(null);
    void scanCameras();
  }, [open]);

  if (!open) return null;

  const updatePref = <K extends keyof SavedTetherPrefs>(key: K, val: SavedTetherPrefs[K]) => {
    setPrefs((prev) => {
      const next = { ...prev, [key]: val };
      try {
        window.localStorage.setItem(TETHER_PREFS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleStart = async () => {
    setErr(null);
    if (!prefs.folder.trim()) {
      setErr("Please choose a Session / Watched folder.");
      return;
    }
    if (prefs.sourceMode === "usb_wpd" && cameras.length > 0 && !selectedCamera) {
      setErr("Please select a connected USB camera.");
      return;
    }
    if (prefs.sourceMode === "wifi_ccapi" && !prefs.ccapiIp.trim()) {
      setErr("Please enter your Canon camera's WiFi IP address.");
      return;
    }
    if (prefs.sourceMode === "wifi_ptpip" && !prefs.ptpipIp.trim()) {
      setErr("Please enter your Sony / PTP-IP camera WiFi IP address (e.g. 192.168.122.1).");
      return;
    }
    setBusy(true);
    try {
      const st = await studioApi.startTether({
        folder: prefs.folder.trim(),
        sourceMode: prefs.sourceMode,
        cameraName:
          prefs.sourceMode === "usb_wpd" || prefs.sourceMode === "canon_edsdk"
            ? selectedCamera || cameras[0]?.name || null
            : prefs.sourceMode === "digicamcontrol"
              ? selectedCamera || "digiCamControl Camera"
              : prefs.sourceMode === "wifi_ccapi"
                ? ccapiProbe?.model || `Canon WiFi (${prefs.ccapiIp.trim()})`
                : prefs.sourceMode === "wifi_ptpip"
                  ? ptpipProbe?.model || `Sony WiFi PTP/IP (${prefs.ptpipIp.trim()})`
                  : prefs.sourceMode === "wifi_ftp"
                    ? `WiFi FTP (:${prefs.ftpPort || 2121})`
                    : null,
        sessionName: prefs.sessionName.trim() || null,
        autoCollection: prefs.autoCollection,
        copyMode: prefs.copyMode,
        presetId: prefs.presetId || null,
        activeSourceId: activeId,
        fileFilter: prefs.fileFilter,
        includeSubfolders: prefs.includeSubfolders,
        autoJump: prefs.autoJump,
        importExisting: prefs.importExisting,
        ftpPort: prefs.ftpPort || 2121,
        ftpUser: prefs.ftpUser.trim() || null,
        ftpPass: prefs.ftpPass.trim() || null,
        ccapiIp: prefs.ccapiIp.trim() || null,
        ccapiPort: prefs.ccapiPort || 8080,
        ptpipIp: prefs.ptpipIp.trim() || null,
        ptpipPort: prefs.ptpipPort || 15740,
      });
      onStatusChange(st);
      onClose();
    } catch (e) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    try {
      const st = await studioApi.stopTether();
      onStatusChange(st);
    } finally {
      setBusy(false);
    }
  };

  const monitorUrl = studioApi.tetherMonitorUrl();

  const isWifiTab =
    prefs.sourceMode === "wifi_ftp" ||
    prefs.sourceMode === "wifi_ccapi" ||
    prefs.sourceMode === "wifi_ptpip";
  const primaryLanIp = lanIps[0] || "127.0.0.1";
  const uploadUrl = wifiUploadUrl || studioApi.tetherUploadUrl();

  const tabBtn = (active: boolean, onClick: () => void, label: string, icon: React.ReactNode) => (
    <button
      key={label}
      type="button"
      onClick={onClick}
      style={{
        flex: 1,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        height: 32,
        padding: "0 10px",
        fontSize: 11.5,
        fontWeight: 600,
        borderRadius: 6,
        cursor: "pointer",
        border: active ? "1px solid rgba(56,189,248,0.45)" : "1px solid transparent",
        background: active ? "rgba(56,189,248,0.16)" : "transparent",
        color: active ? "#f0f9ff" : "var(--text-2)",
        transition: "background 120ms ease, color 120ms ease, border-color 120ms ease",
        whiteSpace: "nowrap",
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <>
      <div className="modal-backdrop" onClick={onClose}>
        <div
          className="modal-card"
          style={{
            width: 580,
            maxWidth: "95vw",
            maxHeight: "90vh",
            overflowY: "auto",
            padding: "18px 20px",
            gap: 12,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 2 }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, display: "flex", alignItems: "center", gap: 8 }}>
              <Radio size={16} color={status.active ? "#34d399" : "var(--accent)"} />
              Pro Live Tethering Studio
            </h3>
            <button className="btn" style={{ padding: 5, borderRadius: 6 }} onClick={onClose} title="Close">
              <X size={14} />
            </button>
          </div>

          {/* 4-Mode Source Tabs: WiFi Camera | USB Direct | Remote Control | Watched Folder */}
          <div className="tether-segmented">
            {tabBtn(
              isWifiTab,
              () => {
                if (!isWifiTab) updatePref("sourceMode", "wifi_ftp");
              },
              "WiFi Camera",
              <Wifi size={13} />
            )}
            {tabBtn(prefs.sourceMode === "usb_wpd", () => updatePref("sourceMode", "usb_wpd"), "USB Direct", <Usb size={13} />)}
            {tabBtn(prefs.sourceMode === "digicamcontrol", () => updatePref("sourceMode", "digicamcontrol"), "Remote", <Camera size={13} />)}
            {tabBtn(prefs.sourceMode === "folder", () => updatePref("sourceMode", "folder"), "Folder", <FolderOpen size={13} />)}
          </div>

          {/* WiFi Camera Panel (Capture One-style Auto-Discover + Sony PTP/IP + Studio FTP + Canon CCAPI) */}
          {isWifiTab && (
            <div className="tether-section">
              {/* Capture One-Style 1-Click WiFi Camera Auto-Discovery Bar */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--text-1)" }}>
                  WiFi Camera Discovery (Sony Alpha / ZV-E10 / Canon / Nikon)
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 28, padding: "0 11px", fontSize: 11, flexShrink: 0, whiteSpace: "nowrap" }}
                  disabled={scanningWifi}
                  onClick={() => void scanWifiCameras()}
                >
                  <RefreshCw size={11} className={scanningWifi ? "spin" : ""} />
                  {scanningWifi ? "Scanning WiFi..." : "Scan WiFi Cameras"}
                </button>
              </div>

              {wifiCameras.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {wifiCameras.map((cam) => (
                    <div
                      key={`${cam.ip}:${cam.port}`}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "5px 8px",
                        borderRadius: 6,
                        background: "rgba(56,189,248,0.12)",
                        border: "1px solid rgba(56,189,248,0.35)",
                        fontSize: 11,
                      }}
                    >
                      <span>
                        <b style={{ color: "#fff" }}>{cam.name}</b>{" "}
                        <span style={{ color: "#7dd3fc" }}>
                          ({cam.ip}:{cam.port})
                        </span>
                      </span>
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ padding: "2px 8px", fontSize: 10.5 }}
                        onClick={() => {
                          if (cam.protocol === "wifi_ccapi") {
                            updatePref("sourceMode", "wifi_ccapi");
                            updatePref("ccapiIp", cam.ip);
                            updatePref("ccapiPort", cam.port);
                          } else {
                            updatePref("sourceMode", "wifi_ptpip");
                            updatePref("ptpipIp", cam.ip);
                            updatePref("ptpipPort", cam.port);
                          }
                        }}
                      >
                        Select
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* 3 WiFi Protocol Sub-Tabs */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 6 }}>
                <button
                  type="button"
                  className={`btn ${prefs.sourceMode === "wifi_ptpip" ? "btn-primary" : ""}`}
                  style={{ height: 30, fontSize: 11, padding: "0 8px", justifyContent: "center", whiteSpace: "nowrap" }}
                  onClick={() => updatePref("sourceMode", "wifi_ptpip")}
                >
                  Sony PTP/IP (ZV-E10 / A7)
                </button>
                <button
                  type="button"
                  className={`btn ${prefs.sourceMode === "wifi_ftp" ? "btn-primary" : ""}`}
                  style={{ height: 30, fontSize: 11, padding: "0 8px", justifyContent: "center", whiteSpace: "nowrap" }}
                  onClick={() => updatePref("sourceMode", "wifi_ftp")}
                >
                  Studio FTP (A7IV / FX3)
                </button>
                <button
                  type="button"
                  className={`btn ${prefs.sourceMode === "wifi_ccapi" ? "btn-primary" : ""}`}
                  style={{ height: 30, fontSize: 11, padding: "0 8px", justifyContent: "center", whiteSpace: "nowrap" }}
                  onClick={() => updatePref("sourceMode", "wifi_ccapi")}
                >
                  Canon CCAPI
                </button>
              </div>

              {prefs.sourceMode === "wifi_ptpip" ? (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 96px auto", gap: 8, alignItems: "end" }}>
                    <div style={{ minWidth: 0 }}>
                      <label className="field-label">Sony / PTP-IP Camera IP</label>
                      <input
                        className="text-input"
                        value={prefs.ptpipIp}
                        onChange={(e) => updatePref("ptpipIp", e.target.value)}
                        placeholder="192.168.122.1"
                      />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <label className="field-label">Port</label>
                      <input
                        className="text-input"
                        type="number"
                        value={prefs.ptpipPort}
                        onChange={(e) => updatePref("ptpipPort", Number(e.target.value) || 15740)}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 32, padding: "0 14px", fontSize: 11.5, fontWeight: 600 }}
                      disabled={probingPtpip}
                      onClick={async () => {
                        setProbingPtpip(true);
                        setPtpipProbe(null);
                        try {
                          const r = await studioApi.probePtpipCamera(prefs.ptpipIp, prefs.ptpipPort);
                          setPtpipProbe({
                            ok: true,
                            model: r.model,
                            msg: `✓ Connected: ${r.model} (${r.manufacturer})`,
                          });
                        } catch (e) {
                          setPtpipProbe({ ok: false, msg: String(e) });
                        } finally {
                          setProbingPtpip(false);
                        }
                      }}
                    >
                      {probingPtpip ? "Testing..." : "Test"}
                    </button>
                  </div>
                  {ptpipProbe && (
                    <div style={{ fontSize: 11, color: ptpipProbe.ok ? "#34d399" : "#f87171" }}>
                      {ptpipProbe.msg}
                    </div>
                  )}
                  <button
                    type="button"
                    className="btn"
                    style={{ alignSelf: "flex-start", padding: "3px 8px", fontSize: 10.5 }}
                    onClick={() => setShowSonyGuide((v) => !v)}
                  >
                    {showSonyGuide ? "▼ ซ่อนวิธีตั้งค่า Sony ZV-E10 / Alpha" : "▶ วิธีตั้งค่า WiFi สำหรับ Sony ZV-E10 Mark 1 & A7 IV"}
                  </button>
                  {showSonyGuide && (
                    <div
                      style={{
                        fontSize: 10.5,
                        color: "var(--text-2)",
                        lineHeight: 1.55,
                        padding: "7px 9px",
                        borderRadius: 6,
                        background: "rgba(0,0,0,0.28)",
                        border: "1px solid var(--border)",
                      }}
                    >
                      <div>
                        <b style={{ color: "#7dd3fc" }}>Sony A7 IV / A7R V / A7C II / A9 / FX3 (แนะนำ — เร็วและเสถียรสุด):</b>
                        <br />
                        1. ใช้แท็บ <b>Studio FTP</b> → เปิด <i>Network → FTP Transfer Func.</i> บนกล้อง → ใส่ Host <b>{primaryLanIp}</b> Port <b>{prefs.ftpPort || 2121}</b> (Passive ON)
                      </div>
                      <div style={{ marginTop: 6 }}>
                        <b style={{ color: "#34d399" }}>Sony ZV-E10 Mark 1 (ไม่มีเมนู FTP):</b>
                        <br />
                        • <b>วิธีที่ 1 (WiFi Direct PTP/IP):</b> เปิด <i>Network → Ctrl w/ Smartphone → ON</i> บนกล้อง → ต่อ WiFi ของคอมฯ เข้ากับ WiFi ชื่อ <code>DIRECT-xxxx:ZV-E10</code> → ใส่ IP <b>192.168.122.1</b> แล้วกด <b>Test</b>
                        <br />
                        • <b>วิธีที่ 2 (สาย USB ตรง / Imaging Edge):</b> ต่อ USB เข้าคอมฯ ใช้แท็บ <b>USB Direct</b> หรือเปิด Sony Imaging Edge Remote เซฟลงโฟลเดอร์แล้วใช้แท็บ <b>Folder</b>
                      </div>
                    </div>
                  )}
                </>
              ) : prefs.sourceMode === "wifi_ftp" ? (
                <>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "6px 9px",
                      borderRadius: 6,
                      background: "rgba(52,211,153,0.09)",
                      border: "1px solid rgba(52,211,153,0.28)",
                      fontSize: 11.5,
                    }}
                  >
                    <span>
                      PC WiFi / LAN IP: <b style={{ color: "#34d399" }}>{primaryLanIp}</b> · Port{" "}
                      <b style={{ color: "#fff" }}>{prefs.ftpPort || 2121}</b>
                    </span>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: "2px 7px", fontSize: 10.5 }}
                      onClick={() => {
                        void navigator.clipboard?.writeText(`${primaryLanIp}:${prefs.ftpPort || 2121}`);
                        setCopiedIp(true);
                        window.setTimeout(() => setCopiedIp(false), 1500);
                      }}
                    >
                      {copiedIp ? <Check size={10} color="#34d399" /> : <Copy size={10} />}
                      {copiedIp ? "Copied" : "Copy IP"}
                    </button>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "92px minmax(0, 1fr) minmax(0, 1fr)", gap: 8 }}>
                    <div style={{ minWidth: 0 }}>
                      <label className="field-label">FTP Port</label>
                      <input
                        className="text-input"
                        type="number"
                        value={prefs.ftpPort}
                        onChange={(e) => updatePref("ftpPort", Math.max(1024, Math.min(65535, Number(e.target.value) || 2121)))}
                      />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <label className="field-label">Username (blank = anon)</label>
                      <input
                        className="text-input"
                        value={prefs.ftpUser}
                        onChange={(e) => updatePref("ftpUser", e.target.value)}
                        placeholder="anonymous"
                      />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <label className="field-label">Password (optional)</label>
                      <input
                        className="text-input"
                        type="password"
                        value={prefs.ftpPass}
                        onChange={(e) => updatePref("ftpPass", e.target.value)}
                        placeholder="optional"
                      />
                    </div>
                  </div>
                  <div style={{ fontSize: 10.5, color: "var(--text-2)", lineHeight: 1.45 }}>
                    On your camera: <b>Network → FTP Transfer</b> → enter Host <b>{primaryLanIp}</b>, Port{" "}
                    <b>{prefs.ftpPort || 2121}</b>, Passive Mode <b>ON</b>. Works over studio WiFi or Windows Mobile Hotspot!
                  </div>
                </>
              ) : (
                <>
                  <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 96px auto", gap: 8, alignItems: "end" }}>
                    <div style={{ minWidth: 0 }}>
                      <label className="field-label">Canon Camera WiFi IP</label>
                      <input
                        className="text-input"
                        value={prefs.ccapiIp}
                        onChange={(e) => updatePref("ccapiIp", e.target.value)}
                        placeholder="192.168.1.2"
                      />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <label className="field-label">Port</label>
                      <input
                        className="text-input"
                        type="number"
                        value={prefs.ccapiPort}
                        onChange={(e) => updatePref("ccapiPort", Number(e.target.value) || 8080)}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn"
                      style={{ height: 32, padding: "0 14px", fontSize: 11.5, fontWeight: 600 }}
                      disabled={probingCcapi}
                      onClick={async () => {
                        setProbingCcapi(true);
                        setCcapiProbe(null);
                        try {
                          const r = await studioApi.probeCanonCcapi(prefs.ccapiIp, prefs.ccapiPort);
                          setCcapiProbe({
                            ok: true,
                            model: r.model,
                            msg: `✓ Connected: ${r.model}${r.firmware ? ` (FW ${r.firmware})` : ""}`,
                          });
                        } catch (e) {
                          setCcapiProbe({ ok: false, msg: String(e) });
                        } finally {
                          setProbingCcapi(false);
                        }
                      }}
                    >
                      {probingCcapi ? "Testing..." : "Test"}
                    </button>
                  </div>
                  {ccapiProbe && (
                    <div style={{ fontSize: 11, color: ccapiProbe.ok ? "#34d399" : "#f87171" }}>
                      {ccapiProbe.msg}
                    </div>
                  )}
                  <div style={{ fontSize: 10.5, color: "var(--text-2)" }}>
                    Supports Canon EOS R/RP/R5/R6/R7/R8/R10/90D with CCAPI enabled — unlocks WiFi Remote Shutter (F12) &amp; automatic shot pull.
                  </div>
                </>
              )}

              {/* WiFi Mobile / Phone Uploader quick row */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 6,
                  paddingTop: 6,
                  borderTop: "1px solid var(--border)",
                  fontSize: 11,
                }}
              >
                <span style={{ color: "var(--text-2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  <Upload size={11} style={{ verticalAlign: "middle", marginRight: 4 }} />
                  WiFi Mobile Upload: <b style={{ color: "var(--text-1)" }}>{uploadUrl}</b>
                </span>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: "2px 7px", fontSize: 10.5, flexShrink: 0 }}
                  onClick={() => {
                    void navigator.clipboard?.writeText(uploadUrl);
                    setCopiedUpload(true);
                    window.setTimeout(() => setCopiedUpload(false), 1500);
                  }}
                >
                  {copiedUpload ? <Check size={10} color="#34d399" /> : <Copy size={10} />}
                  {copiedUpload ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          )}

          {/* Camera Detection Box (USB Direct, Canon EDSDK, or digiCamControl) */}
          {(prefs.sourceMode === "usb_wpd" ||
            prefs.sourceMode === "canon_edsdk" ||
            prefs.sourceMode === "digicamcontrol") && (
            <div
              style={{
                padding: 10,
                borderRadius: 8,
                background: "rgba(255,255,255,0.03)",
                border: "1px solid var(--border)",
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--text-1)" }}>
                  {prefs.sourceMode === "digicamcontrol"
                    ? "digiCamControl Remote Shutter & ISO/F/Shutter Bridge"
                    : "Connected USB Cameras (Canon / Sony / Nikon / Fuji)"}
                </span>
                <button
                  className="btn"
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => void scanCameras()}
                  disabled={scanning}
                >
                  <RefreshCw size={11} className={scanning ? "spin" : ""} /> Refresh
                </button>
              </div>

              {prefs.sourceMode !== "digicamcontrol" ? (
                <>
                  {cameras.length > 0 ? (
                    <select
                      className="zoom-select"
                      style={{ width: "100%", padding: "6px 8px" }}
                      value={selectedCamera || cameras[0].name}
                      onChange={(e) => setSelectedCamera(e.target.value)}
                    >
                      {cameras.map((cam) => (
                        <option key={cam.id} value={cam.name}>
                          {cam.brand} — {cam.name} ({cam.connection.toUpperCase()})
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div style={{ fontSize: 11.5, color: "var(--text-2)", lineHeight: 1.5 }}>
                      No USB camera detected yet. Connect your camera via USB and click <b>Refresh</b>.
                    </div>
                  )}

                  {/* Canon EOS Anti-BUSY Notice & EDSDK / EOS Utility 1-Click Switcher */}
                  {(selectedCamera || cameras[0]?.name || "").toLowerCase().match(/canon|eos|5d|6d|7d|80d|90d|r3|r5|r6|r7|r8|r10|r50|rp|m50|rebel|kiss|04a9/) && (
                    <div
                      style={{
                        padding: "7px 9px",
                        borderRadius: 6,
                        background:
                          prefs.sourceMode === "canon_edsdk"
                            ? "rgba(52,211,153,0.10)"
                            : "rgba(251,191,36,0.10)",
                        border:
                          prefs.sourceMode === "canon_edsdk"
                            ? "1px solid rgba(52,211,153,0.35)"
                            : "1px solid rgba(251,191,36,0.35)",
                        fontSize: 11,
                        lineHeight: 1.5,
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      {canonTools?.edsdkFound ? (
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                          <span style={{ color: "#34d399" }}>
                            ✓ พบ <b>Canon EDSDK.dll</b> — โหมด Direct ไม่ขึ้น BUSY + กดถ่ายจากกล้องหรือ F12 ได้ทันที
                          </span>
                          <button
                            type="button"
                            className={`btn ${prefs.sourceMode === "canon_edsdk" ? "btn-primary" : ""}`}
                            style={{ padding: "2px 8px", fontSize: 10.5, flexShrink: 0 }}
                            onClick={() =>
                              updatePref("sourceMode", prefs.sourceMode === "canon_edsdk" ? "usb_wpd" : "canon_edsdk")
                            }
                          >
                            {prefs.sourceMode === "canon_edsdk" ? "EDSDK Active ✓" : "Use EDSDK Direct"}
                          </button>
                        </div>
                      ) : (
                        <>
                          <div style={{ color: "#fbbf24" }}>
                            <b>Canon EOS Anti-BUSY Protection:</b> ระบบหยุดการสแกน WPD อัตโนมัติไว้เพื่อไม่ให้ 5D2 ขึ้น <b>BUSY</b> ล็อกชัตเตอร์ — คุณกดถ่ายบนกล้องได้ปกติ แล้วกดปุ่ม <b>Pull USB</b> บนแถบด้านบนเพื่อดึงภาพ หรือติดตั้ง <b>Canon EOS Utility / digiCamControl</b> เพื่อให้ภาพ .CR2 เด้งเข้าอัตโนมัติทุกช็อต
                          </div>
                          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {canonTools?.eosUtilityFound && (
                              <button
                                type="button"
                                className="btn btn-primary"
                                style={{ padding: "3px 8px", fontSize: 10.5 }}
                                onClick={async () => {
                                  try {
                                    await studioApi.launchCanonEosUtility();
                                    updatePref("sourceMode", "folder");
                                  } catch (e) {
                                    setErr(String(e));
                                  }
                                }}
                              >
                                Launch EOS Utility → Folder Mode
                              </button>
                            )}
                            <a
                              className="btn"
                              style={{ padding: "3px 8px", fontSize: 10.5, textDecoration: "none" }}
                              href={dccInfo?.downloadUrl || "https://digicamcontrol.com/download"}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Download digiCamControl (ฟรี + มี EDSDK)
                            </a>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div style={{ fontSize: 11.5, lineHeight: 1.5 }}>
                  {dccInfo?.installed ? (
                    <div style={{ color: "#34d399" }}>
                      ✓ digiCamControl detected — Remote Shutter (F12) &amp; live ISO/Aperture/Shutter ready!
                    </div>
                  ) : (
                    <div style={{ color: "#fbbf24" }}>
                      digiCamControl not detected on this PC. Install free open-source{" "}
                      <a
                        href={dccInfo?.downloadUrl || "https://digicamcontrol.com/download"}
                        target="_blank"
                        rel="noreferrer"
                        style={{ color: "#38bdf8", textDecoration: "underline" }}
                      >
                        digiCamControl
                      </a>{" "}
                      to unlock Remote Shutter &amp; PC camera controls (Canon/Nikon/Sony/Fuji), or use{" "}
                      <b>USB Camera (Direct)</b> with zero extra software.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Session Folder & Session Name */}
          <div className="tether-section">
            <div>
              <label className="field-label">
                {prefs.sourceMode === "folder" ? "Watched Folder Path" : "Session Save Folder"}
              </label>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  className="text-input"
                  style={{ flex: 1 }}
                  value={prefs.folder}
                  onChange={(e) => updatePref("folder", e.target.value)}
                  placeholder="C:\Users\...\Pictures\Tether"
                />
                <button
                  type="button"
                  className="btn"
                  style={{ height: 32, padding: "0 12px", flexShrink: 0 }}
                  onClick={() => setPickerOpen(true)}
                >
                  <FolderOpen size={13} /> Browse...
                </button>
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) auto", gap: 12, alignItems: "end" }}>
              <div style={{ minWidth: 0 }}>
                <label className="field-label">Session Name</label>
                <input
                  className="text-input"
                  value={prefs.sessionName}
                  onChange={(e) => updatePref("sessionName", e.target.value)}
                  placeholder="e.g. ClientA_Look1"
                />
              </div>
              <label className="tether-check" style={{ height: 32 }}>
                <input
                  type="checkbox"
                  checked={prefs.autoCollection}
                  onChange={(e) => updatePref("autoCollection", e.target.checked)}
                />
                Auto-create Collection
              </label>
            </div>
          </div>

          {/* Next Capture Adjustments (Capture One Pro style) */}
          <div className="tether-section">
            <div style={{ fontSize: 11.5, fontWeight: 600, display: "flex", alignItems: "center", gap: 6 }}>
              <Sliders size={12} color="var(--accent)" /> Next Capture Adjustments
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)", gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <label className="field-label">Auto-Apply Mode</label>
                <select
                  className="select"
                  value={prefs.copyMode}
                  onChange={(e) => updatePref("copyMode", e.target.value as TetherCopyMode)}
                >
                  <option value="none">None (Camera Default)</option>
                  <option value="last_shot">Copy from Last Shot (Capture One)</option>
                  <option value="active_photo">Copy from Active Photo</option>
                  <option value="preset">Apply Preset</option>
                </select>
              </div>
              <div style={{ minWidth: 0 }}>
                <label className="field-label">Preset (or Fallback for Shot #1)</label>
                <select
                  className="select"
                  value={prefs.presetId}
                  onChange={(e) => updatePref("presetId", e.target.value)}
                >
                  <option value="">None</option>
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      [{p.category}] {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* RAW+JPEG Filter + Checkboxes */}
          <div className="tether-section">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span style={{ fontSize: 11.5, fontWeight: 600, color: "var(--text-1)" }}>RAW + JPEG Filter</span>
              <div className="tether-segmented" style={{ padding: 2 }}>
                {(
                  [
                    ["all", "All Files"],
                    ["raw_only", "RAW Only"],
                    ["jpeg_only", "JPEG Only"],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    className={`btn ${prefs.fileFilter === val ? "btn-primary" : ""}`}
                    style={{
                      height: 24,
                      padding: "0 10px",
                      fontSize: 11,
                      border: "none",
                      background: prefs.fileFilter === val ? undefined : "transparent",
                    }}
                    onClick={() => updatePref("fileFilter", val)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <label className="tether-check">
                <input
                  type="checkbox"
                  checked={prefs.autoJump}
                  onChange={(e) => updatePref("autoJump", e.target.checked)}
                />
                Auto-Jump to newest shot
              </label>
              <label className="tether-check">
                <input
                  type="checkbox"
                  checked={chimeEnabled}
                  onChange={(e) => onToggleChime(e.target.checked)}
                />
                <Volume2 size={12} /> Shutter chime sound
              </label>
              <label className="tether-check">
                <input
                  type="checkbox"
                  checked={prefs.includeSubfolders}
                  onChange={(e) => updatePref("includeSubfolders", e.target.checked)}
                />
                Include subfolders
              </label>
              <label className="tether-check">
                <input
                  type="checkbox"
                  checked={prefs.importExisting}
                  onChange={(e) => updatePref("importExisting", e.target.checked)}
                />
                Import existing files in folder
              </label>
            </div>
          </div>

          {/* Client Live Monitor Box (iPad / 2nd Screen) */}
          <div
            style={{
              padding: "8px 10px",
              borderRadius: 8,
              background: "rgba(56,189,248,0.08)",
              border: "1px solid rgba(56,189,248,0.28)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: "#7dd3fc" }}>
                Client Live Monitor (iPad / 2nd Screen)
              </div>
              <div
                style={{
                  fontSize: 10.5,
                  color: "var(--text-2)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {monitorUrl}
              </div>
            </div>
            <div style={{ display: "inline-flex", gap: 5, flexShrink: 0 }}>
              <button
                className="btn"
                style={{ padding: "4px 8px", fontSize: 11 }}
                onClick={() => {
                  void navigator.clipboard?.writeText(monitorUrl);
                  setCopiedLink(true);
                  window.setTimeout(() => setCopiedLink(false), 1600);
                }}
              >
                {copiedLink ? <Check size={11} color="#34d399" /> : <Copy size={11} />}
                {copiedLink ? "Copied" : "Copy"}
              </button>
              <a
                className="btn"
                style={{ padding: "4px 8px", fontSize: 11, textDecoration: "none" }}
                href={monitorUrl}
                target="_blank"
                rel="noreferrer"
              >
                <ExternalLink size={11} /> Open
              </a>
            </div>
          </div>

          {err && <div style={{ fontSize: 11.5, color: "#f87171" }}>{err}</div>}

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
            {status.active && (
              <button
                className="btn"
                style={{ color: "#f87171" }}
                disabled={busy}
                onClick={() => void handleStop()}
              >
                Stop Tethering
              </button>
            )}
            <button className="btn btn-primary" disabled={busy} onClick={() => void handleStart()}>
              <Radio size={13} />
              {status.active ? "Restart with New Settings" : "Start Live Tethering"}
            </button>
          </div>
        </div>
      </div>

      <FolderPickerModal
        open={pickerOpen}
        initialPath={prefs.folder}
        onClose={() => setPickerOpen(false)}
        onSelect={(path) => {
          updatePref("folder", path);
          setPickerOpen(false);
        }}
      />
    </>
  );
};
