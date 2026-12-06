/**
 * Native Windows Desktop Bridge (`window.pywebview.api`).
 * Transparently falls back to standard browser behavior when running in Vite dev server.
 */

export interface NativeMonitorInfo {
  index: number;
  width: number;
  height: number;
  x: number;
  y: number;
  isPrimary: boolean;
}

export interface NativeDesktopInfo {
  isNative: boolean;
  platform: string;
  version: string;
  closeToTray: boolean;
  monitors: NativeMonitorInfo[];
  profilePath: string;
}

export type TaskbarProgressState = "none" | "indeterminate" | "normal" | "paused" | "error";

interface PyWebViewApi {
  get_native_info?: () => Promise<NativeDesktopInfo>;
  consume_pending_paths?: () => Promise<string[]>;
  pick_folder?: (initialDir?: string, title?: string) => Promise<string | null>;
  pick_files?: (
    title?: string,
    fileTypes?: string[],
    allowMultiple?: boolean,
    initialDir?: string,
  ) => Promise<string[]>;
  reveal_in_explorer?: (path: string) => Promise<boolean>;
  set_taskbar_progress?: (
    state: TaskbarProgressState,
    completed?: number,
    total?: number,
  ) => Promise<boolean>;
  list_monitors?: () => Promise<NativeMonitorInfo[]>;
  open_secondary_window?: (
    kind: "backdrop" | "tether",
    monitorIndex?: number | null,
    fullscreen?: boolean,
  ) => Promise<boolean>;
  close_secondary_window?: (kind: "backdrop" | "tether") => Promise<boolean>;
  set_close_to_tray?: (enabled: boolean) => Promise<boolean>;
  minimize_to_tray?: () => Promise<boolean>;
}

declare global {
  interface Window {
    pywebview?: {
      api?: PyWebViewApi;
    };
  }
}

function getApi(): PyWebViewApi | null {
  if (typeof window === "undefined") return null;
  return window.pywebview?.api ?? null;
}

export function isNativeDesktop(): boolean {
  return Boolean(getApi()?.get_native_info || getApi()?.pick_folder);
}

export async function getNativeDesktopInfo(): Promise<NativeDesktopInfo | null> {
  const api = getApi();
  if (!api?.get_native_info) return null;
  try {
    return await api.get_native_info();
  } catch {
    return null;
  }
}

let nativeDialogInFlight = false;

export async function pickNativeFolder(
  initialPath?: string,
  title = "Select Folder",
): Promise<string | null> {
  const api = getApi();
  if (!api?.pick_folder || nativeDialogInFlight) return null;
  nativeDialogInFlight = true;
  try {
    const res = await api.pick_folder(initialPath || "", title);
    return typeof res === "string" && res.trim() ? res.trim() : null;
  } catch {
    return null;
  } finally {
    nativeDialogInFlight = false;
  }
}

export async function pickNativeFiles(
  title = "Open Files",
  fileTypes?: string[],
  allowMultiple = false,
  initialDir = "",
): Promise<string[]> {
  const api = getApi();
  if (!api?.pick_files || nativeDialogInFlight) return [];
  nativeDialogInFlight = true;
  try {
    const res = await api.pick_files(title, fileTypes, allowMultiple, initialDir);
    return Array.isArray(res) ? res.filter((p): p is string => typeof p === "string" && p.length > 0) : [];
  } catch {
    return [];
  } finally {
    nativeDialogInFlight = false;
  }
}

export async function revealInExplorer(path: string): Promise<boolean> {
  const api = getApi();
  if (!api?.reveal_in_explorer) return false;
  try {
    return Boolean(await api.reveal_in_explorer(path));
  } catch {
    return false;
  }
}

export function setTaskbarProgress(
  state: TaskbarProgressState,
  completed = 0,
  total = 100,
): void {
  const api = getApi();
  if (!api?.set_taskbar_progress) return;
  void api.set_taskbar_progress(state, Math.round(completed), Math.round(total)).catch(() => {});
}

export async function listNativeMonitors(): Promise<NativeMonitorInfo[]> {
  const api = getApi();
  if (!api?.list_monitors) return [];
  try {
    const res = await api.list_monitors();
    return Array.isArray(res) ? res : [];
  } catch {
    return [];
  }
}

export async function openNativeSecondaryWindow(
  kind: "backdrop" | "tether",
  monitorIndex: number | null = null,
  fullscreen = true,
): Promise<boolean> {
  const api = getApi();
  if (api?.open_secondary_window) {
    try {
      const ok = await api.open_secondary_window(kind, monitorIndex, fullscreen);
      if (ok) return true;
    } catch {
      // fall through to browser window.open
    }
  }
  const route = kind === "backdrop" ? "/backdrop-display" : "/tether-monitor";
  window.open(route, "_blank", "noopener,noreferrer");
  return false;
}

export async function setCloseToTray(enabled: boolean): Promise<boolean> {
  const api = getApi();
  if (!api?.set_close_to_tray) return false;
  try {
    return Boolean(await api.set_close_to_tray(enabled));
  } catch {
    return false;
  }
}

export async function minimizeToTray(): Promise<boolean> {
  const api = getApi();
  if (!api?.minimize_to_tray) return false;
  try {
    return Boolean(await api.minimize_to_tray());
  } catch {
    return false;
  }
}

/**
 * Subscribe to Windows Explorer Drag & Drop and "Open With" CLI paths.
 * Also drains any pending paths queued at app launch (once `pywebviewready` fires).
 */
export function subscribeNativeOpenPaths(handler: (paths: string[]) => void): () => void {
  const onCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<unknown>).detail;
    if (Array.isArray(detail)) {
      const valid = detail.filter((p): p is string => typeof p === "string" && p.length > 0);
      if (valid.length > 0) handler(valid);
    }
  };

  const drainPending = () => {
    const api = getApi();
    if (!api?.consume_pending_paths) return;
    void api
      .consume_pending_paths()
      .then((paths) => {
        if (Array.isArray(paths) && paths.length > 0) {
          handler(paths);
        }
      })
      .catch(() => {});
  };

  window.addEventListener("amezi:native-open-paths", onCustom);
  window.addEventListener("pywebviewready", drainPending);
  if (isNativeDesktop()) {
    drainPending();
  }

  return () => {
    window.removeEventListener("amezi:native-open-paths", onCustom);
    window.removeEventListener("pywebviewready", drainPending);
  };
}
