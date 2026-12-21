import { create } from "zustand";
import { studioApi } from "../api/client";
import { getRecipeEditStatus } from "../utils/recipeBadges";
import {
  applyRecipeDiff,
  mergeCopiedRecipe,
  type CopySettingsMask,
} from "../engine/recipeClipboard";
import { loadStudioSession, saveStudioSessionPatch } from "../utils/sessionStorage";
import { useHistoryStore } from "./historyStore";
import { useToastStore } from "./toastStore";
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

export type StudioMode = "library" | "develop" | "print" | "backdrop";
export type CatalogSortBy = "added" | "filename" | "rating" | "captured";
export type CatalogSortDir = "asc" | "desc";
export type FilterEditedMode = "all" | "edited" | "unedited";
export type FilterFileTypeMode = "all" | "raw" | "jpg";

const RAW_EXT_RE = /\.(cr2|cr3|nef|arw|dng|raf|orf|rw2|pef)$/i;

function mapBothLists(
  s: { items: CatalogItem[]; allFetchedItems: CatalogItem[] },
  fn: (it: CatalogItem) => CatalogItem
): { items: CatalogItem[]; allFetchedItems: CatalogItem[] } {
  return {
    items: s.items.map(fn),
    allFetchedItems: s.allFetchedItems.map(fn),
  };
}

function applyLocalCatalogFilters(
  rawItems: CatalogItem[],
  filterEdited: FilterEditedMode,
  filterFileType: FilterFileTypeMode
): CatalogItem[] {
  if (filterEdited === "all" && filterFileType === "all") return rawItems;
  return rawItems.filter((it) => {
    if (filterEdited !== "all") {
      const edited = getRecipeEditStatus(it.recipe).anyEdited;
      if (filterEdited === "edited" && !edited) return false;
      if (filterEdited === "unedited" && edited) return false;
    }
    if (filterFileType !== "all") {
      const isRaw = RAW_EXT_RE.test(it.fileName);
      if (filterFileType === "raw" && !isRaw) return false;
      if (filterFileType === "jpg" && isRaw) return false;
    }
    return true;
  });
}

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
  displayColorSpace: "auto" | "srgb" | "display-p3";
  displayBitDepth: "auto" | "10bit" | "8bit";
  defaultExportDir: string;
  defaultImportMode: "add" | "copy" | "move";
  defaultOrganizeBy: "flat" | "date_ymd" | "date_flat";
  autoBuildRaw16AfterImport: boolean;
  rawDemosaicQuality: "high" | "fast";
  defaultRawHighlightMode: "blend" | "clip" | "rebuild";
  defaultRawAutoCa: boolean;
  defaultRawHotPixelClean: boolean;
  defaultExportFormat: "jpeg" | "webp" | "png" | "png16" | "tiff8" | "tiff16";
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
  displayColorSpace: "auto",
  displayBitDepth: "auto",
  defaultExportDir: "",
  defaultImportMode: "add",
  defaultOrganizeBy: "date_ymd",
  autoBuildRaw16AfterImport: true,
  rawDemosaicQuality: "high",
  defaultRawHighlightMode: "blend",
  defaultRawAutoCa: true,
  defaultRawHotPixelClean: false,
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
  allFetchedItems: CatalogItem[];
  items: CatalogItem[];
  totalCatalogCount: number;
  collections: CollectionItem[];
  presets: PresetItem[];
  selectedIds: string[];
  activeId: string | null;
  selectionAnchorId: string | null;
  activeCollectionId: string | null;
  activeFolder: string | null;
  filterRating: number;
  filterFlag: string;
  filterColor: string;
  filterEdited: FilterEditedMode;
  filterFileType: FilterFileTypeMode;
  sortBy: CatalogSortBy;
  sortDir: CatalogSortDir;
  searchQuery: string;
  activeJob: BatchJobState | null;
  exportModalOpen: boolean;
  importJob: ImportJobState | null;
  importModalOpen: boolean;
  importInitialPath: string | null;
  copyModalOpen: boolean;
  syncModalOpen: boolean;
  autoSyncEnabled: boolean;
  studioSettings: StudioSettingsState;
  editedThumbById: Record<string, string>;
  setEditedThumb: (vcId: string, dataUrl: string | null) => void;
  queueEditedThumbRefresh: (vcIds: string[]) => void;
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
  setSyncModalOpen: (open: boolean) => void;
  setAutoSyncEnabled: (enabled: boolean) => void;
  toggleAutoSync: () => void;
  copySettingsFromActive: (mask: CopySettingsMask) => void;
  pasteSettingsToSelection: () => Promise<number>;
  syncSelectedWithMask: (mask: CopySettingsMask) => Promise<number>;
  setImportJob: (job: ImportJobState | null) => void;
  startPathImport: (paths: string[], options: ImportOptions) => Promise<void>;
  startFileUploadImport: (files: File[], options: ImportOptions) => Promise<void>;
  setActiveId: (id: string | null) => void;
  toggleSelectId: (id: string, multi: boolean, range?: boolean) => void;
  setSelectedIds: (ids: string[], activeOverride?: string | null) => void;
  stepSelection: (delta: -1 | 1, extendRange?: boolean) => void;
  batchUpdateCulling: (
    ids: string[],
    patch: { rating?: number; colorLabel?: string; pickFlag?: "pick" | "reject" | "unflagged" }
  ) => Promise<void>;
  setFilter: (patch: {
    rating?: number;
    flag?: string;
    color?: string;
    edited?: FilterEditedMode;
    fileType?: FilterFileTypeMode;
    search?: string;
    collectionId?: string | null;
    folder?: string | null;
    sortBy?: CatalogSortBy;
    sortDir?: CatalogSortDir;
  }) => void;
  resetFilters: () => void;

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
const AUTO_SYNC_STORAGE_KEY = "amezi_auto_sync";

