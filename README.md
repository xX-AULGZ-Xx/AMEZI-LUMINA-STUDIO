# AMEZI Lumina Studio (v2.5.7)

**AMEZI Lumina Studio** is a 100% offline, zero-credit Windows desktop RAW photo management, 16-bit color grading, Live Tethering, Event Backdrop Studio, and Local GPU AI portrait & outdoor retouching suite — combining **Adobe Lightroom Classic** and **Capture One Pro** workflows with **Local ONNX AI** (DirectML / NVIDIA CUDA GPU).

---

## Key Highlights (v2.5.7)

### 16-bit RAW Develop, Pro Bradford WB & Capture One Pro 4-Zone HDR
- **True 16-bit Scene-Referred Linear Pipeline (`WebGL2 RGB16F / RGBA16F` + Python Float32 Export):** Full AHD LibRaw demosaicing with +2 EV unclipped highlight headroom, Camera Match (As Shot) profiles, `.dcp` / `.lcp` support, `.cube` 3D LUTs, `.xmp` / `.lrtemplate` preset import/export, and **100% Fit (2048px) vs. 1:1 HD (6144px) vs. Batch Export WYSIWYG color parity**.
- **Pro White Balance Engine (Bradford LMS Chromatic Adaptation + Camera As-Shot Kelvin):**
  - Luminance-preserving **Bradford LMS 3×3 Matrix** (zero brightness shift when dragging Temp/Tint) shared across Global WB, Local Masks, and 16-bit Python Export.
  - Reads true **In-Camera As-Shot Kelvin & Tint** directly from RAW metadata (`2100K–25000K` Mired scale for RAW, relative `-100..+100` for JPEG/PNG, and immutable As-Shot WB readout in `INFO 2`).
  - Upgraded **5×5 Patch WB Eyedropper (`W`)** with 2D Gauss-Newton Inverse Bradford solver, **Auto WB**, and calibrated WB Presets (`As Shot`, `Daylight`, `Cloudy`, `Shade`, `Tungsten`, `Fluorescent`, `Flash`).
- **Capture One Pro 4-Zone HDR (Highlights, Shadows, Whites, Blacks):**
  - Halo-free **Edge-Aware Base Illumination** preserves crisp local micro-contrast and cloud/dress texture when recovering Highlights (`-100`) or lifting Shadows (`+100`).
  - **Peak Specular Guard** & clean **Whites** separation (zero bleed onto portrait skin midtones).
  - **Filmic Black-Toe Anchor** & **True Linear Black-Point Pivot** for punchy blacks or filmic matte lift.
- **Low-Light RAW Processing:** Subject-targeted low-light exposure lift, neutral-toe Camera Match curve, and Lightroom-style natural **Auto ISO Chroma Noise Reduction** (`ISO >= 800`).
- **Precision Tone Curve Editor:** Pixel-exact `getScreenCTM()` cursor mapping, Pointer Capture (drag smoothly to `0` or `255` without dropping), neighbor clamping, free endpoint fade/clipping, live `In / Out (0–255)` HUD, and Right-click / Double-click point removal.
- **16-bit ICC Color Management:** Analytical 16-bit conversion for **ProPhoto RGB / ROMM RGB**, **Adobe RGB (1998)**, and **Display P3** into sRGB (with LittleCMS fallback for custom ICC profiles).
- **Capture One-Style Detail & Film Lab:** Halo-suppressed Sharpening, Structure, Clarity, Texture, 6 Film Grain styles (including Color Negative dye-cloud grain), Filmic 3-Way Color Grading, Point Color, Camera Calibration, and Optical Glow / Halation / Lens Flare.

### Ultra-Fast 1:1 Progressive Zoom (`RGB16F` + Idle Pre-Warm)
- Zooming in (`>= 75%` of proxy) automatically upgrades from `2048px` Fit to **Full-Sensor 1:1 resolution** (up to `6144px` / GPU `MAX_TEXTURE_SIZE`) via **3-channel `RGB16F` Zero-Copy transfer** (25% smaller), 4× faster 1/4-res Chroma NR, **Piggyback 1:1 Cache**, and background **Idle Pre-Warm**.
- Displays subtle **`Loading 1:1...`** → **`1:1 HD · W×H`** HUD badge in both Develop (16-bit WebGL2) and Library Loupe.

