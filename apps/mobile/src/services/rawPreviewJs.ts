/**
 * Pure-TypeScript Embedded Full-Res JPEG Preview Extractor for Camera RAW files
 * (.ARW, .CR3, .CR2, .NEF, .DNG, .RAF, .ORF, .RW2, .PEF) imported from Gallery / File Picker.
 *
 * Detects RAW by BOTH filename extension AND binary magic bytes (TIFF II/MM, Canon CR3 ftypcrx, Fuji RAF),
 * and uses resilient SOI (FF D8 FF) -> SOS (FF DA) -> EOI (FF D9) scanning so Canon CR2/CR3 & Sony ARW
 * embedded full-res previews ALWAYS extract cleanly.
 */

import { readJpegExifOrientation, readTiffOrientation, rotateBlobToUpright } from "./imageOrientation";

const RAW_EXT_RE = /\.(arw|cr3|cr2|nef|dng|raf|orf|rw2|pef)$/i;

export function isRawFileName(name: string): boolean {
  return RAW_EXT_RE.test((name || "").trim());
}

export function isRawMagicBytes(data: Uint8Array): boolean {
  if (!data || data.length < 16) return false;
  // Already a standard JPEG (FF D8 FF) or PNG (89 50 4E 47) or WebP (RIFF..WEBP)
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return false;
  if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return false;

  // TIFF Little-Endian (CR2, ARW, DNG, ORF, RW2) or Big-Endian (NEF, PEF)
  if (
    (data[0] === 0x49 && data[1] === 0x49 && (data[2] === 0x2a || data[2] === 0x52 || data[2] === 0x55)) ||
    (data[0] === 0x4d && data[1] === 0x4d && data[2] === 0x00 && data[3] === 0x2a)
  ) {
    return true;
  }
  // Canon CR3 ISOBMFF ("ftypcrx ")
  if (
    data[4] === 0x66 && data[5] === 0x74 && data[6] === 0x79 && data[7] === 0x70 &&
    data[8] === 0x63 && data[9] === 0x72 && data[10] === 0x78
  ) {
    return true;
  }
  // Fujifilm RAF ("FUJIFILM")
  if (data[0] === 0x46 && data[1] === 0x55 && data[2] === 0x4a && data[3] === 0x49) {
    return true;
  }
  return false;
}

function findJpegEndStructured(data: Uint8Array, pos: number): number {
  const len = data.length;
  let p = pos;
  let sawSos = false;
  while (p < len - 1) {
    if (data[p] !== 0xff) {
      p++;
      continue;
    }
    while (p < len && data[p] === 0xff) p++;
    if (p >= len) return -1;
    const marker = data[p++];

    if (marker === 0xd9) return sawSos ? p : -1; // EOI
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      continue;
    }
    if (marker === 0xda) {
      sawSos = true;
      // Skip SOS header first (2-byte length)
      if (p + 1 < len) {
        const sosLen = (data[p] << 8) | data[p + 1];
        if (sosLen >= 2 && p + sosLen <= len) p += sosLen;
      }
      // Scan entropy-coded data until unescaped FF D9 (or next progressive scan FF DA)
      while (p < len - 1) {
        if (data[p] === 0xff) {
          const next = data[p + 1];
          if (next === 0xd9) return p + 2;
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            p += 2;
            continue;
          }
          if (next === 0xda || next === 0xc4 || next === 0xdb) {
            break; // Progressive JPEG extra scan — return to outer marker loop
          }
        }
        p++;
      }
      continue;
    }
    if (p + 1 >= len) return -1;
    const segLen = (data[p] << 8) | data[p + 1];
    if (segLen < 2 || p + segLen > len) return -1;
    p += segLen;
  }
  return -1;
}

/**
 * Fallback scanner for Canon CR2/CR3 previews that embed non-standard APP1/EXIF blocks:
 * looks for FF DA (SOS) within 128 KB of SOI, then finds the matching FF D9 (EOI).
 */
function findJpegEndFallback(data: Uint8Array, start: number): number {
  const maxEnd = Math.min(data.length, start + 16 * 1024 * 1024);
  const sosSearchLimit = Math.min(maxEnd - 2, start + 131072);
  let sosPos = -1;
  for (let p = start + 2; p < sosSearchLimit; p++) {
    if (data[p] === 0xff && data[p + 1] === 0xda) {
      sosPos = p + 2;
      break;
    }
  }
  if (sosPos < 0) return -1;
  for (let p = sosPos; p < maxEnd - 1; p++) {
    if (data[p] === 0xff && data[p + 1] === 0xd9) {
      return p + 2;
    }
  }
  return -1;
}