function loadAutoSyncPref(): boolean {
  try {
    return localStorage.getItem(AUTO_SYNC_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

// Captures the primary photo's recipe at the start of a continuous slider drag (persist=false)
// so releasing the slider (persist=true) diffs cleanly from baseline -> finalRecipe.
let _autoSyncBaseline: { activeId: string; recipe: EditRecipe } | null = null;
let _lastActiveSaveTimer: number | null = null;
function scheduleSaveLastActive(catalogName: string, photoId: string): void {
  if (typeof window === "undefined") return;
  if (_lastActiveSaveTimer !== null) {
    window.clearTimeout(_lastActiveSaveTimer);
  }
  _lastActiveSaveTimer = window.setTimeout(() => {
    _lastActiveSaveTimer = null;
    saveStudioSessionPatch({ lastActiveByCatalog: { [catalogName]: photoId } });
  }, 250);
}

async function persistRecipesInBatches(entries: [string, EditRecipe][], batchSize = 8): Promise<void> {
  for (let i = 0; i < entries.length; i += batchSize) {
    const chunk = entries.slice(i, i + batchSize);
    await Promise.all(chunk.map(([vid, rec]) => studioApi.updateRecipe(vid, rec).catch(() => {})));
  }
}

let _thumbRefreshBusy = false;
const _thumbRefreshQueue: string[] = [];

export const useStudioStore = create<StudioState>((set, get) => ({
  mode: _initSession.mode,
  backendStatus: "connecting",
  accelerator: "Detecting...",
  catalogs: [_initSession.activeCatalog || "Default"],
  activeCatalog: _initSession.activeCatalog || "Default",
  folders: [],
  allFetchedItems: [],
  items: [],
  totalCatalogCount: 0,
  collections: [],
  presets: [],
  selectedIds: _initActiveId ? [_initActiveId] : [],
  activeId: _initActiveId,
  selectionAnchorId: _initActiveId,
  activeCollectionId: _initSession.activeCollectionId,
  activeFolder: _initSession.activeFolder,
  filterRating: _initSession.filterRating,
  filterFlag: _initSession.filterFlag,
  filterColor: _initSession.filterColor,
  filterEdited: "all",
  filterFileType: "all",
  sortBy: _initSession.sortBy,
  sortDir: _initSession.sortDir,
  searchQuery: _initSession.searchQuery,
  activeJob: null,
  exportModalOpen: false,
  importJob: null,
  importModalOpen: false,
  importInitialPath: null,
  copyModalOpen: false,
  syncModalOpen: false,
  autoSyncEnabled: loadAutoSyncPref(),
  studioSettings: DEFAULT_STUDIO_SETTINGS,
  editedThumbById: {},
  setEditedThumb: (vcId, dataUrl) =>
    set((s) => {
      const next = { ...s.editedThumbById };
      if (dataUrl === null) {
        delete next[vcId];
      } else {
        next[vcId] = dataUrl;
        const keys = Object.keys(next);
        if (keys.length > 200) {
          delete next[keys[0]];
        }
      }
      return { editedThumbById: next };
    }),
  queueEditedThumbRefresh: (vcIds) => {
    const capped = vcIds.slice(0, 30);
    for (const id of capped) {
      if (id && !_thumbRefreshQueue.includes(id)) {
        _thumbRefreshQueue.push(id);
      }
    }
    if (_thumbRefreshBusy) return;
    _thumbRefreshBusy = true;
    void (async () => {
      try {
        while (_thumbRefreshQueue.length > 0) {
          const id = _thumbRefreshQueue.shift()!;
          const bust = Date.now();
          const url = studioApi.exportPreviewUrl(id, 320, bust, true);
          try {
            const resp = await fetch(url);
            if (resp.ok) {
              // Persist completed on backend; point Grid/Filmstrip to cache-busted thumbUrl
              get().setEditedThumb(id, studioApi.thumbUrl(id, bust));
            }
          } catch {
            // ignore transient network errors
          }
          await new Promise((r) => window.setTimeout(r, 30));
        }
      } finally {
        _thumbRefreshBusy = false;
      }
    })();
  },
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
    set((s) =>
      mapBothLists(s, (it) => {
        const nextRec = updatedMap.get(it.id);
        return nextRec ? { ...it, recipe: nextRec } : it;
      })
    );
    if (activeId && updatedMap.has(activeId)) {
      useHistoryStore
        .getState()
        .pushStep(activeId, updatedMap.get(activeId)!, deltaDeg > 0 ? "Rotate 90° CW" : "Rotate 90° CCW");
    }
    await Promise.all([...updatedMap.entries()].map(([id, rec]) => studioApi.updateRecipe(id, rec)));
    get().queueEditedThumbRefresh([...updatedMap.keys()]);
  },
  resetItemsRecipe: async (ids) => {
    const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
    if (uniqueIds.length === 0) return;
    const { items, activeId, setEditedThumb } = get();
    for (const id of uniqueIds) {
      setEditedThumb(id, null);
      void studioApi.clearEditedThumb(id).catch(() => {});
    }
    const updatedMap = new Map<string, EditRecipe>();
    for (const id of uniqueIds) {
      if (!items.some((it) => it.id === id)) continue;
      updatedMap.set(id, defaultRecipe());
    }
    if (updatedMap.size === 0) return;
    set((s) =>
      mapBothLists(s, (it) => {
        const nextRec = updatedMap.get(it.id);
        return nextRec ? { ...it, recipe: nextRec } : it;
      })
    );
    if (activeId && updatedMap.has(activeId)) {
      useHistoryStore.getState().pushStep(activeId, updatedMap.get(activeId)!, "Reset All Settings");
    }
    await Promise.all([...updatedMap.entries()].map(([id, rec]) => studioApi.updateRecipe(id, rec)));
    get().queueEditedThumbRefresh([...updatedMap.keys()]);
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
  setSyncModalOpen: (open) => set({ syncModalOpen: open }),
  setAutoSyncEnabled: (enabled) => {
    _autoSyncBaseline = null;
    try {
      localStorage.setItem(AUTO_SYNC_STORAGE_KEY, enabled ? "1" : "0");
    } catch {
      // ignore storage errors
    }
    set({ autoSyncEnabled: enabled });
  },
  toggleAutoSync: () => {
    get().setAutoSyncEnabled(!get().autoSyncEnabled);
  },
  syncSelectedWithMask: async (mask) => {
    const { activeId, selectedIds, items } = get();
    if (!activeId) return 0;
    const source = items.find((it) => it.id === activeId);
    if (!source) return 0;
    const targets = selectedIds.filter((id) => id !== activeId);
    if (targets.length === 0) return 0;

    const updatedMap = new Map<string, EditRecipe>();
    for (const id of targets) {
      const target = items.find((it) => it.id === id);
      if (!target) continue;
      updatedMap.set(id, mergeCopiedRecipe(target.recipe, source.recipe, mask));
    }
    if (updatedMap.size === 0) return 0;

    set((s) =>
      mapBothLists(s, (it) => {
        const nextRec = updatedMap.get(it.id);
        return nextRec ? { ...it, recipe: nextRec } : it;
      })
    );
    const history = useHistoryStore.getState();
    for (const [vid, rec] of updatedMap.entries()) {
      history.pushStep(vid, rec, "Synchronize Settings");
    }
    await persistRecipesInBatches([...updatedMap.entries()]);
    useToastStore.getState().pushToast({
      kind: "success",
      title: "Settings Synchronized",
      message: `Synced settings from ${source.fileName} to ${updatedMap.size} photo${updatedMap.size === 1 ? "" : "s"}`,
      sound: true,
    });
    return updatedMap.size;
  },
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

    set((s) =>
      mapBothLists(s, (it) => {
        const nextRec = updatedMap.get(it.id);
        return nextRec ? { ...it, recipe: nextRec } : it;
      })
    );

    if (activeId && updatedMap.has(activeId)) {
      useHistoryStore
        .getState()
        .pushStep(activeId, updatedMap.get(activeId)!, `Paste Settings (${copiedSettings.sourceName})`);
    }

    await Promise.all(
      [...updatedMap.entries()].map(([id, rec]) => studioApi.updateRecipe(id, rec))
    );
    get().queueEditedThumbRefresh([...updatedMap.keys()]);
    useToastStore.getState().pushToast({
      kind: "success",
      title: "Settings Pasted",
      message: `Applied from ${copiedSettings.sourceName} to ${updatedMap.size} photo${updatedMap.size === 1 ? "" : "s"}`,
      sound: true,
    });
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
    const s = get();
    if (s.activeId !== id) {
      _autoSyncBaseline = null;
    }
    if (id) {
      scheduleSaveLastActive(s.activeCatalog, id);
    }
    // Lightroom Classic / Capture One behavior:
    // If multiple photos are selected and we navigate to a photo already in the selection,
    // switch the Primary ("Most Selected") photo without deselecting the group.
    if (id && s.selectedIds.length > 1 && s.selectedIds.includes(id)) {
      set({ activeId: id });
      return;
    }
    set({ activeId: id, selectedIds: id ? [id] : [], selectionAnchorId: id });
  },
  toggleSelectId: (id, multi, range = false) =>
    set((s) => {
      scheduleSaveLastActive(s.activeCatalog, id);
      if (range && s.items.length > 0) {
        const anchor = s.selectionAnchorId ?? s.activeId ?? id;
        const idxA = s.items.findIndex((it) => it.id === anchor);
        const idxB = s.items.findIndex((it) => it.id === id);
        if (idxA >= 0 && idxB >= 0) {
          const lo = Math.min(idxA, idxB);
          const hi = Math.max(idxA, idxB);
          const rangeIds = s.items.slice(lo, hi + 1).map((it) => it.id);
          const merged = multi
            ? Array.from(new Set([...s.selectedIds, ...rangeIds]))
            : rangeIds;
          return { selectedIds: merged, activeId: id, selectionAnchorId: anchor };
        }
      }
      if (!multi) {
        // Lightroom Classic / Capture One behavior:
        // Clicking a photo that is already part of a multi-selection makes it the
        // Primary ("Most Selected") photo without clearing the multi-selection.
        if (s.selectedIds.length > 1 && s.selectedIds.includes(id)) {
          return { activeId: id, selectionAnchorId: id };
        }
        return { activeId: id, selectedIds: [id], selectionAnchorId: id };
      }
      const exists = s.selectedIds.includes(id);
      const next = exists ? s.selectedIds.filter((x) => x !== id) : [...s.selectedIds, id];
      const nextActive = exists ? (next[next.length - 1] ?? id) : id;
      return { selectedIds: next, activeId: nextActive, selectionAnchorId: id };
    }),
  setSelectedIds: (ids, activeOverride) =>
    set((s) => {
      const unique = Array.from(new Set(ids));
      // Lightroom Classic / Capture One behavior:
      // Preserve the current Primary ("Most Selected") photo if it is part of the new selection
      // (e.g. Ctrl+A, Select All, or Marquee), otherwise focus the first selected photo.
      const nextActive =
        activeOverride !== undefined
          ? activeOverride
          : s.activeId && unique.includes(s.activeId)
            ? s.activeId
            : unique.length > 0
              ? unique[0]
              : s.activeId;
      if (nextActive && nextActive !== s.activeId) {
        saveStudioSessionPatch({ lastActiveByCatalog: { [s.activeCatalog]: nextActive } });
      }
      return {
        selectedIds: unique,
        activeId: nextActive,
        selectionAnchorId: nextActive ?? unique[0] ?? null,
      };
    }),
  stepSelection: (delta, extendRange = false) => {
    const s = get();
    if (s.items.length === 0) return;
    const curIdx = s.items.findIndex((it) => it.id === s.activeId);
    const nextIdx =
      delta > 0
        ? curIdx < 0
          ? 0
          : Math.min(s.items.length - 1, curIdx + 1)
        : curIdx <= 0
          ? 0
          : curIdx - 1;
    const nextId = s.items[nextIdx].id;
    if (extendRange) {
      get().toggleSelectId(nextId, false, true);
    } else {
      get().setActiveId(nextId);
    }
  },
  batchUpdateCulling: async (ids, patch) => {
    const unique = Array.from(new Set(ids)).filter(Boolean);
    if (unique.length === 0) return;
    const idSet = new Set(unique);
    // Optimistic UI update across all selected photos instantly
    set((s) => mapBothLists(s, (it) => (idSet.has(it.id) ? { ...it, ...patch } : it)));
    await Promise.all(unique.map((vid) => studioApi.updateCulling(vid, patch).catch(() => {})));
  },
  setFilter: (patch) => {
    const needsBackendRefresh =
      patch.rating !== undefined ||
      patch.flag !== undefined ||
      patch.color !== undefined ||
      patch.search !== undefined ||
      patch.collectionId !== undefined ||
      patch.folder !== undefined ||
      patch.sortBy !== undefined ||
      patch.sortDir !== undefined;

    set((s) => {
      const nextEdited = patch.edited !== undefined ? patch.edited : s.filterEdited;
      const nextFileType = patch.fileType !== undefined ? patch.fileType : s.filterFileType;
      const persisted = {
        filterRating: patch.rating !== undefined ? patch.rating : s.filterRating,
        filterFlag: patch.flag !== undefined ? patch.flag : s.filterFlag,
        filterColor: patch.color !== undefined ? patch.color : s.filterColor,
        searchQuery: patch.search !== undefined ? patch.search : s.searchQuery,
        activeCollectionId: patch.collectionId !== undefined ? patch.collectionId : s.activeCollectionId,
        activeFolder: patch.folder !== undefined ? patch.folder : s.activeFolder,
        sortBy: patch.sortBy !== undefined ? patch.sortBy : s.sortBy,
        sortDir: patch.sortDir !== undefined ? patch.sortDir : s.sortDir,
      };
      saveStudioSessionPatch(persisted);

      if (!needsBackendRefresh) {
        const filtered = applyLocalCatalogFilters(s.allFetchedItems, nextEdited, nextFileType);
        const validIds = new Set(filtered.map((i) => i.id));
        const nextSelected = s.selectedIds.filter((id) => validIds.has(id));
        const nextActive =
          s.activeId && validIds.has(s.activeId) ? s.activeId : (filtered[0]?.id ?? null);
        return {
          ...persisted,
          filterEdited: nextEdited,
          filterFileType: nextFileType,
          items: filtered,
          activeId: nextActive,
          selectedIds: nextSelected.length > 0 ? nextSelected : nextActive ? [nextActive] : [],
        };
      }

      return {
        ...persisted,
        filterEdited: nextEdited,
        filterFileType: nextFileType,
      };
    });
    if (needsBackendRefresh) {
      void get().refreshCatalog();
    }
  },

  resetFilters: () => {
    get().setFilter({
      rating: 0,
      flag: "",
      color: "",
      edited: "all",
      fileType: "all",
      search: "",
    });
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

    const filteredItems = applyLocalCatalogFilters(res.items, s.filterEdited, s.filterFileType);
    const totalFromFolders = fRes.folders.reduce((acc, f) => acc + (f.count ?? 0), 0);
    const validIds = new Set(filteredItems.map((i) => i.id));
    const nextSelected = s.selectedIds.filter((id) => validIds.has(id));
    const savedForCat = loadStudioSession().lastActiveByCatalog[s.activeCatalog] ?? null;
    const nextActive =
      s.activeId && validIds.has(s.activeId)
        ? s.activeId
        : savedForCat && validIds.has(savedForCat)
          ? savedForCat
          : filteredItems[0]?.id ?? null;

    if (nextActive) {
      saveStudioSessionPatch({ lastActiveByCatalog: { [s.activeCatalog]: nextActive } });
    }
    set({
      allFetchedItems: res.items,
      items: filteredItems,
      totalCatalogCount: Math.max(totalFromFolders, res.items.length),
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
    window.dispatchEvent(new CustomEvent("amezi:preview-queue-wake"));
  },

  updateCulling: async (vcId, patch) => {
    const updated = await studioApi.updateCulling(vcId, patch);
    set((s) => mapBothLists(s, (it) => (it.id === vcId ? updated : it)));
  },

  updateActiveRecipe: async (recipe, persist = true, historyLabel) => {
    const state = get();
    const id = state.activeId;
    if (!id) return;

    const prevItem = state.items.find((it) => it.id === id);
    const prevRecipe = prevItem?.recipe ?? null;
    const isMultiAutoSync = state.autoSyncEnabled && state.selectedIds.length > 1;

    // During continuous slider drag (persist=false), record baseline once for Auto Sync
    // and keep 60fps preview fast on activeId only.
    if (!persist) {
      if (isMultiAutoSync && prevRecipe && _autoSyncBaseline?.activeId !== id) {
        _autoSyncBaseline = {
          activeId: id,
          recipe: JSON.parse(JSON.stringify(prevRecipe)) as EditRecipe,
        };
      }
      set((s) => mapBothLists(s, (it) => (it.id === id ? { ...it, recipe } : it)));
      return;
    }

    // Commit path (persist=true): slider release, preset click, Auto Tone, Reset, Undo/Redo
    const baseline =
      _autoSyncBaseline?.activeId === id ? _autoSyncBaseline.recipe : prevRecipe;
    _autoSyncBaseline = null;

    const syncedTargets = new Map<string, EditRecipe>();
    if (isMultiAutoSync && baseline) {
      const targetIds = state.selectedIds.filter((tid) => tid !== id);
      for (const tid of targetIds) {
        const target = state.items.find((it) => it.id === tid);
        if (!target) continue;
        const patched = applyRecipeDiff(target.recipe, baseline, recipe, {
          excludeLocal: true,
        });
        if (patched) {
          syncedTargets.set(tid, patched);
        }
      }
    }

    set((s) =>
      mapBothLists(s, (it) => {
        if (it.id === id) return { ...it, recipe };
        const synced = syncedTargets.get(it.id);
        return synced ? { ...it, recipe: synced } : it;
      })
    );

    const history = useHistoryStore.getState();
    if (historyLabel !== false) {
      const label = typeof historyLabel === "string" ? historyLabel : undefined;
      history.pushStep(id, recipe, label);
      for (const [tid, trec] of syncedTargets.entries()) {
        history.pushStep(tid, trec, label ? `Auto Sync: ${label}` : "Auto Sync");
      }
    }

    const toPersist: [string, EditRecipe][] = [[id, recipe], ...syncedTargets.entries()];
    await persistRecipesInBatches(toPersist);

    if (syncedTargets.size > 0) {
      useToastStore.getState().pushToast({
        replaceKey: "auto-sync",
        kind: "info",
        title: "Auto Synced",
        message: `Updated ${syncedTargets.size + 1} selected photos`,
        durationMs: 2400,
        sound: false,
      });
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
    get().queueEditedThumbRefresh(targets);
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
