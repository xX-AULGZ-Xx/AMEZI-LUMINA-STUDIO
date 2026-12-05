/**
 * Pure-TypeScript EXIF Orientation (Tag 0x0112) Reader & Upright Canvas Normalizer.
 * Supports:
 *  - Little-Endian TIFF (II 2A 00: Canon .CR2, Sony .ARW, DNG, ORF)
 *  - Big-Endian TIFF (MM 00 2A: Nikon .NEF, Pentax .PEF)
 *  - Standard JPEG APP1 ("Exif\0\0")
 */

function readU16(data: Uint8Array, offset: number, littleEndian: boolean): number {
  if (offset < 0 || offset + 2 > data.length) return 0;
  return littleEndian
    ? data[offset] | (data[offset + 1] << 8)
    : (data[offset] << 8) | data[offset + 1];
}

function readU32(data: Uint8Array, offset: number, littleEndian: boolean): number {
  if (offset < 0 || offset + 4 > data.length) return 0;
  return littleEndian
    ? (data[offset] | (data[offset + 1] << 8) | (data[offset + 2] << 16) | (data[offset + 3] << 24)) >>> 0
    : ((data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8) | data[offset + 3]) >>> 0;
}

/**
 * Reads EXIF Orientation (Tag 0x0112, values 1..8) from IFD0 of a TIFF structure.
 */
export function readTiffOrientation(data: Uint8Array, tiffStart = 0): number {
  if (!data || tiffStart < 0 || tiffStart + 14 > data.length) return 1;
  const b0 = data[tiffStart];
  const b1 = data[tiffStart + 1];
  let littleEndian: boolean;
  if (b0 === 0x49 && b1 === 0x49) {
    littleEndian = true; // "II"
  } else if (b0 === 0x4d && b1 === 0x4d) {
    littleEndian = false; // "MM"
  } else {
    return 1;
  }

  const magic = readU16(data, tiffStart + 2, littleEndian);
  if (magic !== 42 && magic !== 0x52 && magic !== 0x55) return 1;

  const ifd0Rel = readU32(data, tiffStart + 4, littleEndian);
  const ifd0 = tiffStart + ifd0Rel;
  if (ifd0 < tiffStart + 8 || ifd0 + 2 > data.length) return 1;

  const entryCount = Math.min(256, readU16(data, ifd0, littleEndian));
  for (let i = 0; i < entryCount; i++) {
    const entry = ifd0 + 2 + i * 12;
    if (entry + 12 > data.length) break;
    const tag = readU16(data, entry, littleEndian);
    if (tag === 0x0112) {
      const val = readU16(data, entry + 8, littleEndian);
      return val >= 1 && val <= 8 ? val : 1;
    }
  }
  return 1;
}

/**
 * Reads EXIF Orientation (Tag 0x0112) from a JPEG buffer's APP1 ("Exif\0\0") segment.
 */
export function readJpegExifOrientation(data: Uint8Array): number {
  if (!data || data.length < 16) return 1;
  if (data[0] !== 0xff || data[1] !== 0xd8) return 1;

  let p = 2;
  const maxScan = Math.min(data.length, 262144);
  while (p < maxScan - 4) {
    if (data[p] !== 0xff) return 1;
    while (p < maxScan && data[p] === 0xff) p++;
    if (p >= maxScan) return 1;
    const marker = data[p++];
    if (marker === 0xda || marker === 0xd9) return 1; // SOS / EOI
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (p + 2 > maxScan) return 1;
    const segLen = (data[p] << 8) | data[p + 1];
    if (segLen < 2 || p + segLen > data.length) return 1;

    if (marker === 0xe1 && segLen >= 16) {
      // Check "Exif\0\0"
      if (
        data[p + 2] === 0x45 &&
        data[p + 3] === 0x78 &&
        data[p + 4] === 0x69 &&
        data[p + 5] === 0x66 &&
        data[p + 6] === 0x00 &&
        data[p + 7] === 0x00
      ) {
        return readTiffOrientation(data, p + 8);
      }
    }
    p += segLen;
  }
  return 1;
}

/**
 * Physically rotates a JPEG/image Blob into upright orientation (EXIF Orientation = 1)
 * using an offscreen 2D canvas. Used when a RAW file's embedded preview lacks the
 * parent RAW's portrait Orientation tag (common on Canon .CR2 & Nikon .NEF).
 */
export async function rotateBlobToUpright(blob: Blob, orientation: number): Promise<Blob> {
  if (orientation <= 1 || orientation > 8 || typeof document === "undefined") {
    return blob;
  }

  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Image decode failed during orientation normalize"));
      el.src = url;
    });

    const sw = img.naturalWidth;
    const sh = img.naturalHeight;
    if (sw <= 0 || sh <= 0) return blob;

    // Cap to 3200px during orientation bake to stay fast & safe on Android RAM
    const scale = Math.min(1, 3200 / Math.max(sw, sh));
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));

    const swapAxes = orientation >= 5 && orientation <= 8;
    const canvas = document.createElement("canvas");
    canvas.width = swapAxes ? dh : dw;
    canvas.height = swapAxes ? dw : dh;
    const ctx = canvas.getContext("2d");
    if (!ctx) return blob;

    switch (orientation) {
      case 2: // Flip H
        ctx.transform(-1, 0, 0, 1, dw, 0);
        break;
      case 3: // 180
        ctx.transform(-1, 0, 0, -1, dw, dh);
        break;
      case 4: // Flip V
        ctx.transform(1, 0, 0, -1, 0, dh);
        break;
      case 5: // Transpose
        ctx.transform(0, 1, 1, 0, 0, 0);
        break;
      case 6: // 90 CW
        ctx.transform(0, 1, -1, 0, dh, 0);
        break;
      case 7: // Transverse
        ctx.transform(0, -1, -1, 0, dh, dw);
        break;
      case 8: // 270 CW (90 CCW)
        ctx.transform(0, -1, 1, 0, 0, dw);
        break;
      default:
        break;
    }

    ctx.drawImage(img, 0, 0, dw, dh);
    const rotated = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), "image/jpeg", 0.94)
    );
    return rotated ?? blob;
  } catch {
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}