/**
 * Walks JPEG marker segments properly (skipping APP1/EXIF/MakerNote/DQT/DHT payloads by segLen)
 * so random 0xFF 0xC3 bytes inside Canon MakerNotes never cause false rejection.
 * Accepts only standard displayable RGB JPEGs (SOF0 0xC0 / SOF1 0xC1 / SOF2 0xC2)
 * and rejects Canon CR2 / DNG Lossless JPEG RAW Bayer strips (SOF3 0xC3).
 */
function isDisplayableRgbJpeg(data: Uint8Array, start: number, end: number): boolean {
  let p = start + 2;
  while (p < end - 1) {
    if (data[p] !== 0xff) return false;
    while (p < end && data[p] === 0xff) p++;
    if (p >= end) return false;
    const m = data[p++];

    if (m === 0xc3 || m === 0xc7 || m === 0xcb || m === 0xcf) {
      return false; // Lossless JPEG = RAW sensor data!
    }
    if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      return true; // Confirmed Baseline / Progressive RGB JPEG!
    }
    if (m === 0xda || m === 0xd9) return false;
    if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) continue;
    if (p + 1 >= end) return false;
    const segLen = (data[p] << 8) | data[p + 1];
    if (segLen < 2 || p + segLen > end) return false;
    p += segLen;
  }
  return false;
}

function readU16(data: Uint8Array, off: number, le: boolean): number {
  if (off < 0 || off + 2 > data.length) return 0;
  return le ? data[off] | (data[off + 1] << 8) : (data[off] << 8) | data[off + 1];
}

function readU32(data: Uint8Array, off: number, le: boolean): number {
  if (off < 0 || off + 4 > data.length) return 0;
  return le
    ? (data[off] | (data[off + 1] << 8) | (data[off + 2] << 16) | (data[off + 3] << 24)) >>> 0
    : ((data[off] << 24) | (data[off + 1] << 16) | (data[off + 2] << 8) | data[off + 3]) >>> 0;
}

function collectTiffJpegSlices(
  data: Uint8Array,
  tiffBase: number,
  ifdRel: number,
  le: boolean,
  out: Array<{ offset: number; length: number }>,
  depth = 0
): void {
  if (depth > 4) return;
  const pos = tiffBase + ifdRel;
  if (pos < tiffBase + 8 || pos + 2 > data.length) return;
  const count = readU16(data, pos, le);
  if (count <= 0 || count > 256) return;

  let jpgOff = -1;
  let jpgLen = -1;
  let stripOff = -1;
  let stripLen = -1;
  const subIfds: number[] = [];

  for (let i = 0; i < count; i++) {
    const e = pos + 2 + i * 12;
    if (e + 12 > data.length) break;
    const tag = readU16(data, e, le);
    const valCount = readU32(data, e + 4, le);
    const val = readU32(data, e + 8, le);

    if (tag === 0x0201) jpgOff = val;
    else if (tag === 0x0202) jpgLen = val;
    else if (tag === 0x0111 && valCount === 1) stripOff = val;
    else if (tag === 0x0117 && valCount === 1) stripLen = val;
    else if (tag === 0x014a) {
      if (valCount === 1) {
        subIfds.push(val);
      } else if (valCount > 1 && valCount <= 16) {
        const arrPos = tiffBase + val;
        for (let k = 0; k < valCount && arrPos + (k + 1) * 4 <= data.length; k++) {
          subIfds.push(readU32(data, arrPos + k * 4, le));
        }
      }
    }
  }

  if (jpgOff > 0 && jpgLen >= 2048) out.push({ offset: tiffBase + jpgOff, length: jpgLen });
  if (stripOff > 0 && stripLen >= 2048) out.push({ offset: tiffBase + stripOff, length: stripLen });
  for (const sub of subIfds) {
    collectTiffJpegSlices(data, tiffBase, sub, le, out, depth + 1);
  }
  const nextPtr = pos + 2 + count * 12;
  if (nextPtr + 4 <= data.length) {
    const nextIfd = readU32(data, nextPtr, le);
    if (nextIfd > 0 && nextIfd !== ifdRel) {
      collectTiffJpegSlices(data, tiffBase, nextIfd, le, out, depth + 1);
    }
  }
}

