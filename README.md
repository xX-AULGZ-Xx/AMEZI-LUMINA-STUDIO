# AMEZI Lumina Studio (v2.4.0)

**AMEZI Lumina Studio** is a 100% offline, zero-credit desktop RAW photo management, color grading, and local GPU AI portrait & outdoor retouching studio — combining **Adobe Lightroom / Capture One Pro** workflows (16-bit RGBA16F WebGL2 Develop engine, Hybrid USB & WiFi Live Tethering Studio, SQLite Multi-Catalog, `.cube` 3D LUTs, `.xmp`/`.lrtemplate` presets, Multi-Recipe Batch Export) with **Local ONNX AI** (DirectML / NVIDIA CUDA GPU).

## Key Highlights (v2.4.0)

- **Capture One-Style Hybrid USB & WiFi Live Tethering Studio:**
  - **WiFi Camera Auto-Discovery (`Scan WiFi Cameras`)** via SSDP UPnP + subnet probe
  - **Built-in Studio FTP Server (`:2121`)** for Sony Alpha (A7 IV / A7R V / A7C II / A9 / FX3), Canon EOS R, Nikon Z, and Fujifilm
  - **Sony / Universal PTP-IP WiFi (`TCP 15740`)** for Sony ZV-E10 Mark 1 & Alpha WiFi Direct, **Canon CCAPI Direct WiFi** (pull + remote shutter), **Direct USB WPD/MTP Pull**, **digiCamControl Remote Shutter (`F12`)**, and **Watched Folder Pro**
  - **Floating Tether HUD Bar** (live EXIF, Pause/Resume, Web Audio shutter chime, Next Capture Adjustments: Copy from Last / Active / Preset, RAW+JPEG filter, Auto-Collection), **Client Live Monitor (`/tether-monitor`)**, and **WiFi Mobile Uploader (`/tether-upload`)**

- **16-bit RGBA16F WebGL2 RAW Develop Engine:** Scene-referred linear RAW decoding (`rawpy` / LibRaw) with +2 EV highlight headroom, Camera Match profiles, Capture One-style Sharpening/Structure/Clarity, 6 Film Grain styles (including Color Negative dye-cloud grain), Filmic Color Grading, Point Color, Calibration, Tone Curves, and Smart 2-Tier HD Zoom (2048px Fit → 3200px 100% zoom).
- **16-bit ICC Color Management:** Exact analytical 16-bit float32 conversion for **ProPhoto RGB / ROMM RGB**, **Adobe RGB (1998)**, and **Display P3** into sRGB (with LittleCMS fallback for custom ICC profiles) across Develop, Reference View, Batch Export, and AI Color Match.
- **Local GPU AI Studio (DirectML / CUDA / CPU):**
  - Face Parsing + Full-Body Skin Extension + Frequency Separation Skin/Blemish Retouching
  - 468-pt AI Face Reshape & Zero-Halo AI Body Reshape with **Hybrid LaMa / Telea Auto-Gen Background Fill**
  - AI Backdrop Replace (Solid / Spotlight / Custom Image + Hair Spill Suppress), AI Sky Replacement, 3D Studio Relighting, AI Lens Blur, AI Virtual Makeup, AI Denoise, Magic Eraser, and AI Smart Culling / Batch Color Match
- **Pro Workspace & Workflow:**
  - **Pro Reference View (`Ref`):** WYSIWYG edited preview, Synced Zoom & Pan, external moodboard upload, `L | R` & `T / B` layouts, and 1-click Match Color
  - **Full Session Persistence & Resume:** Automatically resumes last mode, per-catalog last photo, folders/filters/sort, Develop inspector tab & Ref state, and Filmstrip centering
  - **Lightroom-Style Right-Click Context Menu:** Available on Library Grid, Filmstrip, and Develop Viewport (`Edit in Develop`, `Set as Reference`, `Copy/Paste/Reset Settings`, `Virtual Copy`, inline Rating/Flag/Color Label, `Rotate 90°`, `Batch Export`, `Show in Explorer`, `Remove / Delete`)
  - **Pro Batch Export Studio v2:** Multi-Recipe export, Same Folder as Original, live WYSIWYG preview, watermarks, and file-size KB limiter

## Architecture

- **`apps/desktop/`** — React 18, TypeScript, Vite, Zustand, and custom 16-bit WebGL2 `RGBA16F` Develop renderer
- **`backend/`** — Python 3.12 FastAPI local worker, SQLite Multi-Catalog, `rawpy` 16-bit RAW pipeline, `onnxruntime-directml` / CUDA / OpenCV AI stages, and parallel Batch Export queue
- **`installer/`** — PyInstaller standalone packager (`amezi_lumina.spec`) and Inno Setup 6 Windows installer (`amezi_lumina_setup.iss` / `build_installer.ps1`)
- **`shared/schemas/`** — Shared JSON schema for non-destructive `EditRecipe`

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
# Backend test suite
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
