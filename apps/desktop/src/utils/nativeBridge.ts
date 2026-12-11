/**
 * Native Windows Desktop Bridge.
 * Supports Electron (`window.ameziDesktop`) first, with automatic fallback to
 * legacy pywebview (`window.pywebview.api`) and standard browser dev mode.
 */

export interface NativeMonitorInfo {
  index: number;
  width: number;
  height: number;
  x: number;
  y: number;
  isPrimary: boolean;
}

export type NativeGpuMode = "native_d3d11" | "safe_d3d11" | "compat";

export interface NativeDesktopInfo {
  isNative: boolean;
  platform: string;
  version: string;
  closeToTray: boolean;
  gpuMode?: NativeGpuMode;
  monitors: NativeMonitorInfo[];
  profilePath: string;
}

export type TaskbarProgressState = "none" | "indeterminate" | "normal" | "paused" | "error";

interface ElectronDesktopApi {
  isElectron?: boolean;
  getNativeInfo: () => Promise<NativeDesktopInfo>;
  consumePendingPaths: () => Promise<string[]>;
  pickFolder: (initialDir?: string, title?: string) => Promise<string | null>;
  pickFiles: (
    title?: string,
    fileTypes?: string[],
    allowMultiple?: boolean,
    initialDir?: string,
  ) => Promise<string[]>;
  revealInExplorer: (path: string) => Promise<boolean>;
  setTaskbarProgress: (
    state: TaskbarProgressState,
    completed?: number,
    total?: number,
  ) => Promise<boolean>;
  listMonitors: () => Promise<NativeMonitorInfo[]>;
  openSecondaryWindow: (
    kind: "backdrop" | "tether",
    monitorIndex?: number | null,
    fullscreen?: boolean,
  ) => Promise<boolean>;
  closeSecondaryWindow: (kind: "backdrop" | "tether") => Promise<boolean>;
  setCloseToTray: (enabled: boolean) => Promise<boolean>;
  minimizeToTray: () => Promise<boolean>;
  setGpuMode?: (mode: NativeGpuMode) => Promise<NativeGpuMode>;
  relaunchApp?: () => Promise<boolean>;
  getPathForFile?: (file: File) => string;
  onOpenPaths?: (cb: (paths: string[]) => void) => () => void;
}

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
    ameziDesktop?: ElectronDesktopApi;
    pywebview?: {
      api?: PyWebViewApi;
    };
  }
}

function getElectron(): ElectronDesktopApi | null {
  if (typeof window === "undefined") return null;
  return window.ameziDesktop ?? null;
}

function getPyWebView(): PyWebViewApi | null {
  if (typeof window === "undefined") return null;
  return window.pywebview?.api ?? null;
}

export function isNativeDesktop(): boolean {
  return Boolean(getElectron()?.isElectron || getPyWebView()?.get_native_info || getPyWebView()?.pick_folder);
}

export async function getNativeDesktopInfo(): Promise<NativeDesktopInfo | null> {
  const el = getElectron();
  if (el?.getNativeInfo) {
    try {
      return await el.getNativeInfo();
    } catch {
      return null;
    }
  }
  const py = getPyWebView();
  if (!py?.get_native_info) return null;
  try {
    return await py.get_native_info();
  } catch {
    return null;
  }
}

let nativeDialogInFlight = false;

