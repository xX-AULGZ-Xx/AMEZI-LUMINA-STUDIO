/**
 * Zero-dependency IndexedDB Persistence for AMEZI Lumina Mobile Library.
 * Persists photo metadata, EditRecipe, rating, pickFlag, Immich status, and
 * image Blobs (for Gallery imports) so closing/reopening the app never loses edits.
 */

import { Capacitor } from "@capacitor/core";
import type { MobilePhoto } from "../types/mobile";

const DB_NAME = "amezi_lumina_mobile_db";
const DB_VERSION = 1;
const STORE_PHOTOS = "photos";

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
      const tx = db.transaction(STORE_PHOTOS, "readwrite");
      tx.objectStore(STORE_PHOTOS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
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
