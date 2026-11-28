import { create } from "zustand";
import { studioApi } from "../api/client";
import { mergeCopiedRecipe, type CopySettingsMask } from "../engine/recipeClipboard";
import { loadStudioSession, saveStudioSessionPatch } from "../utils/sessionStorage";
import { useHistoryStore } from "./historyStore";
import {
  defaultRecipe,
  type BatchJobState,
  type CatalogItem,
  type CollectionItem,
  type EditRecipe,
  type ImportJobState,
  type ImportOptions,
  type PresetItem,
} from "../types/studio";

export type StudioMode = "library" | "develop" | "print";
export type CatalogSortBy = "added" | "filename" | "rating" | "captured";
export type CatalogSortDir = "asc" | "desc";

export interface FolderEntry {
  path: string;
  name: string;
  count: number;
}

export interface StudioSettingsState {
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
  autoRawCaptureSharpening: boolean;
  defaultExportDir: string;
  defaultImportMode: "add" | "copy" | "move";
  defaultOrganizeBy: "flat" | "date_ymd" | "date_flat";
  defaultExportFormat: "jpeg" | "webp" | "png" | "tiff8" | "tiff16";
  defaultExportQuality: number;
  defaultExportConcurrency: number;
}

export const DEFAULT_STUDIO_SETTINGS: StudioSettingsState = {
  language: "th",
  studioName: "AMEZI Lumina Studio",
  defaultCreator: "",
  defaultCopyright: "",
  defaultWatermarkText: "AMEZI Lumina Studio",
  confirmBeforeDelete: true,
  uiDensity: "comfortable",
  accentColor: "#38bdf8",
  rawPreviewMaxEdge: 2048,
  precacheRadius: 2,
  autoAiPreview: true,
  autoRawCaptureSharpening: true,
  defaultExportDir: "",
  defaultImportMode: "add",
  defaultOrganizeBy: "date_ymd",
  defaultExportFormat: "jpeg",
  defaultExportQuality: 92,
  defaultExportConcurrency: 3,
};

function applyStudioDomPreferences(s: StudioSettingsState): void {
  if (typeof document === "undefined") return;
  if (s.accentColor) {
    document.documentElement.style.setProperty("--accent", s.accentColor);
  }
  document.documentElement.dataset.density = s.uiDensity || "comfortable";
  if (s.studioName) {
    document.title = s.studioName;
  }
}

interface StudioState {
  mode: StudioMode;
  backendStatus: "connecting" | "ready" | "offline";
  accelerator: string;
  catalogs: string[];
  activeCatalog: string;
  folders: FolderEntry[];
  items: CatalogItem[];
  collections: CollectionItem[];
  presets: PresetItem[];
  selectedIds: string[];
  activeId: string | null;
  activeCollectionId: string | null;
  activeFolder: string | null;
  filterRating: number;
  filterFlag: string;
  filterColor: string;
  sortBy: CatalogSortBy;
  sortDir: CatalogSortDir;
  searchQuery: string;
  activeJob: BatchJobState | null;
  exportModalOpen: boolean;
  importJob: ImportJobState | null;
  importModalOpen: boolean;
  importInitialPath: string | null;
  copyModalOpen: boolean;
  studioSettings: StudioSettingsState;
  copiedSettings: {
    sourceName: string;
    recipe: EditRecipe;
    mask: CopySettingsMask;
  } | null;
  pendingRefPhotoId: string | null;