export async function pickNativeFolder(
  initialPath?: string,
  title = "Select Folder",
): Promise<string | null> {
  if (nativeDialogInFlight) return null;
  const el = getElectron();
  const py = getPyWebView();
  if (!el?.pickFolder && !py?.pick_folder) return null;
  nativeDialogInFlight = true;
  try {
    const res = el?.pickFolder
      ? await el.pickFolder(initialPath || "", title)
      : await py!.pick_folder!(initialPath || "", title);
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
  if (nativeDialogInFlight) return [];
  const el = getElectron();
  const py = getPyWebView();
  if (!el?.pickFiles && !py?.pick_files) return [];
  nativeDialogInFlight = true;
  try {
    const res = el?.pickFiles
      ? await el.pickFiles(title, fileTypes, allowMultiple, initialDir)
      : await py!.pick_files!(title, fileTypes, allowMultiple, initialDir);
    return Array.isArray(res) ? res.filter((p): p is string => typeof p === "string" && p.length > 0) : [];
  } catch {
    return [];
  } finally {
    nativeDialogInFlight = false;
  }
}

export async function revealInExplorer(path: string): Promise<boolean> {
  const el = getElectron();
  if (el?.revealInExplorer) {
    try {
      return Boolean(await el.revealInExplorer(path));
    } catch {
      return false;
    }
  }
  const py = getPyWebView();
  if (!py?.reveal_in_explorer) return false;
  try {
    return Boolean(await py.reveal_in_explorer(path));
  } catch {
    return false;
  }
}

export function setTaskbarProgress(
  state: TaskbarProgressState,
  completed = 0,
  total = 100,
): void {
  const el = getElectron();
  if (el?.setTaskbarProgress) {
    void el.setTaskbarProgress(state, Math.round(completed), Math.round(total)).catch(() => {});
    return;
  }
  const py = getPyWebView();
  if (!py?.set_taskbar_progress) return;
  void py.set_taskbar_progress(state, Math.round(completed), Math.round(total)).catch(() => {});
}

export async function listNativeMonitors(): Promise<NativeMonitorInfo[]> {
  const el = getElectron();
  if (el?.listMonitors) {
    try {
      const res = await el.listMonitors();
      return Array.isArray(res) ? res : [];
    } catch {
      return [];
    }
  }
  const py = getPyWebView();
  if (!py?.list_monitors) return [];
  try {
    const res = await py.list_monitors();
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
  const el = getElectron();
  if (el?.openSecondaryWindow) {
    try {
      const ok = await el.openSecondaryWindow(kind, monitorIndex, fullscreen);
      if (ok) return true;
    } catch {
      // fall through
    }
  }
  const py = getPyWebView();
  if (py?.open_secondary_window) {
    try {
      const ok = await py.open_secondary_window(kind, monitorIndex, fullscreen);
      if (ok) return true;
    } catch {
      // fall through
    }
  }
  const route = kind === "backdrop" ? "/backdrop-display" : "/tether-monitor";
  window.open(route, "_blank", "noopener,noreferrer");
  return false;
}

export async function setCloseToTray(enabled: boolean): Promise<boolean> {
  const el = getElectron();
  if (el?.setCloseToTray) {
    try {
      return Boolean(await el.setCloseToTray(enabled));
    } catch {
      return false;
    }
  }
  const py = getPyWebView();
  if (!py?.set_close_to_tray) return false;
  try {
    return Boolean(await py.set_close_to_tray(enabled));
  } catch {
    return false;
  }
}

export async function minimizeToTray(): Promise<boolean> {
  const el = getElectron();
  if (el?.minimizeToTray) {
    try {
      return Boolean(await el.minimizeToTray());
    } catch {
      return false;
    }
  }
  const py = getPyWebView();
  if (!py?.minimize_to_tray) return false;
  try {
    return Boolean(await py.minimize_to_tray());
  } catch {
    return false;
  }
}

/**
 * Subscribe to Windows Explorer Drag & Drop and "Open With" CLI paths.
 * Drains any pending paths queued at app launch and binds Electron IPC + drop listener.
 */
export function subscribeNativeOpenPaths(handler: (paths: string[]) => void): () => void {
  const unsubs: Array<() => void> = [];

  const el = getElectron();
  if (el?.onOpenPaths) {
    unsubs.push(el.onOpenPaths(handler));
  }

  // Electron native Explorer Drag & Drop via webUtils.getPathForFile
  if (el?.getPathForFile) {
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes("Files")) {
        e.preventDefault();
      }
    };
    const onDrop = (e: DragEvent) => {
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      const paths: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const p = el.getPathForFile?.(files[i]);
        if (p) paths.push(p);
      }
      if (paths.length > 0) {
        e.preventDefault();
        handler(paths);
      }
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    unsubs.push(() => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    });
  }

  const onCustom = (ev: Event) => {
    const detail = (ev as CustomEvent<unknown>).detail;
    if (Array.isArray(detail)) {
      const valid = detail.filter((p): p is string => typeof p === "string" && p.length > 0);
      if (valid.length > 0) handler(valid);
    }
  };

  const drainPending = () => {
    const fn = el?.consumePendingPaths ?? getPyWebView()?.consume_pending_paths;
    if (!fn) return;
    void fn()
      .then((paths) => {
        if (Array.isArray(paths) && paths.length > 0) {
          handler(paths);
        }
      })
      .catch(() => {});
  };

  window.addEventListener("amezi:native-open-paths", onCustom);
  window.addEventListener("pywebviewready", drainPending);
  unsubs.push(() => {
    window.removeEventListener("amezi:native-open-paths", onCustom);
    window.removeEventListener("pywebviewready", drainPending);
  });

  if (isNativeDesktop()) {
    drainPending();
  }

  return () => {
    for (const u of unsubs) u();
  };
}

export async function setNativeGpuMode(mode: NativeGpuMode): Promise<NativeGpuMode> {
  const el = getElectron();
  if (el?.setGpuMode) {
    try {
      return await el.setGpuMode(mode);
    } catch {
      return mode;
    }
  }
  return mode;
}

export async function relaunchNativeApp(): Promise<boolean> {
  const el = getElectron();
  if (el?.relaunchApp) {
    try {
      return await el.relaunchApp();
    } catch {
      return false;
    }
  }
  return false;
}
