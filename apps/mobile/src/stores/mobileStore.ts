import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { create } from "zustand";
import { defaultRecipe, type EditRecipe } from "@studio-types/studio";
import type { NativeTetherPhotoEvent } from "../plugins/mobileTether";
import { applyPresetToRecipe, applySelectivePaste, BUILTIN_MOBILE_PRESETS } from "../presets/builtinPresets";
import { renderRecipeToJpegBlob } from "../services/exportService";
import { uploadBlobToImmich } from "../services/immichService";
import {
  deletePersistedPhoto,
  loadAllPersistedPhotos,
  savePersistedPhoto,
  saveRaw16Buffer,
  updatePersistedPhotoMeta,
} from "../services/libraryDb";
import { demosaicRawOnPc, uploadPhotoToPc } from "../services/pcHybridClient";
import { createFastThumbnailBlob, extractPreviewBlobFromFile } from "../services/rawPreviewJs";
import { parseXmpPreset } from "../services/xmpParser";
import {
  DEFAULT_COPY_SETTINGS_MASK,
  type CopySettingsMask,
  type DisplaySettings,
  type ExportSettings,
  type ImmichSettings,
  type MobilePhoto,
  type MobilePreset,
  type MobileTab,
  type PcHybridSettings,
  type PhotoVersion,
  type RawEngineSettings,
  type TetherSettings,
} from "../types/mobile";

const STORAGE_KEY = "amezi_lumina_mobile_settings_v1";

/** In-memory reference to original Gallery RAW File objects for PC Hybrid 16-bit Demosaic (LRU-capped) */
const MAX_RAW_FILE_REFS = 40;
const rawFilesMap = new Map<string, File>();

function rememberRawFile(photoId: string, file: File) {
  rawFilesMap.set(photoId, file);
  if (rawFilesMap.size > MAX_RAW_FILE_REFS) {
    const oldestKey = rawFilesMap.keys().next().value;
    if (oldestKey) rawFilesMap.delete(oldestKey);
  }
}

interface PersistedConfig {
  immich?: Partial<ImmichSettings>;
  pcHybrid?: Partial<PcHybridSettings>;
  tether?: Partial<TetherSettings>;
  exportSettings?: Partial<ExportSettings>;
  rawEngine?: Partial<RawEngineSettings>;
  display?: Partial<DisplaySettings>;
  syncedPresets?: MobilePreset[];
  userPresets?: MobilePreset[];
}

function loadConfig(): PersistedConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as PersistedConfig;
  } catch {
    return {};
  }
}

function saveConfig(cfg: PersistedConfig) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

const saved = loadConfig();

const DEFAULT_IMMICH: ImmichSettings = {
  serverUrl: "",
  apiKey: "",
  albumId: "",
  albumName: "",
  shareUrl: "",
  autoUploadTether: true,
  uploadEdited: true,
  ...(saved.immich ?? {}),
};

const DEFAULT_PC: PcHybridSettings = {
  enabled: false,
  serverUrl: "",
  pin: "",
  connected: false,
  autoDecodeRawViaPc: false,
  autoSyncTetherToPc: false,
  sendMode: "original_with_recipe",
  ...(saved.pcHybrid ?? {}),
};

const DEFAULT_TETHER: TetherSettings = {
  channel: "wifi_ftp",
  fileFilter: "all",
  fastTetherMode: true,
  autoPresetId: "",
  autoUploadImmich: false,
  ftpPort: 2121,
  ftpUser: "amezi",
  ftpPass: "1234",
  ccapiHost: "",
  watchedFolder: "DCIM/Camera",
  statusDetail: "Idle",
  ...(saved.tether ?? {}),
  active: false,
};

const DEFAULT_RAW_ENGINE: RawEngineSettings = {
  decodeMode: "auto",
  previewMaxEdge: 2560,
  minEmbeddedEdge: 1200,
  autoRotateExif: true,
  ...(saved.rawEngine ?? {}),
};

const DEFAULT_DISPLAY: DisplaySettings = {
  libraryFit: "contain",
  libraryColumns: 3,
  showRawSourceBadge: true,
  ...(saved.display ?? {}),
};

const DEFAULT_EXPORT: ExportSettings = {
  maxEdge: 2048,
  format: "jpeg",
  quality: 92,
  locationMode: "pictures",
  subfolder: "",
  safTreeUri: "",
  safDisplayName: "",
  ...(saved.exportSettings ?? {}),
  watermark: {
    mode: "off",
    text: "© AMEZI Studio",
    textColor: "#ffffff",
    logoDataUrl: "",
    position: "bottom-right",
    sizePct: 5,
    opacity: 75,
    marginPct: 3,
    offsetXPct: 0,
    offsetYPct: 0,
    applyOnImmich: false,
    ...(saved.exportSettings?.watermark ?? {}),
  },
};

const persistTimers = new Map<string, ReturnType<typeof setTimeout>>();

