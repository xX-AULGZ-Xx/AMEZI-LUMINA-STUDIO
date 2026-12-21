import type {
  BatchJobState,
  CameraProfileEntry,
  CatalogItem,
  CollectionItem,
  EditRecipe,
  ExportSettings,
  ImportJobState,
  ImportOptions,
  PresetItem,
  RawSettings,
} from "../types/studio";
import type { CameraProfileParams } from "../engine/webglDevelop";

// Use same-origin relative URLs when accessed via Browser / Tailscale / Vite proxy,
// and fall back to localhost:8765 when running inside native Tauri/file:// shell.
const IS_NATIVE_SHELL =
  typeof window !== "undefined" &&
  (window.location.protocol === "tauri:" || window.location.protocol === "file:");

export const API_BASE = IS_NATIVE_SHELL ? "http://127.0.0.1:8765" : "";

function wsUrl(path: string): string {
  if (IS_NATIVE_SHELL || typeof window === "undefined") {
    return `ws://127.0.0.1:8765${path}`;
  }
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${window.location.host}${path}`;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`API ${res.status}: ${txt}`);
  }
  return res.json() as Promise<T>;
}

type Proxy16Result = {
  width: number;
  height: number;
  data: Uint16Array;
  isLinear: boolean;
  channels: 3 | 4;
  cameraWbKelvin: number | null;
  cameraWbTint: number | null;
};

const _PROXY16_MAX_ENTRIES = 10;
const _DECODED_IMG_MAX_ENTRIES = 32;
const _proxy16Cache = new Map<string, Proxy16Result>();
const _proxy16Inflight = new Map<string, Promise<Proxy16Result>>();
const _profileParamsCache = new Map<string, CameraProfileParams>();
const _profileParamsInflight = new Map<string, Promise<CameraProfileParams>>();
const _cameraProfilesCache = new Map<
  string,
  { cameraModel: string | null; detectedBrand: string | null; profiles: CameraProfileEntry[] }
>();
const _decodedImgCache = new Map<string, HTMLImageElement>();
const _decodedImgInflight = new Map<string, Promise<HTMLImageElement>>();

function _proxy16Key(vcId: string, maxEdge: number, profile?: string, amount?: number): string {
  return `${vcId}:${maxEdge}:${profile ?? ""}:${amount ?? ""}`;
}

import type {
  BrandAssetItem,
  ProLayoutDocument,
  SavedProLayoutProject,
  SavedProLayoutTemplate,
  SystemFontInfo,
} from "../types/proLayoutTypes";

export type ColorReferenceCategory =
  | "portrait"
  | "film"
  | "wedding"
  | "night"
  | "cosplay"
  | "custom";

export interface ColorReferenceItem {
  filename: string;
  name: string;
  path: string;
  category: ColorReferenceCategory;
  favorite: boolean;
  palette: string[];
  createdAt: number;
}

export const studioApi = {
  thumbUrl: (vcId: string, bust?: number) =>
    `${API_BASE}/api/media/${vcId}/thumb${bust ? `?v=${bust}` : ""}`,
  uploadEditedThumb: async (vcId: string, blob: Blob): Promise<void> => {
    const form = new FormData();
    form.append("file", blob, "thumb.jpg");
    await fetch(`${API_BASE}/api/media/${vcId}/thumb-preview`, {
      method: "POST",
      body: form,
    });
  },
  clearEditedThumb: async (vcId: string): Promise<void> => {
    await fetch(`${API_BASE}/api/media/${vcId}/thumb-preview`, {
      method: "DELETE",
    });
  },
  proxyUrl: (vcId: string) => `${API_BASE}/api/media/${vcId}/proxy`,
  fullPreviewUrl: (vcId: string, maxEdge = 6144) =>
    `${API_BASE}/api/media/${vcId}/full-preview?maxEdge=${maxEdge}`,
  cameraLcdUrl: (vcId: string) => `${API_BASE}/api/media/${vcId}/camera-lcd`,

  refreshCameraThumbs: () =>
    req<{ updated: number }>("/api/catalog/refresh-camera-thumbs", { method: "POST" }),

  hasCachedProxy16: (vcId: string, maxEdge = 1600, profile?: string, amount?: number): boolean =>
    _proxy16Cache.has(_proxy16Key(vcId, maxEdge, profile, amount)),

  getCachedProxy16: (vcId: string, maxEdge = 1600, profile?: string, amount?: number): Proxy16Result | null => {
    const key = _proxy16Key(vcId, maxEdge, profile, amount);
    const hit = _proxy16Cache.get(key);
    if (hit) {
      _proxy16Cache.delete(key);
      _proxy16Cache.set(key, hit);
      return hit;
    }
    return null;
  },

  fetchProxy16: async (
    vcId: string,
    maxEdge = 1600,
    profile?: string,
    amount?: number,
    signal?: AbortSignal
  ): Promise<Proxy16Result> => {
    const key = _proxy16Key(vcId, maxEdge, profile, amount);
    const hit = _proxy16Cache.get(key);
    if (hit) {
      // Promote to MRU
      _proxy16Cache.delete(key);
      _proxy16Cache.set(key, hit);
      return hit;
    }
    // Only deduplicate non-abortable shared requests
    if (!signal) {
      const inflight = _proxy16Inflight.get(key);
      if (inflight) return inflight;
    }

    const promise = (async () => {
      const q = new URLSearchParams({ maxEdge: String(maxEdge), format: "rgb16", v: "v6" });
      if (profile) q.set("profile", profile);
      if (amount !== undefined) q.set("amount", String(amount));
      const res = await fetch(`${API_BASE}/api/media/${vcId}/proxy16?${q.toString()}`, {
        signal,
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`Proxy16 failed (${res.status})`);
      const width = Number(res.headers.get("X-Image-Width") ?? 0);
      const height = Number(res.headers.get("X-Image-Height") ?? 0);
      const isLinear = (res.headers.get("X-Color-Encoding") ?? "srgb") === "linear";
      const chHeader = Number(res.headers.get("X-Channels") ?? 0);
      const wbKRaw = res.headers.get("X-Camera-Wb-Kelvin");
      const wbTRaw = res.headers.get("X-Camera-Wb-Tint");
      const cameraWbKelvin = wbKRaw !== null && Number.isFinite(Number(wbKRaw)) ? Number(wbKRaw) : null;
      const cameraWbTint = wbTRaw !== null && Number.isFinite(Number(wbTRaw)) ? Number(wbTRaw) : null;
      const buf = await res.arrayBuffer();
      const data = new Uint16Array(buf);
      const channels: 3 | 4 =
        chHeader === 3 || (width > 0 && height > 0 && data.length === width * height * 3)
          ? 3
          : 4;
      const result: Proxy16Result = {
        width,
        height,
        data,
        isLinear,
        channels,
        cameraWbKelvin,
        cameraWbTint,
      };
      // Only cache standard browsing proxies (<=3200px) in multi-photo JS LRU;
      // huge >3200px 1:1 buffers are cached safely in Backend's 2-slot _FULL16_RAM_CACHE.
      if (maxEdge <= 3200) {
        _proxy16Cache.set(key, result);
        while (_proxy16Cache.size > _PROXY16_MAX_ENTRIES) {
          const oldest = _proxy16Cache.keys().next().value;
          if (oldest !== undefined) _proxy16Cache.delete(oldest);
        }
      }
      return result;
    })().finally(() => {
      if (!signal) _proxy16Inflight.delete(key);
    });

    if (!signal) {
      _proxy16Inflight.set(key, promise);
    }
    return promise;
  },

  /** Phase 126: Fetch native 1:1 sensor resolution RGB16F ROI tile for Lightroom-style zero-flicker zoom. */
  fetchTile16: async (
    vcId: string,
    rect: { x: number; y: number; w: number; h: number },
    maxEdge = 2048,
    signal?: AbortSignal
  ): Promise<{
    width: number;
    height: number;
    data: Uint16Array;
    isLinear: boolean;
    srcRect: [number, number, number, number];
    fullWidth: number;
    fullHeight: number;
  }> => {
    const q = new URLSearchParams({
      x: rect.x.toFixed(5),
      y: rect.y.toFixed(5),
      w: rect.w.toFixed(5),
      h: rect.h.toFixed(5),
      maxEdge: String(maxEdge),
      v: "v6",
    });
    const res = await fetch(`${API_BASE}/api/media/${vcId}/tile16?${q.toString()}`, {
      signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Tile16 failed (${res.status})`);
    const width = Number(res.headers.get("X-Image-Width") ?? 0);
    const height = Number(res.headers.get("X-Image-Height") ?? 0);
    const rx = Number(res.headers.get("X-Tile-X") ?? rect.x);
    const ry = Number(res.headers.get("X-Tile-Y") ?? rect.y);
    const rw = Number(res.headers.get("X-Tile-W") ?? rect.w);
    const rh = Number(res.headers.get("X-Tile-H") ?? rect.h);
    const fullWidth = Number(res.headers.get("X-Full-Width") ?? width);
    const fullHeight = Number(res.headers.get("X-Full-Height") ?? height);
    const isLinear = (res.headers.get("X-Color-Encoding") ?? "linear") === "linear";
    const buf = await res.arrayBuffer();
    return {
      width,
      height,
      data: new Uint16Array(buf),
      isLinear,
      srcRect: [rx, ry, rw, rh],
      fullWidth,
      fullHeight,
    };
  },

  /** Phase 127: Fetch a fixed-grid 1:1 RGB16F chunk (512px/768px) with Local Bayer Demosaic + Persistent Disk Cache. */
  fetchChunk16: async (
    vcId: string,
    cx: number,
    cy: number,
    size?: number,
    signal?: AbortSignal
  ): Promise<{
    width: number;
    height: number;
    cx: number;
    cy: number;
    chunkSize: number;
    data: Uint16Array;
    isLinear: boolean;
    srcRect: [number, number, number, number];
    fullWidth: number;
    fullHeight: number;
    source: "disk" | "aahd" | "dht" | "local";
  }> => {
    const q = new URLSearchParams({
      cx: String(cx),
      cy: String(cy),
      v: "v6",
    });
    if (size && size > 0) q.set("size", String(size));
    const res = await fetch(`${API_BASE}/api/media/${vcId}/chunk16?${q.toString()}`, {
      signal,
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Chunk16 failed (${res.status})`);
    const width = Number(res.headers.get("X-Image-Width") ?? 0);
    const height = Number(res.headers.get("X-Image-Height") ?? 0);
    const rcx = Number(res.headers.get("X-Chunk-X") ?? cx);
    const rcy = Number(res.headers.get("X-Chunk-Y") ?? cy);
    const chunkSize = Number(res.headers.get("X-Chunk-Size") ?? size ?? 512);
    const rx = Number(res.headers.get("X-Tile-X") ?? 0);
    const ry = Number(res.headers.get("X-Tile-Y") ?? 0);
    const rw = Number(res.headers.get("X-Tile-W") ?? 0);
    const rh = Number(res.headers.get("X-Tile-H") ?? 0);
    const fullWidth = Number(res.headers.get("X-Full-Width") ?? width);
    const fullHeight = Number(res.headers.get("X-Full-Height") ?? height);
    const isLinear = (res.headers.get("X-Color-Encoding") ?? "linear").toLowerCase() === "linear";
    const rawSrc = (res.headers.get("X-Chunk-Source") ?? "local").toLowerCase();
    const source: "disk" | "aahd" | "dht" | "local" =
      rawSrc === "disk" ? "disk" : rawSrc === "aahd" ? "aahd" : rawSrc === "dht" ? "dht" : "local";
    const buf = await res.arrayBuffer();
    return {
      width,
      height,
      cx: rcx,
      cy: rcy,
      chunkSize,
      data: new Uint16Array(buf),
      isLinear,
      srcRect: [rx, ry, rw, rh],
      fullWidth,
      fullHeight,
      source,
    };
  },

  warm1to1: (
    vcId: string,
    maxEdge = 6144,
    profile?: string,
    amount?: number,
    signal?: AbortSignal
  ): Promise<void> => {
    const q = new URLSearchParams({ maxEdge: String(maxEdge) });
    if (profile) q.set("profile", profile);
    if (amount !== undefined) q.set("amount", String(amount));
    return fetch(`${API_BASE}/api/media/${vcId}/warm-1to1?${q.toString()}`, {
      method: "POST",
      signal,
    })
      .then(() => undefined)
      .catch(() => undefined);
  },

  prefetchProxy16: (
    vcId: string,
    maxEdge = 1600,
    profile?: string,
    amount?: number,
    signal?: AbortSignal
  ): Promise<void> =>
    studioApi
      .fetchProxy16(vcId, maxEdge, profile, amount, signal)
      .then(() => undefined)
      .catch(() => undefined),

  getCachedImage: (url: string): HTMLImageElement | null => {
    const hit = _decodedImgCache.get(url);
    if (hit) {
      _decodedImgCache.delete(url);
      _decodedImgCache.set(url, hit);
      return hit;
    }
    return null;
  },

  loadCachedImage: (url: string): Promise<HTMLImageElement> => {
    const hit = _decodedImgCache.get(url);
    if (hit) {
      _decodedImgCache.delete(url);
      _decodedImgCache.set(url, hit);
      return Promise.resolve(hit);
    }
    const inflight = _decodedImgInflight.get(url);
    if (inflight) return inflight;

    const p = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => {
        const done = () => {
          _decodedImgCache.set(url, img);
          while (_decodedImgCache.size > _DECODED_IMG_MAX_ENTRIES) {
            const oldest = _decodedImgCache.keys().next().value;
            if (oldest !== undefined) _decodedImgCache.delete(oldest);
          }
          resolve(img);
        };
        if (typeof img.decode === "function") {
          img.decode().then(done).catch(done);
        } else {
          done();
        }
      };
      img.onerror = (err) => reject(err);
      img.src = url;
    }).finally(() => {
      _decodedImgInflight.delete(url);
    });

    _decodedImgInflight.set(url, p);
    return p;
  },

  prefetchImage: (url: string): void => {
    if (_decodedImgCache.has(url) || _decodedImgInflight.has(url)) return;
    void studioApi.loadCachedImage(url).catch(() => {});
  },

  listCameraProfiles: async (vcId: string, cameraModel?: string | null) => {
    const cacheKey = cameraModel ? `cam:${cameraModel.trim().toLowerCase()}` : `vc:${vcId}`;
    const hit = _cameraProfilesCache.get(cacheKey);
    if (hit) return hit;
    const res = await req<{
      cameraModel: string | null;
      detectedBrand: string | null;
      profiles: CameraProfileEntry[];
    }>(`/api/develop/${vcId}/profiles`);
    _cameraProfilesCache.set(cacheKey, res);
    if (_cameraProfilesCache.size > 64) {
      const oldest = _cameraProfilesCache.keys().next().value;
      if (oldest !== undefined) _cameraProfilesCache.delete(oldest);
    }
    return res;
  },

  importDcpProfile: async (file: File): Promise<{ id: string; name: string; path: string; group?: string }> => {
    const form = new FormData();
    form.append("file", file, file.name);
    const res = await fetch(`${API_BASE}/api/profiles/import-dcp`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) throw new Error(`Profile import failed (${res.status})`);
    _cameraProfilesCache.clear();
    return res.json() as Promise<{ id: string; name: string; path: string; group?: string }>;
  },

  getCachedProfileParams: (vcId: string, profile: string): CameraProfileParams | null => {
    const key = `${vcId}:${profile}`;
    return _profileParamsCache.get(key) ?? null;
  },

  fetchProfileParams: async (
    vcId: string,
    profile: string,
    signal?: AbortSignal
  ): Promise<CameraProfileParams> => {
    const key = `${vcId}:${profile}`;
    const hit = _profileParamsCache.get(key);
    if (hit) return hit;
    if (!signal) {
      const inflight = _profileParamsInflight.get(key);
      if (inflight) return inflight;
    }
    const p = req<CameraProfileParams>(
      `/api/develop/${vcId}/profile-params?profile=${encodeURIComponent(profile)}&v=v6`,
      signal ? { signal, cache: "no-store" } : { cache: "no-store" }
    )
      .then((params) => {
        _profileParamsCache.set(key, params);
        if (_profileParamsCache.size > 64) {
          const oldest = _profileParamsCache.keys().next().value;
          if (oldest !== undefined) _profileParamsCache.delete(oldest);
        }
        return params;
      })
      .finally(() => {
        if (!signal) _profileParamsInflight.delete(key);
      });
    if (!signal) _profileParamsInflight.set(key, p);
    return p;
  },

  getDetectedPeople: (vcId: string) =>
    req<{
      people: Array<{ index: number; x: number; y: number; w: number; h: number; cx: number; cy: number }>;
      count: number;
    }>(`/api/develop/${vcId}/people`),

  aiMaskUrl: (
    vcId: string,
    kind:
      | "subject"
      | "background"
      | "sky"
      | "skin"
      | "face_skin"
      | "eyes"
      | "eyebrows"
      | "lips"
      | "teeth"
      | "hair"
      | "clothing"
      | "depth",
    personIndex = -1
  ) =>
    `${API_BASE}/api/develop/${vcId}/ai-mask?kind=${kind}&person=${personIndex}&v=3`,

  fetchObjectMask: async (
    vcId: string,
    box: { x: number; y: number; w: number; h: number }
  ): Promise<HTMLImageElement> => {
    const res = await fetch(`${API_BASE}/api/develop/${vcId}/object-mask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(box),
    });
    if (!res.ok) throw new Error(`Object mask failed (${res.status})`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });
  },

  redecodeRaw: (vcId: string, rawSettings: RawSettings) =>
    req<{ ok: boolean; width: number; height: number }>(`/api/develop/${vcId}/redecode-raw`, {
      method: "POST",
      body: JSON.stringify(rawSettings),
    }),

  batchRedecodeRaw: (
    itemIds: string[],
    rawSettings?: RawSettings | null,
    updateRecipe = true
  ) =>
    req<{
      queued: number;
      status: {
        status: "idle" | "running" | "paused";
        reason: string;
        completed: number;
        total: number;
        currentFile: string;
      };
    }>("/api/develop/batch-redecode-raw", {
      method: "POST",
      body: JSON.stringify({
        itemIds,
        rawSettings: rawSettings ?? null,
        updateRecipe,
      }),
    }),

  health: () =>
    req<{ status: string; app: string; accelerator: string; providers: string[] }>("/api/health"),

  getPreviewQueueStatus: () =>
    req<{ status: "idle" | "running" | "paused"; reason: string; completed: number; total: number; currentFile: string }>(
      "/api/system/previews/status"
    ),

  togglePreviewQueuePause: () =>
    req<{ status: "idle" | "running" | "paused"; reason: string; completed: number; total: number; currentFile: string }>(
      "/api/system/previews/pause",
      { method: "POST" }
    ),

  cancelPreviewQueue: () =>
    req<{ status: "idle" | "running" | "paused"; reason: string; completed: number; total: number; currentFile: string }>(
      "/api/system/previews/cancel",
      { method: "POST" }
    ),

  importPaths: (paths: string[]) =>
    req<{ imported: number; items: CatalogItem[] }>("/api/catalog/import", {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),

  startAsyncPathImport: (paths: string[], options: ImportOptions) =>
    req<ImportJobState>("/api/catalog/import/async", {
      method: "POST",
      body: JSON.stringify({
        paths,
        skipDuplicates: options.skipDuplicates,
        presetId: options.presetId,
        keywords: options.keywords,
        importMode: options.importMode ?? "add",
        destinationDir: options.destinationDir ?? null,
        organizeBy: options.organizeBy ?? "flat",
        customSubfolder: options.customSubfolder ?? null,
        renameMode: options.renameMode ?? "original",
        renameTemplate: options.renameTemplate ?? "{custom}_{seq}",
        customName: options.customName ?? "Shoot",
        conflictMode: options.conflictMode ?? "unique",
        backupDir: options.backupDir ?? null,
        autoBuildRaw16: options.autoBuildRaw16,
        rawSettings: options.rawSettings ?? null,
      }),
    }),

  getFsRoots: () =>
    req<{
      quickAccess: { name: string; path: string; kind: string }[];
      drives: { name: string; label: string; path: string; driveType: string }[];
    }>("/api/fs/roots"),

  listFsDirs: (path: string) =>
    req<{
      path: string;
      dirs: { name: string; path: string; hasChildren: boolean; photoCount: number }[];
    }>(`/api/fs/dirs?path=${encodeURIComponent(path)}`),

  scanFsFolder: (path: string, includeSubfolders = false) =>
    req<{
      path: string;
      total: number;
      newCount: number;
      files: {
        path: string;
        fileName: string;
        ext: string;
        isRaw: boolean;
        sizeBytes: number;
        mtimeIso: string;
        captureDate: string;
        alreadyImported: boolean;
      }[];
    }>(`/api/fs/scan?path=${encodeURIComponent(path)}&includeSubfolders=${includeSubfolders ? "true" : "false"}`),

  fsThumbUrl: (path: string) => `${API_BASE}/api/fs/thumb?path=${encodeURIComponent(path)}`,

  revealInExplorer: (path: string) =>
    req<{ ok: boolean; path: string }>("/api/fs/reveal", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),

  syncFolder: (folderPath: string, includeSubfolders = false, removeMissing = false) =>
    req<{ folderPath: string; added: number; skipped: number; removedMissing: number }>(
      "/api/catalog/folders/sync",
      {
        method: "POST",
        body: JSON.stringify({ folderPath, includeSubfolders, removeMissing }),
      }
    ),

  uploadFilesImport: async (files: File[], options: ImportOptions): Promise<ImportJobState> => {
    const form = new FormData();
    files.forEach((f) => form.append("files", f, f.name));
    form.append("skipDuplicates", String(options.skipDuplicates));
    if (options.presetId) form.append("presetId", options.presetId);
    if (options.keywords.length > 0) form.append("keywords", options.keywords.join(","));

    const res = await fetch(`${API_BASE}/api/catalog/import/upload`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) {
      throw new Error(`Upload failed (${res.status}): ${await res.text()}`);
    }
    return res.json() as Promise<ImportJobState>;
  },

  connectImportSocket: (onMessage: (state: ImportJobState) => void): WebSocket => {
    const ws = new WebSocket(wsUrl("/ws/imports"));
    ws.onmessage = (ev) => {
      try {
        onMessage(JSON.parse(ev.data) as ImportJobState);
      } catch {
        // ignore malformed frames
      }
    };
    return ws;
  },

  listItems: (filters: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== "") q.set(k, String(v));
    });
    const qs = q.toString();
    return req<{ items: CatalogItem[] }>(`/api/catalog/items${qs ? `?${qs}` : ""}`);
  },

  updateCulling: (
    vcId: string,
    payload: { rating?: number; colorLabel?: string; pickFlag?: string }
  ) =>
    req<CatalogItem>(`/api/catalog/items/${vcId}/culling`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  updateRecipe: (vcId: string, recipe: EditRecipe) =>
    req<CatalogItem>(`/api/catalog/items/${vcId}/recipe`, {
      method: "PUT",
      body: JSON.stringify(recipe),
    }),

  createVirtualCopy: (vcId: string, copyName?: string) =>
    req<CatalogItem>(`/api/catalog/items/${vcId}/virtual-copy`, {
      method: "POST",
      body: JSON.stringify({ copyName }),
    }),

  syncSettings: (sourceId: string, targetIds: string[]) =>
    req<{ synced: number }>("/api/catalog/sync-settings", {
      method: "POST",
      body: JSON.stringify({ sourceId, targetIds }),
    }),

  runAiCull: (itemIds?: string[], sharpThreshold = 35) =>
    req<{ analyzed: number; sharp: number; soft: number; blink: number; burstGroups: number }>(
      "/api/catalog/ai-cull",
      {
        method: "POST",
        body: JSON.stringify({ itemIds: itemIds && itemIds.length > 0 ? itemIds : null, sharpThreshold }),
      }
    ),

  autoFlagAiCull: (itemIds?: string[]) =>
    req<{ updated: number; picked: number; rejected: number }>("/api/catalog/ai-cull/auto-flag", {
      method: "POST",
      body: JSON.stringify({ itemIds: itemIds && itemIds.length > 0 ? itemIds : null }),
    }),

  addKeyword: (assetId: string, keyword: string) =>
    req<{ keywords: string[] }>(`/api/catalog/assets/${assetId}/keywords`, {
      method: "POST",
      body: JSON.stringify({ keyword }),
    }),

  listCatalogs: () => req<{ activeCatalog: string; catalogs: string[] }>("/api/catalogs"),

  createCatalog: (name: string) =>
    req<{ activeCatalog: string; catalogs: string[] }>("/api/catalogs", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),

  switchCatalog: (name: string) =>
    req<{ activeCatalog: string; catalogs: string[] }>("/api/catalogs/switch", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),

  listFolders: () =>
    req<{ folders: { path: string; name: string; count: number }[] }>("/api/catalog/folders"),

  removeItems: (itemIds: string[], deleteFromDisk = false) =>
    req<{ removed: number; deletedFromDisk: number }>("/api/catalog/items/remove", {
      method: "POST",
      body: JSON.stringify({ itemIds, deleteFromDisk }),
    }),

  deleteRejected: (deleteFromDisk = false) =>
    req<{ removed: number; deletedFromDisk: number }>("/api/catalog/items/delete-rejected", {
      method: "POST",
      body: JSON.stringify({ deleteFromDisk }),
    }),

  aiBatchMatch: (payload: {
    anchorId: string;
    targetIds: string[];
    copyCreativeLook: boolean;
    matchExposure: boolean;
    matchWhiteBalance: boolean;
    matchSkinTone: boolean;
    strength: number;
  }) =>
    req<{
      matched: number;
      anchorId: string;
      anchorFaceDetected: boolean;
      anchorHasSkin: boolean;
      summary: {
        id: string;
        fileName: string;
        deltaExposure: number;
        deltaTemp: number;
        deltaTint: number;
        skinMatched: boolean;
      }[];
    }>("/api/catalog/ai-batch-match", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  renderPrintPreview: async (
    payload: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<{
    blob: Blob;
    totalPages: number;
    totalSlides: number;
    collageLayout: {
      canvasW: number;
      canvasH: number;
      radius: number;
      borderPx: number;
      slots: { index: number; x: number; y: number; w: number; h: number }[];
    } | null;
  }> => {
    const res = await fetch(`${API_BASE}/api/print/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal,
    });
    if (!res.ok) throw new Error(await res.text());
    const totalPages = Math.max(1, parseInt(res.headers.get("X-Print-Total-Pages") || "1", 10) || 1);
    const totalSlides = Math.max(1, parseInt(res.headers.get("X-Print-Total-Slides") || "1", 10) || 1);
    let collageLayout: {
      canvasW: number;
      canvasH: number;
      radius: number;
      borderPx: number;
      slots: { index: number; x: number; y: number; w: number; h: number }[];
    } | null = null;
    const rawLayout = res.headers.get("X-Print-Collage-Layout");
    if (rawLayout) {
      try {
        collageLayout = JSON.parse(rawLayout);
      } catch {
        collageLayout = null;
      }
    }
    const blob = await res.blob();
    return { blob, totalPages, totalSlides, collageLayout };
  },

  exportPrintStudio: (payload: Record<string, unknown>) =>
    req<{ ok: boolean; mode: string; outputDir: string; files: string[]; count: number }>("/api/print/export", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getCacheStats: () =>
    req<{
      ramItems: number;
      ramMaxItems: number;
      ramMb: number;
      ramHits: number;
      ramMisses: number;
      hitRatePct: number;
      diskFiles: number;
      diskMb: number;
      cacheDir?: string;
      defaultCacheDir?: string;
      isCustomDir?: boolean;
      diskLimitGb?: number;
      driveFreeGb?: number;
      breakdown?: {
        raw16: { files: number; mb: number };
        proxiesThumbs: { files: number; mb: number };
        aiMasks: { files: number; mb: number };
        staleOrphan: { files: number; mb: number };
      };
    }>("/api/system/cache"),

  clearCache: (clearDiskOrScope: boolean | "ram" | "stale" | "raw16" | "ai_masks" | "all_disk" = false) =>
    req<{
      ramItems: number;
      ramMaxItems: number;
      ramMb: number;
      ramHits: number;
      ramMisses: number;
      hitRatePct: number;
      diskFiles: number;
      diskMb: number;
      cacheDir?: string;
      defaultCacheDir?: string;
      isCustomDir?: boolean;
      diskLimitGb?: number;
      driveFreeGb?: number;
      breakdown?: {
        raw16: { files: number; mb: number };
        proxiesThumbs: { files: number; mb: number };
        aiMasks: { files: number; mb: number };
        staleOrphan: { files: number; mb: number };
      };
      clearedRamItems: number;
      clearedDiskFiles: number;
      freedMb?: number;
    }>("/api/system/cache/clear", {
      method: "POST",
      body: JSON.stringify(
        typeof clearDiskOrScope === "string"
          ? { scope: clearDiskOrScope }
          : { clearDisk: clearDiskOrScope }
      ),
    }),

  pruneCache: (limitGb?: number) =>
    req<{
      ramItems: number;
      ramMaxItems: number;
      ramMb: number;
      ramHits: number;
      ramMisses: number;
      hitRatePct: number;
      diskFiles: number;
      diskMb: number;
      cacheDir?: string;
      defaultCacheDir?: string;
      isCustomDir?: boolean;
      diskLimitGb?: number;
      driveFreeGb?: number;
      breakdown?: {
        raw16: { files: number; mb: number };
        proxiesThumbs: { files: number; mb: number };
        aiMasks: { files: number; mb: number };
        staleOrphan: { files: number; mb: number };
      };
      prunedFiles: number;
      freedMb: number;
    }>("/api/system/cache/prune", {
      method: "POST",
      body: JSON.stringify(limitGb !== undefined ? { limitGb } : {}),
    }),

  setCacheLocation: (payload: { path: string; mode: "move" | "fresh"; deleteOld?: boolean }) =>
    req<{
      settings: Record<string, unknown>;
      paths: {
        dataDir: string;
        catalogPath: string;
        catalogSizeMb: number;
        activeCatalog: string;
        modelsDir: string;
        cacheDir: string;
        defaultExportDir: string;
      };
      cacheStats: Awaited<ReturnType<typeof studioApi.getCacheStats>>;
      relocation: { movedFiles: number; movedMb: number; deletedOldFiles: number };
    }>("/api/system/cache/location", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  openCacheFolder: () =>
    req<{ ok: boolean; path: string }>("/api/system/cache/open", {
      method: "POST",
    }),

  getGpuStatus: () =>
    req<{
      accelerator: string;
      config: {
        preference: "auto" | "tensorrt" | "cuda" | "directml" | "cpu";
        deviceId: number;
        tensorrtFp16: boolean;
        vramLimitGb: number;
      };
      availableProviders: string[];
      activeChain: string[];
      gpus: {
        index: number;
        vendor: string;
        name: string;
        driverVersion: string;
        vramTotalMb: number;
        vramUsedMb: number;
        vramFreeMb: number;
      }[];
      hasNvidiaHardware: boolean;
      hasCudaRuntime: boolean;
      hasTensorrtRuntime: boolean;
      cudaUpgradeRecommended: boolean;
      loadedSessions: number;
    }>("/api/system/gpu"),

  updateGpuConfig: (patch: {
    preference?: "auto" | "tensorrt" | "cuda" | "directml" | "cpu";
    deviceId?: number;
    tensorrtFp16?: boolean;
    vramLimitGb?: number;
  }) =>
    req<{
      accelerator: string;
      config: {
        preference: "auto" | "tensorrt" | "cuda" | "directml" | "cpu";
        deviceId: number;
        tensorrtFp16: boolean;
        vramLimitGb: number;
      };
      availableProviders: string[];
      activeChain: string[];
      gpus: {
        index: number;
        vendor: string;
        name: string;
        driverVersion: string;
        vramTotalMb: number;
        vramUsedMb: number;
        vramFreeMb: number;
      }[];
      hasNvidiaHardware: boolean;
      hasCudaRuntime: boolean;
      hasTensorrtRuntime: boolean;
      cudaUpgradeRecommended: boolean;
      loadedSessions: number;
    }>("/api/system/gpu/config", {
      method: "POST",
      body: JSON.stringify(patch),
    }),

  getSystemSettings: () =>
    req<{
      settings: {
        language: "th" | "en";
        studioName: string;
        defaultCreator: string;
        defaultCopyright: string;
        defaultWatermarkText: string;
        confirmBeforeDelete: boolean;
        uiDensity: "compact" | "comfortable";
        accentColor: string;
        rawPreviewMaxEdge: 1280 | 1600 | 2048;
        precacheRadius: 0 | 1 | 2;
        autoAiPreview: boolean;
        autoRawCaptureSharpening?: boolean;
        displayColorSpace?: "auto" | "srgb" | "display-p3";
        displayBitDepth?: "auto" | "10bit" | "8bit";
        customCacheDir?: string;
        diskCacheLimitGb?: number;
        defaultExportDir: string;
        defaultImportMode: "add" | "copy" | "move";
        defaultOrganizeBy: "flat" | "date_ymd" | "date_flat";
        autoBuildRaw16AfterImport: boolean;
        rawDemosaicQuality?: "high" | "fast";
        defaultRawProfile?: string;
        defaultRawBaseCurve?: "film_standard" | "film_high_contrast" | "film_extra_shadow" | "linear";
        cameraDefaultProfiles?: Record<string, string>;
        defaultRawHighlightMode: "blend" | "clip" | "rebuild";
        defaultRawAutoCa: boolean;
        defaultRawHotPixelClean: boolean;
        defaultExportFormat: "jpeg" | "webp" | "png" | "png16" | "tiff8" | "tiff16";
        defaultExportQuality: number;
        defaultExportConcurrency: number;
      };
      paths: {
        dataDir: string;
        catalogPath: string;
        catalogSizeMb: number;
        activeCatalog: string;
        modelsDir: string;
        cacheDir: string;
        customCacheDir?: string;
        diskCacheLimitGb?: number;
        defaultExportDir: string;
      };
    }>("/api/system/settings"),

  updateSystemSettings: (patch: Record<string, unknown>) =>
    req<{
      settings: Awaited<ReturnType<typeof studioApi.getSystemSettings>>["settings"];
      paths: Awaited<ReturnType<typeof studioApi.getSystemSettings>>["paths"];
    }>("/api/system/settings", {
      method: "PUT",
      body: JSON.stringify(patch),
    }),

  resetSystemSettings: () =>
    req<{
      settings: Awaited<ReturnType<typeof studioApi.getSystemSettings>>["settings"];
      paths: Awaited<ReturnType<typeof studioApi.getSystemSettings>>["paths"];
    }>("/api/system/settings/reset", { method: "POST" }),

  backupCatalog: () =>
    req<{ ok: boolean; backupPath: string; sizeMb: number }>("/api/system/catalog/backup", {
      method: "POST",
    }),

  getDiagnostics: () =>
    req<{
      appVersion: string;
      os: string;
      pythonVersion: string;
      cpuCores: number;
      onnxRuntimeVersion: string;
      accelerator: string;
      availableProviders: string[];
      gpus: {
        index: number;
        vendor: string;
        name: string;
        driverVersion: string;
        vramTotalMb: number;
        vramUsedMb: number;
        vramFreeMb: number;
      }[];
      catalogItems: number;
      activeCatalog: string;
      cache: {
        ramItems: number;
        ramMaxItems: number;
        ramMb: number;
        hitRatePct: number;
        diskFiles: number;
        diskMb: number;
      };
    }>("/api/system/diagnostics"),

  addToCollection: (colId: string, itemIds: string[]) =>
    req<{ ok: boolean }>(`/api/catalog/collections/${colId}/items`, {
      method: "POST",
      body: JSON.stringify({ itemIds }),
    }),

  removeFromCollection: (colId: string, itemIds: string[]) =>
    req<{ ok: boolean }>(`/api/catalog/collections/${colId}/remove-items`, {
      method: "POST",
      body: JSON.stringify({ itemIds }),
    }),

  deleteCollection: (colId: string) =>
    req<{ ok: boolean }>(`/api/catalog/collections/${colId}`, {
      method: "DELETE",
    }),

  listCollections: () => req<{ collections: CollectionItem[] }>("/api/catalog/collections"),

  createCollection: (name: string, isSmart: boolean, rules?: Record<string, unknown>) =>
    req<CollectionItem>("/api/catalog/collections", {
      method: "POST",
      body: JSON.stringify({ name, isSmart, rules }),
    }),

  listPresets: () => req<{ presets: PresetItem[] }>("/api/presets"),

  savePreset: (name: string, recipe: EditRecipe, category = "User") =>
    req<PresetItem>("/api/presets", {
      method: "POST",
      body: JSON.stringify({ name, recipe, category }),
    }),

  importXmp: (path: string) =>
    req<PresetItem>("/api/presets/import-xmp", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),

  importPresetFiles: async (
    files: File[]
  ): Promise<{ imported: PresetItem[]; skipped: { file: string; reason: string }[] }> => {
    const form = new FormData();
    for (const f of files) {
      form.append("files", f, f.name);
    }
    const res = await fetch(`${API_BASE}/api/presets/import-files`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json() as Promise<{
      imported: PresetItem[];
      skipped: { file: string; reason: string }[];
    }>;
  },

  deletePreset: (presetId: string) =>
    req<{ ok: boolean; id: string }>(`/api/presets/${encodeURIComponent(presetId)}`, {
      method: "DELETE",
    }),

  exportPresetXmp: async (name: string, recipe: EditRecipe, category = "AMEZI Lumina Studio"): Promise<Blob> => {
    const res = await fetch(`${API_BASE}/api/presets/export-xmp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, recipe, category }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.blob();
  },

  listLuts: () =>
    req<{ luts: { id: string; name: string; filename: string; path: string; size: number }[] }>("/api/luts"),

  importLutFiles: async (
    files: File[]
  ): Promise<{
    imported: { id: string; name: string; filename: string; path: string; size: number }[];
    skipped: { file: string; reason: string }[];
  }> => {
    const form = new FormData();
    for (const f of files) {
      form.append("files", f, f.name);
    }
    const res = await fetch(`${API_BASE}/api/luts/import-files`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  deleteLut: (filename: string) =>
    req<{ ok: boolean; filename: string }>(`/api/luts/${encodeURIComponent(filename)}`, {
      method: "DELETE",
    }),

  fetchLutData: async (
    path: string
  ): Promise<{
    size: number;
    data: Uint8Array;
    domainMin: [number, number, number];
    domainMax: [number, number, number];
  }> => {
    const res = await fetch(`${API_BASE}/api/luts/data?path=${encodeURIComponent(path)}`);
    if (!res.ok) throw new Error(`LUT load failed (${res.status})`);
    const size = Number(res.headers.get("X-Lut-Size") ?? 33);
    const parseVec3 = (h: string | null, fb: [number, number, number]): [number, number, number] => {
      if (!h) return fb;
      const p = h.split(",").map(Number);
      return p.length === 3 && p.every((n) => Number.isFinite(n)) ? [p[0], p[1], p[2]] : fb;
    };
    const domainMin = parseVec3(res.headers.get("X-Domain-Min"), [0, 0, 0]);
    const domainMax = parseVec3(res.headers.get("X-Domain-Max"), [1, 1, 1]);
    const buf = await res.arrayBuffer();
    return { size, data: new Uint8Array(buf), domainMin, domainMax };
  },

  exportCubeLut: async (name: string, recipe: EditRecipe, size = 33): Promise<Blob> => {
    const res = await fetch(`${API_BASE}/api/luts/export-cube?size=${size}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, recipe, category: "LUT" }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.blob();
  },

  uploadWatermarkLogo: async (file: File): Promise<{ path: string; filename: string }> => {
    const form = new FormData();
    form.append("file", file, file.name);
    const res = await fetch(`${API_BASE}/api/export/watermark-logo`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  watermarkLogoUrl: (path: string) =>
    `${API_BASE}/api/export/watermark-logo?path=${encodeURIComponent(path)}`,

  listSnapshots: (vcId: string) =>
    req<{ snapshots: { id: string; virtualCopyId: string; name: string; recipe: EditRecipe; createdAt: string }[] }>(
      `/api/develop/${vcId}/snapshots`
    ),

  createSnapshot: (vcId: string, name: string, recipe: EditRecipe) =>
    req<{ id: string; virtualCopyId: string; name: string; recipe: EditRecipe; createdAt: string }>(
      `/api/develop/${vcId}/snapshots`,
      {
        method: "POST",
        body: JSON.stringify({ name, recipe, category: "Snapshot" }),
      }
    ),

  deleteSnapshot: (snapId: string) =>
    req<{ ok: boolean; id: string }>(`/api/develop/snapshots/${encodeURIComponent(snapId)}`, {
      method: "DELETE",
    }),

  listLensProfiles: (vcId: string) =>
    req<{
      detectedLens: string | null;
      autoMatchId: string | null;
      totalCount?: number;
      counts?: { builtin: number; lcp: number; lensfun: number };
      profiles: { id: string; make: string; name: string; source: string }[];
    }>(`/api/develop/${vcId}/lens-profiles`),

  fetchLensProfileParams: (vcId: string, profileId: string) =>
    req<{
      id: string;
      name: string;
      make: string;
      source: string;
      k1: number;
      k2: number;
      v1: number;
      v2: number;
    }>(`/api/develop/${vcId}/lens-profile-params?profileId=${encodeURIComponent(profileId)}`),

  importLcpProfile: async (
    file: File
  ): Promise<{ id: string; name: string; make: string; source: string }> => {
    const form = new FormData();
    form.append("file", file, file.name);
    const res = await fetch(`${API_BASE}/api/lens-profiles/import-lcp`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  importLensProfileFiles: async (
    files: File[]
  ): Promise<{
    imported: { id: string; name: string; make: string; source: string }[];
    skipped: { file: string; reason: string }[];
    count: number;
  }> => {
    const form = new FormData();
    for (const f of files) {
      form.append("files", f, f.name);
    }
    const res = await fetch(`${API_BASE}/api/lens-profiles/import`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  syncLensfunDatabase: () =>
    req<{
      ok: boolean;
      filesDownloaded: number;
      totalLensfunProfiles: number;
      errors: string[];
    }>("/api/lens-profiles/sync-lensfun", { method: "POST" }),

  openExportFolder: (path: string) =>
    req<{ ok: boolean; path: string }>("/api/export/open-folder", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),

  exportJobZipUrl: (jobId: string) => `${API_BASE}/api/export/jobs/${encodeURIComponent(jobId)}/zip`,

  exportPreviewUrl: (vcId: string, maxEdge = 1200, bust?: string | number, saveThumb = false) =>
    `${API_BASE}/api/export/preview/${encodeURIComponent(vcId)}?maxEdge=${maxEdge}${saveThumb ? "&saveThumb=1" : ""}${bust ? `&v=${encodeURIComponent(String(bust))}` : ""}`,

  renderAiPreview: async (
    vcId: string,
    recipe: EditRecipe,
    showMaskOverlay = false,
    signal?: AbortSignal,
    maxEdge = 2048
  ): Promise<{ url: string; engine: string; timingMs: number | null; cacheHits: number; stageTrace: string }> => {
    const res = await fetch(`${API_BASE}/api/develop/${vcId}/render-ai`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipe,
        includeColor: false,
        showMaskOverlay,
        maxEdge,
        outputFormat: "jpeg",
      }),
      signal,
    });
    if (!res.ok) throw new Error(`AI render failed (${res.status})`);
    const engine = res.headers.get("X-AI-Engine") ?? "Local AI";
    const timingRaw = res.headers.get("X-AI-Timing-Ms");
    const timingMs = timingRaw !== null ? Number(timingRaw) : null;
    const cacheHits = Number(res.headers.get("X-AI-Cache-Hits") ?? 0);
    const stageTrace = res.headers.get("X-AI-Stage-Trace") ?? "";
    const blob = await res.blob();
    return { url: URL.createObjectURL(blob), engine, timingMs, cacheHits, stageTrace };
  },

  renderAiPreview16: async (
    vcId: string,
    recipe: EditRecipe,
    showMaskOverlay = false,
    signal?: AbortSignal,
    maxEdge = 2048
  ): Promise<{
    width: number;
    height: number;
    data: Uint16Array;
    isLinear: boolean;
    engine: string;
    timingMs: number | null;
    cacheHits: number;
    stageTrace: string;
  }> => {
    const res = await fetch(`${API_BASE}/api/develop/${vcId}/render-ai`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipe,
        includeColor: false,
        showMaskOverlay,
        maxEdge,
        outputFormat: "float16",
      }),
      signal,
    });
    if (!res.ok) throw new Error(`AI 16-bit render failed (${res.status})`);
    const width = Number(res.headers.get("X-Image-Width") ?? 0);
    const height = Number(res.headers.get("X-Image-Height") ?? 0);
    const isLinear = (res.headers.get("X-Color-Encoding") ?? "linear") === "linear";
    const engine = res.headers.get("X-AI-Engine") ?? "Local AI";
    const timingRaw = res.headers.get("X-AI-Timing-Ms");
    const timingMs = timingRaw !== null ? Number(timingRaw) : null;
    const cacheHits = Number(res.headers.get("X-AI-Cache-Hits") ?? 0);
    const stageTrace = res.headers.get("X-AI-Stage-Trace") ?? "";
    const buf = await res.arrayBuffer();
    return { width, height, data: new Uint16Array(buf), isLinear, engine, timingMs, cacheHits, stageTrace };
  },

  uploadColorReference: async (
    file: File,
    category: ColorReferenceCategory = "custom",
    name?: string
  ): Promise<ColorReferenceItem> => {
    const form = new FormData();
    form.append("file", file, file.name);
    form.append("category", category);
    if (name && name.trim()) form.append("name", name.trim());
    const res = await fetch(`${API_BASE}/api/develop/color-transfer/reference`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) throw new Error(`Reference upload failed (${res.status})`);
    return res.json() as Promise<ColorReferenceItem>;
  },

  listColorReferences: () =>
    req<{ references: ColorReferenceItem[] }>("/api/develop/references"),

  saveItemAsColorReference: (
    itemId: string,
    name?: string,
    category: ColorReferenceCategory = "custom"
  ) =>
    req<ColorReferenceItem>("/api/develop/references/from-item", {
      method: "POST",
      body: JSON.stringify({ itemId, name, category }),
    }),

  updateColorReference: (
    filename: string,
    patch: { name?: string; category?: ColorReferenceCategory; favorite?: boolean }
  ) =>
    req<ColorReferenceItem>(`/api/develop/references/${encodeURIComponent(filename)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  deleteColorReference: (filename: string) =>
    req<{ deleted: string }>(`/api/develop/references/${encodeURIComponent(filename)}`, {
      method: "DELETE",
    }),

  colorReferenceImageUrl: (filename: string) =>
    `${API_BASE}/api/develop/references/${encodeURIComponent(filename)}/image`,

  exportProLayout: (body: {
    document: ProLayoutDocument;
    format: "jpeg" | "png" | "pdf";
    quality?: number;
    outputDir?: string;
    filenamePrefix?: string;
    includeCropMarks?: boolean;
  }) =>
    req<{ ok: boolean; outputs: string[]; outputDir: string; pageCount: number; format: string }>(
      "/api/print/pro-layout/export",
      {
        method: "POST",
        body: JSON.stringify(body),
      }
    ),

  listProLayoutFonts: (refresh = false) =>
    req<{ fonts: SystemFontInfo[] }>(`/api/print/pro-layout/fonts${refresh ? "?refresh=true" : ""}`),

  getProLayoutFontFileUrl: (fontId: string) =>
    `${API_BASE}/api/print/pro-layout/fonts/${encodeURIComponent(fontId)}/file`,

  getProLayoutPhotoUrl: (vcId: string, sig: string, maxEdge = 1600) =>
    `${API_BASE}/api/print/pro-layout/photo/${encodeURIComponent(vcId)}?max_edge=${maxEdge}&sig=${encodeURIComponent(sig)}`,

  listBrandAssets: () =>
    req<{ assets: BrandAssetItem[] }>("/api/print/pro-layout/assets"),

  uploadBrandAsset: async (file: File, name?: string): Promise<BrandAssetItem> => {
    const form = new FormData();
    form.append("file", file, file.name);
    if (name) form.append("name", name);
    const res = await fetch(`${API_BASE}/api/print/pro-layout/assets`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "Upload failed");
      throw new Error(text || `Upload failed (${res.status})`);
    }
    return res.json();
  },

  getBrandAssetFileUrl: (assetId: string) =>
    `${API_BASE}/api/print/pro-layout/assets/${encodeURIComponent(assetId)}/file`,

  deleteBrandAsset: (assetId: string) =>
    req<{ deleted: string }>(`/api/print/pro-layout/assets/${encodeURIComponent(assetId)}`, {
      method: "DELETE",
    }),

  listProLayoutProjects: () =>
    req<{ projects: SavedProLayoutProject[] }>("/api/print/pro-layout/projects"),

  saveProLayoutProject: (name: string, document: ProLayoutDocument, projectId?: string | null) =>
    req<SavedProLayoutProject>("/api/print/pro-layout/projects", {
      method: "POST",
      body: JSON.stringify({ name, document, projectId: projectId ?? undefined }),
    }),

  deleteProLayoutProject: (projectId: string) =>
    req<{ deleted: string }>(`/api/print/pro-layout/projects/${encodeURIComponent(projectId)}`, {
      method: "DELETE",
    }),

  listProLayoutTemplates: () =>
    req<{ templates: SavedProLayoutTemplate[] }>("/api/print/pro-layout/templates"),

  saveProLayoutTemplate: (name: string, document: ProLayoutDocument) =>
    req<SavedProLayoutTemplate>("/api/print/pro-layout/templates", {
      method: "POST",
      body: JSON.stringify({ name, document }),
    }),

  deleteProLayoutTemplate: (templateId: string) =>
    req<{ deleted: string }>(`/api/print/pro-layout/templates/${encodeURIComponent(templateId)}`, {
      method: "DELETE",
    }),

  uploadBackdropImage: async (file: File): Promise<{ path: string; filename: string }> => {
    const form = new FormData();
    form.append("file", file, file.name);
    const res = await fetch(`${API_BASE}/api/develop/backdrop/upload`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) throw new Error(`Backdrop upload failed (${res.status})`);
    return res.json() as Promise<{ path: string; filename: string }>;
  },

  uploadSkyImage: async (
    file: File
  ): Promise<{ path: string; filename: string; name?: string }> => {
    const form = new FormData();
    form.append("file", file, file.name);
    const res = await fetch(`${API_BASE}/api/develop/sky/upload`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) throw new Error(`Sky upload failed (${res.status})`);
    return res.json() as Promise<{ path: string; filename: string; name?: string }>;
  },

  listSkies: () =>
    req<{ skies: { filename: string; name: string; path: string }[] }>("/api/develop/skies"),

  skyImageUrl: (filename: string) =>
    `${API_BASE}/api/develop/skies/${encodeURIComponent(filename)}`,

  deleteSky: (filename: string) =>
    req<{ ok: boolean; filename: string }>(
      `/api/develop/skies/${encodeURIComponent(filename)}`,
      { method: "DELETE" }
    ),

  listModels: () =>
    req<{
      modelsDir: string;
      accelerator: string;
      models: {
        id: string;
        name: string;
        filename: string;
        sizeMb: number;
        description: string;
        installed: boolean;
      }[];
    }>("/api/models"),

  downloadModel: (modelId: string) =>
    req<{ id: string; installed: boolean; path: string }>(`/api/models/${modelId}/download`, {
      method: "POST",
    }),

  createFsDir: (parent: string, name: string) =>
    req<{ path: string; name: string }>("/api/fs/mkdir", {
      method: "POST",
      body: JSON.stringify({ parent, name }),
    }),

  startBatchExport: (itemIds: string[], settings: ExportSettings, recipes?: ExportSettings[]) =>
    req<BatchJobState>("/api/export/batch", {
      method: "POST",
      body: JSON.stringify(recipes && recipes.length > 0 ? { itemIds, settings, recipes } : { itemIds, settings }),
    }),

  cancelExportJob: (jobId: string) =>
    req<{ ok: boolean; jobId: string }>(`/api/export/jobs/${jobId}/cancel`, {
      method: "POST",
    }),

  connectJobSocket: (onMessage: (state: BatchJobState) => void): WebSocket => {
    const ws = new WebSocket(wsUrl("/ws/jobs"));
    ws.onmessage = (ev) => {
      try {
        onMessage(JSON.parse(ev.data) as BatchJobState);
      } catch {
        // ignore malformed frames
      }
    };
    return ws;
  },

  // --- Phase 44: Pro Live Tethering Studio + Hybrid Direct Camera Bridge ---
  listTetherCameras: (customDccDir?: string) =>
    req<{
      cameras: import("../types/studio").ConnectedCamera[];
      digicamcontrol: import("../types/studio").DigiCamControlInfo;
      canonTools?: import("../types/studio").CanonToolsInfo;
      lanIps?: string[];
      defaultFtpPort?: number;
    }>(
      `/api/tether/cameras${customDccDir ? `?customDccDir=${encodeURIComponent(customDccDir)}` : ""}`
    ),

  pullUsbTetherShots: () =>
    req<{ ok: boolean; pulled: number; files: string[] }>("/api/tether/usb/pull", {
      method: "POST",
    }),

  launchCanonEosUtility: () =>
    req<{ ok: boolean; path: string }>("/api/tether/canon/launch-eos-utility", {
      method: "POST",
    }),

  getTetherWifiInfo: () =>
    req<{
      lanIps: string[];
      defaultFtpPort: number;
      uploadUrl: string;
      monitorUrl: string;
    }>("/api/tether/wifi-info"),

  discoverWifiCameras: () =>
    req<{
      cameras: import("../types/studio").DiscoveredWifiCamera[];
      lanIps: string[];
      defaultFtpPort: number;
    }>("/api/tether/wifi/discover"),

  probePtpipCamera: (ip: string, port = 15740) =>
    req<{
      connected: boolean;
      ip: string;
      port: number;
      model: string;
      manufacturer: string;
      friendlyName: string;
    }>("/api/tether/ptpip/probe", {
      method: "POST",
      body: JSON.stringify({ ip, port }),
    }),

  probeCanonCcapi: (ip: string, port = 8080) =>
    req<{
      connected: boolean;
      ip: string;
      port: number;
      model: string;
      firmware?: string;
      versions?: string[];
    }>("/api/tether/ccapi/probe", {
      method: "POST",
      body: JSON.stringify({ ip, port }),
    }),

  tetherUploadUrl: () => {
    const base = API_BASE || window.location.origin;
    return `${base}/tether-upload`;
  },

  getTetherStatus: () => req<import("../types/studio").TetherStatus>("/api/tether/status"),

  getMobileSyncStatus: () => req<MobileSyncStatus>("/api/mobile/sync/status"),

  updateMobileSyncConfig: (patch: {
    destFolder?: string;
    organizeByDate?: boolean;
    autoCollection?: boolean;
    skipDuplicates?: boolean;
    sessionName?: string;
  }) =>
    req<MobileSyncStatus>("/api/mobile/sync/config", {
      method: "POST",
      body: JSON.stringify(patch),
    }),

  mobileSyncEventsUrl: () => `${API_BASE}/api/mobile/sync/events`,

  listMobileUsbDevices: () => req<{ devices: MobileUsbDevice[] }>("/api/mobile/usb/devices"),

  pullMobileUsbPhotos: (body: { deviceName: string; folderHint: string; maxFiles?: number }) =>
    req<{ ok: boolean; pulledCount: number; importedCount: number; destFolder: string }>(
      "/api/mobile/usb/pull",
      {
        method: "POST",
        body: JSON.stringify(body),
      }
    ),

  startTether: (options: import("../types/studio").TetherStartOptions) =>
    req<import("../types/studio").TetherStatus>("/api/tether/start", {
      method: "POST",
      body: JSON.stringify(options),
    }),

  updateTetherConfig: (patch: import("../types/studio").TetherConfigPatch) =>
    req<import("../types/studio").TetherStatus>("/api/tether/config", {
      method: "POST",
      body: JSON.stringify(patch),
    }),

  triggerTetherCapture: (folder?: string) =>
    req<{ ok: boolean; engine: string; output: string }>("/api/tether/capture", {
      method: "POST",
      body: JSON.stringify(folder ? { folder } : {}),
    }),

  getTetherCameraProps: () =>
    req<{ connected: boolean; props: Record<string, string> }>("/api/tether/camera-props"),

  setTetherCameraProp: (prop: string, value: string) =>
    req<{ ok: boolean; prop: string; value: string; output: string }>("/api/tether/camera-props", {
      method: "POST",
      body: JSON.stringify({ prop, value }),
    }),

  stopTether: () => req<import("../types/studio").TetherStatus>("/api/tether/stop", { method: "POST" }),

  tetherMonitorUrl: () => {
    const base = API_BASE || window.location.origin;
    return `${base}/tether-monitor`;
  },

  connectTetherSocket: (onMessage: (msg: Record<string, unknown>) => void): WebSocket => {
    const ws = new WebSocket(wsUrl("/ws/tether"));
    ws.onmessage = (ev) => {
      try {
        onMessage(JSON.parse(ev.data) as Record<string, unknown>);
      } catch {
        // ignore
      }
    };
    return ws;
  },

  listGalleries: () =>
    req<{
      galleries: {
        id: string;
        token: string;
        title: string;
        hasPin: boolean;
        watermarkText: string;
        itemIds: string[];
        itemCount: number;
        createdAt: string;
      }[];
    }>("/api/galleries"),

  createGallery: (payload: {
    title: string;
    itemIds: string[];
    pin: string;
    watermarkText: string;
  }) =>
    req<{
      id: string;
      token: string;
      title: string;
      hasPin: boolean;
      watermarkText: string;
      itemIds: string[];
      itemCount: number;
      createdAt: string;
    }>("/api/galleries", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  deleteGallery: (galleryId: string) =>
    req<{ ok: boolean }>(`/api/galleries/${encodeURIComponent(galleryId)}`, {
      method: "DELETE",
    }),

  galleryPublicUrl: (token: string) => {
    const base = API_BASE || window.location.origin;
    return `${base}/gallery/${encodeURIComponent(token)}`;
  },

  // --- Phase 51: Pro Backdrop Studio ---
  getBackdropConfig: () =>
    req<{ config: BackdropConfig }>("/api/backdrop/config"),

  saveBackdropConfig: (config: BackdropConfig) =>
    req<{ config: BackdropConfig }>("/api/backdrop/config", {
      method: "PUT",
      body: JSON.stringify(config),
    }),

  listBackdropOverlays: () =>
    req<{ overlays: BackdropOverlayItem[] }>("/api/backdrop/overlays"),

  uploadBackdropOverlay: async (file: File): Promise<{ ok: boolean; overlay: BackdropOverlayItem }> => {
    const form = new FormData();
    form.append("file", file, file.name);
    const res = await fetch(`${API_BASE}/api/backdrop/overlays/upload`, {
      method: "POST",
      body: form,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json() as Promise<{ ok: boolean; overlay: BackdropOverlayItem }>;
  },

  backdropOverlayUrl: (name: string) =>
    `${API_BASE}/api/backdrop/overlays/${encodeURIComponent(name)}`,

  deleteBackdropOverlay: (name: string) =>
    req<{ ok: boolean; deleted: string }>(`/api/backdrop/overlays/${encodeURIComponent(name)}`, {
      method: "DELETE",
    }),

  listBackdropPrinters: () =>
    req<{ printers: BackdropPrinterItem[] }>("/api/backdrop/printers"),

  renderBackdropPreview: async (payload: {
    vcId: string;
    config?: BackdropConfig;
    framing?: BackdropFraming;
    maxEdge?: number;
  }): Promise<Blob> => {
    const res = await fetch(`${API_BASE}/api/backdrop/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.blob();
  },

  processBackdropPhoto: (payload: {
    vcId: string;
    config?: BackdropConfig;
    framing?: BackdropFraming;
    doExport?: boolean;
    doPrint?: boolean;
    doImmich?: boolean;
    copies?: number;
  }) =>
    req<{ ok: boolean; job: BackdropJobRecord }>("/api/backdrop/process", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getBackdropHistory: () =>
    req<{ history: BackdropJobRecord[] }>("/api/backdrop/history"),

  reprintBackdropJob: (jobId: string, copies?: number) =>
    req<{ ok: boolean; job: BackdropJobRecord }>(`/api/backdrop/reprint/${encodeURIComponent(jobId)}`, {
      method: "POST",
      body: JSON.stringify({ copies: copies ?? null }),
    }),

  testBackdropImmich: (serverUrl: string, apiKey: string) =>
    req<{ ok: boolean; user?: string; email?: string; error?: string }>("/api/backdrop/immich/test", {
      method: "POST",
      body: JSON.stringify({ serverUrl, apiKey }),
    }),

  listBackdropImmichAlbums: (serverUrl: string, apiKey: string) =>
    req<{ ok: boolean; albums: { id: string; albumName: string; assetCount: number }[] }>(
      "/api/backdrop/immich/albums",
      {
        method: "POST",
        body: JSON.stringify({ serverUrl, apiKey }),
      }
    ),

  createBackdropImmichAlbum: (serverUrl: string, apiKey: string, albumName: string) =>
    req<{ ok: boolean; album: { id: string; albumName: string; assetCount: number }; shareUrl: string }>(
      "/api/backdrop/immich/albums/create",
      {
        method: "POST",
        body: JSON.stringify({ serverUrl, apiKey, albumName }),
      }
    ),

  getBackdropImmichShareLink: (serverUrl: string, apiKey: string, albumId: string) =>
    req<{ ok: boolean; shareUrl: string }>("/api/backdrop/immich/share-link", {
      method: "POST",
      body: JSON.stringify({ serverUrl, apiKey, albumId }),
    }),

  // --- Phase 52: SiKram Multi-Event, Photo Lab Queue, Fast Sync & Live Slideshow ---
  listBackdropEvents: () =>
    req<{ activeEventId: string; events: BackdropEventSummary[] }>("/api/backdrop/events"),

  createBackdropEvent: (eventName: string, eventDate?: string) =>
    req<{ ok: boolean; config: BackdropConfig; activeEventId: string; events: BackdropEventSummary[] }>(
      "/api/backdrop/events",
      {
        method: "POST",
        body: JSON.stringify({ eventName, eventDate: eventDate ?? "" }),
      }
    ),

  activateBackdropEvent: (eventId: string) =>
    req<{ ok: boolean; config: BackdropConfig; activeEventId: string; events: BackdropEventSummary[] }>(
      `/api/backdrop/events/${encodeURIComponent(eventId)}/activate`,
      { method: "POST" }
    ),

  deleteBackdropEvent: (eventId: string) =>
    req<{ ok: boolean; config: BackdropConfig; activeEventId: string; events: BackdropEventSummary[] }>(
      `/api/backdrop/events/${encodeURIComponent(eventId)}`,
      { method: "DELETE" }
    ),

  getBackdropQueue: (status?: "pending" | "approved" | "rejected") =>
    req<{ queue: BackdropQueueItem[] }>(
      status ? `/api/backdrop/queue?status=${encodeURIComponent(status)}` : "/api/backdrop/queue"
    ),

  approveBackdropQueueItem: (
    queueId: string,
    payload?: { framing?: BackdropFraming; doExport?: boolean; doPrint?: boolean; doImmich?: boolean; copies?: number }
  ) =>
    req<{ ok: boolean; queueItem: BackdropQueueItem; job: BackdropJobRecord }>(
      `/api/backdrop/queue/${encodeURIComponent(queueId)}/approve`,
      {
        method: "POST",
        body: JSON.stringify(payload ?? {}),
      }
    ),

  rejectBackdropQueueItem: (queueId: string) =>
    req<{ ok: boolean; queueItem: BackdropQueueItem }>(
      `/api/backdrop/queue/${encodeURIComponent(queueId)}/reject`,
      { method: "POST" }
    ),

  getBackdropFastSyncStatus: () =>
    req<BackdropFastSyncStatus>("/api/backdrop/fast-sync/status"),

  startBackdropFastSync: (folderPath: string) =>
    req<{ ok: boolean } & BackdropFastSyncStatus>("/api/backdrop/fast-sync/start", {
      method: "POST",
      body: JSON.stringify({ folderPath }),
    }),

  stopBackdropFastSync: () =>
    req<{ ok: boolean } & BackdropFastSyncStatus>("/api/backdrop/fast-sync/stop", {
      method: "POST",
    }),

  getBackdropSlideshowFeed: () =>
    req<BackdropSlideshowFeed>("/api/backdrop/slideshow/feed"),

  backdropRenderUrl: (relativePath: string) =>
    relativePath.startsWith("http") ? relativePath : `${API_BASE}${relativePath}`,

  // --- Phase 59: Auto-Update Checker & In-App Installer ---
  checkForUpdates: () => req<UpdateCheckResult>("/api/updater/check"),

  startUpdateDownload: (url: string, filename?: string | null) =>
    req<UpdateDownloadStatus>("/api/updater/download", {
      method: "POST",
      body: JSON.stringify({ url, filename: filename ?? null }),
    }),

  getUpdateDownloadStatus: () =>
    req<UpdateDownloadStatus>("/api/updater/download/status"),

  cancelUpdateDownload: () =>
    req<UpdateDownloadStatus>("/api/updater/download/cancel", {
      method: "POST",
    }),

  launchUpdateInstaller: () =>
    req<{ launched: boolean; filePath: string; timestamp: number }>("/api/updater/install", {
      method: "POST",
    }),
};

export interface UpdateCheckResult {
  status: "update_available" | "up_to_date" | "offline" | "error";
  currentVersion: string;
  latestVersion: string;
  releaseName: string;
  releaseNotes: string;
  releaseUrl: string;
  publishedAt: string;
  downloadUrl: string | null;
  assetName: string | null;
  assetSize: number;
  checkedAt: string;
  message: string;
}

export interface UpdateDownloadStatus {
  status: "idle" | "downloading" | "ready" | "error";
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  filePath: string | null;
  error: string | null;
}

export interface BackdropImmichConfig {
  enabled: boolean;
  serverUrl: string;
  apiKey: string;
  albumId: string;
  albumName: string;
  shareUrl: string;
}

export interface BackdropConfig {
  eventId: string;
  eventName: string;
  eventDate: string;
  paperSize: "4x6" | "5x7" | "6x8" | "original";
  dpi: number;
  landscapeOverlay: string;
  portraitOverlay: string;
  overlayOpacity: number;
  presetId: string;
  printMode: "direct" | "hot_folder" | "both";
  printerName: string;
  copies: number;
  hotFolderDir: string;
  exportDir: string;
  watchFolderDir: string;
  moderationMode: "auto" | "manual";
  beautyEnabled: boolean;
  beautySkinSmooth: number;
  beautyBrighten: number;
  slideshowIntervalSec: number;
  autoApplyPreset: boolean;
  autoOverlay: boolean;
  autoExport: boolean;
  autoPrint: boolean;
  autoUploadImmich: boolean;
  automationEnabled: boolean;
  immich: BackdropImmichConfig;
}

export interface BackdropEventSummary {
  eventId: string;
  eventName: string;
  eventDate: string;
  paperSize: string;
  moderationMode: "auto" | "manual";
  albumName: string;
}

export interface BackdropQueueItem {
  id: string;
  eventId: string;
  vcId: string;
  fileName: string;
  status: "pending" | "approved" | "rejected";
  source: string;
  createdAt: string;
}

export interface BackdropFastSyncStatus {
  active: boolean;
  folder: string;
  syncedCount: number;
  lastFile: string;
}

export interface BackdropSlideshowFeed {
  eventId: string;
  eventName: string;
  eventDate: string;
  shareUrl: string;
  albumName: string;
  intervalSec: number;
  revision: number;
  total: number;
  photos: { id: string; fileName: string; imageUrl: string; createdAt: string }[];
}

export interface BackdropFraming {
  scale: number;
  offsetX: number;
  offsetY: number;
}

export interface BackdropOverlayItem {
  name: string;
  width: number;
  height: number;
  orientation: "landscape" | "portrait";
  sizeBytes: number;
}

export interface BackdropPrinterItem {
  name: string;
  isDefault: boolean;
  status: string;
  driver: string;
}

export interface BackdropJobRecord {
  id: string;
  vcId: string;
  fileName: string;
  renderedPath: string;
  exportedPaths: string[];
  printed: boolean;
  copies: number;
  immichUploaded: boolean;
  trigger: string;
  errors: string[];
  createdAt: string;
}

export interface MobileUploadRecord {
  id: string | null;
  fileName: string;
  savedPath: string;
  sizeBytes: number;
  isRaw: boolean;
  hasRecipe: boolean;
  isBaked: boolean;
  pickFlag: string;
  rating: number;
  deviceName: string;
  receivedAt: string;
  duplicate: boolean;
}

export interface MobileSyncStatus {
  destFolder: string;
  organizeByDate: boolean;
  autoCollection: boolean;
  skipDuplicates: boolean;
  sessionName: string;
  receivedCount: number;
  recentUploads: MobileUploadRecord[];
  lanIps: string[];
  port: number;
  primaryUrl: string;
  pinEnabled: boolean;
}

export interface MobileUsbDevice {
  name: string;
  instanceId: string;
}
