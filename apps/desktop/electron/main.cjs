"use strict";

const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  screen,
  shell,
} = require("electron");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");

const APP_TITLE = "AMEZI Lumina Studio";
const APP_USER_MODEL_ID = "AMEZI.LuminaStudio.Desktop";
const STATE_DIR = path.join(os.homedir(), ".amezi_lumina");
const WINDOW_STATE_PATH = path.join(STATE_DIR, "window_state.json");
const APP_VERSION = app.getVersion();
const VALID_GPU_MODES = new Set(["native_d3d11", "safe_d3d11", "compat"]);

const isSmokeTest = process.argv.includes("--smoke-test");

function readWindowStateRaw() {
  try {
    if (fs.existsSync(WINDOW_STATE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(WINDOW_STATE_PATH, "utf-8"));
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {
    // ignore corrupt state
  }
  return {};
}

const _bootState = readWindowStateRaw();
const activeGpuMode = VALID_GPU_MODES.has(_bootState.gpuMode) ? _bootState.gpuMode : "native_d3d11";

// Auto-purge stale Electron GPU / Shader caches when upgrading version or switching GPU renderer mode
// so broken ANGLE/OpenGL or SkiaGraphite shader caches never carry over!
const GPU_PROFILE_REV = "d3d11_ganesh_v2";
try {
  if (
    _bootState.lastGpuMode !== activeGpuMode ||
    _bootState.lastGpuVersion !== APP_VERSION ||
    _bootState.lastGpuRev !== GPU_PROFILE_REV
  ) {
    const userDataDir = app.getPath("userData");
    for (const dirName of [
      "GPUCache",
      "GPUPersistentCache",
      "GrShaderCache",
      "ShaderCache",
      "DawnGraphiteCache",
      "DawnWebGPUCache",
    ]) {
      const p = path.join(userDataDir, dirName);
      if (fs.existsSync(p)) {
        fs.rmSync(p, { recursive: true, force: true });
      }
    }
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(
      WINDOW_STATE_PATH,
      JSON.stringify(
        {
          ..._bootState,
          gpuMode: activeGpuMode,
          lastGpuMode: activeGpuMode,
          lastGpuVersion: APP_VERSION,
          lastGpuRev: GPU_PROFILE_REV,
        },
        null,
        2
      ),
      "utf-8"
    );
  }
} catch {
  // non-fatal
}

app.setAppUserModelId(APP_USER_MODEL_ID);
nativeTheme.themeSource = "dark";

// Display & GPU Renderer Mode (Electron 45 / Windows 11 D3D11 stability):
// - native_d3d11 (default): Hardware D3D11 WebGL2 (60fps GPU) with SkiaGraphite & DirectComposition
//   disabled so Chromium's UI compositor NEVER evicts Topbar/Panel/Tab DOM tiles into black rectangles
//   during heavy 16-bit float16 WebGL2 zooming or tab switching!
// - safe_d3d11: Hardware D3D11 with GPU rasterization disabled (CPU UI raster + GPU WebGL2).
// - compat: Full CPU software fallback.
if (activeGpuMode === "compat") {
  app.disableHardwareAcceleration();
} else {
  app.commandLine.appendSwitch("disable-features", "SkiaGraphite");
  app.commandLine.appendSwitch("disable-direct-composition");
  if (activeGpuMode === "safe_d3d11") {
    app.commandLine.appendSwitch("disable-gpu-rasterization");
  }
}

let mainWin = null;
let splashWin = null;
let tray = null;
let workerProc = null;
let baseUrl = "";
let forceExit = false;
let dialogInFlight = false;
const secondaryWindows = new Map();
const pendingPaths = [];

function extractCliPaths(argv) {
  const out = [];
  const start = app.isPackaged ? 1 : 2;
  for (let i = start; i < argv.length; i++) {
    const raw = argv[i];
    if (!raw || raw.startsWith("-")) continue;
    try {
      const resolved = path.resolve(raw);
      if (fs.existsSync(resolved)) out.push(resolved);
    } catch {
      // ignore invalid paths
    }
  }
  return out;
}

function resolveIconPath() {
  const candidates = [
    path.join(process.resourcesPath || "", "amezi_lumina.ico"),
    path.join(__dirname, "amezi_lumina.ico"),
    path.resolve(__dirname, "..", "..", "..", "installer", "amezi_lumina.ico"),
    path.resolve(__dirname, "..", "public", "favicon.ico"),
  ];
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) return p;
    } catch {
      // continue
    }
  }
  return null;
}