function findCr3PrvwSlice(
  data: Uint8Array,
  start: number,
  end: number,
  depth = 0
): { offset: number; length: number } | null {
  if (depth > 4) return null;
  let best: { offset: number; length: number } | null = null;
  let pos = start;
  while (pos + 8 <= end) {
    let size = readU32(data, pos, false);
    const type = String.fromCharCode(data[pos + 4], data[pos + 5], data[pos + 6], data[pos + 7]);
    let hdrLen = 8;
    if (size === 0) {
      size = end - pos;
    } else if (size === 1 && pos + 16 <= end) {
      size = readU32(data, pos + 12, false);
      hdrLen = 16;
    }
    if (size < hdrLen || pos + size > end) break;
    const pStart = pos + hdrLen;
    const pEnd = pos + size;

    if (type === "moov" || type === "trak" || type === "mdia") {
      const sub = findCr3PrvwSlice(data, pStart, pEnd, depth + 1);
      if (sub && (!best || sub.length > best.length)) best = sub;
    } else if (type === "uuid" && pStart + 16 < pEnd) {
      const sub = findCr3PrvwSlice(data, pStart + 16, pEnd, depth + 1);
      if (sub && (!best || sub.length > best.length)) best = sub;
    } else if (type === "PRVW" && pStart + 16 < pEnd) {
      const jpgSize = readU32(data, pStart + 12, false);
      const jpgOff = pStart + 16;
      if (jpgSize >= 2048 && jpgOff + jpgSize <= pEnd) {
        if (!best || jpgSize > best.length) best = { offset: jpgOff, length: jpgSize };
      }
    }
    pos += size;
  }
  return best;
}

/**
 * Fast structured header-guided RAW preview extractor:
 *  - Fujifilm .RAF (offset @ 0x54, len @ 0x58)
 *  - Canon .CR3 ISOBMFF (moov -> uuid -> PRVW)
 *  - TIFF IFD0/SubIFDs (.NEF Big-Endian MM, .CR2/.ARW/.DNG/.ORF/.RW2 Little-Endian II)
 */
export function extractStructuredEmbeddedJpegFromBuffer(data: Uint8Array): Uint8Array | null {
  if (!data || data.length < 64) return null;

  // 1. Fujifilm .RAF
  if (data[0] === 0x46 && data[1] === 0x55 && data[2] === 0x4a && data[3] === 0x49 && data.length >= 0x60) {
    const off = readU32(data, 0x54, false);
    const len = readU32(data, 0x58, false);
    if (off > 0 && len >= 2048 && off + len <= data.length && isDisplayableRgbJpeg(data, off, off + len)) {
      return data.slice(off, off + len);
    }
  }

  // 2. Canon .CR3 ISOBMFF
  if (
    data[4] === 0x66 && data[5] === 0x74 && data[6] === 0x79 && data[7] === 0x70 &&
    data[8] === 0x63 && data[9] === 0x72 && data[10] === 0x78
  ) {
    const cr3 = findCr3PrvwSlice(data, 0, data.length, 0);
    if (cr3 && isDisplayableRgbJpeg(data, cr3.offset, cr3.offset + cr3.length)) {
      return data.slice(cr3.offset, cr3.offset + cr3.length);
    }
  }

  // 3. TIFF IFD0 / SubIFD
  const le = data[0] === 0x49 && data[1] === 0x49;
  const be = data[0] === 0x4d && data[1] === 0x4d;
  if (le || be) {
    const ifd0 = readU32(data, 4, le);
    const slices: Array<{ offset: number; length: number }> = [];
    collectTiffJpegSlices(data, 0, ifd0, le, slices, 0);
    slices.sort((a, b) => b.length - a.length);
    for (const s of slices) {
      if (
        s.offset >= 0 &&
        s.length >= 2048 &&
        s.offset + s.length <= data.length &&
        data[s.offset] === 0xff &&
        data[s.offset + 1] === 0xd8 &&
        isDisplayableRgbJpeg(data, s.offset, s.offset + s.length)
      ) {
        return data.slice(s.offset, s.offset + s.length);
      }
    }
  }
  return null;
}

