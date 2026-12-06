/**
 * Phase 90: 3-Stage Pipelined Hybrid GPU Batch Export Runner.
 *
 * Overlaps:
 *   Stage 1 (Backend Prefetch): RAW Decode (Early Resize) + DirectML AI (Photo N+1)
 *   Stage 2 (Offscreen WebGL2): 16-bit RGB16F Develop Shader (~15-35ms)  (Photo N)
 *   Stage 3 (Backend Finalize): Multi-Recipe Resize, Sharpen, ColorSpace,
 *                               Watermark, EXIF, JPEG/WebP/PNG/TIFF8     (Photo N-1)
 *
 * Automatically falls back to CPU 16-bit for TIFF16, 2x AI Upscale, or unsupported contexts.
 */

import { API_BASE } from "../api/client";
import type { CatalogItem, EditRecipe, ExportSettings } from "../types/studio";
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

export function isWebGL2ExportSupported(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const c = document.createElement("canvas");
    c.width = 4;
    c.height = 4;
    const gl = c.getContext("webgl2");
    if (!gl) return false;
    const ext = gl.getExtension("EXT_color_buffer_float");
    const ok = Boolean(gl);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return ok && Boolean(ext || true);
  } catch {
    return false;
  }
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

async function postFinalizeBlob(
  vcId: string,
  seq: number,
  settings: ExportSettings,
  recipes: ExportSettings[] | undefined,
  blob: Blob,
  signal: AbortSignal
): Promise<{ outputs: string[]; skipped: number }> {
  const fd = new FormData();
  fd.append("vcId", vcId);
  fd.append("seq", String(seq));
  fd.append("settingsJson", JSON.stringify(settings));
  if (recipes && recipes.length > 0) {
    fd.append("recipesJson", JSON.stringify(recipes));
  }
  fd.append("image", blob, "gpu_frame.png");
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

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error("Canvas toBlob returned null"));
      },
      "image/png"
    );
  });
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

  const outputs: string[] = [];
  const errors: Array<{ id: string; error: string }> = [];
  let completedUnits = 0;
  let lastEngineLabel = "GPU WebGL2";

  const emit = (
    status: GpuExportProgress["status"],
    filename: string
  ): GpuExportProgress => {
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

  let pendingFinalize: Promise<void> | null = null;
  let nextPreparePromise: Promise<PreparedPacket> | null = null;

  try {
    if (items.length > 0 && !signal.aborted) {
      nextPreparePromise = fetchPreparedPacket(items[0].id, settings, recipes, maxTex, 1, signal);
    }

    for (let i = 0; i < items.length; i++) {
      if (signal.aborted) break;
      const item = items[i];
      const seq = i + 1;
      emit("running", item.fileName);

      // Start Stage 1 prefetch for Photo i+1 immediately in parallel
      const curPreparePromise =
        nextPreparePromise ?? fetchPreparedPacket(item.id, settings, recipes, maxTex, seq, signal);
      nextPreparePromise =
        i + 1 < items.length && !signal.aborted
          ? fetchPreparedPacket(items[i + 1].id, settings, recipes, maxTex, seq + 1, signal)
          : null;

      try {
        const packet = await curPreparePromise;
        if (signal.aborted) break;

        // Wait for previous finalize before queuing the next so memory stays bounded
        if (pendingFinalize) {
          await pendingFinalize;
          pendingFinalize = null;
        }

        if (packet.meta.fallback) {
          lastEngineLabel = "CPU 16-bit";
          const fbRes = await postCpuFallback(item.id, seq, settings, recipes, signal);
          outputs.push(...fbRes.outputs);
          completedUnits += recipeMult;
          emit("running", item.fileName);
          continue;
        }

        let pngBlob: Blob;
        if (packet.meta.mode === "directml_ready") {
          lastEngineLabel = "DirectML GPU";
          const copy = new Uint8Array(packet.payloadBytes.byteLength);
          copy.set(packet.payloadBytes);
          pngBlob = new Blob([copy], { type: "image/png" });
        } else {
          lastEngineLabel = "GPU WebGL2";
          const w = packet.meta.width ?? 1;
          const h = packet.meta.height ?? 1;
          const f16 = new Uint16Array(
            packet.payloadBytes.buffer,
            packet.payloadBytes.byteOffset,
            w * h * 3
          );
          if (canvas.width !== w || canvas.height !== h) {
            canvas.width = w;
            canvas.height = h;
          }
          engine.uploadFloat16Buffer(f16, w, h, Boolean(packet.meta.isLinear), true, 3);
          engine.setProfileParams(packet.meta.profileParams ?? null);
          const renderRecipe = packet.meta.cropApplied
            ? stripCropForExportRender(item.recipe)
            : item.recipe;
          engine.render(renderRecipe, "off", 0.5, false, w / Math.max(1, h), false);
          pngBlob = await canvasToPngBlob(canvas);
        }

        // Launch Stage 3 finalize in parallel while loop advances to Stage 2 of Photo i+1!
        const itemFileName = item.fileName;
        const itemId = item.id;
        pendingFinalize = postFinalizeBlob(itemId, seq, settings, recipes, pngBlob, signal)
          .then((fin) => {
            outputs.push(...fin.outputs);
            completedUnits += recipeMult;
            emit("running", itemFileName);
          })
          .catch((err) => {
            if (!signal.aborted) {
              errors.push({ id: itemId, error: `${itemFileName}: ${err instanceof Error ? err.message : String(err)}` });
              completedUnits += recipeMult;
              emit("running", itemFileName);
            }
          });
      } catch (err) {
        if (signal.aborted) break;
        errors.push({
          id: item.id,
          error: `${item.fileName}: ${err instanceof Error ? err.message : String(err)}`,
        });
        completedUnits += recipeMult;
        emit("running", item.fileName);
      }
    }

    if (pendingFinalize) {
      await pendingFinalize;
      pendingFinalize = null;
    }

    const finalStatus: GpuExportProgress["status"] = signal.aborted
      ? "cancelled"
      : errors.length > 0
        ? "completed_with_errors"
        : "completed";
    return emit(finalStatus, "");
  } finally {
    // Release 100% of GPU WebGL2 textures & buffers immediately
    engine.dispose();
    canvas.width = 1;
    canvas.height = 1;
  }
}