function loadWindowState() {
  const defaults = {
    x: undefined,
    y: undefined,
    width: 1520,
    height: 920,
    maximized: false,
    closeToTray: false,
  };
  try {
    if (fs.existsSync(WINDOW_STATE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(WINDOW_STATE_PATH, "utf-8"));
      if (parsed && typeof parsed === "object") {
        Object.assign(defaults, parsed);
      }
    }
  } catch {
    // ignore corrupt file
  }
  defaults.width = Math.max(860, Number(defaults.width) || 1520);
  defaults.height = Math.max(600, Number(defaults.height) || 920);
  defaults.maximized = Boolean(defaults.maximized);
  defaults.closeToTray = Boolean(defaults.closeToTray);

  // Clamp saved position to visible display area
  if (typeof defaults.x === "number" && typeof defaults.y === "number") {
    try {
      const displays = screen.getAllDisplays();
      const visible = displays.some((d) => {
        const b = d.workArea;
        return (
          defaults.x < b.x + b.width - 120 &&
          defaults.x + defaults.width > b.x + 120 &&
          defaults.y >= b.y - 20 &&
          defaults.y < b.y + b.height - 80
        );
      });
      if (!visible) {
        defaults.x = undefined;
        defaults.y = undefined;
      }
    } catch {
      defaults.x = undefined;
      defaults.y = undefined;
    }
  }
  return defaults;
}

function saveWindowState(patch) {
  try {
    const cur = loadWindowState();
    const next = { ...cur, ...patch };
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(WINDOW_STATE_PATH, JSON.stringify(next, null, 2), "utf-8");
    return next;
  } catch {
    return patch;
  }
}

let closeToTray = false;

function findFreePort(preferred = 8765) {
  return new Promise((resolve) => {
    const tryPort = (port) => {
      if (port > preferred + 50) {
        const srv = net.createServer();
        srv.listen(0, "127.0.0.1", () => {
          const p = srv.address().port;
          srv.close(() => resolve(p));
        });
        return;
      }
      const probe = net.connect({ host: "127.0.0.1", port }, () => {
        probe.destroy();
        tryPort(port + 1);
      });
      probe.on("error", () => {
        const srv = net.createServer();
        srv.once("error", () => tryPort(port + 1));
        srv.listen(port, "0.0.0.0", () => {
          srv.close(() => resolve(port));
        });
      });
      probe.setTimeout(150, () => {
        probe.destroy();
        tryPort(port + 1);
      });
    };
    tryPort(preferred);
  });
}

function waitForHealth(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const poll = () => {
      if (Date.now() > deadline) return resolve(false);
      const req = http.get(url, { timeout: 1500 }, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve(true);
        setTimeout(poll, 150);
      });
      req.on("error", () => setTimeout(poll, 150));
      req.on("timeout", () => {
        req.destroy();
        setTimeout(poll, 150);
      });
    };
    poll();
  });
}

let activeWorkerPort = 0;
let workerRestarting = false;
let workerRestartTimestamps = [];
let workerHealthTimer = null;

function logWorkerSupervisor(msg) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.appendFileSync(
      path.join(STATE_DIR, "worker_supervisor.log"),
      `[${new Date().toISOString()}] ${msg}\n`,
      "utf-8"
    );
  } catch {
    // ignore
  }
}

function attachWorkerSupervisor(proc, port) {
  if (!proc) return;
  proc.on("exit", (code, signal) => {
    if (workerProc === proc) {
      workerProc = null;
    }
    if (forceExit || isSmokeTest) return;
    logWorkerSupervisor(`Worker exited unexpectedly (code=${code}, signal=${signal}) on port ${port}`);
    void scheduleWorkerRestart(port, `exit(code=${code},signal=${signal})`);
  });
  proc.on("error", (err) => {
    logWorkerSupervisor(`Worker process error: ${err && err.message ? err.message : String(err)}`);
  });
}