/**
 * Scans raw file bytes for embedded JPEG streams (FF D8 FF .. FF D9)
 * and returns the largest valid displayable RGB JPEG slice, or null if not found.
 */
export function extractLargestEmbeddedJpegFromBuffer(data: Uint8Array): Uint8Array | null {
  if (!data || data.length < 4096) return null;

  let bestStart = -1;
  let bestLen = 0;
  const len = data.length;
  let i = 0;

  while (i < len - 4) {
    if (data[i] === 0xff && data[i + 1] === 0xd8 && data[i + 2] === 0xff) {
      const m = data[i + 3];
      const validHeader = (m >= 0xe0 && m <= 0xef) || m === 0xdb || m === 0xc4 || m === 0xc0 || m === 0xc2;
      if (validHeader) {
        let end = findJpegEndStructured(data, i + 2);
        if (end < 0) {
          end = findJpegEndFallback(data, i);
        }
        if (end > i) {
          const segLen = end - i;
          if (segLen > bestLen && isDisplayableRgbJpeg(data, i, end)) {
            bestStart = i;
            bestLen = segLen;
          }
          // Step past SOI (not `end`) in case an EXIF APP1 wrapped a larger preview
          i += 4;
          continue;
        }
      }
    }
    i++;
  }

  if (bestStart >= 0 && bestLen >= 2048) {
    return data.slice(bestStart, bestStart + bestLen);
  }
  return null;
}

const ADOBE_GAMMA_LUT = new Float32Array(256);
const SRGB_ENCODE_LUT = new Uint8Array(1025);
(() => {
  const adobeGamma = 563.0 / 256.0;
  for (let i = 0; i < 256; i++) {
    ADOBE_GAMMA_LUT[i] = Math.pow(i / 255.0, adobeGamma);
  }
  for (let i = 0; i <= 1024; i++) {
    const lin = i / 1024.0;
    const s = lin <= 0.0031308 ? 12.92 * lin : 1.055 * Math.pow(lin, 1.0 / 2.4) - 0.055;
    SRGB_ENCODE_LUT[i] = Math.max(0, Math.min(255, Math.round(s * 255.0)));
  }
})();

/**
 * Phase 114: Detect whether an embedded RAW JPEG preview is encoded in Adobe RGB (1998).
 * Checks embedded ICC profile ASCII header, InteropIndex "R03"/"R98", and DCF 2.0 "_" filename.
 */
export function isAdobeRgbRawPreview(jpegBytes: Uint8Array | null | undefined, fileName?: string): boolean {
  let explicitSrgb = false;
  if (jpegBytes && jpegBytes.length > 16) {
    const scanLen = Math.min(jpegBytes.length, 65536);
    let ascii = "";
    for (let i = 0; i < scanLen; i++) {
      const ch = jpegBytes[i];
      ascii += ch >= 32 && ch <= 126 ? String.fromCharCode(ch) : " ";
    }
    const low = ascii.toLowerCase();
    if (low.includes("adobe rgb") || low.includes("adobergb")) {
      return true;
    }
    if (low.includes("srgb iec61966") || low.includes("srgb")) {
      explicitSrgb = true;
    }
    if (ascii.includes("R03")) {
      return true;
    }
    if (ascii.includes("R98")) {
      explicitSrgb = true;
    }
  }
  if (explicitSrgb) return false;
  return Boolean(fileName && fileName.startsWith("_"));
}

/**
 * Phase 114: Exact analytical Adobe RGB (1998) -> sRGB conversion on RGBA Uint8ClampedArray
 * with smooth gamut compression (neutral grays invariant, zero harsh green/cyan clipping).
 */
