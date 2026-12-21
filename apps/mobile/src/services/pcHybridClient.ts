/**
 * Optional Hybrid PC Server Bridge (LAN / Tailscale).
 * Connects AMEZI Lumina Mobile to AMEZI Lumina Desktop Backend (:8765) for:
 * - Heavy AI Offload (LaMa Magic Eraser, AI Body Reshape, AI Denoise, 2x Upscale)
 * - Preset & EditRecipe Sync
 */

import type { MobilePreset } from "../types/mobile";
import { normalizeServerUrl } from "./immichService";

export function buildPcHeaders(pin: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(extra ?? {}),
  };
  if (pin.trim()) {
    headers["X-Studio-Pin"] = pin.trim();
  }
  return headers;
}

export async function testPcServerConnection(
  serverUrl: string,
  pin: string
): Promise<{ ok: boolean; version?: string; message: string }> {
  const base = normalizeServerUrl(serverUrl);
  if (!base) {
    return { ok: false, message: "Enter your PC LAN or Tailscale URL (e.g. http://192.168.1.50:8765)" };
  }
  try {
    const res = await fetch(`${base}/api/health`, {
      method: "GET",
      headers: buildPcHeaders(pin),
    });
    if (!res.ok) {
      return { ok: false, message: `PC Server returned HTTP ${res.status}` };
    }
    const data = (await res.json()) as { status?: string; version?: string };
    return {
      ok: true,
      version: data.version || "Desktop",
      message: `Connected to AMEZI PC Server (${data.version || "ready"})`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "PC Server unreachable (working offline)",
    };
  }
}

export async function syncPresetsFromPc(serverUrl: string, pin: string): Promise<MobilePreset[]> {
  const base = normalizeServerUrl(serverUrl);
  const res = await fetch(`${base}/api/presets`, {
    method: "GET",
    headers: buildPcHeaders(pin),
  });
  if (!res.ok) throw new Error(`Failed to fetch presets from PC (HTTP ${res.status})`);
  const data = (await res.json()) as {
    presets?: Array<{ id: string; name: string; category?: string; recipe?: Record<string, unknown> }>;
  };
  return (data.presets ?? []).slice(0, 40).map((p) => ({
    id: `pc_${p.id}`,
    name: p.name,
    category: p.category || "PC Sync",
    source: "pc_sync",
    recipePatch: (p.recipe ?? {}) as MobilePreset["recipePatch"],
  }));
}

export type PcAiOffloadMode = "portrait_retouch" | "ai_denoise" | "relight";

export async function offloadHeavyAiToPc(params: {
  serverUrl: string;
  pin: string;
  blob: Blob;
  fileName: string;
  mode: PcAiOffloadMode;
  strength?: number;
}): Promise<Blob> {
  const base = normalizeServerUrl(params.serverUrl);
  if (!base) throw new Error("PC Server URL is not configured");

  const form = new FormData();
  form.append("file", params.blob, params.fileName || "photo.jpg");
  form.append("mode", params.mode);
  form.append("strength", String(params.strength ?? 0.65));

  const headers = buildPcHeaders(params.pin);
  delete headers.Accept;

  const res = await fetch(`${base}/api/mobile/offload-ai`, {
    method: "POST",
    headers,
    body: form,
  });
  if (!res.ok) {
    throw new Error(`PC AI Offload failed (HTTP ${res.status})`);
  }
  return res.blob();
}

import type { Raw16BufferData } from "./libraryDb";

export interface PcDemosaicResult {
  previewBlob: Blob;
  raw16: Raw16BufferData | null;
}

async function inflateZlibBytes(compressed: Uint8Array): Promise<ArrayBuffer> {
  if (typeof DecompressionStream !== "function") {
    throw new Error("DecompressionStream not supported in this WebView");
  }
  const ds = new DecompressionStream("deflate");
  const writer = ds.writable.getWriter();
  await writer.write(compressed as BufferSource);
  await writer.close();
  return new Response(ds.readable).arrayBuffer();
}

