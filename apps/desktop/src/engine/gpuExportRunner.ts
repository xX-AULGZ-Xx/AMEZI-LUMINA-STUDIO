/**
 * Phase 92: Turbo 3-Stage Concurrent Hybrid GPU Batch Export Runner.
 *
 * Overlaps simultaneously:
 *   Stage 1 (Concurrent Prefetch, 2-3x): RAW Decode (v4 cache reuse / half_size / AHD) + DirectML AI
 *   Stage 2 (Offscreen WebGL2 GPU):      16-bit RGB16F Develop Shader + 3D .cube LUT + All 8 Local Masks
 *   Stage 3 (Concurrent Finalize, 2x):   Direct GPU JPEG (<15ms + lossless EXIF splice) OR Zero-PNG Raw RGBA Readback
 *
 * Automatically falls back to CPU 16-bit for TIFF16, 2x AI Upscale, or per-photo errors.
 */

import { API_BASE, studioApi } from "../api/client";
import type { CatalogItem, EditRecipe, ExportSettings, LocalMaskLayer } from "../types/studio";
import { packMasksToRgba } from "./maskRasterizer";
import { WebGLDevelopEngine, type CameraProfileParams } from "./webglDevelop";

export interface GpuExportProgress {
  jobId: string;
  status: "running" | "completed" | "completed_with_errors" | "cancelled";
  current: number;
  total: number;
  filename: string;
  engineLabel: string;
  photosPerSec: number;
  elapsedMs: number;
  etaMs: number;
  outputs: string[];
  errors: Array<{ id: string; error: string }>;
}

interface PreparedMeta {
  fallback: boolean;
  reason?: string;
  mode?: "webgl2_16bit" | "directml_ready";
  width?: number;
  height?: number;
  isLinear?: boolean;
  cropApplied?: boolean;
  profileParams?: CameraProfileParams | null;
  fileName?: string;
}

interface PreparedPacket {
  meta: PreparedMeta;
  payloadBytes: Uint8Array;
}

type AiMaskKind =
  | "subject"
  | "background"
  | "sky"
  | "skin"
  | "face_skin"
  | "eyes"
  | "eyebrows"
  | "lips"
  | "teeth"
  | "hair"
  | "clothing"
  | "depth";

function maskTypeToAiKind(type: LocalMaskLayer["type"]): AiMaskKind | null {
  switch (type) {
    case "ai_subject": return "subject";
    case "ai_background": return "background";
    case "ai_sky": return "sky";
    case "ai_skin": return "skin";
    case "ai_face_skin": return "face_skin";
    case "ai_eyes": return "eyes";
    case "ai_eyebrows": return "eyebrows";
    case "ai_lips": return "lips";
    case "ai_teeth": return "teeth";
    case "ai_hair": return "hair";
    case "ai_clothing": return "clothing";
    case "ai_depth": return "depth";
    default: return null;
  }
}

let cachedWebGL2Support: boolean | null = null;

export function isWebGL2ExportSupported(): boolean {
  if (cachedWebGL2Support !== null) return cachedWebGL2Support;
  if (typeof document === "undefined") return false;
  try {
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 4;
    const gl = c.getContext("webgl2");
    cachedWebGL2Support = Boolean(gl);
    c.width = 1;
    c.height = 1;
    return cachedWebGL2Support;
  } catch {
    cachedWebGL2Support = false;
    return false;
  }
}

function canDirectGpuJpeg(settings: ExportSettings, recipes?: ExportSettings[]): boolean {
  if (recipes && recipes.length > 1) return false;
  const s = recipes && recipes.length === 1 ? recipes[0] : settings;
  return (
    s.format === "jpeg" &&
    (s.colorSpace === "sRGB" || !s.colorSpace) &&
    !s.watermark?.enabled &&
    (s.outputSharpening === "none" || !s.outputSharpening) &&
    !s.limitFileSizeKb
  );
}

function computeTargetExportDims(srcW: number, srcH: number, s: ExportSettings): [number, number] {
  const mode = s.resizeMode === "none" && s.resizeLongEdge ? "long_edge" : s.resizeMode;
  if (!mode || mode === "none") return [srcW, srcH];
  const dontEnlarge = s.dontEnlarge !== false;
  let scale = 1.0;

  if (mode === "long_edge" && s.resizeLongEdge) {
    const long = Math.max(srcW, srcH);
    scale = s.resizeLongEdge / Math.max(1, long);
  } else if (mode === "short_edge" && s.resizeLongEdge) {
    const short = Math.min(srcW, srcH);
    scale = s.resizeLongEdge / Math.max(1, short);
  } else if (mode === "fit" && s.resizeWidth && s.resizeHeight) {
    scale = Math.min(s.resizeWidth / Math.max(1, srcW), s.resizeHeight / Math.max(1, srcH));
  } else if (mode === "megapixels" && s.resizeMegapixels) {
    const targetPx = s.resizeMegapixels * 1_000_000;
    scale = Math.sqrt(targetPx / Math.max(1, srcW * srcH));
  }
  if (dontEnlarge && scale > 1.0) scale = 1.0;
  return [Math.max(1, Math.round(srcW * scale)), Math.max(1, Math.round(srcH * scale))];
}

function loadImageUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load AI mask: ${url}`));
    img.src = url;
  });
}

async function fetchPreparedPacket(
  vcId: string,
  settings: ExportSettings,
  recipes: ExportSettings[] | undefined,
  maxTextureSize: number,
  seq: number,
  signal: AbortSignal
): Promise<PreparedPacket> {
  const res = await fetch(`${API_BASE}/api/export/gpu-prepare`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ vcId, settings, recipes, maxTextureSize, seq }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`GPU prepare failed (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength < 4) {
    throw new Error("Empty GPU prepare response");
  }
  const dv = new DataView(buf);
  const metaLen = dv.getUint32(0, true);
  const metaJson = new TextDecoder().decode(new Uint8Array(buf, 4, metaLen));
  const meta = JSON.parse(metaJson) as PreparedMeta;
  const payloadBytes = new Uint8Array(buf, 4 + metaLen);
  return { meta, payloadBytes };
}

async function postFinalizePayload(
  vcId: string,
  seq: number,
  settings: ExportSettings,
  recipes: ExportSettings[] | undefined,
  blob: Blob,
  payloadFormat: "direct_jpeg" | "raw_rgba" | "png",
  width: number,
  height: number,
  signal: AbortSignal
): Promise<{ outputs: string[]; skipped: number }> {
  const fd = new FormData();
  fd.append("vcId", vcId);
  fd.append("seq", String(seq));
  fd.append("settingsJson", JSON.stringify(settings));
  if (recipes && recipes.length > 0) {
    fd.append("recipesJson", JSON.stringify(recipes));
  }
  fd.append("payloadFormat", payloadFormat);
  fd.append("width", String(width));
  fd.append("height", String(height));
  fd.append("image", blob, payloadFormat === "direct_jpeg" ? "gpu.jpg" : payloadFormat === "raw_rgba" ? "gpu.rgba" : "gpu.png");
  const res = await fetch(`${API_BASE}/api/export/gpu-finalize`, {
    method: "POST",
    body: fd,
    signal,
  });
  if (!res.ok) {
    throw new Error(`GPU finalize failed (${res.status})`);
  }
  return (await res.json()) as { outputs: string[]; skipped: number };
}

async function postCpuFallback(
  vcId: string,
  seq: number,
  settings: ExportSettings,
  recipes: ExportSettings[] | undefined,
  signal: AbortSignal
): Promise<{ outputs: string[]; skipped: number }> {
  const res = await fetch(`${API_BASE}/api/export/gpu-fallback`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ vcId, settings, recipes, seq }),
    signal,
  });
  if (!res.ok) {
    throw new Error(`CPU fallback export failed (${res.status})`);
  }
  return (await res.json()) as { outputs: string[]; skipped: number };
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error("Canvas toBlob(image/jpeg) returned null"));
      },
      "image/jpeg",
      Math.max(0.1, Math.min(1.0, quality / 100))
    );
  });
}

function readCanvasRawRgba(canvas: HTMLCanvasElement): Uint8Array {
  const gl = canvas.getContext("webgl2");
  if (!gl) throw new Error("WebGL2 context unavailable for readPixels");
  const w = canvas.width;
  const h = canvas.height;
  const pixels = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  return pixels;
}

function stripCropForExportRender(recipe: EditRecipe): EditRecipe {
  return {
    ...recipe,
    crop: {
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      angleDeg: 0,
      rotate90: 0,
      flipH: false,
      flipV: false,
      aspectRatio: "free",
    },
  };
}

function itemHasBackendAi(recipe: EditRecipe | undefined | null): boolean {
  if (!recipe) return false;
  return Boolean(
    recipe.retouch?.enabled ||
      recipe.faceReshape?.enabled ||
      recipe.bodyReshape?.enabled ||
      recipe.backdropReplace?.enabled ||
      recipe.skyReplace?.enabled ||
      recipe.lensBlur?.enabled ||
      recipe.relighting?.enabled ||
      recipe.makeup?.enabled ||
      recipe.aiDenoise?.enabled ||
      recipe.colorTransfer?.enabled ||
      (recipe.healSpots?.length ?? 0) > 0
  );
}

