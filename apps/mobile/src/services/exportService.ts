/**
 * Full-Resolution / Resized Offscreen Render, Watermark & Android SAF / Gallery Export Service.
 */

import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import type { EditRecipe } from "@studio-types/studio";
import { ExportFolder } from "../plugins/exportFolder";
import type { ExportFormat, ExportSettings, WatermarkSettings } from "../types/mobile";
import { MobileDevelopRenderer } from "./mobileDevelopRenderer";
import { loadCubeLutById } from "./cubeLutService";
import { loadRaw16Buffer } from "./libraryDb";
import { applyWatermarkToCanvas } from "./watermarkService";

export function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (/^https?:\/\//i.test(src) && !src.startsWith("http://localhost")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image"));
    img.src = src;
  });
}

export interface ExportRenderOptions {
  maxEdge?: number; // 0 = original
  format?: ExportFormat;
  quality?: number; // 0.6..1.0
  watermark?: WatermarkSettings;
  /** Phase 145: Optional photoId to grade & export directly from cached 16-bit Linear RGB16F buffer. */
  photoId?: string;
}

function mimeForFormat(format: ExportFormat): { mime: string; ext: string } {
  if (format === "webp") return { mime: "image/webp", ext: "webp" };
  if (format === "png") return { mime: "image/png", ext: "png" };
  return { mime: "image/jpeg", ext: "jpg" };
}

export function computeExportDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxEdge: number,
  rotate90 = 0,
  crop?: { w?: number; h?: number }
): { w: number; h: number } {
  const normRot = ((Math.round(rotate90) % 360) + 360) % 360;
  const swap = normRot === 90 || normRot === 270;
  const rotW = swap ? naturalHeight : naturalWidth;
  const rotH = swap ? naturalWidth : naturalHeight;
  const cw = Math.max(0.05, Math.min(1, crop?.w ?? 1));
  const ch = Math.max(0.05, Math.min(1, crop?.h ?? 1));
  const croppedW = Math.max(1, rotW * cw);
  const croppedH = Math.max(1, rotH * ch);
  const effMax = maxEdge > 0 ? maxEdge : Math.max(croppedW, croppedH, 1);
  // Cap at 4096px max to protect Android mobile GPU/RAM
  const safeMax = Math.min(4096, effMax);
  const scale = Math.min(1, safeMax / Math.max(croppedW, croppedH, 1));
  return {
    w: Math.max(1, Math.round(croppedW * scale)),
    h: Math.max(1, Math.round(croppedH * scale)),
  };
}

export async function renderRecipeToJpegBlob(
  imageUrl: string,
  recipe: EditRecipe,
  quality = 0.94,
  maxEdge = 4096,
  options?: ExportRenderOptions
): Promise<Blob> {
  const raw16 = options?.photoId ? await loadRaw16Buffer(options.photoId).catch(() => null) : null;
  const img = raw16 ? null : await loadHtmlImage(imageUrl);
  const srcW = raw16 ? raw16.width : img!.naturalWidth;
  const srcH = raw16 ? raw16.height : img!.naturalHeight;
  const limitEdge = options?.maxEdge !== undefined ? options.maxEdge : maxEdge;
  const { w, h } = computeExportDimensions(
    srcW,
    srcH,
    limitEdge,
    recipe.crop?.rotate90 ?? 0,
    recipe.crop
  );

  const renderCanvas = document.createElement("canvas");
  renderCanvas.width = w;
  renderCanvas.height = h;

  const renderer = new MobileDevelopRenderer(renderCanvas);
  let outputCanvas: HTMLCanvasElement = renderCanvas;
  try {
    if (recipe.lut?.path && (recipe.lut.intensity ?? 1) > 0.001) {
      const parsedLut = await loadCubeLutById(recipe.lut.path).catch(() => null);
      if (parsedLut) renderer.setLut3D(parsedLut);
    }
    let uploaded16 = false;
    if (raw16) {
      uploaded16 = renderer.uploadFloat16Buffer(raw16.data, raw16.width, raw16.height, raw16.isLinear, raw16.channels);
    }
    if (!uploaded16) {
      const fallbackImg = img ?? (await loadHtmlImage(imageUrl));
      renderer.uploadImage(fallbackImg, true);
    }
    renderer.render(recipe, "off", w / h);

    // Composite watermark on a 2D canvas if enabled
    if (options?.watermark && options.watermark.mode !== "off") {
      const comp = document.createElement("canvas");
      comp.width = w;
      comp.height = h;
      const ctx = comp.getContext("2d");
      if (ctx) {
        ctx.drawImage(renderCanvas, 0, 0);
        await applyWatermarkToCanvas(comp, options.watermark);
        outputCanvas = comp;
      }
    }

    const fmt = options?.format ?? "jpeg";
    const { mime } = mimeForFormat(fmt);
    const q = options?.quality ?? quality;
    const blob = await new Promise<Blob | null>((resolve) =>
      outputCanvas.toBlob((b) => resolve(b), mime, q)
    );
    if (!blob) throw new Error(`Failed to encode edited ${fmt.toUpperCase()}`);
    return blob;
  } finally {
    renderer.dispose();
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Failed to read blob as base64"));
    reader.readAsDataURL(blob);
  });
}

