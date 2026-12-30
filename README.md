# AMEZI Lumina Studio (`v3.0.2`) & Mobile (`v1.9.0`)

**AMEZI Lumina Studio** is a 100% offline, zero-credit Windows desktop RAW photo management, 16-bit color grading, **Pro Layout Studio (Adobe Ps/Ai-style Freeform Canvas & 3D Typography)**, Print & Social Studio, Live Tethering, Event Backdrop Studio, Mobile-to-PC Live Sync, and Local GPU AI portrait & outdoor retouching suite — paired with **AMEZI Lumina Mobile (Android APK — Material UI v6)** for field tethering, touch 16-bit Develop, and direct Immich / PC delivery.

---

## Key Highlights (Desktop `v3.0.2` · Mobile `v1.9.0`)

### Ultra-Fast Import Preview Thumbnail Engine (`v3.0.2`, Phase 160)
- **Direct Embedded JPEG Draft (~30–50× faster):** Extracts RAW thumbnails directly via `rawpy.extract_thumb()` + `PIL.Image.draft()` (~3–8ms & < 2MB RAM per RAW instead of decoding full 20–45MP float32 arrays).
- **Thread-Safe Single-Flight Cache & Immutable Headers:** Per-key lock + unique per-thread temp files prevent Windows `tmp.replace` collisions, paired with `Cache-Control: public, max-age=86400, immutable`.
- **Viewport-Aware 6-Slot Concurrency Queue (`ImportThumbCard.tsx`):** `IntersectionObserver` (`rootMargin: "320px 0px"`), global 6-slot queue, shimmer placeholder, smooth `160ms` fade-in, up to 2 auto-retries, and instant queue cancellation on modal close.

### True Back-of-Camera Match v8 (`v3.0.1`, Phase 159)
- **Exact Process v7 Fitting Alignment (`_filmic_to_srgb_np`):** Aligns Camera Match fitting with Process v7's `-0.75 EV` shadow-toe protected baseline and `knee = 0.66` filmic shoulder — fixing the dark/flat mismatch against the camera LCD preview.
- **Faithful Camera LCD Look at `Reset All (0.00)` + Full `+4 EV` Recovery:** Upgrades to **`_cam_curve256_v8.npy`** with relaxed slope cap (`2.10 * dg`), gentle upper specular anchor (`grid > 0.72`, weight `0.32`), and richer per-channel color fidelity (`gm_keep = 0.78`, `max_delta = 0.068`).

### Capture One Classic Highlight Engine, RAW Engine Process v7, Complete Export EXIF & Native Rust `wgpu` Core (`v3.0.0` · `mobile-v1.9.0`)
- **Capture One Classic Highlight Engine & Exposure Balance (Phases 146–148, 154–156):**
  - Replaced Stage 2 display-space subtraction with a **Strictly Monotonic C¹ Rational Shoulder** (`Highlights -100..0`) and **Smooth Monotonic White Ceiling Pull** (`Whites -100..0`) — eliminating the ~85% flat grey histogram spike while keeping white dresses, lace, and skin speculars clean and luminous across Desktop WebGL2, Native Rust `wgpu`, Python Batch Export, Local Masks, and Mobile WebGL2.
  - Calibrated **`-0.75 EV` Natural Linear Baseline + Shadow-Toe Protection** with **Filmic Shoulder `knee = 0.66`** and **`Camera Match v7` (`_cam_curve256_v7.npy`)** so `Reset All (0.00 EV)` opens balanced without overexposing highlights or crushing deep shadows.
- **RAW Engine Process v7 (Phase 157):**
  - Added Lightroom-style **`Process Version` selector** inside **RAW & Profile**: **`v7` Capture One Classic (Default)**, **`v6` Balanced Film**, **`v5` Legacy** — synced across all 4 engines.
  - Upgraded LibRaw highlight headroom from `+3 EV` (`bright=0.125`) → **`+4 EV` (`bright=0.0625`, `×16.0` float32)** (`LINEAR16_CACHE_VER = "v7"`), full 16-bit **`DHT → DCB+Enhance → AHD`** demosaic for 1:1 Zoom & Export, **Shadow-Aware ISO Chroma NR**, and **Skin-First Mixed-Light Cast Guard** inside `ProPhoto → sRGB`.
- **Complete EXIF Preservation for RAW & JPEG Exports (`exif_writer.py`, Phase 158):**
  - Extracts real camera metadata from RAW files (`.CR2/.ARW/.NEF/.DNG/.RAF/.RW2`) via `exifread` (Make, Model, Lens, ISO, Shutter, f-stop, Focal Length, DateTimeOriginal, GPS), preserves `ExifIFD` & `GPSInfo` sub-IFDs on JPEG re-saves, stamps `Software = "AMEZI Lumina Studio"`, and forces **`Orientation = 1`** to prevent double-rotation.
- **Tauri v2 + Native Rust `wgpu` Foundation (`crates/lumina-gpu`, Phases 149–153):**
  - Built side-by-side **DX12 / Vulkan 32-bit float** GPU engine (`develop_c1.wgsl`, workgroup-atomic `histogram.wgsl`, YCbCr bilateral denoise & dual-radius OLPF sharpen `detail.wgsl`, `local_masks.wgsl`, and lossless 16-bit RGB TIFF exporter `export.rs`) — **9/9 DX12 tests passing** while keeping Electron + WebGL2 100% intact.
  - Fixed topbar layout (`studio.css`) so the `0/1` preview-queue pill never overlaps the `Backdrop` tab.

### PC 16-bit Engine v2.0 & Mobile True 16-bit PC RAW Decode v2.0 (`v2.9.9` · `mobile-v1.8.7`)
- **True End-to-End 16-bit Float WebGL2 Pipeline (`webglDevelop.ts`):**
  - Upgraded Optical Post-Pass FBOs (`Glow`, `Bloom`, `Halation`) from 8-bit `RGBA8` → **`RGBA16F` (`HALF_FLOAT`)**, upgraded **Tone Curve LUT** to **`1024×1 RGBA16F`** and **Camera Match 1D LUTs** to **`256×1 RGBA16F`** — eliminating 8-bit shadow stair-stepping and highlight clipping throughout Develop.
  - Added **Display Color Space (`Auto / sRGB / Display P3`)** and **GPU Display Bit-Depth (`Auto / 10-bit HDR / 8-bit IGN TPDF`)** controls in Settings with live Develop badge telemetry (`16-BIT · F16` / `16-BIT · 10b P3`) and safe Windows SDR fallback.
- **Pro 16-bit Studio Export (`icc_profiles.py` + `export_16bit.py` + `BatchExportModal.tsx`):**
  - Added **`PNG (16-bit Lossless + ICC)`** (`png16`) and **`ProPhoto RGB (16-bit Master)`** (`ProPhotoRGB`) color space.
  - Upgraded **`TIFF 16-bit`** with **Lossless Deflate (`Compression=8`) + Horizontal Differencing Predictor (`Predictor=2`, ~45–55% smaller files)**, **Embedded ICC Profiles** (`sRGB`, `Display P3`, `AdobeRGB 1998`, `ProPhoto RGB`), exact **DPI**, and **Copyright/Software** tags (and embedded ICC across `PNG16`, `TIFF8`, `PNG8`, `JPEG`, `WebP`).
- **Smart Auto-Scale 16-bit Speed, RAM & Predictive `N+1` Preload (`raw_loader.py` + `DevelopView.tsx`):**
  - Dynamically scales 16-bit RAM cache (`4 / 8 / 14` slots by available PC RAM), adds a **Zero-Copy Cached `float16` Fast-Path** (zero redundant `f16 → f32 → f16` copies), and silently preloads the next photo (`N+1`) into the frontend Float16 LRU for instant stepping.
- **Mobile True 16-bit PC RAW Decode v2.0 (`mobile-v1.8.7`):**
  - Upgraded `POST /api/mobile/demosaic-raw` to **Capture One Engine v6 (`16-bit ProPhoto +3 EV`)** returning a compact **`AMZ2`** binary packet (`JSON meta + 8-bit Filmic Preview JPEG + zlib RGB16F`) in a single HTTP round-trip (with automatic fallback for older APKs).
  - Upgraded Mobile WebGL2 (`mobileDevelopRenderer.ts`) and **Mobile Export (`exportService.ts`)** to upload and grade directly from **True 16-bit Linear `RGB16F` (+3 EV highlight recovery)**, persisted offline in a **15-photo Smart LRU IndexedDB store**, with **Auto 16-bit PC RAW Decode**, **`RAW 16-BIT PC`** badge, and Settings cache stats/clear.

### Pro Layout 300 DPI Export Auto Bold & Faux Bold Parity (`v2.9.8`)
- **Sibling Bold Lookup + Chromium-Matched Faux Bold (`layout_renderer.py`):** When `Bold (B)` is enabled on a Regular-weight font in Pro Layout Studio, the 300 DPI exporter automatically resolves any sibling true-Bold font in the same family first (e.g., `Georgia` → `Georgia Bold`), or synthesizes Chromium-matched Faux Bold (`px_size × 0.028`) for single-weight fonts (e.g., `Sriracha`, `Pattaya`, `Chonburi`), ensuring 100% weight, outline, gradient, and drop-shadow parity between Canvas Preview and 300 DPI Export.

