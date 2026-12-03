import React from "react";
import { AlertTriangle, CheckCircle2, FolderOpen, Info, X, XCircle } from "lucide-react";
import { useToastStore, type ToastKind } from "../stores/toastStore";

const KIND_STYLE: Record<
  ToastKind,
  { border: string; accent: string; bg: string }
> = {
  success: {
    border: "rgba(52, 211, 153, 0.5)",
    accent: "#34d399",
    bg: "rgba(15, 23, 42, 0.94)",
  },
  info: {
    border: "rgba(56, 189, 248, 0.5)",
    accent: "#38bdf8",
    bg: "rgba(15, 23, 42, 0.94)",
  },
  warning: {
    border: "rgba(251, 191, 36, 0.55)",
    accent: "#fbbf24",
    bg: "rgba(15, 23, 42, 0.94)",
  },
  error: {
    border: "rgba(248, 113, 113, 0.55)",
    accent: "#f87171",
    bg: "rgba(15, 23, 42, 0.94)",
  },
};

export const ToastContainer: React.FC = () => {
  const toasts = useToastStore((s) => s.toasts);
  const dismissToast = useToastStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      style={{
        position: "fixed",
        bottom: 18,
        right: 18,
        zIndex: 9999,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        width: "min(360px, 92vw)",
        pointerEvents: "none",
      }}
    >
      {toasts.map((t) => {
        const st = KIND_STYLE[t.kind];
        const Icon =
          t.kind === "success"
            ? CheckCircle2
            : t.kind === "warning"
              ? AlertTriangle
              : t.kind === "error"
                ? XCircle
                : Info;
        return (
          <div
            key={t.id}
            style={{
              pointerEvents: "auto",
              display: "flex",
              alignItems: "flex-start",
              gap: 10,
              padding: "10px 12px",
              borderRadius: 10,
              background: st.bg,
              backdropFilter: "blur(12px)",
              border: `1px solid ${st.border}`,
              boxShadow: "0 12px 32px rgba(0, 0, 0, 0.55)",
              color: "#f8fafc",
            }}
          >
            <Icon size={17} color={st.accent} style={{ flexShrink: 0, marginTop: 1 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.3 }}>
                {t.title}
              </div>
              {t.message && (
                <div
                  style={{
                    fontSize: 11.5,
                    color: "#cbd5e1",
                    marginTop: 2,
                    lineHeight: 1.4,
                    wordBreak: "break-word",
                  }}
                >
                  {t.message}
                </div>
              )}
              {t.actionLabel && t.onAction && (
                <button
                  type="button"
                  className="btn"
                  style={{
                    marginTop: 7,
                    padding: "3px 9px",
                    fontSize: 11,
                    borderColor: st.border,
                    color: st.accent,
                  }}
                  onClick={() => {
                    t.onAction?.();
                    dismissToast(t.id);
                  }}
                >
                  <FolderOpen size={12} /> {t.actionLabel}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              title="Dismiss"
              style={{
                background: "transparent",
                border: "none",
                color: "#94a3b8",
                cursor: "pointer",
                padding: 2,
                display: "inline-flex",
                alignItems: "center",
              }}
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
};
