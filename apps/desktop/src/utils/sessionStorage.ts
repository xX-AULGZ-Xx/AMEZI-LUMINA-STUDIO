export type PersistedMode = "library" | "develop" | "print" | "backdrop";
export type PersistedSortBy = "added" | "filename" | "rating" | "captured";
export type PersistedSortDir = "asc" | "desc";
export type PersistedDevTab = "all" | "color" | "ai" | "fx";
export type PersistedRefLayout = "lr" | "tb";

export interface PersistedDevelopSession {
  devTab: PersistedDevTab;
  refCompareMode: boolean;
  refPhotoId: string | null;
  refLayout: PersistedRefLayout;
  refSyncZoom: boolean;
  histogramCollapsed: boolean;
  panelOpenMap: Record<string, boolean>;
}

export interface PersistedStudioSession {
  version: 1;
  mode: PersistedMode;
  activeCatalog: string;
  lastActiveByCatalog: Record<string, string>;
  activeFolder: string | null;
  activeCollectionId: string | null;
  filterRating: number;
  filterFlag: string;
  filterColor: string;
  sortBy: PersistedSortBy;
  sortDir: PersistedSortDir;
  searchQuery: string;
  develop: PersistedDevelopSession;
}

const SESSION_STORAGE_KEY = "amezi.studio.session.v1";

const VALID_MODES: readonly PersistedMode[] = ["library", "develop", "print", "backdrop"];
const VALID_SORT_BY: readonly PersistedSortBy[] = ["added", "filename", "rating", "captured"];
const VALID_SORT_DIR: readonly PersistedSortDir[] = ["asc", "desc"];
const VALID_DEV_TABS: readonly PersistedDevTab[] = ["all", "color", "ai", "fx"];
const VALID_REF_LAYOUTS: readonly PersistedRefLayout[] = ["lr", "tb"];

export function defaultStudioSession(): PersistedStudioSession {
  return {
    version: 1,
    mode: "library",
    activeCatalog: "Default",
    lastActiveByCatalog: {},
    activeFolder: null,
    activeCollectionId: null,
    filterRating: 0,
    filterFlag: "",
    filterColor: "",
    sortBy: "added",
    sortDir: "desc",
    searchQuery: "",
    develop: {
      devTab: "all",
      refCompareMode: false,
      refPhotoId: null,
      refLayout: "lr",
      refSyncZoom: true,
      histogramCollapsed: false,
      panelOpenMap: {},
    },
  };
}

export function loadStudioSession(): PersistedStudioSession {
  const def = defaultStudioSession();
  if (typeof window === "undefined") return def;
  try {
    const raw = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<PersistedStudioSession> | null;
    if (!parsed || typeof parsed !== "object") return def;

    const lastMap: Record<string, string> = {};
    if (parsed.lastActiveByCatalog && typeof parsed.lastActiveByCatalog === "object") {
      for (const [k, v] of Object.entries(parsed.lastActiveByCatalog)) {
        if (typeof k === "string" && typeof v === "string" && k.trim() && v.trim()) {
          lastMap[k] = v;
        }
      }
    }

    const dev = parsed.develop && typeof parsed.develop === "object" ? parsed.develop : undefined;

    return {
      version: 1,
      mode: VALID_MODES.includes(parsed.mode as PersistedMode) ? (parsed.mode as PersistedMode) : def.mode,
      activeCatalog:
        typeof parsed.activeCatalog === "string" && parsed.activeCatalog.trim()
          ? parsed.activeCatalog.trim()
          : def.activeCatalog,
      lastActiveByCatalog: lastMap,
      activeFolder: typeof parsed.activeFolder === "string" && parsed.activeFolder ? parsed.activeFolder : null,
      activeCollectionId:
        typeof parsed.activeCollectionId === "string" && parsed.activeCollectionId
          ? parsed.activeCollectionId
          : null,
      filterRating:
        typeof parsed.filterRating === "number" && Number.isFinite(parsed.filterRating)
          ? Math.max(0, Math.min(5, Math.round(parsed.filterRating)))
          : 0,
      filterFlag: typeof parsed.filterFlag === "string" ? parsed.filterFlag : "",
      filterColor: typeof parsed.filterColor === "string" ? parsed.filterColor : "",
      sortBy: VALID_SORT_BY.includes(parsed.sortBy as PersistedSortBy)
        ? (parsed.sortBy as PersistedSortBy)
        : def.sortBy,
      sortDir: VALID_SORT_DIR.includes(parsed.sortDir as PersistedSortDir)
        ? (parsed.sortDir as PersistedSortDir)
        : def.sortDir,
      searchQuery: typeof parsed.searchQuery === "string" ? parsed.searchQuery : "",
      develop: {
        devTab: VALID_DEV_TABS.includes(dev?.devTab as PersistedDevTab)
          ? (dev!.devTab as PersistedDevTab)
          : def.develop.devTab,
        refCompareMode: Boolean(dev?.refCompareMode),
        refPhotoId: typeof dev?.refPhotoId === "string" && dev.refPhotoId ? dev.refPhotoId : null,
        refLayout: VALID_REF_LAYOUTS.includes(dev?.refLayout as PersistedRefLayout)
          ? (dev!.refLayout as PersistedRefLayout)
          : def.develop.refLayout,
        refSyncZoom: dev?.refSyncZoom === undefined ? true : Boolean(dev.refSyncZoom),
        histogramCollapsed: Boolean(dev?.histogramCollapsed),
        panelOpenMap: (() => {
          const map: Record<string, boolean> = {};
          if (dev?.panelOpenMap && typeof dev.panelOpenMap === "object") {
            for (const [k, v] of Object.entries(dev.panelOpenMap)) {
              if (typeof k === "string" && typeof v === "boolean") {
                map[k] = v;
              }
            }
          }
          return map;
        })(),
      },
    };
  } catch {
    return def;
  }
}

export function saveStudioSessionPatch(
  patch: Partial<Omit<PersistedStudioSession, "version" | "develop">> & {
    develop?: Partial<PersistedDevelopSession>;
  }
): void {
  if (typeof window === "undefined") return;
  try {
    const cur = loadStudioSession();
    const next: PersistedStudioSession = {
      ...cur,
      ...patch,
      version: 1,
      lastActiveByCatalog: patch.lastActiveByCatalog
        ? { ...cur.lastActiveByCatalog, ...patch.lastActiveByCatalog }
        : cur.lastActiveByCatalog,
      develop: patch.develop
        ? {
            ...cur.develop,
            ...patch.develop,
            panelOpenMap: patch.develop.panelOpenMap
              ? { ...cur.develop.panelOpenMap, ...patch.develop.panelOpenMap }
              : cur.develop.panelOpenMap,
          }
        : cur.develop,
    };
    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore private-mode / quota errors cleanly
  }
}