### Pro Layout 300 DPI Export WYSIWYG Parity — Thai Grapheme Clusters, Vivid Multi-Stop Gradients & Rim Bevel (`v2.9.7`)
- **Thai Grapheme Cluster & Stacked Tone Mark Shaping (`layout_renderer.py`):** Groups Thai combining vowels & tone marks (`ั`, `้`, `่`, `ี`, `ุ`, `ู`, etc.) with their base consonants via `font.getlength()` advance widths and automatic stacked tone-mark lift (`กั้`, `นี้`, `หิ้ว`) across straight, curved, and vertical text — eliminating character gaps and detached Thai marks in 300 DPI JPEG/PNG/PDF exports even without `libraqm`.
- **Vivid Multi-Stop Text Gradients & Rim-Only Inner Bevel:** Fixed `inner_bevel` so glossy highlights apply strictly to the top/bottom 1–2px rim instead of washing out the text interior, and upgraded `textGradient` to support full multi-stop gradients mapped strictly to the tight text bounding box (`base_alpha.getbbox()`).
- **CSS-Matched Drop Shadow & Outer-Silhouette Sticker Shadow:** Calibrated PIL `GaussianBlur` (`sigma = blur * 0.5`) to match CSS `drop-shadow` 1:1 and cast ground shadows from the outermost sticker/outline silhouette so white die-cut rims pop cleanly against bright skies.

### Pro Layout Studio (Adobe Ps/Ai Workflow), 3D Cinema & Sticker Typography Engine, 12 Bundled Fonts & Pro Color Picker (`v2.9.6`)
- **Freeform Pro Layout Studio (`Print & Social → Pro Layout`) with 300 DPI WYSIWYG Parity (`layout_renderer.py` + `ProLayoutStudio.tsx`):**
  - Full freeform canvas with **21 Categorized Studio Templates** (`Editorial`, `Wedding`, `Lookbook`, `Social`, `Poster`), **Smart Collage Grid Engine** (1–9 photos + variations + live Margin/Gap), **Align & Distribute**, **1-Click Auto-Fit Photo Ratio**, **4 Page Background Modes** (`Solid`, `Gradient + Angle`, `Blur Photo`, `Texture`), **Brand Assets Library** (PNG/WebP/SVG logos), **`.amezilayout` Project Persistence**, **Print Crop Marks**, and **High-Res Graded Preview (`1600/2400px` JPEG Q92 4:4:4)** for razor-sharp canvas editing.
- **Adobe Photoshop & Illustrator Pro Workflow:**
  - Vertical **Left Tool Rail** (`V` Select, `T` Inline Click-to-Type Text, `U` Shape Draw, `F` Photo Frame Draw, `H` Hand Pan, `Z` Zoom, `I` Eyedropper), **Right-Click Context Menu** (`Duplicate Ctrl+D`, `Copy/Paste`, `Arrange`, `Flip H/V`, `Group/Ungroup Ctrl+G`, `Lock`, `Delete`), **Photoshop Blend Modes** (`normal`, `multiply`, `screen`, `overlay`, `soft-light`, `darken`, `lighten` via float32 NumPy compositor in 300 DPI export), **Layer FX Drop Shadow** (`Offset X/Y/Blur/Opacity/Color`), numeric `X/Y/W/H`, `Shift+Resize` aspect lock, `Alt+Resize` center scale, `Alt+Drag` copy, dedicated `⇄ Swap` handle on photo frames, draggable **Cyan Ruler Guides (`#22d3ee`)** with snap, Smart Spacing Badges, and drag-and-drop Layers with double-click rename.
- **32 Visual Text Styles & 7-Layer 3D Cinema / Sticker Typography Engine (`proLayoutTextStyles.ts` + `ProLayoutTextPanel.tsx`):**
  - **32 One-Click Visual Styles** across `3D / ไทย / Editorial / Luxury / Neon / Retro / Badge / Wedding` — including 6 signature 3D Cinema & Sticker presets (*Good Vibes 3D*, *Tropical Crush 3D*, *Chill 3D Pop*, *BiNi Chrome 3D*, *Gold Bar 3D*, *Cyber Chrome 3D*) and 6 Thai Display styles — plus **Right-Click Save/Update/Reset** to customize any built-in or user style.
  - **7-Layer Photoshop FX Stack with Isotropic GPU SVG Contour Filters:** Spike-free, dot-free `Round / Sharp / Soft` **Outline 1**, **Double Outline**, **Neon Glow**, **Directional 3D Extrude (`0–360°` + Metallic End Color)**, **Sticker 3D Backing**, **White Die-Cut Rim**, **Inner Bevel**, **3D Slant**, **Solid/Gradient Text Fill**, **Badge/Pill Box**, **Curved Arc Text** (with full Left/Center/Right, Top/Mid/Bottom, and `B/I/U/S` support), and **Word-Wrap** on both `Text` and `EXIF Credit` — matched 1:1 in 300 DPI PIL export.
- **12 Bundled Google Display & Thai Fonts + Windows System Font Scanner (`layout_assets.py`):**
  - Ships 12 verified SIL OFL/Apache display & Thai fonts (`Titan One`, `Luckiest Guy`, `Lilita One`, `Poppins Black`, `Bungee`, `Shrikhand`, `Kanit Black`, `Prompt Black`, `Mitr Bold`, `Chonburi`, `Pattaya`, `Sriracha`) auto-linked to 3D/Thai styles, plus read-only Windows System/User font scanning with automatic Thai glyph detection.
- **Adobe/Figma-Style Pro Color Picker (`ProColorPicker.tsx`):**
  - Full in-app 2D HSB Saturation×Brightness spectrum, Rainbow Hue slider, Before/Current revert chip, Eyedropper, HEX + R/G/B inputs, and 12 Quick Swatches across all fill, outline, shadow, and 3D FX controls.

### Bulletproof Full-Res AI Batch Export (`v2.9.5`)
- **DirectML Thread-Safety Lock (`_LockedOrtSession` + `_DML_EXEC_LOCK`):** Serializes ONNX DirectML `.run()` calls across all FastAPI worker threads, eliminating native DirectML crashes (`Failed to fetch`) during multi-file 21MP+ AI Batch Exports.
- **AI-Aware Prefetch & Per-Photo RAM Hygiene:** Automatically sets `PREFETCH_WINDOW = 1` for AI-enabled export batches (keeping `2–3×` concurrency for pure Develop batches), adds `_AI_EXPORT_LOCK` + `gc.collect()` per full-res AI photo, and fixes `aiDenoise` & 2048px default RAW cache detection in `job_queue.py`.
- **Worker Health-Wait Auto-Retry & 1-Click `Retry Failed (N)`:** Automatically waits up to 12s for `/api/health` and retries up to 2× on transient network/worker restarts, plus adds a 1-click **`Retry Failed (N)`** button in Batch Export Studio.

### AI Engine v2.0 Complete Overhaul, Meitu-Balanced AI Portrait, Pro Color Reference Library & Lightroom Classic Library UI (`v2.9.4`)
- **AI Engine v2.0 Orchestrator, Stage Checkpoint Cache & Adaptive VRAM Pool:**
  - Unified all 11 AI stages into **`AiPipelineOrchestrator`** (`ai_orchestrator.py`) with a bounded float16 **Incremental Stage Checkpoint LRU Cache** — tweaking downstream sliders (`Makeup`, `Relighting`, `Lens Blur`, `Color Transfer`) skips unchanged upstream stages in `0ms` (`~30–60ms` live response) with 1-line speed telemetry (`ms` + `cached` + hover stage trace) in the AI Studio Command Deck.
  - Upgraded `ModelRegistry` from hardcoded `2` → **Adaptive VRAM Pool (`3–6` sessions based on GPU VRAM)** to eliminate model reload thrashing, plus registered optional **Ultra-tier ONNX models** (`depth_anything_v2_vitb`, `birefnet_lite`) with automatic fallback.
- **Core AI Algorithm Upgrades v2.0 & Meitu-Balanced Portrait Engine:**
  - **Meitu-Balanced Portrait (`meitu_balance.py`):** Perceptual `t^1.35` slider curves (silky fine control in `0–60%`, anatomically safe ceilings at `100%`), **4 One-Click Meitu Presets** (`Natural Glow`, `Korean Glow`, `Cosplay Glass`, `Clean Men`), **Master Beauty (`0–100%`)** slider, **Skin Whiten (Translucent Fair)** & **Rosy Glow (Peach Tone)** in highlight-protected `CIE Lab`, **Multi-Scale DoG Blemish Removal** (replaces `medianBlur`, preserving eyelashes & pores), **Lab `b*` Teeth Whitening**, **Cached 468-pt Face Landmarks + Shared HDR Warp + 4-Point Continuous Jawline Spline**, **Cached Edge-Guided Lens Blur v2**, and **3-Zone (`Shadows / Midtones / Highlights`) Color Transfer v2** with **96% Neutral-White Guard**.
- **Pro Color Reference Library (`reference_library.py` + `ColorReferenceLibraryModal`):**
  - Managed `references/` gallery with automatic discovery of existing refs, **5-Color Auto Dominant Palette** (`k-means`), **Inline 3-Column Quick Grid** inside Color Transfer, **Full Library Modal** (Categories, Favorites ★, Search, Multi-File Drag-and-Drop, Inline Rename, Delete), **Save Current Photo as Ref** (1024px WYSIWYG), and **1-Click Compare** into Develop's **Ref Split View**.