function isTransientWorkerError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed") ||
    msg.includes("econnrefused") ||
    msg.includes("err_connection") ||
    msg.includes("(502)") ||
    msg.includes("(503)") ||
    msg.includes("(504)")
  );
}

async function waitForBackendHealthy(signal: AbortSignal, maxWaitMs = 12000): Promise<boolean> {
  const deadline = performance.now() + maxWaitMs;
  while (performance.now() < deadline && !signal.aborted) {
    try {
      const res = await fetch(`${API_BASE}/api/health`, { method: "GET", signal });
      if (res.ok) return true;
    } catch {
      // Worker still restarting
    }
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 600);
      const onAbort = () => {
        window.clearTimeout(timer);
        resolve();
      };
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }
  return false;
}

export async function runGpuBatchExport(opts: {
  items: CatalogItem[];
  settings: ExportSettings;
  recipes?: ExportSettings[];
  signal: AbortSignal;
  onProgress: (p: GpuExportProgress) => void;
}): Promise<GpuExportProgress> {
  const { items, settings, recipes, signal, onProgress } = opts;
  const jobId = `gpu_${Date.now().toString(36)}`;
  const recipeMult = recipes && recipes.length > 0 ? recipes.length : 1;
  const totalUnits = items.length * recipeMult;
  const startTime = performance.now();

  const canvas = document.createElement("canvas");
  canvas.width = 16;
  canvas.height = 16;
  const engine = new WebGLDevelopEngine(canvas);
  const maxTex = Math.min(8192, Math.max(2048, engine.getMaxTextureSize()));
  const directJpegMode = canDirectGpuJpeg(settings, recipes);
  const activeSingleSettings = recipes && recipes.length === 1 ? recipes[0] : settings;

  // Batch-level 3D LUT cache (zero redundant downloads/parses when exporting a preset batch)
  const lutCache = new Map<
    string,
    { size: number; data: Uint8Array; domainMin: [number, number, number]; domainMax: [number, number, number] } | null
  >();
  let currentLutPath = "";

  const outputs: string[] = [];
  const errors: Array<{ id: string; error: string }> = [];
  let completedUnits = 0;
  let lastEngineLabel = directJpegMode ? "GPU WebGL2 Turbo" : "GPU WebGL2";

  const emit = (status: GpuExportProgress["status"], filename: string): GpuExportProgress => {
    const elapsedMs = Math.max(1, performance.now() - startTime);
    const donePhotos = completedUnits / Math.max(1, recipeMult);
    const pps = donePhotos > 0 ? donePhotos / (elapsedMs / 1000) : 0;
    const remUnits = Math.max(0, totalUnits - completedUnits);
    const etaMs = completedUnits > 0 ? Math.round((elapsedMs / completedUnits) * remUnits) : 0;
    const snap: GpuExportProgress = {
      jobId,
      status,
      current: completedUnits,
      total: totalUnits,
      filename,
      engineLabel: lastEngineLabel,
      photosPerSec: Number(pps.toFixed(2)),
      elapsedMs: Math.round(elapsedMs),
      etaMs,
      outputs: [...outputs],
      errors: [...errors],
    };
    onProgress(snap);
    return snap;
  };

  // Phase 138: AI-Aware Sliding Window — serialize full-res AI exports (Prefetch=1) so DirectML
  // never races across concurrent threads or spikes RAM/VRAM; keep 2-3x concurrency for pure Develop!
  const batchHasAi = items.some((it) => itemHasBackendAi(it.recipe));
  const userConc = Math.max(1, Math.min(3, settings.concurrency ?? 2));
  const PREFETCH_WINDOW = batchHasAi ? 1 : userConc;
  const MAX_INFLIGHT_FINALIZE = batchHasAi ? 1 : 2;
  const prefetchQueue = new Map<number, Promise<PreparedPacket>>();
  const inflightFinalizes = new Set<Promise<void>>();

  const ensurePrefetch = (startIdx: number) => {
    const endIdx = Math.min(items.length, startIdx + PREFETCH_WINDOW);
    for (let j = startIdx; j < endIdx; j++) {
      if (!prefetchQueue.has(j) && !signal.aborted) {
        const p = fetchPreparedPacket(items[j].id, settings, recipes, maxTex, j + 1, signal);
        // Prevent unhandled rejection warnings if an earlier item triggers recovery & clears queue
        p.catch(() => {});
        prefetchQueue.set(j, p);
      }
    }
  };

  try {
    ensurePrefetch(0);

    for (let i = 0; i < items.length; i++) {
      if (signal.aborted) break;
      const item = items[i];
      const seq = i + 1;
      emit("running", item.fileName);
      if (PREFETCH_WINDOW > 1) {
        ensurePrefetch(i + 1);
      }

      const prepPromise =
        prefetchQueue.get(i) ??
        fetchPreparedPacket(item.id, settings, recipes, maxTex, seq, signal);
      prefetchQueue.delete(i);

      // Phase 138: Resilient per-item execution with Worker Health-Wait + Auto-Retry (up to 2 retries)
      let packet: PreparedPacket | null = null;
      let lastPrepErr: unknown = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (signal.aborted) break;
        try {
          packet =
            attempt === 0
              ? await prepPromise
              : await fetchPreparedPacket(item.id, settings, recipes, maxTex, seq, signal);
          lastPrepErr = null;
          break;
        } catch (err) {
          lastPrepErr = err;
          if (signal.aborted) break;
          if (isTransientWorkerError(err) && attempt < 2) {
            // Clear any poisoned prefetches from before worker restart and wait for /api/health
            prefetchQueue.clear();
            emit("running", `${item.fileName} (reconnecting...)`);
            const healthy = await waitForBackendHealthy(signal, 12000);
            if (!healthy || signal.aborted) break;
            continue;
          }
          break;
        }
      }

      try {
        if (lastPrepErr !== null || packet === null) {
          throw lastPrepErr ?? new Error("Prepare failed");
        }
        if (signal.aborted) break;

        // Backpressure: keep at most 2 finalize uploads in flight so RAM stays flat
        if (inflightFinalizes.size >= MAX_INFLIGHT_FINALIZE) {
          await Promise.race(inflightFinalizes);
        }

        if (packet.meta.fallback) {
          lastEngineLabel = "CPU 16-bit";
          const fbRes = await postCpuFallback(item.id, seq, settings, recipes, signal);
          outputs.push(...fbRes.outputs);
          completedUnits += recipeMult;
          emit("running", item.fileName);
          continue;
        }

        let blob: Blob;
        let payloadFmt: "direct_jpeg" | "raw_rgba" | "png";
        let outW = packet.meta.width ?? 1;
        let outH = packet.meta.height ?? 1;

        if (packet.meta.mode === "directml_ready") {
          lastEngineLabel = "DirectML GPU";
          const copy = new Uint8Array(packet.payloadBytes.byteLength);
          copy.set(packet.payloadBytes);
          blob = new Blob([copy], { type: "image/png" });
          payloadFmt = "png";
        } else {
          lastEngineLabel = directJpegMode ? "GPU WebGL2 Turbo" : "GPU WebGL2";
          const srcW = packet.meta.width ?? 1;
          const srcH = packet.meta.height ?? 1;
          const f16 = new Uint16Array(
            packet.payloadBytes.buffer,
            packet.payloadBytes.byteOffset,
            srcW * srcH * 3
          );

          // Render directly at target output dimensions in Direct GPU JPEG mode!
          if (directJpegMode) {
            [outW, outH] = computeTargetExportDims(srcW, srcH, activeSingleSettings);
          } else {
            outW = srcW;
            outH = srcH;
          }
          if (canvas.width !== outW || canvas.height !== outH) {
            canvas.width = outW;
            canvas.height = outH;
          }

          // Upload 3D .cube LUT (cached across batch)
          const lutPath = item.recipe.lut?.path && (item.recipe.lut.intensity ?? 1) > 0 ? item.recipe.lut.path : "";
          if (lutPath !== currentLutPath) {
            if (!lutPath) {
              engine.uploadLut3D(0, null);
              currentLutPath = "";
            } else {
              if (!lutCache.has(lutPath)) {
                try {
                  lutCache.set(lutPath, await studioApi.fetchLutData(lutPath));
                } catch {
                  lutCache.set(lutPath, null);
                }
              }
              const lut = lutCache.get(lutPath);
              if (lut) {
                engine.uploadLut3D(lut.size, lut.data, lut.domainMin, lut.domainMax);
                currentLutPath = lutPath;
              } else {
                engine.uploadLut3D(0, null);
                currentLutPath = "";
              }
            }
          }

          // Upload Local Masks (including v3 AI masks & Brush/Radial/Linear masks)
          const enabledMasks = (item.recipe.masks ?? []).filter((m) => m.enabled).slice(0, 8);
          if (enabledMasks.length > 0) {
            const aiImages: Record<string, HTMLImageElement> = {};
            const loads: Promise<void>[] = [];
            for (const m of enabledMasks) {
              const kind = maskTypeToAiKind(m.type);
              if (kind) {
                const pIdx = typeof m.personIndex === "number" && m.personIndex >= 0 ? m.personIndex : -1;
                const mapKey = pIdx >= 0 ? `${kind}:p${pIdx}` : kind;
                if (!aiImages[mapKey]) {
                  loads.push(
                    loadImageUrl(studioApi.aiMaskUrl(item.id, kind, pIdx))
                      .then((im) => {
                        aiImages[mapKey] = im;
                      })
                      .catch(() => {})
                  );
                }
              } else if (m.type === "ai_object" && m.objectBox && m.objectBox.w > 0.01 && m.objectBox.h > 0.01) {
                loads.push(
                  studioApi
                    .fetchObjectMask(item.id, m.objectBox)
                    .then((im) => {
                      aiImages[`object:${m.id}`] = im;
                    })
                    .catch(() => {})
                );
              }
            }
            if (loads.length > 0) await Promise.all(loads);
            const packed = packMasksToRgba(enabledMasks, aiImages, srcW, srcH);
            engine.uploadMaskPacks(packed.pack0, packed.pack1, packed.width, packed.height);
          } else {
            engine.clearMaskTextures();
          }

          engine.uploadFloat16Buffer(f16, srcW, srcH, Boolean(packet.meta.isLinear), true, 3);
          engine.setProfileParams(packet.meta.profileParams ?? null);
          const renderRecipe = packet.meta.cropApplied
            ? stripCropForExportRender(item.recipe)
            : item.recipe;
          engine.render(renderRecipe, "off", 0.5, false, srcW / Math.max(1, srcH), false);

          if (directJpegMode) {
            blob = await canvasToJpegBlob(canvas, activeSingleSettings.quality);
            payloadFmt = "direct_jpeg";
          } else {
            // Zero-PNG Raw RGBA gl.readPixels (~12ms instead of ~1200ms PNG encode!)
            const rgba = readCanvasRawRgba(canvas);
            const bufCopy = new Uint8Array(rgba.byteLength);
            bufCopy.set(rgba);
            blob = new Blob([bufCopy], { type: "application/octet-stream" });
            payloadFmt = "raw_rgba";
          }
        }

        // Launch Stage 3 finalize concurrently
        const itemFileName = item.fileName;
        const itemId = item.id;
        let pRef: Promise<void>;
        pRef = postFinalizePayload(
          itemId,
          seq,
          settings,
          recipes,
          blob,
          payloadFmt,
          outW,
          outH,
          signal
        )
          .then((fin) => {
            outputs.push(...fin.outputs);
            completedUnits += recipeMult;
            emit("running", itemFileName);
          })
          .catch((err) => {
            if (!signal.aborted) {
              errors.push({
                id: itemId,
                error: `${itemFileName}: ${err instanceof Error ? err.message : String(err)}`,
              });
              completedUnits += recipeMult;
              emit("running", itemFileName);
            }
          })
          .finally(() => {
            inflightFinalizes.delete(pRef);
          });
        inflightFinalizes.add(pRef);
      } catch (err) {
        if (signal.aborted) break;
        try {
          if (isTransientWorkerError(err)) {
            emit("running", `${item.fileName} (waiting for worker...)`);
            await waitForBackendHealthy(signal, 10000);
          }
          if (signal.aborted) break;
          lastEngineLabel = "CPU 16-bit";
          const fbRes = await postCpuFallback(item.id, seq, settings, recipes, signal);
          outputs.push(...fbRes.outputs);
          completedUnits += recipeMult;
          emit("running", item.fileName);
        } catch (fbErr) {
          errors.push({
            id: item.id,
            error: `${item.fileName}: ${err instanceof Error ? err.message : String(err)} (CPU fallback: ${fbErr instanceof Error ? fbErr.message : String(fbErr)})`,
          });
          completedUnits += recipeMult;
          emit("running", item.fileName);
        }
      }
    }

    if (inflightFinalizes.size > 0) {
      await Promise.all(inflightFinalizes);
    }

    const finalStatus: GpuExportProgress["status"] = signal.aborted
      ? "cancelled"
      : errors.length > 0
        ? "completed_with_errors"
        : "completed";
    return emit(finalStatus, "");
  } finally {
    engine.dispose();
    canvas.width = 1;
    canvas.height = 1;
  }
}
