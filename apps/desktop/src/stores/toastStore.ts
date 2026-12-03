import { create } from "zustand";

export type ToastKind = "success" | "info" | "warning" | "error";

export interface StudioToast {
  id: string;
  replaceKey?: string;
  kind: ToastKind;
  title: string;
  message?: string;
  actionLabel?: string;
  onAction?: () => void;
  durationMs: number;
  createdAt: number;
}

export interface PushToastOptions {
  kind?: ToastKind;
  title: string;
  message?: string;
  replaceKey?: string;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
  sound?: boolean;
  osNotify?: boolean;
}

interface ToastState {
  toasts: StudioToast[];
  pushToast: (opts: PushToastOptions) => string;
  dismissToast: (id: string) => void;
  clearAll: () => void;
}

const _timers = new Map<string, number>();

function playCompletionChime(kind: ToastKind): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes =
      kind === "error"
        ? [392, 330]
        : kind === "warning"
          ? [587.33, 523.25]
          : [587.33, 880]; // Gentle D5 -> A5 studio completion chime

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const t0 = now + idx * 0.085;
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.exponentialRampToValueAtTime(0.075, t0 + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.26);
    });

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 520);
  } catch {
    // Gracefully ignore autoplay-blocked Web Audio
  }
}

export function requestOsNotificationPermission(): void {
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      void Notification.requestPermission().catch(() => {});
    }
  } catch {
    // ignore
  }
}

function sendOsNotification(title: string, body?: string): void {
  try {
    if (typeof document === "undefined" || !document.hidden) return;
    if (typeof Notification === "undefined") return;
    if (Notification.permission === "granted") {
      new Notification(`AMEZI Lumina Studio — ${title}`, {
        body: body || "",
        silent: false,
      });
    }
  } catch {
    // ignore
  }
}

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],

  pushToast: (opts) => {
    const kind: ToastKind = opts.kind ?? "success";
    const durationMs = opts.durationMs ?? (opts.actionLabel ? 7000 : 4500);
    const now = Date.now();

    const existing = opts.replaceKey
      ? get().toasts.find((t) => t.replaceKey === opts.replaceKey)
      : undefined;
    const id = existing ? existing.id : `toast_${now}_${Math.random().toString(36).slice(2, 7)}`;

    const prevTimer = _timers.get(id);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
      _timers.delete(id);
    }

    const nextToast: StudioToast = {
      id,
      replaceKey: opts.replaceKey,
      kind,
      title: opts.title,
      message: opts.message,
      actionLabel: opts.actionLabel,
      onAction: opts.onAction,
      durationMs,
      createdAt: now,
    };

    set((s) => {
      if (existing) {
        return {
          toasts: s.toasts.map((t) => (t.id === id ? nextToast : t)),
        };
      }
      const nextList = [...s.toasts, nextToast];
      if (nextList.length > 4) {
        const dropped = nextList.shift();
        if (dropped) {
          const dt = _timers.get(dropped.id);
          if (dt !== undefined) {
            window.clearTimeout(dt);
            _timers.delete(dropped.id);
          }
        }
      }
      return { toasts: nextList };
    });

    if (durationMs > 0) {
      const tid = window.setTimeout(() => {
        _timers.delete(id);
        get().dismissToast(id);
      }, durationMs);
      _timers.set(id, tid);
    }

    if (opts.sound) {
      playCompletionChime(kind);
    }
    if (opts.osNotify) {
      sendOsNotification(opts.title, opts.message);
    }

    return id;
  },

  dismissToast: (id) => {
    const prevTimer = _timers.get(id);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
      _timers.delete(id);
    }
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  clearAll: () => {
    for (const tid of _timers.values()) window.clearTimeout(tid);
    _timers.clear();
    set({ toasts: [] });
  },
}));