- **Lightroom Classic-Style Library Sidebars, AI Studio Redesign & 1:1 Tone Curve:**
  - Redesigned **Library Left Sidebar** (`LibraryLeftSidebar.tsx`) with collapsible accordions, accurate `All / Picked / Edited / Rejected` Catalog rows, **Drive-Grouped Hierarchical Folder Tree** with online status dots & live Folder Filter, and collapsible **Devices & Drives**.
  - Redesigned **Library Right Sidebar** (`LibraryRightSidebar.tsx`) with **Live RGB + Luma Histogram**, 1-line EXIF strip, **Quick Flag / Rating / Color Label** controls, **Keyword Suggestions**, and 2-column aligned **Metadata** table.
  - Redesigned **Develop → AI Studio Tab** with top-level **Command Deck**, purple **Pill Toggle Switches**, single-line headers, hover-only Reset icons, and 3 category dividers, plus fixed **Tone Curve** to a strict **1:1 square** aspect ratio.

### 1:1 4096px Sharpness for Heal / Clone / AI Erase (`v2.9.3`)
- **Full 4096px 1:1 Retouch Sharpness (Zero 2048px Drop):**
  - Unlocked `RenderPreviewReq.maxEdge` up to **`4096px`** and wired `DevelopView` to automatically request `4096px` whenever zoomed into 1:1 (`wants1to1`), keeping eyelashes, skin pores, and fine texture razor-sharp after applying Heal / Clone / AI Erase.
- **Zero-Decode RAM-Cache + Heal-Only 16-bit Linear Fast-Path (`main.py`):**
  - Pulls `4096px` 16-bit Linear RAW directly from `_FULL16_RAM_CACHE` (`~2ms` RAM hit, zero RAW re-decode) and runs `SpotHealStage` directly in 16-bit Linear space when only `healSpots` is active — skipping `pow(1/2.2) → pow(2.2)` round-trips so all unhealed pixels remain 100% bit-exact.
- **Automatic Fit ↔ 1:1 Resolution Sync:**
  - Automatically upgrades `aiBuffer16` from `2048px → 4096px` when zooming into 1:1 after healing at Fit, steps back down to `2048px` at Fit, and preserves the `1:1 HD` badge + Dual-Radius OLPF Capture Sharpening.

### Pro 120fps Brush Engine, Edge-Aware Auto-Mask, Seamless Heal/Clone/AI Erase v3.0, Classic 4096px 1:1 + Dual-Radius Capture Sharpening & Worker/D3D11 Hardening (`v2.9.2`)
- **Pro 120fps Brush Engine (`M` Masking + `Q` Spot Heal / Clone / Magic Eraser):**
  - Upgraded both brush overlays to `PointerEvent` + `setPointerCapture` + `getCoalescedEvents()` (500–1000Hz mice & pen tablets), GPU `translate3d` zero-reflow cursors, zero-React-rerender imperative SVG live strokes on Spot Heal/Eraser, **Quadratic Midpoint Curve Smoothing**, **`Shift+Click` Straight Line**, automatic **Pen Pressure → Flow**, **`[` / `]` & `Shift+[` / `Shift+]`** EN/TH shortcuts, exact pixel-circle pins, and zoom-pan isolation.
- **Pro 60fps Edge-Aware Auto-Mask Brush + `Edge Sensitivity (0–100)`:**
  - Replaced frozen single-point sampling with **Live Center Crosshair Sampling** (continuous across lighting gradients), **Perceptual Y/Cb/Cr + Sharp Smoothstep Cutoff**, and **Local Edge-Barrier Geodesic Connectivity** (never jumps across dark borders onto disconnected regions), with a live **Edge Sensitivity** slider and 1:1 Python Export parity (`local_masks.py`).
- **Pro Retouch Engine v3.0 (Heal / Clone / AI Magic Eraser — `spot_heal.py`):**
  - **Core-Preserving C² Distance-Transform Feather:** Keeps 100% solid inner core (zero blemish/object ghosting) with smooth outer falloff.
  - **Frequency-Separation Seamless Heal + Smart 8-Direction Auto-Donor:** Transplants donor micro-texture onto harmonic target illumination gradients (works in full HDR linear RAW `[0..8.0]`) and automatically avoids eyebrows/eyes/high-contrast obstacles unless manually repositioned.
  - **Per-Cluster HDR AI Magic Eraser:** Splits distant erase spots into independent `connectedComponents` ROIs (never squishes the whole photo into 512px!), applies reversible HDR perceptual tone-mapping for 16-bit Linear RAW, and matches seam color + local sensor grain.
- **Classic Full-Canvas 4096px WebGL2 1:1 + Dual-Radius Capture Sharpening (`DHT` ~2s):**
  - Restored pure zero-`readPixels` 60fps Full-Canvas 4096px WebGL2 1:1 (100% of Sharpening, Clarity, Denoise, Glow, Halation, Split Wipe & Masking work natively at 1:1 with instant 0ms Fit VRAM release), paired with **ISO-Adaptive Dual-Radius OLPF Deconvolution** (`Off / Natural / Capture One (Default) / Crisp`, 1:1 with Python Export) and fast **`DHT`** 1:1/Export demosaic.
- **Rock-Solid Electron D3D11 UI & Self-Healing Worker Supervisor:**
  - Disabled Chromium 134+ `SkiaGraphite` & `DirectComposition` (eliminating black Topbar/Panel tiles on Windows 11 while keeping full GPU WebGL2 60fps), fixed Win64 `OpenProcess` watchdog `ctypes` signatures, added `faulthandler` rolling crash logs + LibRaw OpenMP concurrency semaphore, and added automatic Worker auto-restart recovery (`~1–2s`) in Electron.

### Capture One-Grade 1:1 Chunk Crispness — 5-Tap Catmull-Rom + Full-DPR Zoom + RAW Capture Sharpening (`v2.9.1`)
- **Full Display-DPR Chunk Overlay (`200%–800%` Zoom):** Renders the 1:1 Chunk overlay at full screen DPR resolution (up to `1600px`) instead of shrinking to raw viewport crop dimensions, eliminating browser bilinear blur during high-magnification retouching.
- **Fast 5-Tap GPU Catmull-Rom Cubic Sampling:** Replaces hardware bilinear filtering on `u_tileTex` with an anti-ringing 5-tap Catmull-Rom cubic sampler for razor-sharp eyelashes, hair strands, and skin micro-texture without backlit halo ringing.
- **1:1 Chunk RAW Input Capture Sharpening (`u_rawAutoSharp`):** Brings luminance-only, edge-thresholded 5-tap OLPF deconvolution with highlight halo protection directly to the 1:1 Chunk WebGL2 pass — matching Capture One's out-of-the-box crispness and 1:1 parity with the 2048px base canvas and 16-bit Python Export.

### Lightroom-Style Adaptive Chunked 1:1 Engine, Capture One RAW Engine v6, Pro Color Profiles, Tone Curve Studio & Hybrid Filmic Exposure (`v2.9.0` · `mobile-v1.8.6`)
- **Lightroom-Style Adaptive Chunked 1:1 Sharpness (`512px / 768px` Grid + Local Bayer Demosaic + Persistent Disk Cache):**
  - Splits full-resolution 1:1 zoom into an adaptive fixed tile grid (`512×512 px` for `≤24.5MP` cameras, `768×768 px` for `>24.5MP`), loading **Center-First** with 4-way concurrency into a **64-chunk GPU Texture LRU Pool** (`0ms` instant pan-back, `60fps` live slider grading while zoomed in, zero canvas-resize flicker).
  - **Hybrid 2-Stage Backend Demosaic:** Serves instant **Local Bayer Chunk Demosaic** (`~25–45ms/chunk`, zero wait for full-sensor decode) while silently warming full **LibRaw `DHT`** in the background and automatically upgrading visible chunks (`Local → DHT`) with zero seam, plus **Persistent Disk Chunk Cache (`chunks_v6/*.f16`)** integrated with Settings Cache Stats & LRU Auto-Prune (`~2ms` instant reopen).
- **Capture One-Grade Sensor-Deterministic RAW Engine v6 & Base Characteristics:**
  - Removed per-shot embedded-JPEG auto-gain wobble for 100% deterministic Manual-exposure consistency across sequences, upgraded 1:1/Export demosaic priority to **`DHT → DCB+Enhance → AHD`** (8× faster than `DCB+Enhance` with identical sharpness), and added **Brand-Calibrated `Pro Standard` 3×3 Matrices** (Canon, Sony, Nikon, Fujifilm, Generic) + independent **Base Curve** selector (`Film Standard`, `Film High Contrast`, `Film Extra Shadow`, `Linear`) with `Cache-Control: no-store` parity.
- **Hybrid Filmic Exposure & Hue-Exact Filmic Shoulder (`Desktop + Python Export + Mobile v1.8.6`):**
  - Added **Black-Toe Anchor (`<1.5%` linear)**, **Highlight Headroom Taper**, **Perceptual Midtone Chroma Preservation**, **`-EV` Shadow-Toe Cushion**, and **Hue-Exact Max-Channel `filmicToSrgb`** — eliminating red/orange clipping into yellow-green and preserving rich skin & night-lantern hues across wide `±EV` pushes.
  - **Luma-Anchored Camera Match (`_cam_curve256_v5.npy`)**: Prevents night red-lantern scenes from introducing green casts on skin or white clothing.