async function scheduleWorkerRestart(port, reason) {
  if (forceExit || isSmokeTest || workerRestarting || !port) return;
  const now = Date.now();
  workerRestartTimestamps = workerRestartTimestamps.filter((ts) => now - ts < 60_000);
  if (workerRestartTimestamps.length >= 8) {
    logWorkerSupervisor(`Restart rate limit reached (8/min); pausing auto-restart (${reason})`);
    return;
  }
  workerRestartTimestamps.push(now);
  workerRestarting = true;
  try {
    await new Promise((r) => setTimeout(r, 600));
    if (forceExit) return;
    logWorkerSupervisor(`Auto-restarting worker on port ${port} (reason=${reason})`);
    spawnBackendWorker(port);
    const ok = await waitForHealth(`http://127.0.0.1:${port}/api/health`, 20000);
    logWorkerSupervisor(`Worker auto-restart ${ok ? "SUCCEEDED" : "TIMED OUT"} on port ${port}`);
  } finally {
    workerRestarting = false;
  }
}

function startWorkerHealthWatchdog(port) {
  if (workerHealthTimer) {
    clearInterval(workerHealthTimer);
    workerHealthTimer = null;
  }
  if (isSmokeTest) return;
  let consecutiveFailures = 0;
  workerHealthTimer = setInterval(() => {
    if (forceExit || workerRestarting || !port) return;
    const req = http.get(`http://127.0.0.1:${port}/api/health`, { timeout: 3000 }, (res) => {
      res.resume();
      if (res.statusCode === 200) {
        consecutiveFailures = 0;
      } else {
        consecutiveFailures += 1;
      }
    });
    req.on("error", () => {
      consecutiveFailures += 1;
      if (consecutiveFailures >= 2 && !workerRestarting && !forceExit) {
        consecutiveFailures = 0;
        if (workerProc) {
          try {
            workerProc.kill();
          } catch {
            // ignore
          }
          workerProc = null;
        }
        void scheduleWorkerRestart(port, "health-check-failed");
      }
    });
    req.on("timeout", () => {
      req.destroy();
    });
  }, 10000);
}

function spawnBackendWorker(port) {
  activeWorkerPort = port;
  const packedWorker = path.join(process.resourcesPath || "", "worker", "amezi_worker.exe");
  if (app.isPackaged && fs.existsSync(packedWorker)) {
    const proc = spawn(
      packedWorker,
      ["--host", "0.0.0.0", "--port", String(port), "--parent-pid", String(process.pid)],
      { windowsHide: true, stdio: "ignore" }
    );
    workerProc = proc;
    attachWorkerSupervisor(proc, port);
    startWorkerHealthWatchdog(port);
    return;
  }
  // Dev mode fallback: run backend/.venv/Scripts/python.exe worker_entrypoint.py
  const repoRoot = path.resolve(__dirname, "..", "..", "..");
  const pyExe = path.join(repoRoot, "backend", ".venv", "Scripts", "python.exe");
  const entry = path.join(repoRoot, "backend", "worker_entrypoint.py");
  if (fs.existsSync(pyExe) && fs.existsSync(entry)) {
    const proc = spawn(
      pyExe,
      [entry, "--host", "0.0.0.0", "--port", String(port), "--parent-pid", String(process.pid)],
      { cwd: path.join(repoRoot, "backend"), windowsHide: true, stdio: "ignore" }
    );
    workerProc = proc;
    attachWorkerSupervisor(proc, port);
    startWorkerHealthWatchdog(port);
  }
}

function stopBackendWorker() {
  if (workerHealthTimer) {
    clearInterval(workerHealthTimer);
    workerHealthTimer = null;
  }
  if (!workerProc) return;
  try {
    workerProc.kill();
  } catch {
    // ignore
  }
  workerProc = null;
}

