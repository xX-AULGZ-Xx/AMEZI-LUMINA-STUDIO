/**
 * Persisted preferences for the Mobile Develop bottom tool deck:
 * - Resizable deck height (22vh..62vh) & collapsed state
 * - Custom tab order & show/hide visibility for each Develop tool tab
 */

export type DevelopToolGroup =
  | "presets"
  | "light"
  | "curve"
  | "color"
  | "hsl"
  | "grading"
  | "detail"
  | "crop"
  | "lens"
  | "fx"
  | "ai";

export const DEFAULT_TOOL_ORDER: DevelopToolGroup[] = [
  "presets",
  "light",
  "curve",
  "color",
  "hsl",
  "grading",
  "detail",
  "crop",
  "lens",
  "fx",
  "ai",
];

export const MIN_DECK_HEIGHT_VH = 22;
export const MAX_DECK_HEIGHT_VH = 62;
export const DEFAULT_DECK_HEIGHT_VH = 38;

export interface ToolDeckPrefs {
  deckHeightVh: number;
  deckCollapsed: boolean;
  tabOrder: DevelopToolGroup[];
  hiddenTabs: DevelopToolGroup[];
}

const STORAGE_KEY = "amezi.mobile.develop.deck.v1";

export function clampDeckHeightVh(vh: number): number {
  if (!Number.isFinite(vh)) return DEFAULT_DECK_HEIGHT_VH;
  return Math.max(MIN_DECK_HEIGHT_VH, Math.min(MAX_DECK_HEIGHT_VH, Math.round(vh)));
}

export function normalizeToolDeckPrefs(input?: Partial<ToolDeckPrefs> | null): ToolDeckPrefs {
  const validSet = new Set<DevelopToolGroup>(DEFAULT_TOOL_ORDER);
  const rawOrder = Array.isArray(input?.tabOrder) ? input!.tabOrder : [];
  const deduped: DevelopToolGroup[] = [];
  for (const item of rawOrder) {
    if (validSet.has(item) && !deduped.includes(item)) {
      deduped.push(item);
    }
  }
  for (const def of DEFAULT_TOOL_ORDER) {
    if (!deduped.includes(def)) deduped.push(def);
  }

  const rawHidden = Array.isArray(input?.hiddenTabs) ? input!.hiddenTabs : [];
  let hidden: DevelopToolGroup[] = [];
  for (const h of rawHidden) {
    if (validSet.has(h) && !hidden.includes(h)) {
      hidden.push(h);
    }
  }
  // Guard: never allow hiding ALL tabs — keep at least 1 tab visible
  if (hidden.length >= deduped.length) {
    hidden = deduped.filter((t) => t !== "light");
  }

  return {
    deckHeightVh: clampDeckHeightVh(input?.deckHeightVh ?? DEFAULT_DECK_HEIGHT_VH),
    deckCollapsed: Boolean(input?.deckCollapsed),
    tabOrder: deduped,
    hiddenTabs: hidden,
  };
}

export function loadToolDeckPrefs(): ToolDeckPrefs {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return normalizeToolDeckPrefs();
    return normalizeToolDeckPrefs(JSON.parse(raw) as Partial<ToolDeckPrefs>);
  } catch {
    return normalizeToolDeckPrefs();
  }
}

export function saveToolDeckPrefs(prefs: ToolDeckPrefs): ToolDeckPrefs {
  const normalized = normalizeToolDeckPrefs(prefs);
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage quota/privacy errors
  }
  return normalized;
}

export function resetToolDeckPrefs(): ToolDeckPrefs {
  const defaults = normalizeToolDeckPrefs();
  try {
    globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
  return defaults;
}
