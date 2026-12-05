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

export async function demosaicRawOnPc(params: {
  serverUrl: string;
  pin: string;
  blob: Blob;
  fileName: string;
  maxEdge?: number;
}): Promise<Blob> {
  const base = normalizeServerUrl(params.serverUrl);
  if (!base) throw new Error("PC Server URL is not configured");

  const form = new FormData();
  form.append("file", params.blob, params.fileName || "photo.dng");
  form.append("max_edge", String(params.maxEdge ?? 2560));

  const headers = buildPcHeaders(params.pin);
  delete headers.Accept;

  const res = await fetch(`${base}/api/mobile/demosaic-raw`, {
    method: "POST",
    headers,
    body: form,
  });
  if (!res.ok) {
    throw new Error(`PC 16-bit RAW Demosaic failed (HTTP ${res.status})`);
  }
  return res.blob();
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
