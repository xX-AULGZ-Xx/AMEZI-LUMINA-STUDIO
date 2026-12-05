/**
 * Pure-TypeScript Embedded Full-Res JPEG Preview Extractor for Camera RAW files
 * (.ARW, .CR3, .CR2, .NEF, .DNG, .RAF, .ORF, .RW2, .PEF) imported from Gallery / File Picker.
 */

const RAW_EXT_RE = /\.(arw|cr3|cr2|nef|dng|raf|orf|rw2|pef)$/i;

export function isRawFileName(name: string): boolean {
  return RAW_EXT_RE.test((name || "").trim());
}

function findJpegEnd(data: Uint8Array, pos: number): number {
  const len = data.length;
  let p = pos;
  while (p < len - 1) {
    if (data[p] !== 0xff) {
      p++;
      continue;
    }
    while (p < len && data[p] === 0xff) p++;
    if (p >= len) return -1;
    const marker = data[p++];

    if (marker === 0xd9) return p; // EOI
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8) || marker === 0x01) {
      continue;
    }
    if (marker === 0xda) {
      // Entropy-coded scan data until unescaped FF D9
      while (p < len - 1) {
        if (data[p] === 0xff) {
          const next = data[p + 1];
          if (next === 0xd9) return p + 2;
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            p += 2;
            continue;
          }
        }
        p++;
      }
      return -1;
    }
    if (p + 1 >= len) return -1;
    const segLen = (data[p] << 8) | data[p + 1];
    if (segLen < 2 || p + segLen > len) return -1;
    p += segLen;
  }
  return -1;
}

/**
 * Scans raw file bytes for embedded JPEG streams (FF D8 FF .. FF D9)
 * and returns the largest valid embedded JPEG slice, or null if not found.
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
        const end = findJpegEnd(data, i + 2);
        if (end > i) {
          const segLen = end - i;
          if (segLen > bestLen) {
            bestStart = i;
            bestLen = segLen;
          }
          i = end;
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
  const isRaw = isRawFileName(file.name);
  if (!isRaw) {
    return { blob: file, isRaw: false };
  }
  try {
    const buf = new Uint8Array(await file.arrayBuffer());
    const jpeg = extractLargestEmbeddedJpegFromBuffer(buf);
    if (jpeg) {
      return { blob: new Blob([jpeg.buffer as ArrayBuffer], { type: "image/jpeg" }), isRaw: true };
    }
  } catch {
    // fallback to original file
  }
  return { blob: file, isRaw: true };
}