export async function demosaicRawOnPc(params: {
  serverUrl: string;
  pin: string;
  blob: Blob;
  fileName: string;
  maxEdge?: number;
  requestFloat16?: boolean;
  signal?: AbortSignal;
}): Promise<PcDemosaicResult> {
  const base = normalizeServerUrl(params.serverUrl);
  if (!base) throw new Error("PC Server URL is not configured");

  const wantFloat16 = params.requestFloat16 !== false && typeof DecompressionStream === "function";
  const form = new FormData();
  form.append("file", params.blob, params.fileName || "photo.dng");
  form.append("max_edge", String(params.maxEdge ?? 2048));
  form.append("output_format", wantFloat16 ? "float16" : "jpeg");

  const headers = buildPcHeaders(params.pin);
  delete headers.Accept;

  const res = await fetch(`${base}/api/mobile/demosaic-raw`, {
    method: "POST",
    headers,
    body: form,
    signal: params.signal,
  });
  if (!res.ok) {
    throw new Error(`PC 16-bit RAW Demosaic failed (HTTP ${res.status})`);
  }

  const ct = (res.headers.get("content-type") ?? "").toLowerCase();
  const fmtHeader = (res.headers.get("x-amezi-raw-format") ?? "").toLowerCase();
  if (ct.includes("application/octet-stream") || fmtHeader === "amz2_rgb16f") {
    const ab = await res.arrayBuffer();
    const bytes = new Uint8Array(ab);
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x41 && // A
      bytes[1] === 0x4d && // M
      bytes[2] === 0x5a && // Z
      bytes[3] === 0x32    // 2
    ) {
      const view = new DataView(ab);
      const metaLen = view.getUint32(4, true);
      const metaStart = 8;
      const metaEnd = metaStart + metaLen;
      const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(metaStart, metaEnd))) as {
        width: number;
        height: number;
        channels: number;
        isLinear: boolean;
        compressed?: string;
        previewJpegLen: number;
        wbKelvin?: number | null;
        wbTint?: number | null;
      };
      const prevStart = metaEnd;
      const prevEnd = prevStart + (meta.previewJpegLen || 0);
      const previewBlob = new Blob([bytes.subarray(prevStart, prevEnd)], { type: "image/jpeg" });

      try {
        const f16Compressed = bytes.subarray(prevEnd);
        const rawBuf =
          meta.compressed === "zlib"
            ? await inflateZlibBytes(f16Compressed)
            : (f16Compressed.slice().buffer as ArrayBuffer);
        const u16 = new Uint16Array(rawBuf);
        const ch: 3 | 4 = meta.channels === 4 ? 4 : 3;
        if (u16.length === meta.width * meta.height * ch) {
          return {
            previewBlob,
            raw16: {
              width: meta.width,
              height: meta.height,
              channels: ch,
              isLinear: Boolean(meta.isLinear),
              wbKelvin: typeof meta.wbKelvin === "number" ? meta.wbKelvin : null,
              wbTint: typeof meta.wbTint === "number" ? meta.wbTint : null,
              data: u16,
            },
          };
        }
      } catch {
        // Safe fallback to the bundled Filmic 8-bit preview JPEG
      }
      return { previewBlob, raw16: null };
    }
  }

  // Legacy PC server returning plain image/jpeg
  return { previewBlob: await res.blob(), raw16: null };
}

export async function uploadPhotoToPc(params: {
  serverUrl: string;
  pin: string;
  blob: Blob;
  fileName: string;
  recipeJson?: string;
  pickFlag?: string;
  rating?: number;
  deviceName?: string;
  isBaked?: boolean;
}): Promise<{ ok: boolean; duplicate: boolean; fileName: string; itemId?: string | null }> {
  const base = normalizeServerUrl(params.serverUrl);
  if (!base) throw new Error("PC Server URL is not configured");

  const form = new FormData();
  form.append("file", params.blob, params.fileName || "MobilePhoto.jpg");
  form.append("recipe_json", params.recipeJson ?? "");
  form.append("pick_flag", params.pickFlag ?? "none");
  form.append("rating", String(params.rating ?? 0));
  form.append("device_name", params.deviceName ?? "AMEZI Mobile");
  form.append("is_baked", params.isBaked ? "true" : "false");

  const headers = buildPcHeaders(params.pin);
  delete headers.Accept;

  const res = await fetch(`${base}/api/mobile/upload-photo`, {
    method: "POST",
    headers,
    body: form,
  });
  if (!res.ok) {
    throw new Error(`Send to PC failed (HTTP ${res.status})`);
  }
  return (await res.json()) as { ok: boolean; duplicate: boolean; fileName: string; itemId?: string | null };
}