export function convertAdobeRgbPixelsToSrgb(rgba: Uint8ClampedArray): void {
  const t = 0.88;
  const span = 1.0 - t;
  for (let i = 0; i < rgba.length; i += 4) {
    const rAr = ADOBE_GAMMA_LUT[rgba[i]];
    const gAr = ADOBE_GAMMA_LUT[rgba[i + 1]];
    const bAr = ADOBE_GAMMA_LUT[rgba[i + 2]];

    let rLin = 1.3983557 * rAr - 0.3983557 * gAr;
    let gLin = gAr;
    let bLin = -0.0429383 * gAr + 1.0429383 * bAr;

    const ach = Math.max(1e-6, rLin, gLin, bLin);
    let dr = (ach - rLin) / ach;
    let dg = (ach - gLin) / ach;
    let db = (ach - bLin) / ach;
    if (dr > t) {
      const ov = dr - t;
      dr = t + span * (ov / (ov + span));
    }
    if (dg > t) {
      const ov = dg - t;
      dg = t + span * (ov / (ov + span));
    }
    if (db > t) {
      const ov = db - t;
      db = t + span * (ov / (ov + span));
    }
    rLin = Math.max(0, Math.min(1, ach * (1.0 - dr)));
    gLin = Math.max(0, Math.min(1, ach * (1.0 - dg)));
    bLin = Math.max(0, Math.min(1, ach * (1.0 - db)));

    rgba[i] = SRGB_ENCODE_LUT[(rLin * 1024 + 0.5) | 0];
    rgba[i + 1] = SRGB_ENCODE_LUT[(gLin * 1024 + 0.5) | 0];
    rgba[i + 2] = SRGB_ENCODE_LUT[(bLin * 1024 + 0.5) | 0];
  }
}

async function convertAdobeRgbBlobToSrgb(blob: Blob, maxEdge = 2560): Promise<Blob> {
  if (typeof document === "undefined") return blob;
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("adobe rgb decode failed"));
      el.src = url;
    });
    const longest = Math.max(img.naturalWidth, img.naturalHeight, 1);
    const sc = longest > maxEdge ? maxEdge / longest : 1;
    const w = Math.max(1, Math.round(img.naturalWidth * sc));
    const h = Math.max(1, Math.round(img.naturalHeight * sc));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return blob;
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    convertAdobeRgbPixelsToSrgb(imgData.data);
    ctx.putImageData(imgData, 0, 0);
    const converted = await new Promise<Blob | null>((res) =>
      canvas.toBlob((b) => res(b), "image/jpeg", 0.94)
    );
    return converted ?? blob;
  } catch {
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function extractPreviewBlobFromFile(
  file: File,
  options?: { autoRotateExif?: boolean }
): Promise<{ blob: Blob; isRaw: boolean }> {
  const autoRotateExif = options?.autoRotateExif ?? true;
  const byName = isRawFileName(file.name);
  // Read first 16 bytes quickly if filename doesn't have a RAW extension (Android picker sometimes strips it!)
  if (!byName && file.type && /^image\/(jpeg|jpg|png|webp|gif|heic|heif)$/i.test(file.type)) {
    return { blob: file, isRaw: false };
  }
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const isRaw = byName || isRawMagicBytes(buf);
    if (!isRaw) {
      return { blob: file, isRaw: false };
    }
    const jpeg =
      extractStructuredEmbeddedJpegFromBuffer(buf) ??
      extractLargestEmbeddedJpegFromBuffer(buf);
    if (jpeg) {
      let previewBlob: Blob = new Blob([jpeg.buffer as ArrayBuffer], { type: "image/jpeg" });
      if (autoRotateExif) {
        // Canon .CR2 and Nikon .NEF store portrait Orientation (6/8) in TIFF IFD0,
        // while the embedded JPEG preview is stored unrotated without Orientation!
        const rawOri = readTiffOrientation(buf);
        const jpegOri = readJpegExifOrientation(jpeg);
        if (rawOri > 1 && jpegOri <= 1) {
          previewBlob = await rotateBlobToUpright(previewBlob, rawOri);
        }
      }
      if (isAdobeRgbRawPreview(jpeg, file.name)) {
        previewBlob = await convertAdobeRgbBlobToSrgb(previewBlob);
      }
      return { blob: previewBlob, isRaw: true };
    }
    return { blob: file, isRaw: true };
  } catch {
    return { blob: file, isRaw: byName };
  }
}

/**
 * Creates a lightweight 320px JPEG thumbnail Blob (~15-25KB) for zero-lag Library/Tether grids.
 */
export async function createFastThumbnailBlob(blob: Blob, maxEdge = 320): Promise<Blob | null> {
  if (typeof document === "undefined") return null;
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("thumb decode failed"));
      el.src = url;
    });
    const longest = Math.max(img.naturalWidth, img.naturalHeight, 1);
    if (longest <= maxEdge) return null;
    const sc = maxEdge / longest;
    const w = Math.max(1, Math.round(img.naturalWidth * sc));
    const h = Math.max(1, Math.round(img.naturalHeight * sc));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), "image/jpeg", 0.78));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