- **Pro Tone Curve Studio:** Live **64-bin SVG Histogram Backdrop**, **Targeted Adjustment Tool (TAT)** directly on canvas (hover & vertical drag), **4-Zone Parametric Sliders** (`Highlights / Lights / Darks / Shadows`), `Alt+Drag` fine control, Arrow-key `1/255` nudge, editable `In/Out (0–255)`, and 8 Quick Presets.
- **Pro Color Profile Engine v2 (`.dcp` / `.icc` / `.icm`) & Profile Browser:** Real Adobe `.dcp` TIFF/DNG parser + LittleCMS `.icc/.icm` 17³ 3D LUT baking on dedicated WebGL2 `TEXTURE8` (`u_profileLut3d`), Lightroom-style **Profile Browser Modal** with 60fps Hover-to-Preview, Favorites, and per-camera Default Profiles.
- **Pro HSL Color Mixer & RAW Re-decode Speed/RAM Overhaul:**
  - Enhanced 8-band HSL mixer with perceptual luma stability, plus Smart 2-Tier `half_size` preview decode (`≤2400px`), linear uint16 downsampling before float32 gamut compression, 256-row chunked gamut compression, single-pass `redecode-raw`, and adaptive Import Queue memory management.
- **Pro Survey, Reference View, Print Stage Zoom & Balanced Studio Vibrant UI:**
  - **Survey Mode** now displays **all selected photos** (dynamic 1–5 cols, synced zoom/pan, EXIF strip, `Keep Only Picked`, full keyboard culling); **Reference View** gains slim non-overlapping header, `Swap`, `Copy Recipe`, drag-and-drop, and independent Ref zoom/pan; **Print & Social Studio** adds cursor-anchored Stage Zoom/Pan (`Fit / 50%..300%`, `Ctrl+0/1/+/-`, `Space+Drag`); and **Semantic UI Accents** bring balanced color hierarchy across Workspace Tabs, Tool Strips, Collapsible Panels, and Gradient Sliders.

### Pro Color Gradation Engine — 1-LSB Dithering, Linear Lift/Gamma/Gain & C² Perceptual HSL (`v2.8.9` · `mobile-v1.8.5`)
- **1-LSB TPDF / IGN Dithering (Zero 8-bit Sky/Backdrop Banding):** Added endpoint-gated 1-LSB **Triangular PDF (TPDF)** dithering on 8-bit Python exports (`JPEG / PNG / WebP / TIFF8`, leaving `TIFF16` pure 16-bit) and **Interleaved Gradient Noise (IGN) TPDF** dithering in both Desktop & Mobile WebGL2 shaders — eliminating visible 8-bit gradient banding on blue skies and smooth studio backdrops while keeping pure black (`0`) and pure white (`255`) bit-exact.
- **DaVinci / Capture One Linear Lift-Gamma-Gain 3-Way Color Grading:** Upgraded 3-Way + Global Color Grading across Desktop, Backend, and Mobile to true linear-space **Lift (Shadows) / Gamma Power Curve (Midtones) / Multiplicative Gain (Highlights)** for silky film-like transitions with zero shadow muddying and pure black/white protection.
- **C² Raised-Cosine Perceptual 8-Band HSL:** Upgraded 8-band HSL to a wider C²-continuous **52° Raised-Cosine** overlapping window with **BT.709 perceptual luminance stabilization**, preventing harsh brightness steps or blotchy seams between Aqua/Blue skies and Red/Orange/Yellow skin tones.

### Capture One-Grade Highlights Recovery, Clipped-White Sky Protection, Luma-Preserving Filmic Shoulder & Film Standard Profile (`v2.8.8` · `mobile-v1.8.4`)
- **Clipped-White Sky Protection (`v2.8.8`):** Automatically detects genuinely sensor-clipped achromatic whites (`minCh > 1.05..2.10` on Linear RAW, `> 0.86..0.98` on JPEG) and attenuates highlight pull (`-68%`) so pulling `Highlights -100` on blown-out white skies stays clean luminous white (eliminating flat muddy-gray histogram spikes) while keeping full `-2.75 EV` recovery on blue skies and cloud texture.
- **Capture One-Style Highlights Recovery (Rich Blue Sky · Crisp White Clouds · Protected Midtones):** Removed the legacy gray desaturation roll-off on highlight recovery, tightened the highlight zone (`smoothstep(0.42, 0.74)`) so midtone subjects aren't muddied when pulling `Highlights -60..100`, and added **Chroma-Gated Highlight Saturation Preservation** so blue skies stay deep cerulean while neutral white clouds stay strictly pure white.
- **Hybrid Luma-Preserving Rational Filmic Shoulder (`knee = 0.76` — Desktop & Mobile):** Compresses highlight luminance `Y` smoothly to prevent per-channel blue/gold desaturation in bright skies while blending to per-channel specular roll-off only for direct sun cores (`> 1.25..2.85`).
- **New `Capture One — Film Standard` Camera Profile:** Selectable in **RAW & Profile → Camera Profile** (keeping `Camera Match` as the default) with crisp midtone S-curve contrast, rich deep blacks, and neutral-preserving 3×3 color matrix.
- **Calibrated As-Shot WB Tint (CIE Daylight D-Series Locus):** Matches Capture One / ACR Duv calibration (`0.050 Duv = 100 Tint`) with auto-upgraded `_cam_wb_v2.json` cache so daylight RAWs report accurate near-neutral As-Shot Tint.

### Pro Disk & RAM Cache Management (`v2.8.6`)
- **Custom Cache Folder with Zero-Restart Live Switch:** Pick any drive/folder (e.g. `D:\LuminaCache`) via **Browse...** with live **Drive Free Space (GB)** readout, **Open** in Explorer, and **Default** reset — choose between **Move Existing Cache & Switch** (cross-drive safe move + SQLite path sync) or **Start Fresh Here** (with optional old-cache cleanup) without restarting the app.
- **Configurable Disk Cache Cap + Smart LRU Auto-Prune:** Select **`5 GB` | `10 GB` (default) | `20 GB` | `50 GB` | `Unlimited`** + **Prune Now**. Automatically deletes legacy/orphaned files (`v2/v3/v4` & deleted photos) first, then evicts oldest-modified **16-bit RAW Cache** & **AI Masks** down to 90% of the cap while **always protecting Thumbnails & Proxies** so Library & Filmstrip stay 100% instant.
- **Visual Category Breakdown & Selective Clear:** Stacked color bar + file/MB/GB stats across **16-bit RAW**, **Thumbs & Proxies (Protected)**, **AI Masks**, and **Old/Orphans**, with dedicated 1-click **Clear RAM**, **Clean Old/Orphans**, **Clear 16-bit RAW**, **Clear AI Masks**, and **Clear All Disk** buttons.

### Pro 16-bit RAW Depth, Adobe RGB RAW Support, 60fps YCbCr Detail Denoise, Unified WYSIWYG & Watermark X/Y (`v2.8.5` · `mobile-v1.8.3`)
- **Pro 16-bit RAW Depth (`+3 EV` Wide-Gamut ProPhoto + Full Demosaic — `v2.8.5`):**
  - Decodes RAW files via **Full 16-bit DCB+Enhance / AHD Demosaic** (`half_size=False` by default, configurable `High / Fast` in **Settings → Import & Export**) into **Wide-Gamut ProPhoto RGB** with **`+3 full stops` (`[0..8.0]`) unclipped highlight headroom** + ACES-style **Smooth Reference Gamut Compression**, paired with upgraded `Highlights -100` (`2.75 EV`), `Shadows +100` (`2.25 EV`), and smooth rational **Filmic Shoulder (`knee = 0.74`)** across Desktop WebGL2, Python Export, and Mobile (`mobile-v1.8.3`).
- **Adobe RGB (1998) RAW Auto-Support (`_MG_*.CR2` / `_DSC*.ARW` / `_DSC*.NEF` — Desktop & Mobile):**
  - Automatically detects Adobe RGB embedded previews via **ICC Profile (`Adobe RGB`)**, **EXIF (`InteropIndex == R03` / `ColorSpace == 2`)**, and **DCF 2.0 leading-underscore filenames** while respecting explicit sRGB tags, and converts them analytically to sRGB (gamma `563/256` + 3×3 matrix + smooth gamut compression) across **Desktop (`raw_loader.py` + `camera_profiles.py` `_cam_curve256_v3.npy` + Refresh Camera Thumbs)** AND **Mobile (`RawPreviewExtractor.java` + `rawPreviewJs.ts`)** — eliminating dull/greenish-flat previews in Library, Filmstrip, and Camera Match.
- **Real-Time 60fps BT.709 YCbCr Detail RAW Denoise (Desktop & Mobile):**
  - Adds Lightroom-standard **Luminance NR (`0–100`)**, **Luminance Detail (`0–100`, default `50`)**, and **Color NR (`0–100`)** sliders with **Zero-Extra-FBO 60fps WebGL2 GPU Denoise** (Desktop & Mobile) and **100% 16-bit Float32 YCbCr Python Export** (`apply_detail_denoise_f32`) + `.xmp` preset sync (`LuminanceSmoothing`, `LuminanceNoiseReductionDetail`, `ColorNoiseReduction`). Color NR wipes out high-ISO purple/green blotches on `Cb/Cr` with zero sharpness loss, while Luminance Detail protects hair, eyes, and fabric micro-texture.