function schedulePersistMeta(photo: MobilePhoto) {
  const prev = persistTimers.get(photo.id);
  if (prev) globalThis.clearTimeout(prev);
  persistTimers.set(
    photo.id,
    globalThis.setTimeout(() => {
      persistTimers.delete(photo.id);
      void updatePersistedPhotoMeta(photo);
    }, 350)
  );
}

function sleep(ms: number) {
  return new Promise((res) => globalThis.setTimeout(res, ms));
}

// Serial FIFO Background Transfer Queue (max 1 concurrent transfer/WebGL2 render -> 60fps UI during bursts!)
const transferQueue: Array<() => Promise<unknown>> = [];
let transferWorkerBusy = false;

function revokePhotoUrls(p: MobilePhoto) {
  if (p.previewUrl?.startsWith("blob:")) {
    try {
      URL.revokeObjectURL(p.previewUrl);
    } catch {
      // ignore
    }
  }
  if (p.thumbUrl?.startsWith("blob:")) {
    try {
      URL.revokeObjectURL(p.thumbUrl);
    } catch {
      // ignore
    }
  }
}

interface MobileStoreState {
  hydrated: boolean;
  activeTab: MobileTab;
  photos: MobilePhoto[];
  activePhotoId: string | null;
  copiedRecipe: EditRecipe | null;
  copiedMask: CopySettingsMask;
  historyPast: Record<string, EditRecipe[]>;
  historyFuture: Record<string, EditRecipe[]>;
  presets: MobilePreset[];
  immich: ImmichSettings;
  pcHybrid: PcHybridSettings;
  tether: TetherSettings;
  exportSettings: ExportSettings;
  rawEngine: RawEngineSettings;
  display: DisplaySettings;
  transferQueueCount: number;
  toast: { message: string; kind: "info" | "success" | "error" } | null;