### 60–120fps Incremental Brush & 18-Type Lightroom Masking Suite
- **Zero-Lag 60–120fps Incremental Brush Engine:** Pure-math analytical soft-capsule stamping, dirty-rect `gl.texSubImage2D` GPU updates, DOM-ref Dual-Ring Cursor (`[ / ]` size, `Shift + [ / ]` feather, `Shift + Click` straight lines), `requestAnimationFrame` coalescing, **Flow**, **Density**, and **Edge-Aware Auto-Mask**.
- **Complete 18-Type Categorized Mask Picker (100% Offline, WebGL2 + 16-bit Export WYSIWYG):**
  - **Quick AI:** `Subject`, `Sky`, `Background`, `Object Select (Box → GrabCut)`
  - **Portrait People (AI):** `Face Skin`, `Skin`, `Eyes`, `Eyebrows`, `Lips`, `Teeth`, `Hair`, `Clothing`
  - **Manual:** `Brush`, `Linear Gradient`, `Radial Gradient`
  - **Range:** Standalone `Color Range`, `Luminance Range`, and `AI Depth Range` (`Near / Mid / Far`)
  - Full 13 local sliders per layer (including Bradford WB, Capture One 4-Zone HDR, Clarity, Texture, Sharpness) + Duplicate & Rename.

### Lightroom Classic Workflow, Filmstrip Filter Bar, Multi-Select & Auto Sync
- **Develop Filmstrip Filter Bar (`Ctrl+L` reset):** Inline Lightroom Classic filter bar directly above the Filmstrip for **Flag (Pick/Unflag/Reject)**, **1–5★ Rating**, **5 Color Labels**, **Edited / Unedited**, **RAW / JPG**, **Filename Search**, **Sort + Direction**, and filtered count badge — globally synced with Library.
- **Studio Toast Notifications & Chime:** Non-intrusive toast notifications with Web Audio chime & Windows Desktop Notification for Import, Batch Export (with `Open Folder`), Sync/Paste, Auto Sync, Folder Sync, and AI Batch Match.
- **Pro Multi-Select:** `Ctrl+A` (preserves active Primary photo), `Ctrl+D`, `Shift+Click` range select, `Ctrl+Click` toggle, Marquee Drag-Box, top-left card checkboxes, **Primary ("Most Selected") preservation** on click like Capture One & Lightroom, Batch Culling (`0–5`, `6–9`, `P / X / U`), and Floating Multi-Select Action Bar.
- **Auto Sync (ON/OFF) & Synchronize Settings:** Diff-based real-time Auto Sync (`Ctrl+Alt+Shift+A`) in Develop's bottom-right sticky footer with active safety banner (syncs only changed properties without overwriting independent WB/Crop/Local Masks), plus 19-module **Synchronize Settings** dialog (`Ctrl+Shift+S`).
- **3-State Info Overlay (`I`):** Cycles `Off → Info 1 → Info 2 → Off` in Library Loupe & Develop.
- **Edit Status Badges (`±`, Crop, Mask/AI):** Compact bottom-right indicators on Library Grid (click to jump directly to Develop) and Filmstrip with hover edit summary.
- **System-Wide Keyboard Shortcuts (100% EN + TH Ready):** Physical key (`e.code`) mapping works regardless of active OS keyboard layout (`?` or `F1` to open reference modal).
- **Pro Reference View (`C` / `Ref`), Session Persistence, & Right-Click Context Menu.**

### Backdrop Mode (SiKram-Class Event Photo Booth & Instant Print)
- Multi-Event Profiles with automatic **Landscape / Portrait PNG overlay** framing and live preview.
- **Direct Windows Silent Printing**, Hot Folder export, and 1-click Reprint.
- **Immich Shared Album** auto-upload with **Offline QR Code** generation and **Fullscreen Live Guest Display (`/backdrop-display`)** with Frosted-Glass QR Card.
- **Photo Lab Moderation Queue** (`Auto` / `Manual`), **Fast Sync Watched Folder**, and **Beauty AI Quick Retouch**.

### Capture One-Style Hybrid USB & WiFi Live Tethering Studio
- **WiFi Camera Auto-Discovery (`Scan WiFi Cameras`)**, **Built-in Studio FTP Server (`:2121`)**, **Sony SDIO Persistent PTP-IP (`TCP 15740`)**, **Canon CCAPI Direct WiFi**, **Canon EOS Zero-BUSY USB Guard**, **Direct USB WPD/MTP Pull**, **digiCamControl Remote Shutter (`F12`)**, and **Watched Folder Pro**.
- Floating Tether HUD Bar (live EXIF, Pause/Resume, shutter chime, Next Capture Adjustments), **Client Live Monitor (`/tether-monitor`)**, and **WiFi Mobile Uploader (`/tether-upload`)**.

