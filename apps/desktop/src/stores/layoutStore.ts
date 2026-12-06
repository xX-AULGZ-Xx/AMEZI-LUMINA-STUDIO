import { create } from "zustand";

const STORAGE_KEY = "amezi_lumina_layout_v1";

export type InfoOverlayMode = 0 | 1 | 2;
export type UiScale = 0.9 | 1.0 | 1.1;

interface SavedLayout {
  leftWidth: number;
  rightWidth: number;
  filmstripHeight: number;
  leftOpen: boolean;
  rightOpen: boolean;
  filmstripOpen: boolean;
  infoOverlayMode?: InfoOverlayMode;
  uiScale?: UiScale;
}

const DEFAULTS: SavedLayout = {
  leftWidth: 240,
  rightWidth: 300,
  filmstripHeight: 112,
  leftOpen: true,
  rightOpen: true,
  filmstripOpen: true,
  infoOverlayMode: 0,
  uiScale: 1.0,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function normalizeScale(raw: unknown): UiScale {
  if (raw === 0.9 || raw === 1.1) return raw;
  return 1.0;
}

function loadInitial(): SavedLayout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<SavedLayout>;
    const rawInfo = parsed.infoOverlayMode;
    const infoOverlayMode: InfoOverlayMode = rawInfo === 1 || rawInfo === 2 ? rawInfo : 0;
    return {
      leftWidth: clamp(parsed.leftWidth ?? DEFAULTS.leftWidth, 170, 440),
      rightWidth: clamp(parsed.rightWidth ?? DEFAULTS.rightWidth, 230, 500),
      filmstripHeight: clamp(parsed.filmstripHeight ?? DEFAULTS.filmstripHeight, 78, 220),
      leftOpen: parsed.leftOpen ?? true,
      rightOpen: parsed.rightOpen ?? true,
      filmstripOpen: parsed.filmstripOpen ?? true,
      infoOverlayMode,
      uiScale: normalizeScale(parsed.uiScale),
    };
  } catch {
    return DEFAULTS;
  }
}

let saveTimer: number | null = null;
function saveLayout(state: SavedLayout, immediate = false): void {
  const write = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage quota errors
    }
  };
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (immediate || typeof window === "undefined") {
    write();
  } else {
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      write();
    }, 180);
  }
}

/**
 * Dynamically clamps effective Left/Right sidebar widths against live viewport width
 * so the center Develop/Library viewport ALWAYS preserves at least `minCenter` px (420px).
 */
export function computeEffectiveWidths(
  viewportWidth: number,
  leftWidth: number,
  rightWidth: number,
  leftOpen: boolean,
  rightOpen: boolean,
  minCenter = 420
): { effectiveLeft: number; effectiveRight: number } {
  const vw = viewportWidth > 0 ? viewportWidth : 1440;
  const maxPanels = Math.max(0, vw - minCenter - 16); // 16px for resize handles
  let l = leftOpen ? leftWidth : 0;
  let r = rightOpen ? rightWidth : 0;
  if (l + r > maxPanels && l + r > 0) {
    const ratio = maxPanels / (l + r);
    if (leftOpen) l = Math.max(170, Math.floor(l * ratio));
    if (rightOpen) r = Math.max(230, Math.floor(r * ratio));
    // If still slightly over on very narrow windows, trim left first so right Develop sliders stay usable
    if (l + r > maxPanels && leftOpen) {
      l = Math.max(160, maxPanels - r);
    }
  }
  return { effectiveLeft: l, effectiveRight: r };
}

interface FocusSnapshot {
  leftOpen: boolean;
  rightOpen: boolean;
  filmstripOpen: boolean;
}

interface LayoutState extends SavedLayout {
  infoOverlayMode: InfoOverlayMode;
  uiScale: UiScale;
  viewportWidth: number;
  autoCollapsedLeft: boolean;
  focusMode: boolean;
  focusSaved: FocusSnapshot | null;
  setLeftWidth: (w: number) => void;
  setRightWidth: (w: number) => void;
  setFilmstripHeight: (h: number) => void;
  toggleLeft: () => void;
  toggleRight: () => void;
  toggleFilmstrip: () => void;
  toggleSidePanels: () => void;
  toggleFocusMode: () => boolean;
  syncViewportWidth: (width: number) => void;
  setUiScale: (scale: UiScale) => void;
  resetLayout: () => void;
  cycleInfoOverlay: () => void;
  setInfoOverlayMode: (mode: InfoOverlayMode) => void;
}

const init = loadInitial();
const initViewport = typeof window !== "undefined" ? window.innerWidth : 1520;