- **Interactive Watermark Position X / Y (Drag-to-Move + Fine Sliders — Desktop & Mobile):**
  - Adds `offsetXPct` & `offsetYPct` (`-50%..+50%`) with automatic edge clamping to both Desktop **Batch Export** and Mobile **Export / Settings** — supports **direct click/touch drag on the Live Preview canvas** plus fine **Position X / Position Y** sliders (double-click or tap any 9-point anchor to reset offset to `0%`).
- **Unified 100% WYSIWYG Rendering & Print & Social Studio UX Overhaul (`v2.8.5`):**
  - Unified `render_graded_pil()` (with 32-slot RAM LRU cache) powers **Print & Social**, **Library Loupe/Survey**, **Backdrop**, and **Batch Export** through the exact same full 16-bit Linear RAW + Camera Match + 3D LUT + AI + Local Masks pipeline as Develop, plus background edited-thumbnail auto-sync after Paste/Sync/Preset.
  - Streamlined **Print & Social Studio** with a 4-tab Right Inspector (`Layout | Style | Photos | Output`), sticky `Copy (Ctrl+C)` + `Export` footer, Filmstrip → Collage Slot Drag & Drop, 1-click Slot Swap, click-to-preview Photo Queue + `< Photo 1/N >` navigation, native Output Folder **Browse** picker, 1-click **Re-decode RAW**, and auto-persisted studio preferences.
  - Polished **Pro Live Tethering Studio** modal layout (cleanly aligned inputs, segmented controls, and Port/Test row).

### Sony `-PC-` Orange Fix (BIONZ XR `v300` & BIONZ X `v200`) & Nikon D750 USB-C OTG Hardening (`mobile-v1.8.2`)
- **Sony Alpha / ZV / FX USB-C OTG `-PC-` Orange → White Fix:** Switched Android USB Bulk transfers to kernel-safe **16KB (`16384B`) chunks**, fixed USB **ZLP (`n == 0`)** & **`0xFFFFFFFF` streaming container** handling, added `CLEAR_FEATURE(ENDPOINT_HALT)` + stale MTP pipe drain, auto-probed both **`v300 (0x012C)`** (A7 IV, A7C II, A7R V, A6700, FX3, ZV-E1) and **`v200 (0x00C8)`** (A7 III, A7C, A6400, ZV-E10) with immediate post-connect `0x9209` property sync (`[0]` / `[]` / `[0,0]`) so `-PC-` reliably turns **WHITE**, and added USB **Interrupt-IN (`0xC202`)** event listening.
- **Nikon D750 (EXPEED 4 DSLR) & Z-Series USB-C OTG Pro Hardening:** Strict Class 6 (`USB_CLASS_STILL_IMAGE`) claim + `ENDPOINT_HALT` reset, 16KB ZLP-safe `totalLen`-clamped `.NEF` / `.JPG` streaming, dual **Interrupt-IN + `0x90C7 GetEvent`** capture detection, automatic **`DeviceBusy (0x2019)` retry** while D750 flushes to SD card, and **Nikon Remote Shutter** (`0x9207` + `0x100E` fallback + `0x90C8 DeviceReady`).
- **Tether Live PTP Diagnostics & 1-Tap Reconnect USB:** Color-coded live USB/PTP diagnostic status bar (`-PC- White` / `Nikon PTP Ready` / pairing / error hex) and a 1-tap **Reconnect USB** button without unplugging the cable.

### Mobile Pro Crop, True Aspect Ratio Display & Customizable Tool Deck (`mobile-v1.8.1`)
- **True Cropped Aspect Ratio Everywhere (Zero Stretching):** Renders the full uncropped photo behind the darkened crop frame while editing in `Crop` mode (`ignoreCrop`), then snaps the WebGL2 `<canvas>`, Export JPEG/PNG/WebP (`computeExportDimensions`), and Print & Social Studio to exact cropped pixel proportions (`round(rotW × crop.w)` × `round(rotH × crop.h)`) — plus `object-fit: contain` on Filmstrip & Library default so portrait/landscape/cropped photos always display true framing.
- **Lightroom Mobile-Style 8-Handle Pro Crop:** 4 corner L-brackets + 4 edge midpoint bars + center drag move, pixel-exact Aspect Ratio Lock (`Free`, `Original`, `1:1`, `4:5`, `3:2`, `4:3`, `16:9`, `9:16` + 1-tap Portrait/Landscape Swap), selectable Composition Guides (`Rule of Thirds`, `Golden Ratio`, `Diagonal`, `Off`), live cropped pixel readout, Straighten (`-45°..+45°`), `-90°/+90°` Rotate, Flip H, Reset & Done (`✓`).
- **Resizable & Customizable Bottom Tool Deck:** Smooth touch/pointer top drag handle to adjust Develop deck height (`22vh–62vh`) + 1-tap collapse toggle for full-screen photo inspection, plus a **Customize Tool Tabs** drawer to reorder (`↑`/`↓`) and show/hide individual Develop tool tabs (persisted in `localStorage`).

### Live WYSIWYG Edited Thumbnails, Zero-Stall 1:1 Zoom VRAM Release & Mobile Social Studio (`v2.8.4` · `mobile-v1.8.0`)
- **Desktop Live WYSIWYG Filmstrip & Library Thumbnails (`v2.8.4`):** Edits in Develop (Exposure, Color, Presets, 3D LUTs, Crop, Lens, AI Retouch) automatically snapshot from the live WebGL2 canvas (~240ms debounce) into a compact 240px JPEG, updating Filmstrip & Library Grid cards in real time, persisting per Virtual Copy (`{vc_id}_edited_thumb.jpg`), and cleanly reverting on Reset.
- **Desktop Instant 0ms 1:1 Zoom-Out VRAM Release (`v2.8.4`):** Caps 1:1 WebGL2 `<canvas>` at 4K UHD (`4096px`) and immediately steps back down to the RAM-cached `2048px` Fit buffer when zooming back out to Fit — releasing ~80% VRAM instantly so Chromium's Viz compositor never evicts surrounding UI tiles.
- **AMEZI Lumina Mobile `v1.8.0` — Print & Social Studio + Pro Develop Parity:**
  - **Offline Print & Social Studio (Full-Screen MUI Sheet):** Accessible from Library, Develop, and Export Drawer — **12 Pro Frame Styles** + `Leica Split / Minimal Center` EXIF + **12 Social Collage & Story Templates** × 5 aspect ratios with **60fps 1-finger drag pan & 2-finger pinch zoom** per slot, `2048px / 4096px` Android Gallery Save, Batch Frames Export, and Native Android Share Sheet (IG / LINE / Messenger).
  - **Mobile Live WYSIWYG Edited Thumbnails:** Library Grid & Develop Filmstrip update automatically after edits and persist in IndexedDB.
  - **Mobile Pro Lens Corrections & Auto-Crop:** New `Lens` tool group (Distortion with automatic black-edge Auto-Crop, Lens Vignetting, Upright Vertical/Horizontal, and Quick Lens Presets) synced 1:1 with Desktop `EditRecipe`.
  - **Mobile 3D `.cube` LUT Support:** Native `.cube` parser + IndexedDB storage + hardware WebGL2 `TEXTURE_3D` trilinear LUT grading + Intensity slider in Develop, Export, and Social Studio.

### Self-Healing Thumbnail/Proxy Cache, Native D3D11 Fix & Finger-Tracking Browsing (`v2.8.3`)
- **Automatic Self-Healing Thumbnail & Proxy Recovery:** `/api/media/{id}/thumb` and `/api/media/{id}/proxy` automatically detect missing, moved, or 0-byte cache files and regenerate them on the fly (~8–15ms/RAW from embedded JPEG) without showing broken image icons.
- **Rock-Solid Native D3D11 Electron Display Renderer (Zero Black Tile Glitches):**
  - Switched Electron 45's default renderer to **Native D3D11 (Chrome/Edge Default)** by removing legacy ANGLE-OpenGL / partial-rasterization flags (`--use-angle=gl`, `--disable-gpu-rasterization`, `--disable-zero-copy`) that caused black compositor rectangles on Windows 11, with automatic `GPUCache / ShaderCache / DawnGraphiteCache` purge on version upgrade or mode switch — plus selectable `D3D11 Safe (No DirectComposition)` and `Software Compatibility (CPU)` fallbacks in **Settings → General**.
- **Zero-Lag Finger-Tracking Photo Browsing & Jump-Select (2,000+ Photos):**
  - **Horizontally Virtualized Filmstrip:** Mounts only ~30 visible thumbnails instead of 2,000+ DOM nodes with `React.memo(FilmstripCard)`, O(1) `scrollLeft` centering, `WeakMap`-cached `getRecipeEditStatus`, O(1) `Set` selection lookup in Library Grid, and 250ms debounced session saves.
  - **Hover-Prefetch + 3-Stage Progressive Jump-Select:** Hovering any thumbnail in Filmstrip or Library Grid pre-warms its 2048px `proxy8` JPEG; cold jumps paint the already-cached 320px thumbnail in `0–2ms` (Stage 0) before upgrading to `proxy8` (Stage 1) and 16-bit Linear RAW (Stage 2), with full `AbortController` cancellation on rapid `←/→` flicking, 0ms synchronous RAM hits (`getCachedProxy16` / `getCachedProfileParams`), sequential abortable `±2` pre-cache, camera-model profile caching, and Library Loupe `±3` prefetch.
  - **Zero Overexposure Flash on RAW Switch:** Prevented linear-RAW `Camera Match` LUT from double-applying onto temporary 8-bit `proxy8` embedded JPEGs and cleared stale previous-photo LUTs immediately on switch.