### Pro Copy & Move Import Engine, Persistent Export Studio & Auto-Updater
- **Lightroom Classic-Style Copy & Move Import:**
  - **Multi-Select Folders (`Ctrl+Click` / `Shift+Click`)**, **Browse Folder Picker**, and **Auto-Saved Settings** (`localStorage`) for destination, organization, renaming, conflict, and backup preferences.
  - **Safe Verified Move:** Cross-drive moves write to `.amezi_tmp` → verify exact byte size → atomic replace → unlink source (prevents data loss on SD card/drive disconnect).
  - **Auto `.xmp` Sidecar & Second Copy Backup:** Automatically copies/moves matching `.xmp` sidecars (renamed alongside custom-renamed photos) and supports **Make a Second Copy To...** (`BackupRoot/Imported_YYYY-MM-DD/<original>`) before Move deletes originals.
  - **Preserve Source Folder**, **EXIF Capture Date Organization (`YYYY/YYYY-MM-DD`, `YYYY-MM-DD`)**, **Conflict Handling** (`Auto-Rename _1`, `Skip`, `Overwrite`), and **Live Destination Path + Total Size (MB/GB) Preview**.
- **Pro Batch Export Studio v2 (Auto-Saved Settings):** Automatically remembers your last-used export settings (folder, format, quality, resize, rename template, watermark, metadata, multi-recipes) across restarts with 1-click **Reset Defaults**, Smart Auto-RAM concurrency, single-pass multi-recipe export, KB file-size limiter, and **Windows Thai/Unicode RAW + Camera JPEG export reliability**.
- **Built-in Auto-Update Checker & 1-Click Installer:** Offline-safe silent startup check via GitHub Releases (+ Tags fallback), Top Bar update pill, Release Notes modal, live `.exe` download progress bar, and Settings → About update controls.

### Local GPU AI Studio & Balanced GPU VRAM Engine (DirectML / CUDA / CPU)
- **Balanced GPU VRAM Optimization:** Max-2 ONNX LRU session cache, 60-second idle auto-unload, automatic VRAM release after Batch Export, CUDA `kSameAsRequested` + `HEURISTIC` arena tuning, and full WebGL2 texture/FBO/context cleanup on view unmount.
- Face Parsing + Full-Body Skin Extension + Frequency Separation Skin/Blemish Retouching.
- 468-pt AI Face Reshape & Zero-Halo AI Body Reshape with **Hybrid LaMa / Telea Auto-Gen Background Fill**.
- AI Backdrop Replace (Solid / Spotlight / Custom Image + Hair Spill Suppress), AI Sky Replacement, 3D Studio Relighting, AI Lens Blur, AI Virtual Makeup, AI Denoise, Magic Eraser, and AI Smart Culling / Batch Color Match.

### AMEZI Lumina Mobile (Android APK `v1.1.0` — `apps/mobile/`)
- **Hybrid Standalone + Optional PC Server (LAN/Tailscale):** Shares the exact 16-bit WebGL2 Develop engine (`webglDevelop.ts`) and `EditRecipe` schema from Desktop (100% color & preset parity).
- **Pro Touch Develop & Persistent IndexedDB Library:** 2-finger Pinch-to-Zoom/Pan, 4-Zone HDR Light, Bradford WB, 8-Band HSL, Crop/Rotate/Straighten/Aspect, Effects (Vignette/Grain/Glow), Copy/Paste Recipe, Adobe `.xmp` Preset Import, Gallery & Tether RAW Embedded Preview + EXIF, Multi-Select Culling, and full session persistence.
- **3-Channel Native Android Tethering + Background Foreground Service:** Embedded WiFi FTP Server (`:2121`) + Canon CCAPI, USB-C OTG (`UsbManager` + `MtpDevice`), and Scoped-Storage `MediaStore` Watched Folder with Auto-Preset & Auto-Upload to Immich.
- **Direct Immich Upload + Guest QR & Resilient 3× Auto-Retry:** Uploads edited photos straight to Immich albums with offline QR sharing and automatic backoff retry on flaky mobile/event WiFi.
- **On-Device ONNX AI Model Manager + Hybrid PC Heavy AI Offload:** Lightweight `arm64-v8a` signed APK (~20.7 MB) with on-demand ONNX Runtime Android (NNAPI/GPU) masks (`Subject`, `Background`, `Sky`, `Face/Skin`), zero-download Auto Tone/WB, and `POST /api/mobile/offload-ai` for running Portrait Retouch, AI Denoise, and 3D Relight on your PC GPU.