export async function saveExportedBlob(
  blob: Blob,
  originalFileName: string,
  settings: ExportSettings
): Promise<string> {
  const { mime, ext } = mimeForFormat(settings.format);
  const safeName = originalFileName.replace(/\.[^.]+$/, "") + `_AMEZI.${ext}`;
  const cleanSub = (settings.subfolder || "").trim().replace(/[<>:"/\\|?*]+/g, "_");

  if (Capacitor.isNativePlatform()) {
    const base64Data = await blobToBase64(blob);

    // Custom Android SAF Folder Picker location
    if (settings.locationMode === "saf" && settings.safTreeUri) {
      const saved = await ExportFolder.saveFileToTree({
        treeUri: settings.safTreeUri,
        subfolder: cleanSub,
        fileName: safeName,
        mimeType: mime,
        base64Data,
      });
      return saved.fileName;
    }

    // Standard Android Public Roots (Pictures / DCIM / Download)
    const rootDir =
      settings.locationMode === "dcim"
        ? "DCIM"
        : settings.locationMode === "download"
          ? "Download"
          : "Pictures";
    const relFolder = cleanSub ? `${rootDir}/AMEZI_Lumina/${cleanSub}` : `${rootDir}/AMEZI_Lumina`;
    const saved = await Filesystem.writeFile({
      path: `${relFolder}/${safeName}`,
      data: base64Data,
      directory: Directory.ExternalStorage,
      recursive: true,
    });
    await ExportFolder.scanMediaFile(saved.uri);
    return `${relFolder}/${safeName}`;
  }

  // Browser fallback download
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return safeName;
}

export async function saveXmpPresetFile(
  xmpText: string,
  presetName: string,
  exportSettings?: ExportSettings
): Promise<string> {
  const safeBase = presetName.replace(/[<>:"/\\|?*]+/g, "_").trim() || "AMEZI_Preset";
  const fileName = `${safeBase}.xmp`;
  const blob = new Blob([xmpText], { type: "application/rdf+xml" });

  if (Capacitor.isNativePlatform()) {
    const base64Data = await blobToBase64(blob);
    if (exportSettings?.locationMode === "saf" && exportSettings.safTreeUri) {
      const saved = await ExportFolder.saveFileToTree({
        treeUri: exportSettings.safTreeUri,
        subfolder: "Presets",
        fileName,
        mimeType: "application/octet-stream",
        base64Data,
      });
      return saved.fileName;
    }
    const saved = await Filesystem.writeFile({
      path: `Download/AMEZI_Lumina_Presets/${fileName}`,
      data: base64Data,
      directory: Directory.ExternalStorage,
      recursive: true,
    });
    return saved.uri;
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return fileName;
}