- **Unified Post-Import 16-bit RAW Decode & Camera Match Pipeline:**
  - Automatically pre-decodes **2048px 16-bit Linear RAW + Camera Match Tone Curve (`_cam_curve256_v2.npy`)** in the background across all import channels (`Import Modal`, `Folder Sync`, `Drag & Drop`, `Upload`) and saves resolved `recipe.raw` settings per photo (`Import Modal Override > Import Preset > Studio Defaults`).
  - Configurable defaults in **Settings → Import & Export** + per-session overrides in **Import Modal** (`Highlight Reconstruction: Blend/Clip/Rebuild`, `Auto CA`, `Hot-Pixel Clean`, and auto-decode toggle), plus right-click **Re-decode 16-bit RAW (N)** batch action in Library, Filmstrip, and Develop.
- **Sticky Develop Inspector Header & Persistent Accordion Panels:**
  - 3-zone Develop right sidebar pins **Collapsible Histogram + Tool Strip (`Crop / Heal / Mask / WB`) + Category Tabs (`All / Color / AI / FX`)** at the top with a dedicated middle scrollbar, auto-scroll-to-top on tab switch, and bottom-pinned `Reset / Auto Sync / Sync...` footer.
  - Every Develop `CollapsiblePanel` (including `RAW & Profile` across camera brands) now remembers its collapsed/expanded state across tab switches and app restarts.
- **Clean Upgrade Installer Reliability:**
  - `build_installer.ps1` reads `APP_VERSION` directly from `backend/app/version.py`; Electron clears Chromium HTTP cache on startup + reads `app.getVersion()`; FastAPI serves `index.html` with `Cache-Control: no-store`; and Inno Setup `[InstallDelete]` purges stale `frontend_dist` assets on upgrade.

### 3-Zone Pro Studio Topbar, Unified Settings Hub & Print/Social Studio v2 (`v2.8.0`)
- **3-Zone Pro Studio Header:** Mathematically centered macOS / DaVinci Resolve-style dark inset **Segmented Pill** workspace tabs (`Library`, `Develop`, `Print & Social`, `Backdrop`) with crisp icons, compact non-truncating `AMEZI Lumina` brand lockup + Catalog switcher pill, and 3 grouped right-side clusters (`Mobile · Tether` | `Settings · Shortcuts` | `Import · Export (N)`). **Local AI Models (Zero-Credit ONNX)** are unified directly inside **Settings → Local AI Models** alongside GPU & Cache telemetry (with automatic GB display).
- **Print & Social Studio v2 (`12 Frames` · `12 Collage Templates` · `60fps Interactive Slot Pan & Zoom`):**
  - **12 Pro Frame Styles** (`Camera EXIF`, `Glass Blur`, `Ambient Color`, `Polaroid`, `Instax Wide`, `35mm Film`, `120 Medium Format`, `Cinema 2.39`, `Editorial Mag`, `Gallery Mat`, `Double Rule`, `Minimal Thin`) in a 2-column visual picker, with real Catalog EXIF extraction (`Leica Split` / `Minimal Center`, per-field toggles & custom overrides), custom color picker, PNG Studio Logo, drop shadow, corner radius, font scale, and Built-in + Custom Saved Presets.
  - **12 Social Collage & Story Templates** (`4-Cut Strip`, `3-Cut Strip`, `2-Up Vertical/Side`, `Triptych`, `Editorial Trio`, `Hero + 2/3 Bot`, `Grid 2×2 / 2×3 / 3×3`, `Inset Overlap`, `4:6` & `6:4` Print Postcards, `Solid / Glass Blur / Ambient` backgrounds, `Top-Safe` face crop) with **60fps Real-Time Per-Slot Pan & Zoom** (click/drag any slot directly on the preview, scroll wheel to zoom `1.0×–2.5×`, or scrub sliders — 1:1 WYSIWYG with high-res export).
  - Multi-page Contact Sheet PDF/JPEG preview (`Page 1/N`) & slide-by-slide IG Seamless Carousel preview, Photo Order Queue, and Native Windows `Browse...` + `Open Folder`.
- **Pro Hybrid Lens Profiles Engine (`132 Built-in` + `Lensfun 1,500+` + `Auto-Crop Black Edges`):**
  - **132 calibrated built-in studio lenses** offline (Canon RF/EF, Sony FE/E, Nikon Z/F, Fujifilm XF/GF, Sigma Art/C/S, Tamron Di III/SP, Viltrox, Samyang, Leica, Lumix, OM System), **Lensfun Open-Source XML (`.xml`)** parser + 1-click **`Sync Lensfun`** offline DB download (**1,500+ lenses**), uncapped Adobe `.lcp` discovery, multi-file `.lcp / .xml` import, and **mount/focal/brand-aware EXIF Auto-Match**.
  - **Lightroom-Style Make + Model + Search Picker** with live optical `k1 / v1` readout and **1:1 Automatic Edge Auto-Scale/Crop** (eliminates black radial distortion borders automatically in both WebGL2 Live Preview and 16-bit Export).

### Electron Native Chromium Shell, Safe Studio UI + ANGLE OpenGL & Adaptive Workspace (`v2.7.2`)
- **Electron Native Chromium Shell + Headless Python Sidecar (`amezi_worker.exe`):** Dedicated Electron desktop runtime (`apps/desktop/electron/main.cjs` + `preload.cjs`) paired with a lean headless FastAPI worker (zero WinForms/WebView2 overhead, Win32 parent-PID orphan watchdog, and safe WebGL2 context lifecycle). Defaults to **Safe Studio UI + ANGLE OpenGL (`--use-angle=gl`, `--disable-gpu-rasterization`, SkiaGraphite & DirectComposition overlays disabled)** so scrollable UI panels stay 100% solid while WebGL2 16-bit Develop stays 100% Hardware GPU-accelerated — with a **Display & GPU Renderer Mode** switcher (`ANGLE OpenGL` / `ANGLE D3D11` / `Software Compatibility`) + 1-click **Restart** in Settings → General.
- **Native Windows 11 OS Integration:** Native **Windows 11 Dark Title Bar** (`nativeTheme.themeSource = "dark"`) with Snap Layouts, instant Dark Splash window, persistent window geometry (`~/.amezi_lumina/window_state.json`), **Native Windows Explorer Folder/File Dialogs** (with single-flight re-entrancy guard) & Reveal in Explorer via `window.ameziDesktop`, **Single-Instance Guard + "Open With AMEZI Lumina Studio" + Windows Explorer Drag & Drop**, **Windows Taskbar Progress Bar (`setProgressBar`)** during Batch Export & Import, **Native Multi-Monitor Secondary Windows** for `/backdrop-display` & `/tether-monitor` (auto-fullscreen on Monitor 2), and **Windows System Tray** with optional Minimize-to-Tray on Close.
- **Pro Studio Dark UI Polish & Responsive Layout:** Neutral charcoal color-grading palette (`#16171a` / `#1e2024`), crisp solid studio surfaces (no expensive `backdrop-filter: blur`), sleek 6px dark scrollbars, `tabular-nums` numeric readouts, **Windows 11 Half-Screen Snap (`860×600` min size)**, viewport-aware sidebar clamping (`>= 420px` center canvas), automatic Left Panel collapse below `1060px` (auto-restores when widened), **60fps Pointer-Capture Splitters**, **Focus Mode (`Shift+Tab`)**, **UI Scale (`90% / 100% / 110%`)**, and **Reset Layout** in Settings → General.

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
- **Low-Light & Highlight-Protected Backlit RAW Processing:** Highlight Ceiling Guard & Midtone Exposure Anchor prevent backlit/high-contrast RAW photos (dark surroundings + sunlit subject) from clipping highlights at `Exposure 0.00`, paired with neutral-toe Camera Match curve and Lightroom-style natural **Auto ISO Chroma Noise Reduction** (`ISO >= 800`).
- **Precision Tone Curve Editor:** Pixel-exact `getScreenCTM()` cursor mapping, Pointer Capture (drag smoothly to `0` or `255` without dropping), neighbor clamping, free endpoint fade/clipping, live `In / Out (0–255)` HUD, and Right-click / Double-click point removal.
- **16-bit ICC Color Management:** Analytical 16-bit conversion for **ProPhoto RGB / ROMM RGB**, **Adobe RGB (1998)**, and **Display P3** into sRGB (with LittleCMS fallback for custom ICC profiles).
- **Capture One-Style Detail & Film Lab:** Halo-suppressed Sharpening, Structure, Clarity, Texture, 6 Film Grain styles (including Color Negative dye-cloud grain), Filmic 3-Way Color Grading, Point Color, Camera Calibration, and Optical Glow / Halation / Lens Flare.

