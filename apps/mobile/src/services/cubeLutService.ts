/**
 * Phase 106: Offline 3D .cube LUT Parser & IndexedDB Store for AMEZI Lumina Mobile.
 * Parses standard Adobe/DaVinci Resolve 3D .cube files (17^3, 33^3, 65^3) into
 * RGBA8 or RGB Float32 3D grids ready for WebGL2 TEXTURE_3D trilinear sampling.
 */

export interface ParsedCubeLut {
  id: string;
  name: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  /** RGB float32 triplets in R-fastest, then G, then B order (length = size^3 * 3) */
  data: Float32Array;
}

export interface StoredCubeLutMeta {
  id: string;
  name: string;
  size: number;
  createdAt: number;
}

interface StoredCubeLutRecord extends StoredCubeLutMeta {
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  /** Compact uint8 [0..255] triplets (3x smaller in IndexedDB than float32) */
  dataU8: Uint8Array;
}

const DB_NAME = "amezi_mobile_luts_v1";
const STORE_NAME = "luts";
const _memCache = new Map<string, ParsedCubeLut>();

export function parseCubeText(text: string, fallbackName = "Imported LUT", id?: string): ParsedCubeLut {
  const lines = text.split(/\r?\n/);
  let title = fallbackName.replace(/\.cube$/i, "").trim() || "Imported LUT";
  let size = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith("#")) continue;
    const upper = raw.toUpperCase();
    if (upper.startsWith("TITLE")) {
      const m = raw.match(/TITLE\s+"([^"]+)"/i) || raw.match(/TITLE\s+(.+)/i);
      if (m && m[1]?.trim()) title = m[1].trim();
      continue;
    }
    if (upper.startsWith("LUT_3D_SIZE")) {
      const n = Number(raw.split(/\s+/)[1]);
      if (Number.isFinite(n) && n >= 2 && n <= 65) size = Math.round(n);
      continue;
    }
    if (upper.startsWith("DOMAIN_MIN")) {
      const parts = raw.split(/\s+/).slice(1).map(Number);
      if (parts.length >= 3 && parts.every(Number.isFinite)) {
        domainMin = [parts[0], parts[1], parts[2]];
      }
      continue;
    }
    if (upper.startsWith("DOMAIN_MAX")) {
      const parts = raw.split(/\s+/).slice(1).map(Number);
      if (parts.length >= 3 && parts.every(Number.isFinite)) {
        domainMax = [parts[0], parts[1], parts[2]];
      }
      continue;
    }
    if (/^[A-Z_]+/.test(upper)) continue;
    const parts = raw.split(/\s+/);
    if (parts.length >= 3) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        values.push(r, g, b);
      }
    }
  }

  if (size < 2) {
    const inferred = Math.round(Math.cbrt(values.length / 3));
    if (inferred >= 2 && inferred * inferred * inferred * 3 === values.length) {
      size = inferred;
    } else {
      throw new Error("Invalid .cube file: missing or unsupported LUT_3D_SIZE");
    }
  }

  const expected = size * size * size * 3;
  if (values.length < expected) {
    throw new Error(`Incomplete .cube LUT: expected ${expected / 3} entries, got ${Math.floor(values.length / 3)}`);
  }

  const data = new Float32Array(expected);
  for (let i = 0; i < expected; i++) {
    data[i] = Math.max(0, Math.min(1, values[i]));
  }

  const lutId = id || `lut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  return { id: lutId, name: title, size, domainMin, domainMax, data };
}

function openLutDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open LUT DB"));
  });
}

function toRecord(lut: ParsedCubeLut): StoredCubeLutRecord {
  const u8 = new Uint8Array(lut.data.length);
  for (let i = 0; i < lut.data.length; i++) {
    u8[i] = Math.max(0, Math.min(255, Math.round(lut.data[i] * 255)));
  }
  return {
    id: lut.id,
    name: lut.name,
    size: lut.size,
    createdAt: Date.now(),
    domainMin: lut.domainMin,
    domainMax: lut.domainMax,
    dataU8: u8,
  };
}

function fromRecord(rec: StoredCubeLutRecord): ParsedCubeLut {
  const f32 = new Float32Array(rec.dataU8.length);
  for (let i = 0; i < rec.dataU8.length; i++) {
    f32[i] = rec.dataU8[i] / 255;
  }
  return {
    id: rec.id,
    name: rec.name,
    size: rec.size,
    domainMin: rec.domainMin,
    domainMax: rec.domainMax,
    data: f32,
  };
}

export async function saveCubeLut(lut: ParsedCubeLut): Promise<StoredCubeLutMeta> {
  _memCache.set(lut.id, lut);
  const rec = toRecord(lut);
  try {
    const db = await openLutDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal in test/private contexts; stays in _memCache
  }
  return { id: rec.id, name: rec.name, size: rec.size, createdAt: rec.createdAt };
}

export async function listStoredCubeLuts(): Promise<StoredCubeLutMeta[]> {
  try {
    const db = await openLutDb();
    const records = await new Promise<StoredCubeLutRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredCubeLutRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    return records
      .map((r) => ({ id: r.id, name: r.name, size: r.size, createdAt: r.createdAt }))
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return Array.from(_memCache.values()).map((l) => ({
      id: l.id,
      name: l.name,
      size: l.size,
      createdAt: 0,
    }));
  }
}

export async function loadCubeLutById(id: string): Promise<ParsedCubeLut | null> {
  if (!id) return null;
  const hit = _memCache.get(id);
  if (hit) return hit;
  try {
    const db = await openLutDb();
    const rec = await new Promise<StoredCubeLutRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result as StoredCubeLutRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!rec) return null;
    const parsed = fromRecord(rec);
    _memCache.set(id, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export async function deleteCubeLut(id: string): Promise<void> {
  _memCache.delete(id);
  try {
    const db = await openLutDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}