---

## Essential Keyboard Shortcuts (EN & TH Layout Ready)

| Shortcut | Action |
| :--- | :--- |
| `Alt + 1 / 2 / 3 / 4` | Switch Mode: Library / Develop / Print & Social / Backdrop |
| `G` / `E` / `D` | Library Grid / Loupe / Develop |
| `I` | Cycle 3-State Info Overlay (`Off → Info 1 → Info 2`) |
| `0–5` · `6–9` · `P / X / U` | Batch Star Rating · Color Label · Pick / Reject / Unflag |
| `Ctrl + A` / `Ctrl + D` | Select All (preserves Primary photo) / Deselect |
| `Ctrl + Alt + Shift + A` | Toggle **Auto Sync ON / OFF** |
| `Ctrl + Shift + S` | Open **Synchronize Settings** Dialog (19 modules) |
| `Ctrl + Shift + C` / `V` | Copy / Paste Develop Settings |
| `Z` / `Wheel` / `Ctrl+0` / `Ctrl+1` | Cursor-Anchored 1:1 Progressive Zoom / Fit / 100% |
| `R` / `Q` / `M` / `W` | Crop / Spot Heal / Local Masking / WB Eyedropper |
| `[ / ]` · `Shift + [ / ]` | Brush Size · Brush Feather |
| `\` / `Y` / `C` / `J` | Before-After / Side-by-Side / Reference View / Clipping |
| `?` or `F1` | Open Full Keyboard Shortcuts Reference |

---

## Architecture

- **`apps/desktop/`** — React 18, TypeScript, Vite, Zustand, and custom 16-bit WebGL2 `RGBA16F` Develop renderer
- **`apps/mobile/`** — Capacitor 6 Android APK (`v1.1.0`, `arm64-v8a`), shared 16-bit WebGL2 engine, Native Java Tether/ONNX/RAW plugins, Immich client, and IndexedDB library
- **`backend/`** — Python 3.12 FastAPI local worker, SQLite Multi-Catalog, `rawpy` 16-bit RAW pipeline, `onnxruntime-directml` / CUDA / OpenCV AI stages, Backdrop Studio, Tethering Engine, Auto-Updater, and parallel Batch Export queue
- **`installer/`** — PyInstaller standalone packager (`amezi_lumina.spec`) and Inno Setup 6 Windows installer (`amezi_lumina_setup.iss` / `build_installer.ps1`)
- **`shared/schemas/`** — Shared JSON schema for non-destructive `EditRecipe`

---

## Quick Start (Development)

### 1. Backend (Python 3.12 FastAPI Worker)
```powershell
cd backend
uv venv --python 3.12
.\.venv\Scripts\activate
uv pip install -e ".[dev]"
uvicorn app.main:app --host 127.0.0.1 --port 8765 --reload
```

### 2. Frontend Studio UI
```powershell
cd apps/desktop
npm install
npm run dev
```

### 3. Tests & Verification
```powershell
# Backend test suite (77 unit & integration tests)
cd backend
.\.venv\Scripts\python.exe -m pytest -v

# Frontend typecheck & production build
cd apps/desktop
npm run typecheck
npm run build
```

### 4. Build Windows Desktop Installer (`.exe`)
Requires [Inno Setup 6](https://jrsoftware.org/isinfo.php):
```powershell
powershell -ExecutionPolicy Bypass -File .\installer\build_installer.ps1
```
Output: `installer/output/AMEZI_Lumina_Studio_Setup.exe`

### 5. Build Android Mobile Signed Release APK (`.apk`)
Requires JDK 21 & Android SDK (`android-35`):
```powershell
powershell -ExecutionPolicy Bypass -File .\apps\mobile\scripts\build_release_apk.ps1
```
Output: `apps/mobile/output/AMEZI_Lumina_Mobile_v1.1.0_arm64.apk`