### Ultra-Fast 1:1 Progressive Zoom (`RGB16F` + Idle Pre-Warm)
- Zooming in (`>= 75%` of proxy) automatically upgrades from `2048px` Fit to **Full-Sensor 1:1 resolution** (up to `6144px` / GPU `MAX_TEXTURE_SIZE`) via **3-channel `RGB16F` Zero-Copy transfer** (25% smaller), 4× faster 1/4-res Chroma NR, **Piggyback 1:1 Cache**, and background **Idle Pre-Warm**.
- Displays subtle **`Loading 1:1...`** → **`1:1 HD · W×H`** HUD badge in both Develop (16-bit WebGL2) and Library Loupe.

### 60–120fps Incremental Brush & 18-Type Lightroom Masking Suite
- **Zero-Lag 60–120fps Incremental Brush Engine:** Pure-math analytical soft-capsule stamping, dirty-rect `gl.texSubImage2D` GPU updates, DOM-ref Dual-Ring Cursor (`[ / ]` size, `Shift + [ / ]` feather, `Shift + Click` straight lines), `requestAnimationFrame` coalescing, **Flow**, **Density**, and **Edge-Aware Auto-Mask**.
- **Complete 18-Type Categorized Mask Picker + Pro AI Precision (`v2.6.1`, 100% Offline, WebGL2 + 16-bit Export WYSIWYG):**
  - **Edge-Aware AI Engine:** O(N) **Fast Guided Filter**, Softmax BiSeNet probabilities with post-feather **Anti-Bleed Exclusion** (`hair`/`eyes`/`brows`/`lips`/`teeth` subtracted cleanly from `skin`), **Anti-Prop-Bleed Seeded Body Skin** (MAD Lab + ±22° Hue Gate + Connected-Component Seeding stops warm props/foliage from bleeding into `AI Skin`), optional **`1024px` BRIA RMBG-1.4 FP16 (~44 MB)** in Models Manager, and **Single-Pass `v3` AI Mask Cache (`< 15 ms` for 2nd/3rd masks)**.
  - **Refine Edge (`-50..+50`) & Auto Multi-Person Picker (`All / P1 / P2...`):** Real-time 60fps edge contract/expand on AI masks + automatic person selector pills whenever `>= 2` people are detected.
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
- **WiFi Camera Auto-Discovery (`Scan WiFi Cameras`)**, **Built-in Studio FTP Server (`:2121`)**, **Sony SDIO Persistent PTP-IP (`TCP 15740`)**, **Canon CCAPI Direct WiFi**, **Canon EOS Zero-BUSY USB (64-bit EDSDK + STA Message Pump + WPD Guard)**, **Direct USB WPD/MTP Pull (Sony / Nikon / Fuji)**, **digiCamControl Remote Shutter (`F12`)**, and **Watched Folder Pro**.
- Floating Tether HUD Bar (live EXIF, Pause/Resume, shutter chime, Next Capture Adjustments), **Client Live Monitor (`/tether-monitor`)**, and **WiFi Mobile Uploader (`/tether-upload`)**.

### Mobile-to-PC Live Sync & USB Android Phone Pull (`v2.6.3` + `mobile-v1.4.2`)
- **Wi-Fi LAN / Tailscale Live Receiver (`Mobile Sync` Modal):** Displays a scannable **Pairing QR Code** (real LAN / Tailscale IP + Port + PIN status), **`Select Folder...`** destination picker (`Pictures/AMEZI_Mobile_Inbox/YYYY-MM-DD`), automatic Collection creation (`Mobile Sync · ...`), duplicate skip, and a **Live Incoming Feed with Thumbnails** featuring automatic Catalog & image auto-reload (SSE + 3s fallback poll), auto-select, chime, and clickable `Develop` Toast notifications.
- **Non-Destructive Studio Handoff:** Receives original **RAW / JPEG + `EditRecipe` + Pick/Reject Flag + Star Rating** from AMEZI Lumina Mobile so you can seamlessly continue grading on Desktop GPU (or receive Baked Edited JPEGs with watermark/resize).
- **USB Android Phone Pull:** Detects USB-connected Android phones (Windows WPD/MTP) and pulls photos from `AMEZI_Lumina` / `Pictures` / `DCIM` straight into the PC Catalog.
- **PC Hybrid 16-bit RAW Demosaic (`POST /api/mobile/demosaic-raw`):** Decodes mobile-uploaded RAW files (`.NEF`, `.CR3`, `.CR2`, `.ARW`, `.DNG`) via Desktop `rawpy` 16-bit with Camera WB & Highlight Recovery and returns a crisp preview to mobile.

### Pro Copy & Move Import Engine, Persistent Export Studio & Auto-Updater
- **Lightroom Classic-Style Copy & Move Import:**
  - **Multi-Select Folders (`Ctrl+Click` / `Shift+Click`)**, **Browse Folder Picker**, and **Auto-Saved Settings** (`localStorage`) for destination, organization, renaming, conflict, and backup preferences.
  - **Safe Verified Move:** Cross-drive moves write to `.amezi_tmp` → verify exact byte size → atomic replace → unlink source (prevents data loss on SD card/drive disconnect).
  - **Auto `.xmp` Sidecar & Second Copy Backup:** Automatically copies/moves matching `.xmp` sidecars (renamed alongside custom-renamed photos) and supports **Make a Second Copy To...** (`BackupRoot/Imported_YYYY-MM-DD/<original>`) before Move deletes originals.
  - **Preserve Source Folder**, **EXIF Capture Date Organization (`YYYY/YYYY-MM-DD`, `YYYY-MM-DD`)**, **Conflict Handling** (`Auto-Rename _1`, `Skip`, `Overwrite`), and **Live Destination Path + Total Size (MB/GB) Preview**.
- **Pro Batch Export Studio v2 — Turbo GPU-Accelerated Export & 1:1 Photo-Fitted Preview (`v2.7.2`):** Concurrent Sliding-Window **WebGL2 16-bit Offscreen GPU Renderer + DirectML AI** (3× parallel RAW decode + 2× parallel finalize) with **Direct GPU JPEG Fast-Path (`< 15 ms` + lossless EXIF splice)**, **Zero-PNG Raw RGBA `gl.readPixels` Readback**, **GPU 3D `.cube` LUTs & All 8 Local Masks**, **Instant `2048px` `_linear16_v4` Cache Reuse & `rawpy half_size` Fast Demosaic (`<= 3000px`)**, live `GPU WebGL2 Turbo · X.X img/s` telemetry, **exact aspect-fitted Preview Frame & pixel-accurate 1:1 WYSIWYG Watermark bounds** (zero excess background margin for Landscape/Portrait/Square), and automatic 16-bit CPU fallback for `TIFF 16-bit` & `2× AI Upscale`. Also remembers last-used export settings across restarts with 1-click **Reset Defaults**, single-pass multi-recipe export, KB file-size limiter, and **Windows Thai/Unicode RAW + Camera JPEG export reliability**.
- **Built-in Auto-Update Checker & 1-Click Installer:** Offline-safe silent startup check via GitHub Releases (+ Tags fallback), Top Bar update pill, Release Notes modal, live `.exe` download progress bar, and Settings → About update controls.

### Local GPU AI Studio & Balanced GPU VRAM Engine (DirectML / CUDA / CPU)
- **Balanced GPU VRAM Optimization:** Max-2 ONNX LRU session cache, 60-second idle auto-unload, automatic VRAM release after Batch Export, CUDA `kSameAsRequested` + `HEURISTIC` arena tuning, and full WebGL2 texture/FBO/context cleanup on view unmount.
- **Float32 Guided-Filter Frequency Separation Skin Retouching (`v2.6.1`):** Pure Float32 edge-preserving Frequency Separation + CIE Lab `a/b` Even Skin Tone (zero 8-bit banding, zero hair/jawline halo, crisp pore texture) + Blemish Removal.
- 468-pt AI Face Reshape & Zero-Halo AI Body Reshape with **Hybrid LaMa / Telea Auto-Gen Background Fill**.
- AI Backdrop Replace (Solid / Spotlight / Custom Image + Hair Spill Suppress), AI Sky Replacement, 3D Studio Relighting, AI Lens Blur, AI Virtual Makeup, AI Denoise, Magic Eraser, and AI Smart Culling / Batch Color Match.

### AMEZI Lumina Mobile (Android APK `v1.7.0` — `apps/mobile/`)
- **Full Material UI (MUI v6 + `@mui/icons-material` Rounded) Redesign (`v1.7.0`):**
  - Complete migration of App Shell, all 4 pages (`Library`, `Develop`, `Tether`, `Settings`), and all 3 sheets/dialogs (`Export`, `Copy/Versions`, `QR Scanner`) to **MUI v6** with a custom **Pro Studio Dark Neutral Charcoal** theme (`#16171a` / `#1e2024` / `#38bdf8`, zero elevation washout), tree-shaken `@mui/icons-material` Rounded icons, responsive Portrait `BottomNavigation` + Landscape Left Navigation Rail, MUI Bottom `Drawer`s, `Dialog`, `Snackbar` + `Alert` toasts, and custom touch-ergonomic **`StudioSlider`** (bipolar zero-mark, double-tap reset, light haptic detent) while preserving 60fps WebGL2 Develop & all 6 custom touch-canvas widgets (`~20.9 MB` signed `arm64-v8a` APK).
