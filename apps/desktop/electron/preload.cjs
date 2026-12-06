"use strict";

const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("ameziDesktop", {
  isElectron: true,
  getNativeInfo: () => ipcRenderer.invoke("native:get-info"),
  consumePendingPaths: () => ipcRenderer.invoke("native:consume-pending-paths"),
  pickFolder: (initialDir = "", title = "Select Folder") =>
    ipcRenderer.invoke("native:pick-folder", initialDir, title),
  pickFiles: (title = "Open Files", fileTypes = null, allowMultiple = false, initialDir = "") =>
    ipcRenderer.invoke("native:pick-files", title, fileTypes, allowMultiple, initialDir),
  revealInExplorer: (targetPath) => ipcRenderer.invoke("native:reveal-in-explorer", targetPath),
  setTaskbarProgress: (state = "none", completed = 0, total = 100) =>
    ipcRenderer.invoke("native:set-taskbar-progress", state, completed, total),
  listMonitors: () => ipcRenderer.invoke("native:list-monitors"),
  openSecondaryWindow: (kind = "backdrop", monitorIndex = null, fullscreen = true) =>
    ipcRenderer.invoke("native:open-secondary-window", kind, monitorIndex, fullscreen),
  closeSecondaryWindow: (kind = "backdrop") =>
    ipcRenderer.invoke("native:close-secondary-window", kind),
  setCloseToTray: (enabled) => ipcRenderer.invoke("native:set-close-to-tray", Boolean(enabled)),
  minimizeToTray: () => ipcRenderer.invoke("native:minimize-to-tray"),
  setGpuMode: (mode) => ipcRenderer.invoke("native:set-gpu-mode", mode),
  relaunchApp: () => ipcRenderer.invoke("native:relaunch-app"),
  getPathForFile: (file) => {
    try {
      return webUtils && typeof webUtils.getPathForFile === "function"
        ? webUtils.getPathForFile(file)
        : "";
    } catch {
      return "";
    }
  },
  onOpenPaths: (cb) => {
    const listener = (_ev, paths) => {
      if (Array.isArray(paths) && paths.length > 0) cb(paths);
    };
    ipcRenderer.on("amezi:open-paths", listener);
    return () => ipcRenderer.removeListener("amezi:open-paths", listener);
  },
});