  setMode: (mode: StudioMode) => void;
  setAsReferencePhoto: (id: string) => void;
  clearPendingRefPhotoId: () => void;
  rotateItems90: (ids: string[], deltaDeg: 90 | -90) => Promise<void>;
  resetItemsRecipe: (ids: string[]) => Promise<void>;
  setStudioSettings: (settings: Partial<StudioSettingsState>) => void;
  setExportModalOpen: (open: boolean) => void;
  setImportModalOpen: (open: boolean, initialPath?: string | null) => void;
  setCopyModalOpen: (open: boolean) => void;
  copySettingsFromActive: (mask: CopySettingsMask) => void;
  pasteSettingsToSelection: () => Promise<number>;
  setImportJob: (job: ImportJobState | null) => void;
  startPathImport: (paths: string[], options: ImportOptions) => Promise<void>;
  startFileUploadImport: (files: File[], options: ImportOptions) => Promise<void>;
  setActiveId: (id: string | null) => void;
  toggleSelectId: (id: string, multi: boolean) => void;
  setFilter: (patch: {
    rating?: number;
    flag?: string;
    color?: string;
    search?: string;
    collectionId?: string | null;
    folder?: string | null;
    sortBy?: CatalogSortBy;
    sortDir?: CatalogSortDir;
  }) => void;

  bootstrap: () => Promise<void>;
  refreshCatalog: () => Promise<void>;
  switchCatalog: (name: string) => Promise<void>;
  createCatalog: (name: string) => Promise<void>;
  importPaths: (paths: string[]) => Promise<void>;
  removeItems: (ids: string[], deleteFromDisk: boolean) => Promise<{ removed: number; deletedFromDisk: number }>;
  deleteRejectedItems: (deleteFromDisk: boolean) => Promise<{ removed: number; deletedFromDisk: number }>;
  updateCulling: (vcId: string, patch: { rating?: number; pickFlag?: string; colorLabel?: string }) => Promise<void>;
  updateActiveRecipe: (
    recipe: EditRecipe,
    persist?: boolean,
    historyLabel?: string | false
  ) => Promise<void>;
  createVirtualCopy: (vcId: string) => Promise<void>;
  syncSelectedFromActive: () => Promise<number>;
  addKeyword: (assetId: string, kw: string) => Promise<void>;
  createCollection: (name: string, isSmart: boolean, rules?: Record<string, unknown>) => Promise<void>;
  addSelectedToCollection: (colId: string) => Promise<void>;
  removeSelectedFromCollection: (colId: string) => Promise<void>;
  deleteCollection: (colId: string) => Promise<void>;
  savePreset: (name: string, recipe: EditRecipe) => Promise<void>;
  importXmp: (path: string) => Promise<void>;
  importPresetFiles: (files: File[]) => Promise<{ imported: PresetItem[]; skipped: { file: string; reason: string }[] }>;
  deletePreset: (id: string) => Promise<void>;
  setActiveJob: (job: BatchJobState | null) => void;
}

const _initSession = loadStudioSession();
const _initActiveId = _initSession.lastActiveByCatalog[_initSession.activeCatalog] ?? null;

