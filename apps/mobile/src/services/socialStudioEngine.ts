/**
 * Phase 106: Offline Print & Social Studio Engine for AMEZI Lumina Mobile.
 * 1:1 creative parity with Desktop Print & Social Studio v2:
 * - 12 Pro Frame Styles (Camera EXIF, Glass Blur, Ambient Color, Polaroid, Instax Wide,
 *   35mm Film, 120 Medium Format, Cinema 2.39, Editorial Mag, Gallery Mat, Double Rule, Minimal Thin)
 * - 12 Social Collage & Story Templates across 5 aspect ratios (4:5, 9:16, 1:1, 4:6, 6:4)
 * - Per-slot Pan X / Pan Y / Zoom + Top-Safe face framing + Solid / Glass Blur / Ambient backgrounds
 * - Persistent Built-in + Custom Presets in localStorage
 */

import type { MobilePhoto } from "../types/mobile";

export type FrameStyleId =
  | "camera_exif"
  | "glass_blur"
  | "ambient_color"
  | "polaroid"
  | "instax_wide"
  | "film_35mm"
  | "film_120"
  | "cinema_239"
  | "editorial_mag"
  | "gallery_mat"
  | "double_rule"
  | "minimal_thin";

export type ExifLayoutStyle = "leica_split" | "minimal_center";

export type CollageTemplateId =
  | "strip_4"
  | "strip_3"
  | "two_up_v"
  | "two_up_h"
  | "triptych_3"
  | "editorial_trio"
  | "hero_2bot"
  | "hero_3bot"
  | "grid_2x2"
  | "grid_2x3"
  | "grid_3x3"
  | "inset_overlap";

export type CollageAspectRatio = "4:5" | "9:16" | "1:1" | "4:6" | "6:4";
export type CollageBgMode = "solid" | "glass_blur" | "ambient_color";
export type CollageFramingMode = "fill_top" | "fill_center" | "fit";

export interface CollageSlotOffset {
  panX: number; // -100..100
  panY: number; // -100..100
  zoom: number; // 1.0..2.5
}

export interface ParsedPhotoExif {
  camera: string;
  lens: string;
  focal: string;
  aperture: string;
  shutter: string;
  iso: string;
}

export interface SocialFrameConfig {
  style: FrameStyleId;
  bgColor: string;
  textColor: string;
  paddingPct: number; // 2..18
  shadow: number; // 0..100
  cornerRadius: number; // 0..48
  fontScale: number; // 0.7..1.5
  showExif: boolean;
  exifLayout: ExifLayoutStyle;
  showCamera: boolean;
  showLens: boolean;
  showFocal: boolean;
  showAperture: boolean;
  showShutter: boolean;
  showIso: boolean;
  customTitle: string;
  customSubtitle: string;
  logoDataUrl: string | null;
}

export interface SocialCollageConfig {
  template: CollageTemplateId;
  aspectRatio: CollageAspectRatio;
  bgMode: CollageBgMode;
  bgColor: string;
  gapPx: number; // 0..48
  marginPct: number; // 0..14
  cornerRadius: number; // 0..40
  framing: CollageFramingMode;
  showCaption: boolean;
  captionText: string;
  showExifLine: boolean;
  slotOffsets: Record<number, CollageSlotOffset>;
}

export interface SocialPreset {
  id: string;
  name: string;
  mode: "frames" | "collage";
  builtin?: boolean;
  frameConfig?: Partial<SocialFrameConfig>;
  collageConfig?: Partial<SocialCollageConfig>;
}

