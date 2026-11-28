import { create } from "zustand";

const STORAGE_KEY = "amezi_lumina_layout_v1";

interface SavedLayout {
  leftWidth: number;
  rightWidth: number;
  filmstripHeight: number;
  leftOpen: boolean;
  rightOpen: boolean;
  filmstripOpen: boolean;
}

const DEFAULTS: SavedLayout = {
  leftWidth: 240,
  rightWidth: 300,
  filmstripHeight: 112,
  leftOpen: true,
  rightOpen: true,
  filmstripOpen: true,
};

function loadInitial(): SavedLayout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<SavedLayout>;
    return {
      leftWidth: clamp(parsed.leftWidth ?? DEFAULTS.leftWidth, 180, 440),
      rightWidth: clamp(parsed.rightWidth ?? DEFAULTS.rightWidth, 250, 500),
      filmstripHeight: clamp(parsed.filmstripHeight ?? DEFAULTS.filmstripHeight, 78, 220),
      leftOpen: parsed.leftOpen ?? true,
      rightOpen: parsed.rightOpen ?? true,
      filmstripOpen: parsed.filmstripOpen ?? true,
    };
  } catch {
    return DEFAULTS;
  }
}

function saveLayout(state: SavedLayout): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

interface LayoutState extends SavedLayout {
  setLeftWidth: (w: number) => void;
  setRightWidth: (w: number) => void;
  setFilmstripHeight: (h: number) => void;
  toggleLeft: () => void;
  toggleRight: () => void;
  toggleFilmstrip: () => void;
  toggleSidePanels: () => void;
}

const init = loadInitial();

export const useLayoutStore = create<LayoutState>((set, get) => ({
  ...init,

  setLeftWidth: (w) => {
    const leftWidth = clamp(w, 180, 440);
    set({ leftWidth, leftOpen: true });
    const s = get();
    saveLayout({
      leftWidth,
      rightWidth: s.rightWidth,
      filmstripHeight: s.filmstripHeight,
      leftOpen: true,
      rightOpen: s.rightOpen,
      filmstripOpen: s.filmstripOpen,
    });
  },

  setRightWidth: (w) => {
    const rightWidth = clamp(w, 250, 500);
    set({ rightWidth, rightOpen: true });
    const s = get();
    saveLayout({
      leftWidth: s.leftWidth,
      rightWidth,
      filmstripHeight: s.filmstripHeight,
      leftOpen: s.leftOpen,
      rightOpen: true,
      filmstripOpen: s.filmstripOpen,
    });
  },

  setFilmstripHeight: (h) => {
    const filmstripHeight = clamp(h, 78, 220);
    set({ filmstripHeight, filmstripOpen: true });
    const s = get();
    saveLayout({
      leftWidth: s.leftWidth,
      rightWidth: s.rightWidth,
      filmstripHeight,
      leftOpen: s.leftOpen,
      rightOpen: s.rightOpen,
      filmstripOpen: true,
    });
  },

  toggleLeft: () => {
    const leftOpen = !get().leftOpen;
    set({ leftOpen });
    const s = get();
    saveLayout({
      leftWidth: s.leftWidth,
      rightWidth: s.rightWidth,
      filmstripHeight: s.filmstripHeight,
      leftOpen,
      rightOpen: s.rightOpen,
      filmstripOpen: s.filmstripOpen,
    });
  },

  toggleRight: () => {
    const rightOpen = !get().rightOpen;
    set({ rightOpen });
    const s = get();
    saveLayout({
      leftWidth: s.leftWidth,
      rightWidth: s.rightWidth,
      filmstripHeight: s.filmstripHeight,
      leftOpen: s.leftOpen,
      rightOpen,
      filmstripOpen: s.filmstripOpen,
    });
  },

  toggleFilmstrip: () => {
    const filmstripOpen = !get().filmstripOpen;
    set({ filmstripOpen });
    const s = get();
    saveLayout({
      leftWidth: s.leftWidth,
      rightWidth: s.rightWidth,
      filmstripHeight: s.filmstripHeight,
      leftOpen: s.leftOpen,
      rightOpen: s.rightOpen,
      filmstripOpen,
    });
  },

  toggleSidePanels: () => {
    const s = get();
    const anyOpen = s.leftOpen || s.rightOpen;
    const next = !anyOpen;
    set({ leftOpen: next, rightOpen: next });
    saveLayout({
      leftWidth: s.leftWidth,
      rightWidth: s.rightWidth,
      filmstripHeight: s.filmstripHeight,
      leftOpen: next,
      rightOpen: next,
      filmstripOpen: s.filmstripOpen,
    });
  },
}));