export const useStudioStore = create<StudioState>((set, get) => ({
  mode: _initSession.mode,
  backendStatus: "connecting",
  accelerator: "Detecting...",
  catalogs: [_initSession.activeCatalog || "Default"],
  activeCatalog: _initSession.activeCatalog || "Default",
  folders: [],
  items: [],
  collections: [],
  presets: [],
  selectedIds: _initActiveId ? [_initActiveId] : [],
  activeId: _initActiveId,
  activeCollectionId: _initSession.activeCollectionId,
  activeFolder: _initSession.activeFolder,
  filterRating: _initSession.filterRating,
  filterFlag: _initSession.filterFlag,
  filterColor: _initSession.filterColor,
  sortBy: _initSession.sortBy,
  sortDir: _initSession.sortDir,
  searchQuery: _initSession.searchQuery,
  activeJob: null,
  exportModalOpen: false,
  importJob: null,
  importModalOpen: false,
  importInitialPath: null,
  copyModalOpen: false,
  studioSettings: DEFAULT_STUDIO_SETTINGS,
  copiedSettings: null,
  pendingRefPhotoId: null,

  setMode: (mode) => {
    saveStudioSessionPatch({ mode });
    set({ mode });
  },
  setAsReferencePhoto: (id) => {
    saveStudioSessionPatch({
      mode: "develop",
      develop: { refCompareMode: true, refPhotoId: id },
    });
    set({ mode: "develop", pendingRefPhotoId: id });
  },
  clearPendingRefPhotoId: () => set({ pendingRefPhotoId: null }),
  rotateItems90: async (ids, deltaDeg) => {
    const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
    if (uniqueIds.length === 0) return;
    const { items, activeId } = get();
    const updatedMap = new Map<string, EditRecipe>();
    for (const id of uniqueIds) {
      const target = items.find((it) => it.id === id);
      if (!target) continue;
      const curCrop = target.recipe.crop ?? defaultRecipe().crop;
      const step = deltaDeg > 0 ? 1 : -1;
      const nextRot = ((((curCrop.rotate90 ?? 0) + step) % 4) + 4) % 4;
      const nextRec: EditRecipe = {
        ...target.recipe,
        crop: { ...curCrop, rotate90: nextRot },
      };
      updatedMap.set(id, nextRec);
    }
    if (updatedMap.size === 0) return;
    set((s) => ({
      items: s.items.map((it) => {
        const nextRec = updatedMap.get(it.id);
        return nextRec ? { ...it, recipe: nextRec } : it;
      }),
    }));
    if (activeId && updatedMap.has(activeId)) {
      useHistoryStore
        .getState()
        .pushStep(activeId, updatedMap.get(activeId)!, deltaDeg > 0 ? "Rotate 90° CW" : "Rotate 90° CCW");
    }
    await Promise.all([...updatedMap.entries()].map(([id, rec]) => studioApi.updateRecipe(id, rec)));
  },
  resetItemsRecipe: async (ids) => {
    const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
    if (uniqueIds.length === 0) return;
    const { items, activeId } = get();
    const updatedMap = new Map<string, EditRecipe>();
    for (const id of uniqueIds) {
      if (!items.some((it) => it.id === id)) continue;
      updatedMap.set(id, defaultRecipe());
    }
    if (updatedMap.size === 0) return;
    set((s) => ({
      items: s.items.map((it) => {
        const nextRec = updatedMap.get(it.id);
        return nextRec ? { ...it, recipe: nextRec } : it;
      }),
    }));
    if (activeId && updatedMap.has(activeId)) {
      useHistoryStore.getState().pushStep(activeId, updatedMap.get(activeId)!, "Reset All Settings");
    }
    await Promise.all([...updatedMap.entries()].map(([id, rec]) => studioApi.updateRecipe(id, rec)));
  },
  setStudioSettings: (patch) =>
    set((state) => {
      const merged: StudioSettingsState = {
        ...state.studioSettings,
        ...patch,
      };
      applyStudioDomPreferences(merged);
      return { studioSettings: merged };
    }),
  setExportModalOpen: (open) => set({ exportModalOpen: open }),
  setImportModalOpen: (open, initialPath = null) =>
    set({ importModalOpen: open, importInitialPath: open ? (initialPath ?? null) : null }),
  setCopyModalOpen: (open) => set({ copyModalOpen: open }),
  copySettingsFromActive: (mask) => {
    const { items, activeId } = get();
    const active = items.find((it) => it.id === activeId);
    if (!active) return;
    set({
      copiedSettings: {
        sourceName: active.fileName,
        recipe: JSON.parse(JSON.stringify(active.recipe)) as EditRecipe,
        mask: { ...mask },
      },
    });
  },
  pasteSettingsToSelection: async () => {
    const { copiedSettings, items, activeId, selectedIds } = get();
    if (!copiedSettings) return 0;
    const targetIds = selectedIds.length > 0 ? selectedIds : activeId ? [activeId] : [];
    if (targetIds.length === 0) return 0;

    const updatedMap = new Map<string, EditRecipe>();
    for (const id of targetIds) {
      const target = items.find((it) => it.id === id);
      if (!target) continue;
      const merged = mergeCopiedRecipe(target.recipe, copiedSettings.recipe, copiedSettings.mask);
      updatedMap.set(id, merged);
    }
    if (updatedMap.size === 0) return 0;

    set((s) => ({
      items: s.items.map((it) => {
        const nextRec = updatedMap.get(it.id);
        return nextRec ? { ...it, recipe: nextRec } : it;
      }),
    }));

    if (activeId && updatedMap.has(activeId)) {
      useHistoryStore
        .getState()
        .pushStep(activeId, updatedMap.get(activeId)!, `Paste Settings (${copiedSettings.sourceName})`);
    }

    await Promise.all(
      [...updatedMap.entries()].map(([id, rec]) => studioApi.updateRecipe(id, rec))
    );
    return updatedMap.size;
  },
  setImportJob: (importJob) => set({ importJob }),
  startPathImport: async (paths, options) => {
    const job = await studioApi.startAsyncPathImport(paths, options);
    set({ importJob: job });
  },
  startFileUploadImport: async (files, options) => {
    if (files.length === 0) return;
    const job = await studioApi.uploadFilesImport(files, options);
    set({ importJob: job });
  },
  setActiveId: (id) => {
    const cat = get().activeCatalog;
    if (id) {
      saveStudioSessionPatch({ lastActiveByCatalog: { [cat]: id } });
    }
    set({ activeId: id, selectedIds: id ? [id] : [] });
  },
  toggleSelectId: (id, multi) =>
    set((s) => {
      saveStudioSessionPatch({ lastActiveByCatalog: { [s.activeCatalog]: id } });
      if (!multi) return { activeId: id, selectedIds: [id] };
      const exists = s.selectedIds.includes(id);
      const next = exists ? s.selectedIds.filter((x) => x !== id) : [...s.selectedIds, id];
      return { selectedIds: next, activeId: id };
    }),
  setFilter: (patch) => {
    set((s) => {
      const next = {
        filterRating: patch.rating !== undefined ? patch.rating : s.filterRating,
        filterFlag: patch.flag !== undefined ? patch.flag : s.filterFlag,
        filterColor: patch.color !== undefined ? patch.color : s.filterColor,
        searchQuery: patch.search !== undefined ? patch.search : s.searchQuery,
        activeCollectionId: patch.collectionId !== undefined ? patch.collectionId : s.activeCollectionId,
        activeFolder: patch.folder !== undefined ? patch.folder : s.activeFolder,
        sortBy: patch.sortBy !== undefined ? patch.sortBy : s.sortBy,
        sortDir: patch.sortDir !== undefined ? patch.sortDir : s.sortDir,
      };
      saveStudioSessionPatch(next);
      return next;
    });
    void get().refreshCatalog();
  },

  bootstrap: async () => {
    try {
      const h = await studioApi.health();
      set({ backendStatus: "ready", accelerator: h.accelerator });
      const saved = loadStudioSession();
      let cats = await studioApi.listCatalogs();
      if (
        saved.activeCatalog &&
        saved.activeCatalog !== cats.activeCatalog &&
        cats.catalogs.includes(saved.activeCatalog)
      ) {
        try {
          cats = await studioApi.switchCatalog(saved.activeCatalog);
        } catch {
          // Fallback to backend's current catalog if switch fails
        }
      }
      const [cols, pres] = await Promise.all([
        studioApi.listCollections(),
        studioApi.listPresets(),
      ]);
      const curState = get();
      const validColId =
        curState.activeCollectionId && cols.collections.some((c) => c.id === curState.activeCollectionId)
          ? curState.activeCollectionId
          : null;
      const savedActiveForCat = saved.lastActiveByCatalog[cats.activeCatalog] ?? curState.activeId;
      saveStudioSessionPatch({
        activeCatalog: cats.activeCatalog,
        activeCollectionId: validColId,
      });
      set({
        catalogs: cats.catalogs,
        activeCatalog: cats.activeCatalog,
        collections: cols.collections,
        presets: pres.presets,
        activeCollectionId: validColId,
        activeId: savedActiveForCat,
        selectedIds: savedActiveForCat ? [savedActiveForCat] : [],
      });
      await get().refreshCatalog();
    } catch {
      set({ backendStatus: "offline", accelerator: "Offline" });
    }
  },

  refreshCatalog: async () => {
    const s = get();
    let [res, fRes] = await Promise.all([
      studioApi.listItems({
        minRating: s.filterRating > 0 ? s.filterRating : undefined,
        pickFlag: s.filterFlag || undefined,
        colorLabel: s.filterColor || undefined,
        search: s.searchQuery || undefined,
        collectionId: s.activeCollectionId || undefined,
        folder: s.activeFolder || undefined,
        sortBy: s.sortBy,
        sortDir: s.sortDir,
      }),
      studioApi.listFolders(),
    ]);

    // If a persisted folder no longer exists on disk, clear it safely and re-query once
    let nextFolder = s.activeFolder;
    if (nextFolder && !fRes.folders.some((f) => f.path === nextFolder)) {
      nextFolder = null;
      saveStudioSessionPatch({ activeFolder: null });
      res = await studioApi.listItems({
        minRating: s.filterRating > 0 ? s.filterRating : undefined,
        pickFlag: s.filterFlag || undefined,
        colorLabel: s.filterColor || undefined,
        search: s.searchQuery || undefined,
        collectionId: s.activeCollectionId || undefined,
        folder: undefined,
        sortBy: s.sortBy,
        sortDir: s.sortDir,
      });
    }

    const validIds = new Set(res.items.map((i) => i.id));
    const nextSelected = s.selectedIds.filter((id) => validIds.has(id));
    const savedForCat = loadStudioSession().lastActiveByCatalog[s.activeCatalog] ?? null;
    const nextActive =
      s.activeId && validIds.has(s.activeId)
        ? s.activeId
        : savedForCat && validIds.has(savedForCat)
          ? savedForCat
          : res.items[0]?.id ?? null;

    if (nextActive) {
      saveStudioSessionPatch({ lastActiveByCatalog: { [s.activeCatalog]: nextActive } });
    }
    set({
      items: res.items,
      folders: fRes.folders,
      activeFolder: nextFolder,
      activeId: nextActive,
      selectedIds: nextSelected.length > 0 ? nextSelected : nextActive ? [nextActive] : [],
    });
  },

  switchCatalog: async (name) => {
    const cats = await studioApi.switchCatalog(name);
    const [cols, pres] = await Promise.all([studioApi.listCollections(), studioApi.listPresets()]);
    const savedForTarget = loadStudioSession().lastActiveByCatalog[cats.activeCatalog] ?? null;
    saveStudioSessionPatch({
      activeCatalog: cats.activeCatalog,
      activeCollectionId: null,
      activeFolder: null,
    });
    set({
      catalogs: cats.catalogs,
      activeCatalog: cats.activeCatalog,
      collections: cols.collections,
      presets: pres.presets,
      activeCollectionId: null,
      activeFolder: null,
      selectedIds: savedForTarget ? [savedForTarget] : [],
      activeId: savedForTarget,
    });
    await get().refreshCatalog();
  },

  createCatalog: async (name) => {
    const cats = await studioApi.createCatalog(name);
    const [cols, pres] = await Promise.all([studioApi.listCollections(), studioApi.listPresets()]);
    saveStudioSessionPatch({
      activeCatalog: cats.activeCatalog,
      activeCollectionId: null,
      activeFolder: null,
    });
    set({
      catalogs: cats.catalogs,
      activeCatalog: cats.activeCatalog,
      collections: cols.collections,
      presets: pres.presets,
      activeCollectionId: null,
      activeFolder: null,
      selectedIds: [],
      activeId: null,
    });
    await get().refreshCatalog();
  },

  removeItems: async (ids, deleteFromDisk) => {
    const res = await studioApi.removeItems(ids, deleteFromDisk);
    await get().refreshCatalog();
    return res;
  },

  deleteRejectedItems: async (deleteFromDisk) => {
    const res = await studioApi.deleteRejected(deleteFromDisk);
    await get().refreshCatalog();
    return res;
  },

  importPaths: async (paths) => {
    await studioApi.importPaths(paths);
    await get().refreshCatalog();
  },

  updateCulling: async (vcId, patch) => {
    const updated = await studioApi.updateCulling(vcId, patch);
    set((s) => ({ items: s.items.map((it) => (it.id === vcId ? updated : it)) }));
  },

  updateActiveRecipe: async (recipe, persist = true, historyLabel) => {
    const id = get().activeId;
    if (!id) return;
    set((s) => ({
      items: s.items.map((it) => (it.id === id ? { ...it, recipe } : it)),
    }));
    if (persist) {
      if (historyLabel !== false) {
        useHistoryStore.getState().pushStep(id, recipe, typeof historyLabel === "string" ? historyLabel : undefined);
      }
      await studioApi.updateRecipe(id, recipe);
    }
  },

  createVirtualCopy: async (vcId) => {
    const copy = await studioApi.createVirtualCopy(vcId);
    await get().refreshCatalog();
    saveStudioSessionPatch({ lastActiveByCatalog: { [get().activeCatalog]: copy.id } });
    set({ activeId: copy.id, selectedIds: [copy.id] });
  },

  syncSelectedFromActive: async () => {
    const { activeId, selectedIds } = get();
    if (!activeId) return 0;
    const targets = selectedIds.filter((id) => id !== activeId);
    if (targets.length === 0) return 0;
    const res = await studioApi.syncSettings(activeId, targets);
    await get().refreshCatalog();
    return res.synced;
  },

  addKeyword: async (assetId, kw) => {
    await studioApi.addKeyword(assetId, kw);
    await get().refreshCatalog();
  },

  createCollection: async (name, isSmart, rules) => {
    await studioApi.createCollection(name, isSmart, rules);
    const cols = await studioApi.listCollections();
    set({ collections: cols.collections });
  },

  addSelectedToCollection: async (colId) => {
    const ids = get().selectedIds;
    if (ids.length === 0) return;
    await studioApi.addToCollection(colId, ids);
    if (get().activeCollectionId === colId) {
      await get().refreshCatalog();
    }
  },

  removeSelectedFromCollection: async (colId) => {
    const ids = get().selectedIds;
    if (ids.length === 0) return;
    await studioApi.removeFromCollection(colId, ids);
    await get().refreshCatalog();
  },

  deleteCollection: async (colId) => {
    await studioApi.deleteCollection(colId);
    const cols = await studioApi.listCollections();
    const resetActive = get().activeCollectionId === colId;
    set({
      collections: cols.collections,
      activeCollectionId: resetActive ? null : get().activeCollectionId,
    });
    if (resetActive) await get().refreshCatalog();
  },

  savePreset: async (name, recipe) => {
    await studioApi.savePreset(name, recipe);
    const pres = await studioApi.listPresets();
    set({ presets: pres.presets });
  },

  importXmp: async (path) => {
    await studioApi.importXmp(path);
    const pres = await studioApi.listPresets();
    set({ presets: pres.presets });
  },

  importPresetFiles: async (files) => {
    const res = await studioApi.importPresetFiles(files);
    const pres = await studioApi.listPresets();
    set({ presets: pres.presets });
    return res;
  },

  deletePreset: async (id) => {
    await studioApi.deletePreset(id);
    const pres = await studioApi.listPresets();
    set({ presets: pres.presets });
  },

  setActiveJob: (job) => set({ activeJob: job }),
}));
