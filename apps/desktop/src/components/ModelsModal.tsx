import React, { useEffect, useState } from "react";
import { CheckCircle2, Cpu, Download, HardDrive, Trash2, X, Zap } from "lucide-react";
import { studioApi } from "../api/client";
import { useStudioStore } from "../stores/studioStore";

interface ModelsModalProps {
  open: boolean;
  onClose: () => void;
}

interface ModelItem {
  id: string;
  name: string;
  filename: string;
  sizeMb: number;
  description: string;
  installed: boolean;
}

export const ModelsModal: React.FC<ModelsModalProps> = ({ open, onClose }) => {
  const [modelsDir, setModelsDir] = useState("");
  const [accelerator, setAccelerator] = useState("");
  const [models, setModels] = useState<ModelItem[]>([]);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cacheStats, setCacheStats] = useState<{
    ramItems: number;
    ramMaxItems: number;
    ramMb: number;
    ramHits: number;
    ramMisses: number;
    hitRatePct: number;
    diskFiles: number;
    diskMb: number;
  } | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [gpuStatus, setGpuStatus] = useState<Awaited<ReturnType<typeof studioApi.getGpuStatus>> | null>(null);
  const [savingGpu, setSavingGpu] = useState(false);

  const loadModels = async () => {
    try {
      const [res, cs, gs] = await Promise.all([
        studioApi.listModels(),
        studioApi.getCacheStats().catch(() => null),
        studioApi.getGpuStatus().catch(() => null),
      ]);
      setModelsDir(res.modelsDir);
      setAccelerator(res.accelerator);
      setModels(res.models);
      if (cs) setCacheStats(cs);
      if (gs) {
        setGpuStatus(gs);
        setAccelerator(gs.accelerator);
      }
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load models");
    }
  };

  const handleUpdateGpu = async (patch: Parameters<typeof studioApi.updateGpuConfig>[0]) => {
    setSavingGpu(true);
    try {
      const updated = await studioApi.updateGpuConfig(patch);
      setGpuStatus(updated);
      setAccelerator(updated.accelerator);
      useStudioStore.setState({ accelerator: updated.accelerator });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to update GPU config");
    } finally {
      setSavingGpu(false);
    }
  };

  const handleClearCache = async (clearDisk: boolean) => {
    setClearingCache(true);
    try {
      const updated = await studioApi.clearCache(clearDisk);
      setCacheStats(updated);
    } finally {
      setClearingCache(false);
    }
  };

  useEffect(() => {
    if (open) void loadModels();
  }, [open]);

  if (!open) return null;

  const handleDownload = async (id: string) => {
    setDownloadingId(id);
    setErrorMsg(null);
    try {
      await studioApi.downloadModel(id);
      await loadModels();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Download failed");
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "min(580px, 92vw)",
          maxHeight: "88vh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Cpu size={16} color="var(--accent)" />
            <h3 style={{ fontSize: 15 }}>Local AI Models (Zero-Credit ONNX)</h3>
          </div>
          <button className="btn" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div
          style={{
            background: "var(--bg-0)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            padding: "8px 10px",
            fontSize: 11,
            color: "var(--text-1)",
            display: "flex",
            justifyContent: "space-between",
            flexShrink: 0,
          }}
        >
          <span>
            <strong>Accelerator:</strong> {accelerator || "Detecting..."}
          </span>
          <span
            style={{
              maxWidth: 320,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={modelsDir}
          >
            <strong>Folder:</strong> {modelsDir}
          </span>
        </div>

        {cacheStats && (
          <div
            style={{
              background: "var(--bg-0)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              padding: "8px 10px",
              fontSize: 11,
              color: "var(--text-1)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              flexWrap: "wrap",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <HardDrive size={13} color="var(--accent)" />
              <span>
                <strong>RAM LRU:</strong> {cacheStats.ramItems}/{cacheStats.ramMaxItems} ({cacheStats.ramMb} MB ·{" "}
                {cacheStats.hitRatePct}% hit)
              </span>
              <span style={{ color: "var(--text-2)" }}>|</span>
              <span>
                <strong>Disk Cache:</strong> {cacheStats.diskFiles} files (
                {cacheStats.diskMb >= 1024
                  ? `${(cacheStats.diskMb / 1024).toFixed(2)} GB`
                  : `${cacheStats.diskMb} MB`}
                )
              </span>
            </div>
            <div style={{ display: "flex", gap: 5 }}>
              <button
                className="btn"
                style={{ padding: "3px 7px", fontSize: 10.5 }}
                disabled={clearingCache}
                onClick={() => void handleClearCache(false)}
                title="Clear in-memory 16-bit RAW RAM LRU cache"
              >
                <Trash2 size={11} /> Clear RAM
              </button>
              <button
                className="btn"
                style={{ padding: "3px 7px", fontSize: 10.5, color: "#f87171" }}
                disabled={clearingCache}
                onClick={() => void handleClearCache(true)}
                title="Clear RAM + cached proxy16/linear16 disk files (regenerated automatically when needed)"
              >
                Clear Disk
              </button>
            </div>
          </div>
        )}

        {gpuStatus && (
          <div
            style={{
              background: "var(--bg-0)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              padding: "9px 10px",
              fontSize: 11,
              color: "var(--text-1)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: 600 }}>
                <Zap size={13} color="#22c55e" />
                <span>GPU Acceleration Engine (NVIDIA CUDA / TensorRT / DirectML)</span>
              </div>
              <span
                style={{
                  fontSize: 10.5,
                  padding: "2px 7px",
                  borderRadius: 999,
                  background: gpuStatus.hasCudaRuntime ? "rgba(34,197,94,0.16)" : "rgba(56,189,248,0.14)",
                  color: gpuStatus.hasCudaRuntime ? "#4ade80" : "var(--accent)",
                  fontWeight: 600,
                }}
              >
                {gpuStatus.accelerator}
              </span>
            </div>

            {gpuStatus.gpus.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {gpuStatus.gpus.map((g) => {
                  const pct = g.vramTotalMb > 0 ? Math.min(100, Math.round((g.vramUsedMb / g.vramTotalMb) * 100)) : 0;
                  return (
                    <div
                      key={g.index}
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 3,
                        padding: "5px 7px",
                        borderRadius: 5,
                        background: "rgba(34,197,94,0.06)",
                        border: "1px solid rgba(34,197,94,0.2)",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
                        <span>
                          <strong>GPU #{g.index}:</strong> {g.name} (Driver {g.driverVersion})
                        </span>
                        <span style={{ fontVariantNumeric: "tabular-nums" }}>
                          VRAM {g.vramUsedMb} / {g.vramTotalMb} MB
                        </span>
                      </div>
                      <div style={{ height: 4, borderRadius: 999, background: "rgba(255,255,255,0.08)", overflow: "hidden" }}>
                        <div style={{ width: `${pct}%`, height: "100%", background: "#22c55e" }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div style={{ display: "grid", gridTemplateColumns: "1.4fr 0.8fr 0.9fr", gap: 6, alignItems: "end" }}>
              <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 10.5 }}>
                Compute Backend
                <select
                  className="select"
                  style={{ fontSize: 11, padding: "3px 6px" }}
                  disabled={savingGpu}
                  value={gpuStatus.config.preference}
                  onChange={(e) =>
                    void handleUpdateGpu({
                      preference: e.target.value as "auto" | "tensorrt" | "cuda" | "directml" | "cpu",
                    })
                  }
                >
                  <option value="auto">Auto (Best: TensorRT → CUDA → DirectML)</option>
                  <option value="tensorrt">NVIDIA TensorRT FP16</option>
                  <option value="cuda">NVIDIA CUDA</option>
                  <option value="directml">Windows DirectML (DX12)</option>
                  <option value="cpu">CPU Only (Safe Mode)</option>
                </select>
              </label>

              <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 10.5 }}>
                VRAM Cap
                <select
                  className="select"
                  style={{ fontSize: 11, padding: "3px 6px" }}
                  disabled={savingGpu}
                  value={String(gpuStatus.config.vramLimitGb)}
                  onChange={(e) => void handleUpdateGpu({ vramLimitGb: Number(e.target.value) })}
                >
                  <option value="0">Auto (Max)</option>
                  <option value="4">4 GB</option>
                  <option value="6">6 GB</option>
                  <option value="8">8 GB</option>
                  <option value="12">12 GB</option>
                  <option value="16">16 GB</option>
                </select>
              </label>

              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                  fontSize: 10.5,
                  cursor: "pointer",
                  paddingBottom: 4,
                }}
                title="Enable FP16 Tensor Cores when NVIDIA TensorRT is active"
              >
                <input
                  type="checkbox"
                  disabled={savingGpu}
                  checked={gpuStatus.config.tensorrtFp16}
                  onChange={(e) => void handleUpdateGpu({ tensorrtFp16: e.target.checked })}
                />
                <span>TRT FP16</span>
              </label>
            </div>

            {gpuStatus.cudaUpgradeRecommended && (
              <div
                style={{
                  fontSize: 10.5,
                  color: "#fde047",
                  background: "rgba(250, 204, 21, 0.08)",
                  border: "1px solid rgba(250, 204, 21, 0.28)",
                  borderRadius: 5,
                  padding: "6px 8px",
                }}
              >
                NVIDIA GPU detected! Run <code>.\scripts\enable_nvidia_cuda.ps1</code> to install native CUDA 12 /
                cuDNN runtime for 3–5× faster AI inference.
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          <div style={{ color: "var(--reject)", fontSize: 11 }}>{errorMsg}</div>
        )}

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            paddingRight: 4,
          }}
        >
          {models.map((m) => {
            const isDownloading = downloadingId === m.id;
            return (
              <div
                key={m.id}
                style={{
                  background: "var(--bg-2)",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  padding: "10px 12px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 2 }}>
                    {m.name}{" "}
                    <span style={{ color: "var(--text-2)", fontWeight: 400 }}>
                      ({m.sizeMb < 1 ? `${Math.round(m.sizeMb * 1024)} KB` : `${m.sizeMb} MB`})
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-1)" }}>{m.description}</div>
                </div>
                {m.installed ? (
                  <span
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 5,
                      color: "var(--pick)",
                      fontWeight: 600,
                      fontSize: 11,
                      whiteSpace: "nowrap",
                    }}
                  >
                    <CheckCircle2 size={14} /> Installed
                  </span>
                ) : (
                  <button
                    className="btn btn-primary"
                    style={{ whiteSpace: "nowrap" }}
                    disabled={downloadingId !== null}
                    onClick={() => void handleDownload(m.id)}
                  >
                    <Download size={13} /> {isDownloading ? "Downloading..." : "Download"}
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0 }}>
          <span style={{ fontSize: 11, color: "var(--text-2)" }}>
            Downloaded models activate immediately on {accelerator || "GPU"} without restarting.
          </span>
          <button className="btn" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