- **Full Lightroom Mobile (LrM) Pro Suite (`v1.6.0`):**
  - **Undo / Redo History (`↩` / `↪`, 30 steps)**, **3-State Floating HUD (`Live RGB Histogram → EXIF Info → Hidden`)** with **Highlight/Shadow Clipping Warning (`▲ Clip`, Red/Blue)**, **Draggable Split-View Before/After**, **Photo Versions (Snapshots)** persisted in IndexedDB, and **Double-Tap Slider Reset**.
  - **Interactive Touch Tone Curve (`RGB / R / G / B` + Quick Curves)** and **3-Way Color Grading Wheels (`Shadows / Midtones / Highlights` + Luminance / Blending / Balance)** running at 60fps in WebGL2 GLES3.
  - **Interactive 4-Corner Touch Crop Box** with Rule-of-Thirds grid, **WB Eyedropper** (tap-on-photo 5×5 neutral Bradford WB solver) + 6 calibrated WB Presets, and **Manual Linear & Radial Gradient Touch Masks** with draggable pins, Invert, Ruby Red overlay, and local Highlights/Shadows/Exposure/Temp/Clarity.
  - **`1–5★` Star Ratings** in Develop + Library rating badges & `1★+..5★` filter, **Preset Amount (`0–150%`)**, and **Selective Copy/Paste Settings** (8-module bottom sheet).
- **Pro Studio Dark UI, Virtualized Library & Touch Develop UX (`v1.5.1`):**
  - Neutral Studio Charcoal palette (`#16171a` / `#1e2024` / `#38bdf8`) matching Desktop `v2.7.2` with zero blue cast, `tabular-nums` readouts, and synced Android `StatusBar`.
  - **Windowed/Virtualized Library Grid** (`ResizeObserver` + `React.memo` tiles + `content-visibility: auto`) for 60fps scrolling across 500–2,000+ photos, plus **Filename Search**, **RAW / JPG Format Filter**, **Sort (`Newest` / `Oldest` / `Name A–Z`)**, and **resilient IndexedDB thumbnail recovery** (strips ephemeral `blob:` `thumbUrl` on persist/restore + `onError` preview fallback).
  - **Always-Visible Develop Filmstrip (`46px`, Portrait & Landscape)** with auto-centering active thumbnail, **Horizontal Swipe Left/Right** to switch photos, **Long-Press (`220ms`) = Before/After**, **Haptic Zero-Detent** on sliders, `rAF` coalesced WebGL2 rendering (`alpha: false`, safe `dispose()` without `WEBGL_lose_context`), and LRU-capped RAW file handle memory cleanup.
- **Hybrid Standalone + 1-Tap QR PC Pairing (`Scan QR`):** Scan the PC `Mobile Sync` QR code with the rear camera (`BarcodeDetector` + offline `jsQR` fallback + `Scan from Image`) to pair over LAN/Tailscale and auto-test connection — send single, Picked, multi-selected, or auto-tethered photos (`RAW + EditRecipe` or `Baked JPEG`) straight to PC Studio.
- **Pro Mobile RAW Engine & Portrait EXIF Support:**
  - Zero-RAM `RandomAccessFile` structured parser (TIFF IFD0/SubIFD `II`/`MM`, Nikon MakerNote `PreviewIFD`, Canon `.CR3` ISOBMFF `PRVW`, Fujifilm `.RAF` offset) with automatic **Android `ImageDecoder` (API 28+)** real RAW fallback when embedded previews are missing or `< 1200px`, plus **16-bit PC RAW Demosaic**.
  - End-to-end **Portrait EXIF Orientation (`0x0112`)** upright rotation for `.NEF`/`.CR2`/`.ARW`/`.JPG`, dynamic `w ↔ h` canvas & export aspect swap on `90°/270°` rotation, vertical crop ratios (`4:5`, `2:3`, `9:16`), and Library `Fit / Fill` toggle.
- **3-Channel Native Android Tethering + Native File Filter (`All` / `JPEG Only` / `RAW Only`):**
  - **High-Speed Burst Tether & Zero-Lag Performance (`v1.4.2`):** Non-blocking 2-thread Async Preview Executor, Android kernel-safe `64 KB` USB Bulk-IN buffers, lightweight `320px` Grid Thumbnails (50× less WebView RAM), Serial FIFO Background Upload Queue (`Queue: N`), and **Fast Tether Mode (`1600px Burst Preview`)**.
  - **Sony Alpha / ZV / FX USB-C OTG (`SonyUsbPtpSession`):** Native 3-phase SDIO PC Remote handshake (`0x9201`/`0x9202`/`0x9209`, 30s LCD Pairing confirmation wait, direct `0x201E` pre-opened session acceptance, persistent `[SDIO: ...]` fallback diagnostics), zero-OOM `0xFFFFC001` RAM streaming (`.ARW`/`.JPG`), **Remote Shutter (`0x9207`)**, and automatic MTP fallback.
  - **Canon EOS Zero-BUSY USB-C OTG (`CanonEosUsbPtpSession`):** Raw USB Bulk PTP (`0x9114`/`0x9115`/`0xD11C`/`0x9116`/`0x9117`) unlocks the physical shutter with zero BUSY blink.
  - **Nikon DSLR & Z-Series USB-C OTG (`NikonUsbPtpSession`):** Non-blocking Nikon vendor `GetEvent (0x90C7)` + `0xC101` SDRAM & streaming `GetObject` for 50MB+ `.NEF` files without locking the shutter.
  - Embedded WiFi FTP Server (`:2121`) + Canon CCAPI, generic MTP fallback, and Scoped-Storage `MediaStore` Watched Folder with Background Foreground Service.
- **Pro Touch Develop, Save Preset (`.xmp`), Live Watermark Preview & SAF Batch Export:**
  - Lean Mobile WebGL2 GLES3 renderer (`MAX_TEXTURE_SIZE` safe), 2-finger Pinch-to-Zoom/Pan, Bradford WB, 4-Zone HDR, 8-Band HSL, Crop/Rotate, FX, Copy/Paste Recipe, **Save Preset + Export `.xmp`**, **Text & PNG Logo Watermark with Live WYSIWYG Preview** (9-point anchor grid, size/opacity/margin, optional Immich watermark), Size/Format Export (`JPEG`/`WebP`/`PNG`), and **Android SAF Folder Picker (`ExportFolderPlugin`) + Batch Export**.
- **4-Sub-Tab Settings Hub & Studio Split-Screen Landscape UI:**
  - Organized Settings Hub (`RAW & Display`, `Export & Storage` with Native Cache Stats/Clear, `Immich & AI`, `System` with offline-safe GitHub Releases APK Auto-Update Checker).
  - Automatic **Studio Split-Screen Landscape Mode** (Left Side Rail Navigation with notch safe-area, Split-Screen Develop canvas + right slider deck, auto-expanded Library grid, 2-column Tether/Settings cards).
- **Direct Immich Upload + Guest QR & On-Device ONNX AI:** Resilient 3× auto-retry Immich uploader, offline Guest QR, and lightweight `arm64-v8a` signed APK (~20.8 MB) with on-demand ONNX Runtime Android masks (`Subject`, `Background`, `Sky`, `Face/Skin`) + PC Heavy AI Offload (`POST /api/mobile/offload-ai`).

---

## Essential Keyboard Shortcuts (EN & TH Layout Ready)

| Shortcut | Action |
| :--- | :--- |
| `Tab` · `Shift + Tab` · `F6` | Toggle Side Panels · **Focus Mode (Hide All)** · Toggle Filmstrip |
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

- **`apps/desktop/`** — Electron Native Shell (`electron/main.cjs`, `preload.cjs`), React 18, TypeScript, Vite, Zustand, and custom 16-bit WebGL2 `RGBA16F` Develop renderer
- **`apps/mobile/`** — Capacitor 6 Android APK (`v1.7.0`, `arm64-v8a`), **Material UI v6 + `@mui/icons-material`**, Mobile WebGL2 GLES3 Develop renderer (Tone Curve LUT, 3-Way Color Grading, Split/Clipping, Manual & ONNX AI Masks), Native Java Tether (Sony SDIO / Canon / Nikon PTP, FTP, CCAPI, Folder), Structured RAW Extractor, SAF Export Folder plugin, QR Scanner, Immich & PC Sync client, and IndexedDB library
- **`backend/`** — Python 3.12 FastAPI local worker (`worker_entrypoint.py`), SQLite Multi-Catalog, `rawpy` 16-bit RAW pipeline, `onnxruntime-directml` / CUDA / OpenCV AI stages, Backdrop Studio, Tethering Engine, Auto-Updater, and parallel Batch Export queue
- **`installer/`** — Headless PyInstaller worker (`amezi_worker.spec`), `@electron/packager` Chromium packager, and Inno Setup 6 Windows installer (`amezi_lumina_setup.iss` / `build_installer.ps1`)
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

### 2. Frontend Studio UI (Browser or Electron Dev)
```powershell
cd apps/desktop
npm install
npm run dev           # Vite dev server (http://localhost:1420)
# or launch inside Electron native window:
npm run electron:dev
```

### 3. Tests & Verification
```powershell
# Backend test suite (107+ unit & integration tests)
cd backend
.\.venv\Scripts\python.exe -m pytest -v

# Frontend typecheck & production build
cd apps/desktop
npm run typecheck
npm run build

# Mobile unit tests (21 tests)
cd apps/mobile
npm test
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
Output: `apps/mobile/output/AMEZI_Lumina_Mobile_v1.6.0_arm64.apk`
