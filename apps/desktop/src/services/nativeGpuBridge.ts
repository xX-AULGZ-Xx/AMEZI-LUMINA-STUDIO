/**
 * Phase 149: Native Rust `wgpu` & Tauri v2 Bridge for AMEZI Lumina Studio.
 * Zero breaking changes to Electron mode: activates only when running inside Tauri v2.
 */

import type { EditRecipe } from "../types/studio";

export interface WgpuCapabilities {
  adapterName: string;
  backend: string;
  deviceType: string;
  float32Filterable: boolean;
  rgba16floatStorage: boolean;
  maxTextureDimension2d: number;
}

export interface WgpuDevelopParams {
  exposure: number;
  contrast: number;
  brightness: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  dehaze: number;
  vibrance: number;
  saturation: number;
  temperature: number;
  tint: number;
  isLinear: boolean;
  baseCurveMode: number;
  profileAmount: number;
  hasProfileLut: boolean;
  zoom: number;
  panX: number;
  panY: number;
  outputIsP3: boolean;
  outputIs10bit: boolean;
  processVersion: number;
  wbMat: number[];
}

interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

function getTauriInvoke(): TauriInternals["invoke"] | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  return w.__TAURI_INTERNALS__?.invoke ?? null;
}

export function isTauriRuntime(): boolean {
  return getTauriInvoke() !== null;
}

export async function getWgpuInfo(): Promise<WgpuCapabilities | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  try {
    return await invoke<WgpuCapabilities>("gpu_get_info");
  } catch {
    return null;
  }
}

export async function setWgpuVisible(visible: boolean): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  await invoke("gpu_set_visible", { visible });
}

export async function setWgpuViewportRect(
  x: number,
  y: number,
  width: number,
  height: number,
  dpr = window.devicePixelRatio || 1
): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  await invoke("gpu_set_viewport_rect", { x, y, width, height, dpr });
}

export async function setWgpuView(zoom: number, panX: number, panY: number): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  await invoke("gpu_set_view", { zoom, panX, panY });
}

export async function loadWgpuRawF16Url(
  url: string,
  width: number,
  height: number,
  channels: 3 | 4 = 3
): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  await invoke("gpu_load_raw_f16_url", { url, width, height, channels });
}

export function recipeToWgpuParams(
  recipe: EditRecipe,
  opts: { isLinear: boolean; hasProfileLut?: boolean; outputIsP3?: boolean; outputIs10bit?: boolean; wbMat?: number[] }
): WgpuDevelopParams {
  const b = recipe.basic;
  const bc = recipe.raw?.baseCurve ?? "film_standard";
  const baseCurveMode =
    bc === "linear" ? 0 : bc === "film_high_contrast" ? 2 : bc === "film_extra_shadow" ? 3 : 1;

  return {
    exposure: b.exposure ?? 0,
    contrast: b.contrast ?? 0,
    brightness: b.brightness ?? 0,
    highlights: b.highlights ?? 0,
    shadows: b.shadows ?? 0,
    whites: b.whites ?? 0,
    blacks: b.blacks ?? 0,
    dehaze: b.dehaze ?? 0,
    vibrance: b.vibrance ?? 0,
    saturation: b.saturation ?? 0,
    temperature: b.temperature ?? 5500,
    tint: b.tint ?? 0,
    isLinear: opts.isLinear,
    baseCurveMode,
    profileAmount: recipe.raw?.profileAmount ?? 1,
    hasProfileLut: Boolean(opts.hasProfileLut),
    zoom: 1,
    panX: 0,
    panY: 0,
    outputIsP3: Boolean(opts.outputIsP3),
    outputIs10bit: Boolean(opts.outputIs10bit),
    processVersion:
      recipe.raw?.processVersion === "v5" ? 5 : recipe.raw?.processVersion === "v6" ? 6 : 7,
    wbMat: opts.wbMat ?? [1, 0, 0, 0, 1, 0, 0, 0, 1],
  };
}

export async function pushWgpuRecipe(params: WgpuDevelopParams): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  await invoke("gpu_update_recipe", { paramsJson: JSON.stringify(params) });
}

export interface WgpuHistogram {
  r: number[];
  g: number[];
  b: number[];
  luma: number[];
  totalPixels: number;
  clipLowPct: number;
  clipHighPct: number;
}

export async function computeWgpuHistogram(): Promise<WgpuHistogram | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  try {
    return await invoke<WgpuHistogram>("gpu_compute_histogram");
  } catch {
    return null;
  }
}

export async function exportWgpuTiff16(
  outputPath: string
): Promise<{ ok: boolean; path: string; bytes: number; width: number; height: number } | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  return await invoke("gpu_export_tiff16", { outputPath });
}