function snapshotFrom(s: LayoutState): SavedLayout {
  return {
    leftWidth: s.leftWidth,
    rightWidth: s.rightWidth,
    filmstripHeight: s.filmstripHeight,
    leftOpen: s.leftOpen,
    rightOpen: s.rightOpen,
    filmstripOpen: s.filmstripOpen,
    infoOverlayMode: s.infoOverlayMode,
    uiScale: s.uiScale,
  };
}

export const useLayoutStore = create<LayoutState>((set, get) => ({
  ...init,
  infoOverlayMode: init.infoOverlayMode ?? 0,
  uiScale: init.uiScale ?? 1.0,
  viewportWidth: initViewport,
  autoCollapsedLeft: false,
  focusMode: false,
  focusSaved: null,

  setLeftWidth: (w) => {
    const leftWidth = clamp(w, 170, 440);
    set({ leftWidth, leftOpen: true, autoCollapsedLeft: false, focusMode: false });
    saveLayout(snapshotFrom(get()), false);
  },

  setRightWidth: (w) => {
    const rightWidth = clamp(w, 230, 500);
    set({ rightWidth, rightOpen: true, focusMode: false });
    saveLayout(snapshotFrom(get()), false);
  },

  setFilmstripHeight: (h) => {
    const filmstripHeight = clamp(h, 78, 220);
    set({ filmstripHeight, filmstripOpen: true, focusMode: false });
    saveLayout(snapshotFrom(get()), false);
  },

  toggleLeft: () => {
    const leftOpen = !get().leftOpen;
    set({ leftOpen, autoCollapsedLeft: false, focusMode: false });
    saveLayout(snapshotFrom(get()), true);
  },

  toggleRight: () => {
    const rightOpen = !get().rightOpen;
    set({ rightOpen, focusMode: false });
    saveLayout(snapshotFrom(get()), true);
  },

  toggleFilmstrip: () => {
    const filmstripOpen = !get().filmstripOpen;
    set({ filmstripOpen, focusMode: false });
    saveLayout(snapshotFrom(get()), true);
  },

  toggleSidePanels: () => {
    const s = get();
    const anyOpen = s.leftOpen || s.rightOpen;
    const next = !anyOpen;
    set({ leftOpen: next, rightOpen: next, autoCollapsedLeft: false, focusMode: false });
    saveLayout(snapshotFrom(get()), true);
  },

  toggleFocusMode: () => {
    const s = get();
    if (!s.focusMode) {
      const saved: FocusSnapshot = {
        leftOpen: s.leftOpen,
        rightOpen: s.rightOpen,
        filmstripOpen: s.filmstripOpen,
      };
      set({
        focusMode: true,
        focusSaved: saved,
        leftOpen: false,
        rightOpen: false,
        filmstripOpen: false,
      });
      return true;
    }
    const prev = s.focusSaved ?? { leftOpen: true, rightOpen: true, filmstripOpen: true };
    set({
      focusMode: false,
      focusSaved: null,
      leftOpen: prev.leftOpen,
      rightOpen: prev.rightOpen,
      filmstripOpen: prev.filmstripOpen,
    });
    return false;
  },

  syncViewportWidth: (width) => {
    const w = Math.max(320, Math.round(width));
    const s = get();
    if (w === s.viewportWidth) return;
    if (s.focusMode) {
      set({ viewportWidth: w });
      return;
    }
    // Auto-collapse Left Panel below 1060px (e.g. Windows Snap half-screen 960px) and auto-restore when widened
    if (w < 1060 && s.leftOpen) {
      set({ viewportWidth: w, leftOpen: false, autoCollapsedLeft: true });
    } else if (w >= 1060 && s.autoCollapsedLeft && !s.leftOpen) {
      set({ viewportWidth: w, leftOpen: true, autoCollapsedLeft: false });
    } else {
      set({ viewportWidth: w });
    }
  },

  setUiScale: (scale) => {
    const next = normalizeScale(scale);
    set({ uiScale: next });
    saveLayout(snapshotFrom(get()), true);
  },

  resetLayout: () => {
    set({
      ...DEFAULTS,
      infoOverlayMode: DEFAULTS.infoOverlayMode ?? 0,
      uiScale: DEFAULTS.uiScale ?? 1.0,
      autoCollapsedLeft: false,
      focusMode: false,
      focusSaved: null,
    });
    saveLayout(DEFAULTS, true);
  },

  cycleInfoOverlay: () => {
    const s = get();
    const next: InfoOverlayMode = s.infoOverlayMode === 0 ? 1 : s.infoOverlayMode === 1 ? 2 : 0;
    set({ infoOverlayMode: next });
    saveLayout(snapshotFrom(get()), true);
  },

  setInfoOverlayMode: (mode) => {
    set({ infoOverlayMode: mode });
    saveLayout(snapshotFrom(get()), true);
  },
}));