function createSplashWindow(iconPath) {
  splashWin = new BrowserWindow({
    width: 440,
    height: 148,
    frame: false,
    resizable: false,
    movable: false,
    center: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: "#16171a",
    icon: iconPath || undefined,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  const html = `<!doctype html><html><body style="margin:0;background:#16171a;color:#f0f2f5;font-family:'Segoe UI',sans-serif;border:1px solid #31353f;box-sizing:border-box;height:100vh;display:flex;flex-direction:column;justify-content:center;padding:0 28px;overflow:hidden;position:relative;">
    <div style="font-size:20px;font-weight:700;letter-spacing:0.03em;">AMEZI Lumina Studio</div>
    <div style="margin-top:6px;font-size:12.5px;color:#94a3b8;">v${APP_VERSION} · Starting 16-bit RAW &amp; GPU AI Engine...</div>
    <div style="position:absolute;left:0;right:0;bottom:0;height:3px;background:#38bdf8;"></div>
  </body></html>`;
  void splashWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

function closeSplash() {
  if (splashWin && !splashWin.isDestroyed()) {
    splashWin.close();
  }
  splashWin = null;
}

function showMainWindow() {
  if (!mainWin || mainWin.isDestroyed()) return;
  if (!mainWin.isVisible()) mainWin.show();
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.focus();
}

function pushOpenPaths(paths) {
  const clean = (paths || []).filter((p) => typeof p === "string" && p.length > 0);
  if (clean.length === 0) return;
  pendingPaths.push(...clean);
  showMainWindow();
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.webContents.send("amezi:open-paths", clean);
  }
}

function openSecondaryWindow(kind = "backdrop", monitorIndex = null, fullscreen = true) {
  const route = kind === "backdrop" ? "/backdrop-display" : "/tether-monitor";
  const title =
    kind === "backdrop" ? "AMEZI Lumina — Guest Display" : "AMEZI Lumina — Client Live Monitor";
  const existing = secondaryWindows.get(kind);
  if (existing && !existing.isDestroyed()) {
    if (!existing.isVisible()) existing.show();
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return true;
  }

  const displays = screen.getAllDisplays();
  let target = displays[0];
  if (monitorIndex !== null && monitorIndex >= 0 && monitorIndex < displays.length) {
    target = displays[monitorIndex];
  } else if (displays.length > 1) {
    target = displays[1];
  }

  const useFs = Boolean(fullscreen && displays.length > 1);
  const b = target ? target.bounds : { x: 80, y: 80, width: 1280, height: 800 };
  const sec = new BrowserWindow({
    title,
    x: b.x + (useFs ? 0 : 40),
    y: b.y + (useFs ? 0 : 40),
    width: useFs ? b.width : Math.min(1280, b.width - 80),
    height: useFs ? b.height : Math.min(800, b.height - 80),
    fullscreen: useFs,
    backgroundColor: "#090b0f",
    autoHideMenuBar: true,
    icon: resolveIconPath() || undefined,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  sec.setMenu(null);
  sec.webContents.on("before-input-event", (event, input) => {
    if (input.type === "keyDown" && input.key === "Escape" && sec.isFullScreen()) {
      sec.setFullScreen(false);
    } else if (input.type === "keyDown" && input.key === "F11") {
      event.preventDefault();
      sec.setFullScreen(!sec.isFullScreen());
    }
  });
  sec.on("closed", () => secondaryWindows.delete(kind));
  secondaryWindows.set(kind, sec);
  void sec.loadURL(`${baseUrl}${route}`);
  return true;
}

function createSystemTray(iconPath) {
  try {
    const img = iconPath ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
    tray = new Tray(img);
    tray.setToolTip(`${APP_TITLE} v${APP_VERSION}`);
    const menu = Menu.buildFromTemplate([
      { label: `Show ${APP_TITLE}`, click: () => showMainWindow() },
      { type: "separator" },
      { label: "Open Backdrop Display", click: () => openSecondaryWindow("backdrop") },
      { label: "Open Tether Monitor", click: () => openSecondaryWindow("tether") },
      { type: "separator" },
      {
        label: `Exit ${APP_TITLE}`,
        click: () => {
          forceExit = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    tray.on("double-click", () => showMainWindow());
  } catch {
    // ignore tray init error on headless systems
  }
}

function registerIpcHandlers() {
  ipcMain.handle("native:get-info", () => ({
    isNative: true,
    platform: process.platform,
    version: APP_VERSION,
    closeToTray,
    gpuMode: activeGpuMode,
    monitors: screen.getAllDisplays().map((d, idx) => ({
      index: idx,
      width: d.bounds.width,
      height: d.bounds.height,
      x: d.bounds.x,
      y: d.bounds.y,
      isPrimary: idx === 0,
    })),
    profilePath: app.getPath("userData"),
  }));

  ipcMain.handle("native:consume-pending-paths", () => {
    const out = pendingPaths.splice(0, pendingPaths.length);
    return out;
  });

  ipcMain.handle("native:pick-folder", async (_ev, initialDir = "", title = "Select Folder") => {
    if (dialogInFlight || !mainWin || mainWin.isDestroyed()) return null;
    dialogInFlight = true;
    try {
      const opts = {
        title: title || "Select Folder",
        properties: ["openDirectory", "createDirectory"],
      };
      if (initialDir && fs.existsSync(initialDir)) {
        opts.defaultPath = initialDir;
      }
      const res = await dialog.showOpenDialog(mainWin, opts);
      if (res.canceled || !res.filePaths || res.filePaths.length === 0) return null;
      return res.filePaths[0];
    } finally {
      dialogInFlight = false;
    }
  });

  ipcMain.handle(
    "native:pick-files",
    async (_ev, title = "Open Files", _fileTypes = null, allowMultiple = false, initialDir = "") => {
      if (dialogInFlight || !mainWin || mainWin.isDestroyed()) return [];
      dialogInFlight = true;
      try {
        const props = ["openFile"];
        if (allowMultiple) props.push("multiSelections");
        const opts = { title: title || "Open Files", properties: props };
        if (initialDir && fs.existsSync(initialDir)) opts.defaultPath = initialDir;
        const res = await dialog.showOpenDialog(mainWin, opts);
        return res.canceled ? [] : res.filePaths || [];
      } finally {
        dialogInFlight = false;
      }
    }
  );

  ipcMain.handle("native:reveal-in-explorer", (_ev, targetPath) => {
    if (!targetPath) return false;
    try {
      if (fs.existsSync(targetPath)) {
        const st = fs.statSync(targetPath);
        if (st.isDirectory()) {
          void shell.openPath(targetPath);
        } else {
          shell.showItemInFolder(targetPath);
        }
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  });

  ipcMain.handle("native:set-taskbar-progress", (_ev, state = "none", completed = 0, total = 100) => {
    if (!mainWin || mainWin.isDestroyed()) return false;
    const s = String(state || "none").toLowerCase();
    if (s === "none") {
      mainWin.setProgressBar(-1);
    } else if (s === "indeterminate") {
      mainWin.setProgressBar(2, { mode: "indeterminate" });
    } else {
      const ratio = total > 0 ? Math.max(0, Math.min(1, completed / total)) : 0;
      const mode = s === "error" ? "error" : s === "paused" ? "paused" : "normal";
      mainWin.setProgressBar(ratio, { mode });
    }
    return true;
  });

  ipcMain.handle("native:list-monitors", () =>
    screen.getAllDisplays().map((d, idx) => ({
      index: idx,
      width: d.bounds.width,
      height: d.bounds.height,
      x: d.bounds.x,
      y: d.bounds.y,
      isPrimary: idx === 0,
    }))
  );

  ipcMain.handle("native:open-secondary-window", (_ev, kind = "backdrop", monitorIndex = null, fullscreen = true) =>
    openSecondaryWindow(kind, monitorIndex, fullscreen)
  );

  ipcMain.handle("native:close-secondary-window", (_ev, kind = "backdrop") => {
    const win = secondaryWindows.get(kind);
    if (!win || win.isDestroyed()) return false;
    win.close();
    secondaryWindows.delete(kind);
    return true;
  });

  ipcMain.handle("native:set-close-to-tray", (_ev, enabled) => {
    closeToTray = Boolean(enabled);
    saveWindowState({ closeToTray });
    return closeToTray;
  });

  ipcMain.handle("native:minimize-to-tray", () => {
    if (!mainWin || mainWin.isDestroyed()) return false;
    mainWin.hide();
    return true;
  });

  ipcMain.handle("native:set-gpu-mode", (_ev, mode) => {
    const next = VALID_GPU_MODES.has(mode) ? mode : "native_d3d11";
    saveWindowState({ gpuMode: next });
    return next;
  });

  ipcMain.handle("native:relaunch-app", () => {
    forceExit = true;
    stopBackendWorker();
    app.relaunch();
    app.exit(0);
    return true;
  });
}

// Single-Instance Guard (skipped in --smoke-test so automated build checks never collide)
if (!isSmokeTest) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on("second-instance", (_ev, argv) => {
      const paths = extractCliPaths(argv);
      if (paths.length > 0) pushOpenPaths(paths);
      else showMainWindow();
    });
  }
}

app.whenReady().then(async () => {
  const iconPath = resolveIconPath();
  const initialPaths = extractCliPaths(process.argv);
  if (initialPaths.length > 0) pendingPaths.push(...initialPaths);

  if (!isSmokeTest) {
    createSplashWindow(iconPath);
  }

  const port = await findFreePort(8765);
  baseUrl = `http://127.0.0.1:${port}`;
  spawnBackendWorker(port);

  const healthy = await waitForHealth(`${baseUrl}/api/health`, 30000);
  if (isSmokeTest) {
    stopBackendWorker();
    app.exit(healthy ? 0 : 1);
    return;
  }

  if (!healthy) {
    closeSplash();
    stopBackendWorker();
    dialog.showErrorBox(
      APP_TITLE,
      "Could not start the AMEZI Lumina Studio local worker. Please check ~/.amezi_lumina/worker.log."
    );
    app.exit(1);
    return;
  }

  const saved = loadWindowState();
  closeToTray = saved.closeToTray;

  Menu.setApplicationMenu(null);
  registerIpcHandlers();
  createSystemTray(iconPath);

  mainWin = new BrowserWindow({
    title: APP_TITLE,
    x: saved.x,
    y: saved.y,
    width: saved.width,
    height: saved.height,
    minWidth: 860,
    minHeight: 600,
    show: false,
    backgroundColor: "#16171a",
    icon: iconPath || undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  mainWin.once("ready-to-show", () => {
    closeSplash();
    if (saved.maximized) mainWin.maximize();
    mainWin.show();
    mainWin.focus();
  });

  // Block accidental F5 / Ctrl+R / Ctrl+P browser reloads & prints in production
  mainWin.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const key = (input.key || "").toLowerCase();
    if (
      input.key === "F5" ||
      ((input.control || input.meta) && (key === "r" || key === "p"))
    ) {
      event.preventDefault();
    }
  });

  // Clean native Cut/Copy/Paste context menu ONLY inside text inputs
  mainWin.webContents.on("context-menu", (_ev, params) => {
    if (!params.isEditable) return;
    const menu = Menu.buildFromTemplate([
      { role: "cut", enabled: params.editFlags.canCut },
      { role: "copy", enabled: params.editFlags.canCopy },
      { role: "paste", enabled: params.editFlags.canPaste },
      { type: "separator" },
      { role: "selectAll", enabled: params.editFlags.canSelectAll },
    ]);
    menu.popup({ window: mainWin });
  });

  mainWin.on("close", (ev) => {
    if (mainWin && !mainWin.isDestroyed()) {
      const isMax = mainWin.isMaximized();
      if (isMax) {
        saveWindowState({ maximized: true, closeToTray });
      } else {
        const b = mainWin.getBounds();
        saveWindowState({ x: b.x, y: b.y, width: b.width, height: b.height, maximized: false, closeToTray });
      }
    }
    if (closeToTray && !forceExit) {
      ev.preventDefault();
      mainWin.hide();
      return;
    }
    for (const win of secondaryWindows.values()) {
      if (win && !win.isDestroyed()) win.close();
    }
    secondaryWindows.clear();
  });

  const devUrl = process.env.AMEZI_ELECTRON_DEV_URL;
  // Clear Chromium HTTP cache on startup so upgrades never serve stale cached index.html/JS bundles
  try {
    await mainWin.webContents.session.clearCache();
  } catch {
    // ignore cache clear failures
  }
  void mainWin.loadURL(devUrl || baseUrl);
});

app.on("before-quit", () => {
  forceExit = true;
  closeSplash();
  if (tray) {
    try {
      tray.destroy();
    } catch {
      // ignore
    }
    tray = null;
  }
  stopBackendWorker();
});

app.on("window-all-closed", () => {
  if (!closeToTray || forceExit) {
    app.quit();
  }
});
