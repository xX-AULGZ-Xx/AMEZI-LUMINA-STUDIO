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

export async function extractPreviewBlobFromFile(file: File): Promise<{ blob: Blob; isRaw: boolean }> {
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
    const jpeg = extractLargestEmbeddedJpegFromBuffer(buf);
    if (jpeg) {
      let previewBlob: Blob = new Blob([jpeg.buffer as ArrayBuffer], { type: "image/jpeg" });
      // Canon .CR2 and Nikon .NEF store portrait Orientation (6/8) in TIFF IFD0,
      // while the embedded JPEG preview is stored unrotated without Orientation!
      const rawOri = readTiffOrientation(buf);
      const jpegOri = readJpegExifOrientation(jpeg);
      if (rawOri > 1 && jpegOri <= 1) {
        previewBlob = await rotateBlobToUpright(previewBlob, rawOri);
      }
      return { blob: previewBlob, isRaw: true };
    }
    return { blob: file, isRaw: true };
  } catch {
    return { blob: file, isRaw: byName };
  }
}