  hydrateLibrary: () => Promise<void>;
  setActiveTab: (tab: MobileTab) => void;
  setActivePhotoId: (id: string | null) => void;
  showToast: (message: string, kind?: "info" | "success" | "error") => void;
  addPhotosFromFiles: (files: File[], source?: MobilePhoto["source"]) => Promise<void>;
  addPhotoFromNativeTether: (ev: NativeTetherPhotoEvent) => Promise<void>;
  updatePhotoRecipe: (photoId: string, updater: (prev: EditRecipe) => EditRecipe) => void;
  undoActiveRecipe: () => void;
  redoActiveRecipe: () => void;
  applyPresetToActive: (preset: MobilePreset, amount?: number) => void;
  saveCurrentAsPreset: (name: string, category?: string) => MobilePreset | null;
  deleteUserPreset: (presetId: string) => void;
  resetActiveRecipe: () => void;
  setPhotoEditedThumb: (photoId: string, dataUrl: string | null) => void;
  socialStudioPhotos: MobilePhoto[] | null;
  socialStudioMode: "frames" | "collage";
  openSocialStudio: (photos: MobilePhoto[], mode?: "frames" | "collage") => void;
  closeSocialStudio: () => void;
  copyActiveRecipe: () => void;
  copyActiveRecipeWithMask: (mask: CopySettingsMask) => void;
  pasteRecipeToPhotos: (photoIds: string[]) => void;
  savePhotoVersion: (photoId: string, name: string) => PhotoVersion | null;
  applyPhotoVersion: (photoId: string, versionId: string) => void;
  deletePhotoVersion: (photoId: string, versionId: string) => void;
  importXmpPresets: (files: File[]) => Promise<void>;
  setPhotoRating: (photoId: string, rating: number) => void;
  setPhotoFlag: (photoId: string, flag: MobilePhoto["pickFlag"]) => void;
  deletePhoto: (photoId: string) => void;
  deletePhotos: (photoIds: string[]) => void;
  clearLibrary: () => void;
  decodeRawViaPc: (photoId: string) => Promise<boolean>;
  sendPhotoToPc: (photoId: string) => Promise<boolean>;
  sendPickedToPc: () => Promise<void>;
  updateImmich: (patch: Partial<ImmichSettings>) => void;
  updatePcHybrid: (patch: Partial<PcHybridSettings>) => void;
  updateTether: (patch: Partial<TetherSettings>) => void;
  updateExportSettings: (patch: Partial<ExportSettings>) => void;
  updateRawEngine: (patch: Partial<RawEngineSettings>) => void;
  updateDisplay: (patch: Partial<DisplaySettings>) => void;
  mergeSyncedPresets: (pcPresets: MobilePreset[]) => void;
  uploadPhotoToImmich: (photoId: string, retryDelaysMs?: number[]) => Promise<boolean>;
  uploadPickedToImmich: () => Promise<void>;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
const MAX_HISTORY_STEPS = 30;
const lastHistoryPushMs = new Map<string, number>();

function cloneRecipe(r: EditRecipe): EditRecipe {
  return JSON.parse(JSON.stringify(r)) as EditRecipe;
}

function persistAllConfig(s: MobileStoreState) {
  saveConfig({
    immich: s.immich,
    pcHybrid: s.pcHybrid,
    tether: s.tether,
    exportSettings: s.exportSettings,
    rawEngine: s.rawEngine,
    display: s.display,
    syncedPresets: s.presets.filter((p) => p.source === "pc_sync"),
    userPresets: s.presets.filter((p) => p.source === "user"),
  });
}

export const useMobileStore = create<MobileStoreState>((set, get) => ({
  hydrated: false,
  activeTab: "library",
  photos: [],
  activePhotoId: null,
  copiedRecipe: null,
  copiedMask: { ...DEFAULT_COPY_SETTINGS_MASK },
  historyPast: {},
  historyFuture: {},
  presets: [
    ...BUILTIN_MOBILE_PRESETS,
    ...(saved.userPresets ?? []),
    ...(saved.syncedPresets ?? []),
  ],
  immich: DEFAULT_IMMICH,
  pcHybrid: DEFAULT_PC,
  tether: DEFAULT_TETHER,
  exportSettings: DEFAULT_EXPORT,
  rawEngine: DEFAULT_RAW_ENGINE,
  display: DEFAULT_DISPLAY,
  transferQueueCount: 0,
  toast: null,

  hydrateLibrary: async () => {
    if (get().hydrated) return;
    const restored = await loadAllPersistedPhotos();
    set((s) => ({
      hydrated: true,
      photos: restored.length > 0 ? restored : s.photos,
      activePhotoId: restored[0]?.id ?? s.activePhotoId,
    }));
  },

  setActiveTab: (tab) => set({ activeTab: tab }),
  setActivePhotoId: (id) => set({ activePhotoId: id }),

  showToast: (message, kind = "info") => {
    set({ toast: { message, kind } });
    if (toastTimer !== null) globalThis.clearTimeout(toastTimer);
    toastTimer = globalThis.setTimeout(() => set({ toast: null }), 3200);
  },

  addPhotosFromFiles: async (files, source = "gallery") => {
    const { tether, presets } = get();
    const autoPreset =
      source !== "gallery" && tether.autoPresetId
        ? presets.find((p) => p.id === tether.autoPresetId)
        : undefined;

    const added: MobilePhoto[] = [];
    const { rawEngine, pcHybrid } = get();
    for (const file of files) {
      const { blob, isRaw } = await extractPreviewBlobFromFile(file, {
        autoRotateExif: rawEngine.autoRotateExif,
      });
      const previewUrl = URL.createObjectURL(blob);
      const thumbBlob = await createFastThumbnailBlob(blob, 320);
      const thumbUrl = thumbBlob ? URL.createObjectURL(thumbBlob) : undefined;
      let width = 0;
      let height = 0;
      try {
        const img = await new Promise<HTMLImageElement>((res, rej) => {
          const el = new Image();
          el.onload = () => res(el);
          el.onerror = rej;
          el.src = previewUrl;
        });
        width = img.naturalWidth;
        height = img.naturalHeight;
      } catch {
        // fallback dimensions
      }
      let recipe = defaultRecipe();
      if (autoPreset) {
        recipe = applyPresetToRecipe(recipe, autoPreset);
      }
      const photoId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      if (isRaw) {
        rememberRawFile(photoId, file);
      }
      const photo: MobilePhoto = {
        id: photoId,
        fileName: file.name || `IMG_${Date.now()}.jpg`,
        mimeType: blob.type || file.type || "image/jpeg",
        sizeBytes: file.size,
        width,
        height,
        capturedAt: new Date(file.lastModified || Date.now()).toISOString(),
        source,
        previewUrl,
        thumbUrl,
        isRaw,
        rawSource: isRaw ? "embedded" : "original",
        rating: 0,
        pickFlag: "none",
        recipe,
        immichStatus: "idle",
      };
      added.push(photo);
      void savePersistedPhoto(photo, blob);
    }

    set((s) => ({
      photos: [...added, ...s.photos],
      activePhotoId: added[0]?.id ?? s.activePhotoId,
    }));

    if (added.length > 0) {
      get().showToast(`Imported ${added.length} photo${added.length > 1 ? "s" : ""}`, "success");
    }

    // Auto-Decode RAW via PC Hybrid if enabled and connected
    if (pcHybrid.connected && pcHybrid.serverUrl && (pcHybrid.autoDecodeRawViaPc || rawEngine.decodeMode === "pc_16bit")) {
      for (const p of added) {
        if (p.isRaw) {
          void get().decodeRawViaPc(p.id);
        }
      }
    }

    if (source !== "gallery" && tether.autoUploadImmich && get().immich.serverUrl && get().immich.apiKey) {
      for (const p of added) {
        void get().uploadPhotoToImmich(p.id);
      }
    }
  },

  addPhotoFromNativeTether: async (ev) => {
    const state = get();
    if (state.photos.some((p) => p.nativeUri === ev.filePath)) {
      return;
    }

    const sourcePreviewPath = ev.previewPath || ev.filePath;
    const previewUrl = Capacitor.isNativePlatform()
      ? Capacitor.convertFileSrc(sourcePreviewPath)
      : sourcePreviewPath;
    const thumbUrl = ev.thumbPath
      ? Capacitor.isNativePlatform()
        ? Capacitor.convertFileSrc(ev.thumbPath)
        : ev.thumbPath
      : undefined;

    const autoPreset = state.tether.autoPresetId
      ? state.presets.find((p) => p.id === state.tether.autoPresetId)
      : undefined;

    let recipe = defaultRecipe();
    if (autoPreset) {
      recipe = applyPresetToRecipe(recipe, autoPreset);
    }

    const photo: MobilePhoto = {
      id: `tether_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      fileName: ev.fileName || "TetherShot.jpg",
      mimeType: "image/jpeg",
      sizeBytes: ev.sizeBytes || 0,
      width: 0,
      height: 0,
      capturedAt: ev.capturedAt || new Date().toISOString(),
      source: ev.channel || "wifi_ftp",
      previewUrl,
      thumbUrl,
      nativeUri: sourcePreviewPath,
      rawFilePath: ev.isRaw ? ev.filePath : undefined,
      isRaw: Boolean(ev.isRaw),
      rawSource: ev.previewSource || (ev.isRaw ? "embedded" : "original"),
      cameraModel: ev.cameraModel || undefined,
      exifSummary: ev.exifSummary || undefined,
      rating: 0,
      pickFlag: "none",
      recipe,
      immichStatus: "idle",
    };

    set((s) => ({
      photos: [photo, ...s.photos],
      activePhotoId: photo.id,
    }));
    void savePersistedPhoto(photo);

    if (Capacitor.isNativePlatform()) {
      void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    }
    get().showToast(`Tether: ${photo.fileName}`, "success");

    const enqueueBg = (task: () => Promise<unknown>) => {
      transferQueue.push(task);
      set({ transferQueueCount: transferQueue.length + (transferWorkerBusy ? 1 : 0) });
      if (transferWorkerBusy) return;
      transferWorkerBusy = true;
      void (async () => {
        try {
          while (transferQueue.length > 0) {
            const next = transferQueue.shift()!;
            set({ transferQueueCount: transferQueue.length + 1 });
            try {
              await next();
            } catch {
              // handled inside task
            }
          }
        } finally {
          transferWorkerBusy = false;
          set({ transferQueueCount: 0 });
        }
      })();
    };

    if (
      photo.isRaw &&
      state.pcHybrid.connected &&
      state.pcHybrid.serverUrl &&
      (state.pcHybrid.autoDecodeRawViaPc || state.rawEngine.decodeMode === "pc_16bit")
    ) {
      enqueueBg(() => get().decodeRawViaPc(photo.id));
    }

    if (state.tether.autoUploadImmich && state.immich.serverUrl && state.immich.apiKey) {
      enqueueBg(() => get().uploadPhotoToImmich(photo.id));
    }
    if (state.pcHybrid.autoSyncTetherToPc && state.pcHybrid.serverUrl) {
      enqueueBg(() => get().sendPhotoToPc(photo.id));
    }
  },

  updatePhotoRecipe: (photoId, updater) =>
    set((s) => {
      const target = s.photos.find((p) => p.id === photoId);
      if (!target) return s;
      const now = Date.now();
      const lastPush = lastHistoryPushMs.get(photoId) ?? 0;
      let historyPast = s.historyPast;
      let historyFuture = s.historyFuture;
      if (now - lastPush > 420) {
        const prevStack = s.historyPast[photoId] ?? [];
        historyPast = {
          ...s.historyPast,
          [photoId]: [...prevStack.slice(-(MAX_HISTORY_STEPS - 1)), cloneRecipe(target.recipe)],
        };
        if (s.historyFuture[photoId]?.length) {
          historyFuture = { ...s.historyFuture, [photoId]: [] };
        }
      }
      lastHistoryPushMs.set(photoId, now);

      const photos = s.photos.map((p) => {
        if (p.id !== photoId) return p;
        const updated = { ...p, recipe: updater(p.recipe) };
        schedulePersistMeta(updated);
        return updated;
      });
      return { photos, historyPast, historyFuture };
    }),

  undoActiveRecipe: () => {
    const state = get();
    const id = state.activePhotoId;
    if (!id) return;
    const past = state.historyPast[id];
    if (!past || past.length === 0) return;
    const active = state.photos.find((p) => p.id === id);
    if (!active) return;
    const prevRecipe = past[past.length - 1];
    lastHistoryPushMs.delete(id);
    set((s) => {
      const future = s.historyFuture[id] ?? [];
      const photos = s.photos.map((p) => {
        if (p.id !== id) return p;
        const updated = { ...p, recipe: cloneRecipe(prevRecipe) };
        schedulePersistMeta(updated);
        return updated;
      });
      return {
        photos,
        historyPast: { ...s.historyPast, [id]: past.slice(0, -1) },
        historyFuture: {
          ...s.historyFuture,
          [id]: [...future.slice(-(MAX_HISTORY_STEPS - 1)), cloneRecipe(active.recipe)],
        },
      };
    });
  },

  redoActiveRecipe: () => {
    const state = get();
    const id = state.activePhotoId;
    if (!id) return;
    const future = state.historyFuture[id];
    if (!future || future.length === 0) return;
    const active = state.photos.find((p) => p.id === id);
    if (!active) return;
    const nextRecipe = future[future.length - 1];
    lastHistoryPushMs.delete(id);
    set((s) => {
      const past = s.historyPast[id] ?? [];
      const photos = s.photos.map((p) => {
        if (p.id !== id) return p;
        const updated = { ...p, recipe: cloneRecipe(nextRecipe) };
        schedulePersistMeta(updated);
        return updated;
      });
      return {
        photos,
        historyPast: {
          ...s.historyPast,
          [id]: [...past.slice(-(MAX_HISTORY_STEPS - 1)), cloneRecipe(active.recipe)],
        },
        historyFuture: { ...s.historyFuture, [id]: future.slice(0, -1) },
      };
    });
  },

  applyPresetToActive: (preset, amount = 1) => {
    const id = get().activePhotoId;
    if (!id) return;
    lastHistoryPushMs.delete(id);
    get().updatePhotoRecipe(id, (prev) => applyPresetToRecipe(prev, preset, amount));
    get().showToast(
      amount !== 1 ? `Preset: ${preset.name} (${Math.round(amount * 100)}%)` : `Preset: ${preset.name}`,
      "info"
    );
  },

  saveCurrentAsPreset: (name, category = "My Presets") => {
    const state = get();
    const active = state.photos.find((p) => p.id === state.activePhotoId);
    const cleanName = (name || "").trim();
    if (!active || !cleanName) return null;
    const cloned = JSON.parse(JSON.stringify(active.recipe)) as EditRecipe;
    const { crop: _omitCrop, masks: _omitMasks, ...recipePatch } = cloned;
    const newPreset: MobilePreset = {
      id: `user_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      category: (category || "My Presets").trim() || "My Presets",
      source: "user",
      recipePatch,
    };
    set((s) => {
      const next = { ...s, presets: [...s.presets, newPreset] };
      persistAllConfig(next);
      return { presets: next.presets };
    });
    state.showToast(`Saved preset: ${cleanName}`, "success");
    return newPreset;
  },

  deleteUserPreset: (presetId) =>
    set((s) => {
      const next = {
        ...s,
        presets: s.presets.filter((p) => !(p.id === presetId && p.source === "user")),
      };
      persistAllConfig(next);
      return { presets: next.presets };
    }),

  resetActiveRecipe: () => {
    const id = get().activePhotoId;
    if (!id) return;
    get().updatePhotoRecipe(id, () => defaultRecipe());
    get().setPhotoEditedThumb(id, null);
    get().showToast("Reset to As Shot", "info");
  },

  setPhotoEditedThumb: (photoId, dataUrl) => {
    let updatedPhoto: MobilePhoto | undefined;
    set((s) => ({
      photos: s.photos.map((p) => {
        if (p.id !== photoId) return p;
        updatedPhoto = { ...p, editedThumbUrl: dataUrl ?? undefined };
        return updatedPhoto;
      }),
    }));
    if (updatedPhoto) {
      void updatePersistedPhotoMeta(updatedPhoto);
    }
  },

  socialStudioPhotos: null,
  socialStudioMode: "frames",
  openSocialStudio: (photos, mode) => {
    if (!photos || photos.length === 0) return;
    const resolvedMode = mode ?? (photos.length >= 2 ? "collage" : "frames");
    set({ socialStudioPhotos: photos, socialStudioMode: resolvedMode });
  },
  closeSocialStudio: () => set({ socialStudioPhotos: null }),

  copyActiveRecipe: () => {
    get().copyActiveRecipeWithMask(get().copiedMask);
  },

  copyActiveRecipeWithMask: (mask) => {
    const state = get();
    const active = state.photos.find((p) => p.id === state.activePhotoId);
    if (!active) return;
    const activeModules = Object.values(mask).filter(Boolean).length;
    set({
      copiedRecipe: cloneRecipe(active.recipe),
      copiedMask: { ...mask },
    });
    state.showToast(`Copied ${activeModules} module${activeModules !== 1 ? "s" : ""} from ${active.fileName}`, "info");
  },

  pasteRecipeToPhotos: (photoIds) => {
    const { copiedRecipe, copiedMask } = get();
    if (!copiedRecipe || photoIds.length === 0) return;
    const idSet = new Set(photoIds);
    set((s) => {
      const photos = s.photos.map((p) => {
        if (!idSet.has(p.id)) return p;
        const nextRecipe = applySelectivePaste(p.recipe, copiedRecipe, copiedMask);
        const updated = { ...p, recipe: nextRecipe };
        schedulePersistMeta(updated);
        return updated;
      });
      return { photos };
    });
    get().showToast(`Pasted settings to ${photoIds.length} photo${photoIds.length > 1 ? "s" : ""}`, "success");
  },

  savePhotoVersion: (photoId, name) => {
    const state = get();
    const photo = state.photos.find((p) => p.id === photoId);
    const cleanName = (name || "").trim() || `Version ${(photo?.versions?.length ?? 0) + 1}`;
    if (!photo) return null;
    const ver: PhotoVersion = {
      id: `ver_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName,
      createdAt: Date.now(),
      recipe: cloneRecipe(photo.recipe),
    };
    set((s) => {
      const photos = s.photos.map((p) => {
        if (p.id !== photoId) return p;
        const updated = { ...p, versions: [ver, ...(p.versions ?? [])] };
        schedulePersistMeta(updated);
        return updated;
      });
      return { photos };
    });
    state.showToast(`Saved version: ${cleanName}`, "success");
    return ver;
  },

  applyPhotoVersion: (photoId, versionId) => {
    const state = get();
    const photo = state.photos.find((p) => p.id === photoId);
    const ver = photo?.versions?.find((v) => v.id === versionId);
    if (!photo || !ver) return;
    lastHistoryPushMs.delete(photoId);
    state.updatePhotoRecipe(photoId, () => cloneRecipe(ver.recipe));
    state.showToast(`Loaded version: ${ver.name}`, "info");
  },

  deletePhotoVersion: (photoId, versionId) =>
    set((s) => {
      const photos = s.photos.map((p) => {
        if (p.id !== photoId) return p;
        const updated = { ...p, versions: (p.versions ?? []).filter((v) => v.id !== versionId) };
        schedulePersistMeta(updated);
        return updated;
      });
      return { photos };
    }),

  importXmpPresets: async (files) => {
    const imported: MobilePreset[] = [];
    for (const f of files) {
      try {
        const text = await f.text();
        imported.push(parseXmpPreset(text, f.name));
      } catch {
        // skip unreadable file
      }
    }
    if (imported.length === 0) return;
    set((s) => {
      const next = { ...s, presets: [...s.presets, ...imported] };
      persistAllConfig(next);
      return { presets: next.presets };
    });
    get().showToast(`Imported ${imported.length} .xmp preset${imported.length > 1 ? "s" : ""}`, "success");
  },

  setPhotoRating: (photoId, rating) =>
    set((s) => {
      const photos = s.photos.map((p) => {
        if (p.id !== photoId) return p;
        const updated = { ...p, rating };
        schedulePersistMeta(updated);
        return updated;
      });
      return { photos };
    }),

  setPhotoFlag: (photoId, flag) =>
    set((s) => {
      const photos = s.photos.map((p) => {
        if (p.id !== photoId) return p;
        const updated = { ...p, pickFlag: flag };
        schedulePersistMeta(updated);
        return updated;
      });
      return { photos };
    }),

  deletePhoto: (photoId) => get().deletePhotos([photoId]),

  deletePhotos: (photoIds) =>
    set((s) => {
      const idSet = new Set(photoIds);
      for (const p of s.photos) {
        if (idSet.has(p.id)) {
          revokePhotoUrls(p);
          rawFilesMap.delete(p.id);
          void deletePersistedPhoto(p.id);
        }
      }
      const next = s.photos.filter((p) => !idSet.has(p.id));
      return {
        photos: next,
        activePhotoId: s.activePhotoId && idSet.has(s.activePhotoId) ? next[0]?.id ?? null : s.activePhotoId,
      };
    }),

  updateImmich: (patch) =>
    set((s) => {
      const next = { ...s, immich: { ...s.immich, ...patch } };
      persistAllConfig(next);
      return { immich: next.immich };
    }),

  updatePcHybrid: (patch) =>
    set((s) => {
      const next = { ...s, pcHybrid: { ...s.pcHybrid, ...patch } };
      persistAllConfig(next);
      return { pcHybrid: next.pcHybrid };
    }),

  updateTether: (patch) =>
    set((s) => {
      const next = { ...s, tether: { ...s.tether, ...patch } };
      persistAllConfig(next);
      return { tether: next.tether };
    }),

  updateExportSettings: (patch) =>
    set((s) => {
      const merged: ExportSettings = {
        ...s.exportSettings,
        ...patch,
        watermark: {
          ...s.exportSettings.watermark,
          ...(patch.watermark ?? {}),
        },
      };
      const next = { ...s, exportSettings: merged };
      persistAllConfig(next);
      return { exportSettings: merged };
    }),

  updateRawEngine: (patch) =>
    set((s) => {
      const next = { ...s, rawEngine: { ...s.rawEngine, ...patch } };
      persistAllConfig(next);
      return { rawEngine: next.rawEngine };
    }),

  updateDisplay: (patch) =>
    set((s) => {
      const next = { ...s, display: { ...s.display, ...patch } };
      persistAllConfig(next);
      return { display: next.display };
    }),

  clearLibrary: () => {
    const existing = get().photos;
    for (const p of existing) {
      revokePhotoUrls(p);
      rawFilesMap.delete(p.id);
      void deletePersistedPhoto(p.id);
    }
    set({ photos: [], activePhotoId: null });
    get().showToast(`Cleared ${existing.length} photos from Library`, "info");
  },

  decodeRawViaPc: async (photoId) => {
    const state = get();
    const photo = state.photos.find((p) => p.id === photoId);
    if (!photo) return false;
    if (!state.pcHybrid.serverUrl) {
      state.showToast("Configure Hybrid PC Server URL in Settings first", "error");
      return false;
    }

    try {
      let rawBlob: Blob | null = rawFilesMap.get(photoId) ?? null;
      if (!rawBlob && photo.rawFilePath && Capacitor.isNativePlatform()) {
        const res = await fetch(Capacitor.convertFileSrc(photo.rawFilePath));
        if (res.ok) rawBlob = await res.blob();
      }
      if (!rawBlob) {
        const res = await fetch(photo.previewUrl);
        if (res.ok) rawBlob = await res.blob();
      }
      if (!rawBlob) {
        throw new Error("Original RAW file not available on device");
      }

      const { previewBlob, raw16 } = await demosaicRawOnPc({
        serverUrl: state.pcHybrid.serverUrl,
        pin: state.pcHybrid.pin,
        blob: rawBlob,
        fileName: photo.fileName,
        maxEdge: state.rawEngine.previewMaxEdge,
        requestFloat16: true,
      });

      if (raw16) {
        await saveRaw16Buffer(photoId, raw16);
      }

      const nextUrl = URL.createObjectURL(previewBlob);
      set((s) => ({
        photos: s.photos.map((p) => {
          if (p.id !== photoId) return p;
          const updated: MobilePhoto = {
            ...p,
            previewUrl: nextUrl,
            rawSource: "pc_demosaic",
            hasRaw16Buffer: Boolean(raw16),
            wbKelvin: raw16?.wbKelvin ?? p.wbKelvin,
            wbTint: raw16?.wbTint ?? p.wbTint,
          };
          void savePersistedPhoto(updated, previewBlob);
          return updated;
        }),
      }));
      get().showToast(
        raw16
          ? `True 16-bit PC RAW (+3 EV) ready: ${photo.fileName}`
          : `16-bit PC RAW decoded: ${photo.fileName}`,
        "success"
      );
      return true;
    } catch (err) {
      get().showToast(err instanceof Error ? err.message : "PC RAW Demosaic failed", "error");
      return false;
    }
  },

  sendPhotoToPc: async (photoId) => {
    const state = get();
    const photo = state.photos.find((p) => p.id === photoId);
    if (!photo) return false;
    if (!state.pcHybrid.serverUrl) {
      state.showToast("Configure Hybrid PC Server URL in Settings first", "error");
      return false;
    }

    set((s) => ({
      photos: s.photos.map((p) => (p.id === photoId ? { ...p, pcSyncStatus: "uploading" } : p)),
    }));

    try {
      const sendBaked = state.pcHybrid.sendMode === "baked_jpeg";
      let blob: Blob | null = null;
      let sendFileName = photo.fileName;

      if (sendBaked && typeof document !== "undefined") {
        blob = await renderRecipeToJpegBlob(photo.previewUrl, photo.recipe, state.exportSettings.quality / 100, 4096, {
          maxEdge: state.exportSettings.maxEdge,
          format: "jpeg",
          quality: state.exportSettings.quality / 100,
          photoId: photo.id,
          watermark:
            state.exportSettings.watermark.mode !== "off" ? state.exportSettings.watermark : undefined,
        });
        sendFileName = photo.fileName.replace(/\.[^.]+$/, "") + "_AMEZI.jpg";
      } else {
        // Non-Destructive: prefer original RAW file when available on device
        blob = rawFilesMap.get(photoId) ?? null;
        if (!blob && photo.rawFilePath && Capacitor.isNativePlatform()) {
          const res = await fetch(Capacitor.convertFileSrc(photo.rawFilePath));
          if (res.ok) blob = await res.blob();
        }
        if (!blob) {
          const res = await fetch(photo.previewUrl);
          if (res.ok) blob = await res.blob();
        }
      }

      if (!blob) throw new Error("Unable to read photo bytes for PC transfer");

      const res = await uploadPhotoToPc({
        serverUrl: state.pcHybrid.serverUrl,
        pin: state.pcHybrid.pin,
        blob,
        fileName: sendFileName,
        recipeJson: sendBaked ? "" : JSON.stringify(photo.recipe),
        pickFlag: photo.pickFlag,
        rating: photo.rating,
        deviceName: "AMEZI Mobile",
        isBaked: sendBaked,
      });

      set((s) => ({
        photos: s.photos.map((p) => {
          if (p.id !== photoId) return p;
          const updated: MobilePhoto = { ...p, pcSyncStatus: "synced" };
          schedulePersistMeta(updated);
          return updated;
        }),
      }));
      get().showToast(
        res.duplicate ? `Already on PC: ${sendFileName}` : `Sent to PC: ${sendFileName}`,
        "success"
      );
      return true;
    } catch (err) {
      set((s) => ({
        photos: s.photos.map((p) => (p.id === photoId ? { ...p, pcSyncStatus: "error" } : p)),
      }));
      get().showToast(err instanceof Error ? err.message : "Failed to send to PC", "error");
      return false;
    }
  },

  sendPickedToPc: async () => {
    const picked = get().photos.filter((p) => p.pickFlag === "pick" && p.pcSyncStatus !== "synced");
    if (picked.length === 0) {
      get().showToast("No pending Picked photos to send to PC", "info");
      return;
    }
    for (const p of picked) {
      await get().sendPhotoToPc(p.id);
    }
  },

  mergeSyncedPresets: (pcPresets) =>
    set((s) => {
      const userOnly = s.presets.filter((p) => p.source === "user");
      const next = { ...s, presets: [...BUILTIN_MOBILE_PRESETS, ...userOnly, ...pcPresets] };
      persistAllConfig(next);
      return { presets: next.presets };
    }),

  uploadPhotoToImmich: async (photoId, retryDelaysMs = [2000, 5000, 10000]) => {
    const state = get();
    const photo = state.photos.find((p) => p.id === photoId);
    if (!photo) return false;
    if (!state.immich.serverUrl || !state.immich.apiKey) {
      state.showToast("Configure Immich URL & API Key in Settings first", "error");
      return false;
    }

    set((s) => ({
      photos: s.photos.map((p) =>
        p.id === photoId ? { ...p, immichStatus: "uploading", immichError: undefined } : p
      ),
    }));

    let blob: Blob;
    try {
      if (state.immich.uploadEdited && typeof document !== "undefined") {
        const useWm = state.exportSettings.watermark.applyOnImmich;
        blob = await renderRecipeToJpegBlob(photo.previewUrl, photo.recipe, state.exportSettings.quality / 100, 4096, {
          maxEdge: useWm ? state.exportSettings.maxEdge : 4096,
          format: "jpeg",
          quality: state.exportSettings.quality / 100,
          photoId: photo.id,
          watermark: useWm ? state.exportSettings.watermark : undefined,
        });
      } else {
        const res = await fetch(photo.previewUrl);
        blob = await res.blob();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to prepare photo";
      set((s) => ({
        photos: s.photos.map((p) =>
          p.id === photoId ? { ...p, immichStatus: "error", immichError: msg } : p
        ),
      }));
      get().showToast(`Immich error: ${msg}`, "error");
      return false;
    }

    const maxAttempts = retryDelaysMs.length + 1;
    let lastError = "Upload failed";

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const curImmich = get().immich;
        const result = await uploadBlobToImmich({
          serverUrl: curImmich.serverUrl,
          apiKey: curImmich.apiKey,
          blob,
          fileName: photo.fileName.replace(/\.[^.]+$/, "") + ".jpg",
          capturedAt: photo.capturedAt,
          albumId: curImmich.albumId || undefined,
        });
        set((s) => ({
          photos: s.photos.map((p) => {
            if (p.id !== photoId) return p;
            const updated: MobilePhoto = { ...p, immichStatus: "uploaded", immichAssetId: result.assetId };
            schedulePersistMeta(updated);
            return updated;
          }),
        }));
        get().showToast(
          result.duplicate ? `Already in Immich: ${photo.fileName}` : `Uploaded to Immich: ${photo.fileName}`,
          "success"
        );
        return true;
      } catch (err) {
        lastError = err instanceof Error ? err.message : "Upload failed";
        if (attempt < retryDelaysMs.length) {
          await sleep(retryDelaysMs[attempt]);
        }
      }
    }

    set((s) => ({
      photos: s.photos.map((p) => {
        if (p.id !== photoId) return p;
        const updated: MobilePhoto = { ...p, immichStatus: "error", immichError: lastError };
        schedulePersistMeta(updated);
        return updated;
      }),
    }));
    get().showToast(`Immich failed after ${maxAttempts} tries: ${lastError}`, "error");
    return false;
  },

  uploadPickedToImmich: async () => {
    const picked = get().photos.filter((p) => p.pickFlag === "pick" && p.immichStatus !== "uploaded");
    if (picked.length === 0) {
      get().showToast("No pending Picked photos to upload", "info");
      return;
    }
    for (const p of picked) {
      await get().uploadPhotoToImmich(p.id);
    }
  },
}));