export interface SlotRect {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FRAME_STYLES: Array<{ id: FrameStyleId; name: string; tag: string; darkDefault?: boolean }> = [
  { id: "camera_exif", name: "Camera EXIF", tag: "Leica Bar" },
  { id: "glass_blur", name: "Glass Blur", tag: "Frosted", darkDefault: true },
  { id: "ambient_color", name: "Ambient Color", tag: "Auto Tone", darkDefault: true },
  { id: "polaroid", name: "Polaroid", tag: "Instant" },
  { id: "instax_wide", name: "Instax Wide", tag: "Wide" },
  { id: "film_35mm", name: "35mm Film", tag: "Sprockets", darkDefault: true },
  { id: "film_120", name: "120 Medium", tag: "Rebate", darkDefault: true },
  { id: "cinema_239", name: "Cinema 2.39", tag: "Scope", darkDefault: true },
  { id: "editorial_mag", name: "Editorial Mag", tag: "Magazine" },
  { id: "gallery_mat", name: "Gallery Mat", tag: "Museum" },
  { id: "double_rule", name: "Double Rule", tag: "Fine Art" },
  { id: "minimal_thin", name: "Minimal Thin", tag: "Clean" },
];

export const COLLAGE_TEMPLATES: Array<{ id: CollageTemplateId; name: string; slots: number }> = [
  { id: "strip_4", name: "4-Cut Strip", slots: 4 },
  { id: "strip_3", name: "3-Cut Strip", slots: 3 },
  { id: "two_up_v", name: "2-Up Vertical", slots: 2 },
  { id: "two_up_h", name: "2-Up Side", slots: 2 },
  { id: "triptych_3", name: "3-Col Triptych", slots: 3 },
  { id: "editorial_trio", name: "Editorial Trio", slots: 3 },
  { id: "hero_2bot", name: "Hero + 2 Bot", slots: 3 },
  { id: "hero_3bot", name: "Hero + 3 Bot", slots: 4 },
  { id: "grid_2x2", name: "Grid 2×2", slots: 4 },
  { id: "grid_2x3", name: "Grid 2×3", slots: 6 },
  { id: "grid_3x3", name: "Grid 3×3", slots: 9 },
  { id: "inset_overlap", name: "Inset Overlap", slots: 3 },
];

export const DEFAULT_FRAME_CONFIG: SocialFrameConfig = {
  style: "camera_exif",
  bgColor: "#ffffff",
  textColor: "#111317",
  paddingPct: 6,
  shadow: 24,
  cornerRadius: 6,
  fontScale: 1.0,
  showExif: true,
  exifLayout: "leica_split",
  showCamera: true,
  showLens: true,
  showFocal: true,
  showAperture: true,
  showShutter: true,
  showIso: true,
  customTitle: "",
  customSubtitle: "",
  logoDataUrl: null,
};

export const DEFAULT_COLLAGE_CONFIG: SocialCollageConfig = {
  template: "strip_4",
  aspectRatio: "4:5",
  bgMode: "solid",
  bgColor: "#ffffff",
  gapPx: 18,
  marginPct: 6,
  cornerRadius: 10,
  framing: "fill_top",
  showCaption: true,
  captionText: "AMEZI LUMINA STUDIO",
  showExifLine: true,
  slotOffsets: {},
};

export const BUILTIN_SOCIAL_PRESETS: SocialPreset[] = [
  {
    id: "builtin_leica_white",
    name: "Leica EXIF White",
    mode: "frames",
    builtin: true,
    frameConfig: {
      style: "camera_exif",
      bgColor: "#ffffff",
      textColor: "#111317",
      paddingPct: 6,
      shadow: 18,
      cornerRadius: 4,
      showExif: true,
      exifLayout: "leica_split",
    },
  },
  {
    id: "builtin_glass_dark",
    name: "Glass Blur Dark",
    mode: "frames",
    builtin: true,
    frameConfig: {
      style: "glass_blur",
      bgColor: "#0e1014",
      textColor: "#f8fafc",
      paddingPct: 9,
      shadow: 55,
      cornerRadius: 18,
      showExif: true,
      exifLayout: "minimal_center",
    },
  },
  {
    id: "builtin_4cut_strip",
    name: "4-Cut Photo Strip",
    mode: "collage",
    builtin: true,
    collageConfig: {
      template: "strip_4",
      aspectRatio: "4:5",
      bgMode: "solid",
      bgColor: "#ffffff",
      gapPx: 16,
      marginPct: 6,
      cornerRadius: 8,
      showCaption: true,
    },
  },
  {
    id: "builtin_story_2up",
    name: "IG Story 2-Up",
    mode: "collage",
    builtin: true,
    collageConfig: {
      template: "two_up_v",
      aspectRatio: "9:16",
      bgMode: "glass_blur",
      bgColor: "#111317",
      gapPx: 20,
      marginPct: 5,
      cornerRadius: 16,
      showCaption: true,
    },
  },
];

const USER_PRESETS_KEY = "amezi.mobile.social.presets.v1";

export function loadUserSocialPresets(): SocialPreset[] {
  try {
    const raw = window.localStorage.getItem(USER_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SocialPreset[]) : [];
  } catch {
    return [];
  }
}

export function saveUserSocialPreset(preset: SocialPreset): SocialPreset[] {
  const cur = loadUserSocialPresets().filter((p) => p.id !== preset.id);
  const next = [preset, ...cur].slice(0, 24);
  try {
    window.localStorage.setItem(USER_PRESETS_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
  return next;
}

export function deleteUserSocialPreset(id: string): SocialPreset[] {
  const next = loadUserSocialPresets().filter((p) => p.id !== id);
  try {
    window.localStorage.setItem(USER_PRESETS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

/**
 * Extract structured EXIF fields from MobilePhoto.cameraModel & MobilePhoto.exifSummary
 * (e.g. "ISO 1250 · 165mm · f/2.8 · 1/125s · RF70-200mm F2.8L").
 */
export function parseMobilePhotoExif(photo?: Pick<MobilePhoto, "cameraModel" | "exifSummary"> | null): ParsedPhotoExif {
  const camera = (photo?.cameraModel || "").trim();
  const summary = (photo?.exifSummary || "").trim();
  let iso = "";
  let focal = "";
  let aperture = "";
  let shutter = "";
  let lens = "";

  if (summary) {
    const isoM = summary.match(/ISO\s*\d+/i);
    if (isoM) iso = isoM[0].toUpperCase().replace(/\s+/, " ");

    const apM = summary.match(/f\/\s*\d+(?:\.\d+)?/i);
    if (apM) aperture = apM[0].replace(/\s+/, "").toLowerCase();

    const shM = summary.match(/(?:1\/\d+(?:\.\d+)?|\d+(?:\.\d+)?)\s*(?:s|sec)\b/i);
    if (shM) shutter = shM[0].replace(/\s*sec\b/i, "s").replace(/\s+/g, "");

    const focM = summary.match(/\b\d{1,4}(?:\.\d+)?\s*mm\b/i);
    if (focM) focal = focM[0].replace(/\s+/g, "");

    // Any remaining segment with lens markers (RF/EF/FE/XF/Z/DG/Di/F1.4/etc.)
    const parts = summary
      .split(/[·•|,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of parts) {
      if (
        /^(ISO|f\/|\d+(?:\.\d+)?\s*mm|1\/\d+|\d+\s*s)/i.test(part) ||
        part.toLowerCase() === camera.toLowerCase()
      ) {
        continue;
      }
      if (part.length >= 4) {
        lens = part;
        break;
      }
    }
  }

  return { camera, lens, focal, aperture, shutter, iso };
}

export function getAspectDimensions(ratio: CollageAspectRatio, maxEdge: number): { width: number; height: number } {
  const map: Record<CollageAspectRatio, [number, number]> = {
    "4:5": [4, 5],
    "9:16": [9, 16],
    "1:1": [1, 1],
    "4:6": [4, 6],
    "6:4": [6, 4],
  };
  const [rw, rh] = map[ratio] ?? [4, 5];
  if (rw >= rh) {
    return { width: Math.round(maxEdge), height: Math.round((maxEdge * rh) / rw) };
  }
  return { width: Math.round((maxEdge * rw) / rh), height: Math.round(maxEdge) };
}

/**
 * Compute pixel-exact SlotRect[] for all 12 Collage templates.
 * Shared between renderCollageCanvas() and the interactive touch overlay so hits & drags align 1:1.
 */
export function computeCollageSlots(
  template: CollageTemplateId,
  canvasW: number,
  canvasH: number,
  gapPx: number,
  marginPct: number,
  footerH: number
): SlotRect[] {
  const m = Math.round(Math.min(canvasW, canvasH) * (marginPct / 100));
  const x0 = m;
  const y0 = m;
  const w = Math.max(16, canvasW - m * 2);
  const h = Math.max(16, canvasH - m * 2 - footerH);
  const g = Math.max(0, Math.round(gapPx));

  const grid = (rows: number, cols: number): SlotRect[] => {
    const cw = (w - g * (cols - 1)) / cols;
    const ch = (h - g * (rows - 1)) / rows;
    const out: SlotRect[] = [];
    let idx = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        out.push({
          index: idx++,
          x: x0 + c * (cw + g),
          y: y0 + r * (ch + g),
          w: cw,
          h: ch,
        });
      }
    }
    return out;
  };

  switch (template) {
    case "strip_4":
      return grid(4, 1);
    case "strip_3":
      return grid(3, 1);
    case "two_up_v":
      return grid(2, 1);
    case "two_up_h":
      return grid(1, 2);
    case "triptych_3":
      return grid(1, 3);
    case "grid_2x2":
      return grid(2, 2);
    case "grid_2x3":
      return grid(3, 2);
    case "grid_3x3":
      return grid(3, 3);
    case "editorial_trio": {
      const leftW = (w - g) * 0.56;
      const rightW = w - g - leftW;
      const rightH = (h - g) / 2;
      return [
        { index: 0, x: x0, y: y0, w: leftW, h },
        { index: 1, x: x0 + leftW + g, y: y0, w: rightW, h: rightH },
        { index: 2, x: x0 + leftW + g, y: y0 + rightH + g, w: rightW, h: rightH },
      ];
    }
    case "hero_2bot": {
      const topH = (h - g) * 0.62;
      const botH = h - g - topH;
      const botW = (w - g) / 2;
      return [
        { index: 0, x: x0, y: y0, w, h: topH },
        { index: 1, x: x0, y: y0 + topH + g, w: botW, h: botH },
        { index: 2, x: x0 + botW + g, y: y0 + topH + g, w: botW, h: botH },
      ];
    }
    case "hero_3bot": {
      const topH = (h - g) * 0.64;
      const botH = h - g - topH;
      const botW = (w - g * 2) / 3;
      return [
        { index: 0, x: x0, y: y0, w, h: topH },
        { index: 1, x: x0, y: y0 + topH + g, w: botW, h: botH },
        { index: 2, x: x0 + botW + g, y: y0 + topH + g, w: botW, h: botH },
        { index: 3, x: x0 + (botW + g) * 2, y: y0 + topH + g, w: botW, h: botH },
      ];
    }
    case "inset_overlap": {
      const insetW = w * 0.36;
      const insetH = h * 0.30;
      const pad = Math.max(12, Math.round(w * 0.035));
      return [
        { index: 0, x: x0, y: y0, w, h },
        { index: 1, x: x0 + pad, y: y0 + h - insetH - pad, w: insetW, h: insetH },
        { index: 2, x: x0 + w - insetW - pad, y: y0 + h - insetH - pad, w: insetW, h: insetH },
      ];
    }
  }
}

function sampleAmbientColor(img: HTMLImageElement | HTMLCanvasElement): string {
  try {
    const tmp = document.createElement("canvas");
    tmp.width = 16;
    tmp.height = 16;
    const ctx = tmp.getContext("2d");
    if (!ctx) return "#181a1f";
    ctx.drawImage(img, 0, 0, 16, 16);
    const data = ctx.getImageData(0, 0, 16, 16).data;
    let r = 0;
    let g = 0;
    let b = 0;
    const n = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
    }
    // Slightly darkened rich studio tone
    const rr = Math.round((r / n) * 0.58);
    const gg = Math.round((g / n) * 0.58);
    const bb = Math.round((b / n) * 0.58);
    return `rgb(${rr}, ${gg}, ${bb})`;
  } catch {
    return "#181a1f";
  }
}

function isLightHex(color: string): boolean {
  const m = color.match(/^#([0-9a-f]{6})$/i);
  if (!m) return false;
  const v = parseInt(m[1], 16);
  const r = (v >> 16) & 255;
  const g = (v >> 8) & 255;
  const b = v & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 145;
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawCoverImageInSlot(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | HTMLCanvasElement,
  slot: SlotRect,
  radius: number,
  framing: CollageFramingMode,
  offset?: CollageSlotOffset,
  strokeColor?: string
): void {
  const iw = "naturalWidth" in img ? img.naturalWidth : img.width;
  const ih = "naturalHeight" in img ? img.naturalHeight : img.height;
  if (iw <= 0 || ih <= 0) return;

  const zoom = Math.max(1.0, Math.min(2.5, offset?.zoom ?? 1.0));
  const panX = Math.max(-100, Math.min(100, offset?.panX ?? 0)) / 100;
  const panY = Math.max(-100, Math.min(100, offset?.panY ?? 0)) / 100;

  ctx.save();
  roundedRectPath(ctx, slot.x, slot.y, slot.w, slot.h, radius);
  ctx.clip();

  if (framing === "fit") {
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(slot.x, slot.y, slot.w, slot.h);
    const scale = Math.min(slot.w / iw, slot.h / ih) * zoom;
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = slot.x + (slot.w - dw) / 2 + panX * (slot.w * 0.35);
    const dy = slot.y + (slot.h - dh) / 2 + panY * (slot.h * 0.35);
    ctx.drawImage(img, dx, dy, dw, dh);
  } else {
    const scale = Math.max(slot.w / iw, slot.h / ih) * zoom;
    const dw = iw * scale;
    const dh = ih * scale;
    const maxPanX = Math.max(0, (dw - slot.w) / 2);
    const maxPanY = Math.max(0, (dh - slot.h) / 2);
    // fill_top biases vertical anchor slightly toward top (0.28) to keep portrait heads safe
    const baseAnchorY = framing === "fill_top" ? 0.28 : 0.5;
    const baseDy = slot.y - (dh - slot.h) * baseAnchorY;
    const dx = slot.x + (slot.w - dw) / 2 + panX * maxPanX;
    const dy = Math.max(slot.y + slot.h - dh, Math.min(slot.y, baseDy + panY * maxPanY));
    ctx.drawImage(img, dx, dy, dw, dh);
  }
  ctx.restore();

  if (strokeColor) {
    ctx.save();
    roundedRectPath(ctx, slot.x, slot.y, slot.w, slot.h, radius);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = Math.max(2, Math.round(slot.w * 0.012));
    ctx.stroke();
    ctx.restore();
  }
}

function drawBlurredBackground(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | HTMLCanvasElement,
  w: number,
  h: number
): void {
  const iw = "naturalWidth" in img ? img.naturalWidth : img.width;
  const ih = "naturalHeight" in img ? img.naturalHeight : img.height;
  if (iw <= 0 || ih <= 0) return;
  ctx.save();
  const blurPx = Math.max(14, Math.round(Math.max(w, h) * 0.028));
  ctx.filter = `blur(${blurPx}px) brightness(0.68) saturate(1.18)`;
  const scale = Math.max((w + blurPx * 4) / iw, (h + blurPx * 4) / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  ctx.filter = "none";
  ctx.fillStyle = "rgba(10, 12, 16, 0.24)";
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function buildExifStrings(config: SocialFrameConfig, exif: ParsedPhotoExif): { left: string; right: string } {
  const leftParts: string[] = [];
  if (config.customTitle.trim()) {
    leftParts.push(config.customTitle.trim());
  } else {
    if (config.showCamera && exif.camera) leftParts.push(exif.camera);
    if (config.showLens && exif.lens) leftParts.push(exif.lens);
  }
  const rightParts: string[] = [];
  if (config.customSubtitle.trim()) {
    rightParts.push(config.customSubtitle.trim());
  } else {
    if (config.showFocal && exif.focal) rightParts.push(exif.focal);
    if (config.showAperture && exif.aperture) rightParts.push(exif.aperture);
    if (config.showShutter && exif.shutter) rightParts.push(exif.shutter);
    if (config.showIso && exif.iso) rightParts.push(exif.iso);
  }
  return {
    left: leftParts.join(" · ") || "AMEZI LUMINA STUDIO",
    right: rightParts.join("  ·  "),
  };
}

/**
 * Render any of the 12 Pro Frame Styles onto an offscreen/target Canvas2D.
 */
export function renderFramedCanvas(
  img: HTMLImageElement | HTMLCanvasElement,
  config: SocialFrameConfig,
  exif: ParsedPhotoExif,
  maxEdge = 1440,
  targetCanvas?: HTMLCanvasElement,
  logoImg?: HTMLImageElement | null
): HTMLCanvasElement {
  const iw = "naturalWidth" in img ? img.naturalWidth : img.width;
  const ih = "naturalHeight" in img ? img.naturalHeight : img.height;
  const canvas = targetCanvas || document.createElement("canvas");
  if (iw <= 0 || ih <= 0) return canvas;

  const isCinema = config.style === "cinema_239";
  const effectiveAspect = isCinema ? 2.39 : iw / ih;

  const padFrac = Math.max(0.015, Math.min(0.22, config.paddingPct / 100));
  let sideMult = 1.0;
  let topMult = 1.0;
  let bottomMult = config.showExif ? 2.15 : 1.0;

  if (config.style === "polaroid") {
    sideMult = 1.1;
    topMult = 1.1;
    bottomMult = 3.4;
  } else if (config.style === "instax_wide") {
    sideMult = 1.15;
    topMult = 1.0;
    bottomMult = 2.85;
  } else if (config.style === "gallery_mat") {
    sideMult = 1.9;
    topMult = 1.9;
    bottomMult = 2.3;
  } else if (config.style === "minimal_thin") {
    sideMult = 0.45;
    topMult = 0.45;
    bottomMult = config.showExif ? 1.55 : 0.45;
  } else if (config.style === "film_35mm") {
    sideMult = 0.55;
    topMult = 1.65;
    bottomMult = 1.95;
  } else if (config.style === "film_120") {
    sideMult = 1.05;
    topMult = 1.25;
    bottomMult = 1.75;
  } else if (config.style === "editorial_mag") {
    sideMult = 1.2;
    topMult = 1.85;
    bottomMult = 2.35;
  }

  // Fit photo + margins inside maxEdge
  const baseUnit = maxEdge * padFrac;
  const padL = Math.round(baseUnit * sideMult);
  const padR = padL;
  const padT = Math.round(baseUnit * topMult);
  const padB = Math.round(baseUnit * bottomMult);

  let photoW = maxEdge - padL - padR;
  let photoH = Math.round(photoW / effectiveAspect);
  if (photoH + padT + padB > maxEdge) {
    photoH = Math.max(64, maxEdge - padT - padB);
    photoW = Math.round(photoH * effectiveAspect);
  }

  const cw = Math.max(120, photoW + padL + padR);
  const ch = Math.max(120, photoH + padT + padB);
  canvas.width = cw;
  canvas.height = ch;

  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  // 1. Background fill
  if (config.style === "glass_blur") {
    drawBlurredBackground(ctx, img, cw, ch);
  } else if (config.style === "ambient_color") {
    ctx.fillStyle = sampleAmbientColor(img);
    ctx.fillRect(0, 0, cw, ch);
  } else if (config.style === "film_35mm" || config.style === "film_120" || config.style === "cinema_239") {
    ctx.fillStyle = config.bgColor === "#ffffff" ? "#0d0f12" : config.bgColor;
    ctx.fillRect(0, 0, cw, ch);
  } else {
    ctx.fillStyle = config.bgColor;
    ctx.fillRect(0, 0, cw, ch);
  }

  // 2. Film sprockets / Double rule / Editorial header accents
  const darkSurface =
    config.style === "glass_blur" ||
    config.style === "ambient_color" ||
    config.style === "film_35mm" ||
    config.style === "film_120" ||
    config.style === "cinema_239" ||
    !isLightHex(config.bgColor);
  const effectiveText =
    config.style === "glass_blur" ||
    config.style === "ambient_color" ||
    config.style === "film_35mm" ||
    config.style === "film_120" ||
    config.style === "cinema_239"
      ? "#f1f5f9"
      : config.textColor;

  if (config.style === "film_35mm") {
    const holeW = Math.max(10, Math.round(cw * 0.022));
    const holeH = Math.max(14, Math.round(padT * 0.44));
    const step = Math.round(holeW * 2.1);
    ctx.fillStyle = "#e2e8f0";
    for (let x = Math.round(step * 0.4); x < cw - holeW; x += step) {
      roundedRectPath(ctx, x, Math.round((padT - holeH) * 0.46), holeW, holeH, 3);
      ctx.fill();
      roundedRectPath(ctx, x, ch - Math.round((padB + holeH) * 0.56), holeW, holeH, 3);
      ctx.fill();
    }
  } else if (config.style === "film_120") {
    ctx.save();
    ctx.fillStyle = "#f59e0b";
    ctx.font = `700 ${Math.max(11, Math.round(cw * 0.014))}px monospace`;
    ctx.textBaseline = "middle";
    ctx.fillText("KODAK PORTRA 400 · 120", padL, Math.round(padT * 0.5));
    ctx.textAlign = "right";
    ctx.fillText("12A ▶", cw - padR, Math.round(padT * 0.5));
    ctx.restore();
  } else if (config.style === "editorial_mag") {
    ctx.save();
    ctx.fillStyle = effectiveText;
    ctx.font = `800 ${Math.max(14, Math.round(cw * 0.028 * config.fontScale))}px Georgia, serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText((config.customTitle.trim() || "AMEZI LUMINA").toUpperCase(), cw / 2, Math.round(padT * 0.52));
    ctx.restore();
  } else if (config.style === "double_rule") {
    ctx.save();
    const inset = Math.max(8, Math.round(padL * 0.35));
    ctx.strokeStyle = darkSurface ? "rgba(255,255,255,0.28)" : "rgba(17,19,23,0.22)";
    ctx.lineWidth = Math.max(1, Math.round(cw * 0.0018));
    ctx.strokeRect(inset, inset, cw - inset * 2, ch - inset * 2);
    ctx.strokeRect(inset + 5, inset + 5, cw - (inset + 5) * 2, ch - (inset + 5) * 2);
    ctx.restore();
  }

  // 3. Draw main photo with optional drop shadow + corner radius
  const radius = Math.round((config.cornerRadius / 1000) * Math.max(cw, ch));
  if (config.shadow > 0) {
    ctx.save();
    ctx.shadowColor = darkSurface ? "rgba(0,0,0,0.68)" : "rgba(15,23,42,0.28)";
    ctx.shadowBlur = Math.round((config.shadow / 100) * Math.max(cw, ch) * 0.045);
    ctx.shadowOffsetY = Math.round((config.shadow / 100) * Math.max(cw, ch) * 0.015);
    ctx.fillStyle = "#000";
    roundedRectPath(ctx, padL, padT, photoW, photoH, radius);
    ctx.fill();
    ctx.restore();
  }

  drawCoverImageInSlot(
    ctx,
    img,
    { index: 0, x: padL, y: padT, w: photoW, h: photoH },
    radius,
    isCinema ? "fill_center" : "fill_top"
  );

  // 4. Optional EXIF / Footer Typography + Logo
  if (config.showExif) {
    const { left, right } = buildExifStrings(config, exif);
    const footerTop = padT + photoH;
    const footerCenterY = footerTop + padB * 0.52;
    const primarySize = Math.max(12, Math.round(cw * 0.019 * config.fontScale));
    const secondarySize = Math.max(10, Math.round(cw * 0.015 * config.fontScale));

    ctx.save();
    ctx.textBaseline = "middle";
    if (config.exifLayout === "leica_split") {
      ctx.fillStyle = effectiveText;
      ctx.font = `700 ${primarySize}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = "left";
      ctx.fillText(left, padL, footerCenterY);

      if (right) {
        ctx.fillStyle = darkSurface ? "rgba(226,232,240,0.78)" : "rgba(51,65,85,0.78)";
        ctx.font = `500 ${secondarySize}px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = "right";
        ctx.fillText(right, cw - padR, footerCenterY);
      }
    } else {
      ctx.textAlign = "center";
      ctx.fillStyle = effectiveText;
      ctx.font = `700 ${primarySize}px system-ui, -apple-system, sans-serif`;
      const y1 = right ? footerCenterY - secondarySize * 0.65 : footerCenterY;
      ctx.fillText(left, cw / 2, y1);
      if (right) {
        ctx.fillStyle = darkSurface ? "rgba(226,232,240,0.78)" : "rgba(51,65,85,0.78)";
        ctx.font = `500 ${secondarySize}px system-ui, -apple-system, sans-serif`;
        ctx.fillText(right, cw / 2, footerCenterY + primarySize * 0.68);
      }
    }

    if (logoImg && logoImg.naturalWidth > 0) {
      const lh = Math.max(18, Math.round(padB * 0.42));
      const lw = Math.round((logoImg.naturalWidth / logoImg.naturalHeight) * lh);
      const lx = config.exifLayout === "leica_split" ? cw / 2 - lw / 2 : padL;
      ctx.drawImage(logoImg, lx, footerCenterY - lh / 2, lw, lh);
    }
    ctx.restore();
  }

  return canvas;
}

/**
 * Render any of the 12 Social Collage & Story templates onto a Canvas2D.
 */
export function renderCollageCanvas(
  images: Array<HTMLImageElement | HTMLCanvasElement>,
  config: SocialCollageConfig,
  primaryExif: ParsedPhotoExif,
  maxEdge = 1440,
  targetCanvas?: HTMLCanvasElement
): { canvas: HTMLCanvasElement; slots: SlotRect[] } {
  const { width: cw, height: ch } = getAspectDimensions(config.aspectRatio, maxEdge);
  const canvas = targetCanvas || document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;

  const ctx = canvas.getContext("2d");
  const footerH = config.showCaption || config.showExifLine ? Math.round(ch * 0.085) : 0;
  const scaledGap = Math.round((config.gapPx / 1200) * Math.max(cw, ch));
  const slots = computeCollageSlots(config.template, cw, ch, scaledGap, config.marginPct, footerH);
  if (!ctx) return { canvas, slots };

  // 1. Background
  const leadImg = images[0];
  if (config.bgMode === "glass_blur" && leadImg) {
    drawBlurredBackground(ctx, leadImg, cw, ch);
  } else if (config.bgMode === "ambient_color" && leadImg) {
    ctx.fillStyle = sampleAmbientColor(leadImg);
    ctx.fillRect(0, 0, cw, ch);
  } else {
    ctx.fillStyle = config.bgColor;
    ctx.fillRect(0, 0, cw, ch);
  }

  const darkSurface = config.bgMode !== "solid" || !isLightHex(config.bgColor);
  const radius = Math.round((config.cornerRadius / 1000) * Math.max(cw, ch));

  // 2. Draw each slot
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    const img = images.length > 0 ? images[i % images.length] : null;
    if (!img) {
      ctx.save();
      roundedRectPath(ctx, slot.x, slot.y, slot.w, slot.h, radius);
      ctx.fillStyle = darkSurface ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.08)";
      ctx.fill();
      ctx.restore();
      continue;
    }
    const isInsetOverlay = config.template === "inset_overlap" && i > 0;
    drawCoverImageInSlot(
      ctx,
      img,
      slot,
      radius,
      config.framing,
      config.slotOffsets[i],
      isInsetOverlay ? (darkSurface ? "rgba(255,255,255,0.85)" : "#ffffff") : undefined
    );
  }

  // 3. Footer caption & EXIF line
  if (footerH > 0) {
    const fy = ch - footerH * 0.56;
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const titleSize = Math.max(12, Math.round(cw * 0.024));
    const subSize = Math.max(10, Math.round(cw * 0.017));

    if (config.showCaption && config.captionText.trim()) {
      ctx.fillStyle = darkSurface ? "#f8fafc" : "#111317";
      ctx.font = `800 ${titleSize}px system-ui, -apple-system, sans-serif`;
      ctx.fillText(config.captionText.trim(), cw / 2, config.showExifLine ? fy - subSize * 0.6 : fy);
    }

    if (config.showExifLine) {
      const exifBits = [
        primaryExif.camera,
        primaryExif.focal,
        primaryExif.aperture,
        primaryExif.shutter,
        primaryExif.iso,
      ].filter(Boolean);
      if (exifBits.length > 0) {
        ctx.fillStyle = darkSurface ? "rgba(226,232,240,0.75)" : "rgba(71,85,105,0.82)";
        ctx.font = `500 ${subSize}px system-ui, -apple-system, sans-serif`;
        ctx.fillText(exifBits.join("  ·  "), cw / 2, config.showCaption ? fy + titleSize * 0.65 : fy);
      }
    }
    ctx.restore();
  }

  return { canvas, slots };
}

export function exportCanvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.94): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Failed to encode JPEG from Social Studio canvas"));
      },
      "image/jpeg",
      quality
    );
  });
}
