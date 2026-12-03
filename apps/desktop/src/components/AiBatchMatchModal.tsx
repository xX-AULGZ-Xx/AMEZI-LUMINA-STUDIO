import React, { useEffect, useState } from "react";
import { Sparkles, X, CheckCircle2, SlidersHorizontal } from "lucide-react";
import { studioApi } from "../api/client";
import type { CatalogItem } from "../types/studio";
import { useStudioStore } from "../stores/studioStore";
import { useToastStore } from "../stores/toastStore";

interface AiBatchMatchModalProps {
  open: boolean;
  onClose: () => void;
  anchorItem: CatalogItem | null;
  targetItems: CatalogItem[];
}

interface MatchSummaryRow {
  id: string;
  fileName: string;
  deltaExposure: number;
  deltaTemp: number;
  deltaTint: number;
  skinMatched: boolean;
}

export const AiBatchMatchModal: React.FC<AiBatchMatchModalProps> = ({
  open,
  onClose,
  anchorItem,
  targetItems,
}) => {
  const { refreshCatalog } = useStudioStore();
  const [copyCreativeLook, setCopyCreativeLook] = useState(true);
  const [matchExposure, setMatchExposure] = useState(true);
  const [matchWhiteBalance, setMatchWhiteBalance] = useState(true);
  const [matchSkinTone, setMatchSkinTone] = useState(true);
  const [strengthPct, setStrengthPct] = useState(85);
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [results, setResults] = useState<MatchSummaryRow[] | null>(null);

  useEffect(() => {
    if (open) {
      setErrorMsg(null);
      setResults(null);
    }
  }, [open, anchorItem?.id, targetItems.length]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !running) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, running, onClose]);

  if (!open || !anchorItem) return null;

  const validTargets = targetItems.filter((it) => it.id !== anchorItem.id);
  const canRun =
    !running &&
    validTargets.length > 0 &&
    (copyCreativeLook || matchExposure || matchWhiteBalance || matchSkinTone);

  const handleRun = async () => {
    if (!canRun) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      const res = await studioApi.aiBatchMatch({
        anchorId: anchorItem.id,
        targetIds: validTargets.map((it) => it.id),
        copyCreativeLook,
        matchExposure,
        matchWhiteBalance,
        matchSkinTone,
        strength: strengthPct / 100,
      });
      setResults(res.summary);
      await refreshCatalog();
      useToastStore.getState().pushToast({
        kind: "success",
        title: "AI Batch Match Complete",
        message: `Matched ${res.summary.length} photo${res.summary.length === 1 ? "" : "s"} to ${anchorItem.fileName}`,
        sound: true,
        osNotify: true,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const fmtSigned = (v: number, digits = 0) => {
    const rounded = digits > 0 ? v.toFixed(digits) : String(Math.round(v));
    return v > 0 ? `+${rounded}` : rounded;
  };

  return (
    <div className="modal-backdrop" onClick={() => !running && onClose()}>
      <div
        className="modal-card"
        style={{ width: "min(560px, 94vw)", maxHeight: "88vh", display: "flex", flexDirection: "column", gap: 12 }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Sparkles size={16} color="var(--accent)" />
            <div>
              <h3 style={{ fontSize: 15, margin: 0 }}>AI Batch Match (Exposure · WB · Skin)</h3>
              <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 2 }}>
                Match {validTargets.length} target photo{validTargets.length === 1 ? "" : "s"} to your graded Anchor photo
              </div>
            </div>
          </div>
          <button
            className="btn"
            style={{ padding: "4px 6px" }}
            disabled={running}
            onClick={onClose}
            title="Close (Esc)"
          >
            <X size={14} />
          </button>
        </div>

        {/* Anchor Photo Card */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 12,
            padding: 10,
            borderRadius: 8,
            background: "rgba(255,255,255,0.04)",
            border: "1px solid var(--border)",
          }}
        >
          <img
            src={studioApi.thumbUrl(anchorItem.id)}
            alt={anchorItem.fileName}
            style={{
              width: 64,
              height: 48,
              objectFit: "cover",
              borderRadius: 6,
              border: "1px solid rgba(255,255,255,0.12)",
            }}
          />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  textTransform: "uppercase",
                  padding: "2px 6px",
                  borderRadius: 4,
                  background: "rgba(56, 189, 248, 0.16)",
                  color: "var(--accent)",
                }}
              >
                Anchor Hero
              </span>
              <span
                style={{
                  fontSize: 12.5,
                  fontWeight: 600,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {anchorItem.fileName}
              </span>
            </div>
            <div style={{ fontSize: 11, color: "var(--text-2)", marginTop: 4 }}>
              Targets: <strong style={{ color: "var(--text-0)" }}>{validTargets.length}</strong> photo
              {validTargets.length === 1 ? "" : "s"} · Non-destructive EditRecipe saved per photo
            </div>
          </div>
        </div>

        {/* Options */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label className="checkbox-row" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={copyCreativeLook}
              onChange={(e) => setCopyCreativeLook(e.target.checked)}
              disabled={running}
            />
            <span>Copy Creative Look / Tone Curve / LUT / Grading from Anchor</span>
          </label>
          <label className="checkbox-row" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={matchExposure}
              onChange={(e) => setMatchExposure(e.target.checked)}
              disabled={running}
            />
            <span>Match Exposure (Face-Weighted EV)</span>
          </label>
          <label className="checkbox-row" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={matchWhiteBalance}
              onChange={(e) => setMatchWhiteBalance(e.target.checked)}
              disabled={running}
            />
            <span>Match White Balance (Temperature &amp; Tint)</span>
          </label>
          <label className="checkbox-row" style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={matchSkinTone}
              onChange={(e) => setMatchSkinTone(e.target.checked)}
              disabled={running}
            />
            <span>Match Skin Tone (HSL Orange Hue / Sat / Lum)</span>
          </label>
        </div>

        {/* Strength Slider */}
        <div
          style={{
            padding: "8px 10px",
            borderRadius: 8,
            background: "rgba(255,255,255,0.03)",
            border: "1px solid var(--border)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, marginBottom: 4 }}>
            <span style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--text-1)" }}>
              <SlidersHorizontal size={12} /> Match Strength
            </span>
            <strong style={{ fontVariantNumeric: "tabular-nums" }}>{strengthPct}%</strong>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={strengthPct}
            disabled={running}
            onChange={(e) => setStrengthPct(Number(e.target.value))}
            style={{ width: "100%", accentColor: "var(--accent)" }}
          />
        </div>

        {validTargets.length === 0 && (
          <div style={{ fontSize: 11.5, color: "#fbbf24" }}>
            Select at least 2 photos in Library (or have more than 1 photo in your catalog) to run AI Batch Match.
          </div>
        )}

        {errorMsg && (
          <div
            style={{
              fontSize: 11.5,
              color: "#f87171",
              background: "rgba(248, 113, 113, 0.1)",
              border: "1px solid rgba(248, 113, 113, 0.3)",
              padding: "8px 10px",
              borderRadius: 6,
            }}
          >
            {errorMsg}
          </div>
        )}

        {/* Live Result Summary */}
        {results && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 6,
              maxHeight: 200,
              overflowY: "auto",
              padding: 8,
              borderRadius: 8,
              background: "rgba(16, 185, 129, 0.06)",
              border: "1px solid rgba(16, 185, 129, 0.25)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 600, color: "#34d399" }}>
              <CheckCircle2 size={14} /> Matched {results.length} photo{results.length === 1 ? "" : "s"} successfully
            </div>
            {results.map((r) => (
              <div
                key={r.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  fontSize: 11,
                  padding: "4px 6px",
                  borderRadius: 5,
                  background: "rgba(0,0,0,0.22)",
                  gap: 8,
                }}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                  {r.fileName}
                </span>
                <span style={{ color: "var(--text-1)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                  {fmtSigned(r.deltaExposure, 2)} EV · Temp {fmtSigned(r.deltaTemp)} · Tint {fmtSigned(r.deltaTint)}
                  {r.skinMatched ? " · Skin ✓" : ""}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Footer Actions */}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <button className="btn" disabled={running} onClick={onClose}>
            {results ? "Done" : "Cancel"}
          </button>
          <button className="btn btn-primary" disabled={!canRun} onClick={handleRun}>
            <Sparkles size={13} />{" "}
            {running
              ? `Matching ${validTargets.length} photos...`
              : `Run AI Batch Match (${validTargets.length})`}
          </button>
        </div>
      </div>
    </div>
  );
};
