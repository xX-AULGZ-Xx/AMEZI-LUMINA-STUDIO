/**
 * Full-Resolution Offscreen Render & Android Gallery Export Service.
 * Uses MobileDevelopRenderer (Desktop WebGL2 -> Lean Mobile GLES3 -> Canvas2D)
 * so export works reliably on every Android GPU.
 */

import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import type { EditRecipe } from "@studio-types/studio";
import { MobileDevelopRenderer } from "./mobileDevelopRenderer";

export function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // Do NOT set crossOrigin on blob:/data: URLs (causes Android WebView decode failures)
    if (/^https?:\/\//i.test(src) && !src.startsWith("http://localhost")) {
      img.crossOrigin = "anonymous";
    }
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image"));
    img.src = src;
  });
}

export async function renderRecipeToJpegBlob(
  imageUrl: string,
  recipe: EditRecipe,
  quality = 0.94,
  maxEdge = 4096
): Promise<Blob> {
  const img = await loadHtmlImage(imageUrl);
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;

  const renderer = new MobileDevelopRenderer(canvas);
  try {
    renderer.uploadImage(img, true);
    renderer.render(recipe, "off", w / h);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/jpeg", quality)
    );
    if (!blob) throw new Error("Failed to encode edited JPEG");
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

export async function saveJpegBlobToDevice(blob: Blob, fileName: string): Promise<string> {
  const safeName = fileName.replace(/\.[^.]+$/, "") + "_AMEZI.jpg";

  if (Capacitor.isNativePlatform()) {
    const base64Data = await blobToBase64(blob);
    const saved = await Filesystem.writeFile({
      path: `Pictures/AMEZI_Lumina/${safeName}`,
      data: base64Data,
      directory: Directory.ExternalStorage,
      recursive: true,
    });
    return saved.uri;
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return safeName;
}
