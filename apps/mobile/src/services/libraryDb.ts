/**
 * Zero-dependency IndexedDB Persistence for AMEZI Lumina Mobile Library.
 * Persists photo metadata, EditRecipe, rating, pickFlag, Immich status, and
 * image Blobs (for Gallery imports) so closing/reopening the app never loses edits.
 */

import { Capacitor } from "@capacitor/core";
import type { MobilePhoto } from "../types/mobile";

const DB_NAME = "amezi_lumina_mobile_db";
const DB_VERSION = 2;
const STORE_PHOTOS = "photos";
const STORE_RAW16 = "raw16_buffers";
const MAX_RAW16_LRU = 15;

export interface Raw16BufferData {
  width: number;
  height: number;
  channels: 3 | 4;
  isLinear: boolean;
  wbKelvin: number | null;
  wbTint: number | null;
  data: Uint16Array;
}

interface StoredRaw16Record {
  id: string;
  width: number;
  height: number;
  channels: 3 | 4;
  isLinear: boolean;
  wbKelvin: number | null;
  wbTint: number | null;
  buffer: ArrayBuffer;
  byteLength: number;
  lastUsedAt: number;
}

interface StoredPhotoRecord {
  id: string;
  meta: Omit<MobilePhoto, "previewUrl">;
  blob?: Blob;
  savedAt: number;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
          db.createObjectStore(STORE_PHOTOS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_RAW16)) {
          db.createObjectStore(STORE_RAW16, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function savePersistedPhoto(photo: MobilePhoto, blob?: Blob): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const { previewUrl: _omit, thumbUrl, ...rest } = photo;
  const meta: Omit<MobilePhoto, "previewUrl"> = {
    ...rest,
    thumbUrl: thumbUrl && !thumbUrl.startsWith("blob:") ? thumbUrl : undefined,
  };
  const record: StoredPhotoRecord = {
    id: photo.id,
    meta,
    blob,
    savedAt: Date.now(),
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PHOTOS, "readwrite");
      tx.objectStore(STORE_PHOTOS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function updatePersistedPhotoMeta(photo: MobilePhoto): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const { previewUrl: _omit, thumbUrl, ...rest } = photo;
  const meta: Omit<MobilePhoto, "previewUrl"> = {
    ...rest,
    thumbUrl: thumbUrl && !thumbUrl.startsWith("blob:") ? thumbUrl : undefined,
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_PHOTOS, "readwrite");
      const store = tx.objectStore(STORE_PHOTOS);
      const getReq = store.get(photo.id);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredPhotoRecord | undefined;
        store.put({
          id: photo.id,
          meta,
          blob: existing?.blob,
          savedAt: existing?.savedAt ?? Date.now(),
        } satisfies StoredPhotoRecord);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deletePersistedPhoto(id: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const stores = db.objectStoreNames.contains(STORE_RAW16)
        ? [STORE_PHOTOS, STORE_RAW16]
        : [STORE_PHOTOS];
      const tx = db.transaction(stores, "readwrite");
      tx.objectStore(STORE_PHOTOS).delete(id);
      if (db.objectStoreNames.contains(STORE_RAW16)) {
        tx.objectStore(STORE_RAW16).delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Phase 145: Persist 16-bit Linear RGB16F buffer offline with Smart 15-Photo LRU auto-pruning. */
export async function saveRaw16Buffer(id: string, raw16: Raw16BufferData): Promise<void> {
  const db = await openDb();
  if (!db || !db.objectStoreNames.contains(STORE_RAW16)) return;
  const sliced = raw16.data.buffer.slice(
    raw16.data.byteOffset,
    raw16.data.byteOffset + raw16.data.byteLength
  ) as ArrayBuffer;
  const rec: StoredRaw16Record = {
    id,
    width: raw16.width,
    height: raw16.height,
    channels: raw16.channels,
    isLinear: raw16.isLinear,
    wbKelvin: raw16.wbKelvin,
    wbTint: raw16.wbTint,
    buffer: sliced,
    byteLength: sliced.byteLength,
    lastUsedAt: Date.now(),
  };
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_RAW16, "readwrite");
      const store = tx.objectStore(STORE_RAW16);
      store.put(rec);
      const getAllReq = store.getAll();
      getAllReq.onsuccess = () => {
        const all = ((getAllReq.result as StoredRaw16Record[]) ?? []).sort(
          (a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0)
        );
        if (all.length > MAX_RAW16_LRU) {
          for (const old of all.slice(MAX_RAW16_LRU)) {
            store.delete(old.id);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function loadRaw16Buffer(id: string): Promise<Raw16BufferData | null> {
  const db = await openDb();
  if (!db || !db.objectStoreNames.contains(STORE_RAW16)) return null;
  const rec = await new Promise<StoredRaw16Record | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_RAW16, "readwrite");
      const store = tx.objectStore(STORE_RAW16);
      const req = store.get(id);
      req.onsuccess = () => {
        const found = req.result as StoredRaw16Record | undefined;
        if (found) {
          found.lastUsedAt = Date.now();
          store.put(found);
          resolve(found);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  if (!rec || !rec.buffer) return null;
  return {
    width: rec.width,
    height: rec.height,
    channels: rec.channels === 4 ? 4 : 3,
    isLinear: rec.isLinear,
    wbKelvin: rec.wbKelvin ?? null,
    wbTint: rec.wbTint ?? null,
    data: new Uint16Array(rec.buffer),
  };
}

export async function clearAllRaw16Buffers(): Promise<void> {
  const db = await openDb();
  if (!db || !db.objectStoreNames.contains(STORE_RAW16)) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_RAW16, "readwrite");
      tx.objectStore(STORE_RAW16).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getRaw16CacheStats(): Promise<{ count: number; totalMb: number; maxItems: number }> {
  const db = await openDb();
  if (!db || !db.objectStoreNames.contains(STORE_RAW16)) {
    return { count: 0, totalMb: 0, maxItems: MAX_RAW16_LRU };
  }
  const all = await new Promise<StoredRaw16Record[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_RAW16, "readonly");
      const req = tx.objectStore(STORE_RAW16).getAll();
      req.onsuccess = () => resolve((req.result as StoredRaw16Record[]) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
  const totalBytes = all.reduce((acc, r) => acc + (r.byteLength || r.buffer?.byteLength || 0), 0);
  return {
    count: all.length,
    totalMb: Math.round((totalBytes / (1024 * 1024)) * 10) / 10,
    maxItems: MAX_RAW16_LRU,
  };
}

export async function loadAllPersistedPhotos(): Promise<MobilePhoto[]> {
  const db = await openDb();
  if (!db) return [];
  const records = await new Promise<StoredPhotoRecord[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_PHOTOS, "readonly");
      const req = tx.objectStore(STORE_PHOTOS).getAll();
      req.onsuccess = () => resolve((req.result as StoredPhotoRecord[]) ?? []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });

  records.sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  const out: MobilePhoto[] = [];
  for (const r of records) {
    let previewUrl = "";
    if (r.blob) {
      previewUrl = URL.createObjectURL(r.blob);
    } else if (r.meta.nativeUri) {
      previewUrl = Capacitor.isNativePlatform()
        ? Capacitor.convertFileSrc(r.meta.nativeUri)
        : r.meta.nativeUri;
    }
    if (!previewUrl) continue;
    const safeThumbUrl =
      r.meta.thumbUrl && !r.meta.thumbUrl.startsWith("blob:")
        ? r.meta.thumbUrl
        : undefined;
    out.push({
      ...r.meta,
      previewUrl,
      thumbUrl: safeThumbUrl,
      immichStatus: r.meta.immichStatus === "uploading" ? "idle" : r.meta.immichStatus,
    });
  }
  return out;
}
