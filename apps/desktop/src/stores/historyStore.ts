import { create } from "zustand";
import type { EditRecipe } from "../types/studio";

export interface HistoryEntry {
  id: string;
  label: string;
  timestamp: number;
  recipe: EditRecipe;
}

export interface PhotoHistory {
  entries: HistoryEntry[];
  index: number;
}

const MAX_HISTORY_STEPS = 50;

function cloneRecipe(r: EditRecipe): EditRecipe {
  return JSON.parse(JSON.stringify(r)) as EditRecipe;
}

function fmtSigned(n: number, decimals = 0): string {
  const s = decimals > 0 ? n.toFixed(decimals) : String(Math.round(n));
  return n > 0 ? `+${s}` : s;
}

export function inferEditLabel(prev: EditRecipe | null, next: EditRecipe): string {
  if (!prev) return "Initial State";

  // Check Basic Tone
  const basicFields: Array<[keyof EditRecipe["basic"], string, number]> = [
    ["temperature", "Temp", 0],
    ["tint", "Tint", 0],
    ["exposure", "Exposure", 2],
    ["contrast", "Contrast", 0],
    ["highlights", "Highlights", 0],
    ["shadows", "Shadows", 0],
    ["whites", "Whites", 0],
    ["blacks", "Blacks", 0],
    ["texture", "Texture", 0],
    ["clarity", "Clarity", 0],
    ["dehaze", "Dehaze", 0],
    ["vibrance", "Vibrance", 0],
    ["saturation", "Saturation", 0],
  ];
  const changedBasic: string[] = [];
  for (const [k, name, dec] of basicFields) {
    if (Math.abs((prev.basic[k] ?? 0) - (next.basic[k] ?? 0)) > 1e-4) {
      changedBasic.push(`${name} ${fmtSigned(next.basic[k] ?? 0, dec)}`);
    }
  }
  if (changedBasic.length === 1) return changedBasic[0];
  if (changedBasic.length > 1) return `Basic Tone (${changedBasic.length} sliders)`;

  // Check Crop & Transform
  if (JSON.stringify(prev.crop) !== JSON.stringify(next.crop)) {
    if ((prev.crop.rotate90 ?? 0) !== (next.crop.rotate90 ?? 0)) {
      return `Rotate ${(next.crop.rotate90 ?? 0) * 90}°`;
    }
    if ((prev.crop.flipH ?? false) !== (next.crop.flipH ?? false)) return "Flip Horizontal";
    if ((prev.crop.flipV ?? false) !== (next.crop.flipV ?? false)) return "Flip Vertical";
    if (Math.abs(prev.crop.angleDeg - next.crop.angleDeg) > 1e-3) {
      return `Straighten ${fmtSigned(next.crop.angleDeg, 1)}°`;
    }
    return "Crop Frame";
  }

  // Check RAW Profile / WB
  if (JSON.stringify(prev.raw) !== JSON.stringify(next.raw)) {
    if (prev.raw?.profile !== next.raw?.profile) return `Profile: ${next.raw?.profile ?? "Default"}`;
    if (prev.raw?.profileAmount !== next.raw?.profileAmount) {
      return `Profile Amount ${Math.round((next.raw?.profileAmount ?? 1) * 100)}%`;
    }
    return "RAW Settings";
  }

  if (JSON.stringify(prev.toneCurve) !== JSON.stringify(next.toneCurve)) return "Tone Curve";
  if (JSON.stringify(prev.hsl) !== JSON.stringify(next.hsl)) return "HSL Color Mixer";
  if (JSON.stringify(prev.colorGrading) !== JSON.stringify(next.colorGrading)) return "Color Grading";
  if (JSON.stringify(prev.detail) !== JSON.stringify(next.detail)) return "Detail & Sharpen";
  if (JSON.stringify(prev.retouch) !== JSON.stringify(next.retouch)) return "AI Portrait Retouch";
  if (JSON.stringify(prev.faceReshape) !== JSON.stringify(next.faceReshape)) return "AI Face Reshape";
  if (JSON.stringify(prev.bodyReshape) !== JSON.stringify(next.bodyReshape)) return "AI Body Reshape";
  if (JSON.stringify(prev.backdropReplace) !== JSON.stringify(next.backdropReplace)) return "AI Backdrop Replace";
  if (JSON.stringify(prev.aiDenoise) !== JSON.stringify(next.aiDenoise)) return "AI Denoise";
  if (JSON.stringify(prev.lensBlur) !== JSON.stringify(next.lensBlur)) return "AI Lens Blur";
  if (JSON.stringify(prev.makeup) !== JSON.stringify(next.makeup)) return "AI Virtual Makeup";
  if (JSON.stringify(prev.relighting) !== JSON.stringify(next.relighting)) return "3D Studio Relighting";
  if (JSON.stringify(prev.skyReplace) !== JSON.stringify(next.skyReplace)) return "AI Sky Replacement";
  if (JSON.stringify(prev.colorTransfer) !== JSON.stringify(next.colorTransfer)) return "AI Color Transfer";
  if (JSON.stringify(prev.masks ?? []) !== JSON.stringify(next.masks ?? [])) return "Local Masking";
  if (JSON.stringify(prev.healSpots ?? []) !== JSON.stringify(next.healSpots ?? [])) return "Spot Healing";
  if (JSON.stringify(prev.effects ?? {}) !== JSON.stringify(next.effects ?? {})) return "Effects (Vignette / Grain)";
  if (JSON.stringify(prev.calibration ?? {}) !== JSON.stringify(next.calibration ?? {})) return "Calibration";
  if (JSON.stringify(prev.pointColor ?? []) !== JSON.stringify(next.pointColor ?? [])) return "Point Color";
  if (JSON.stringify(prev.lensTransform ?? {}) !== JSON.stringify(next.lensTransform ?? {})) return "Lens & Transform";

  return "Develop Edit";
}

interface HistoryStoreState {
  byPhoto: Record<string, PhotoHistory>;
  initPhoto: (photoId: string, recipe: EditRecipe) => void;
  pushStep: (photoId: string, recipe: EditRecipe, explicitLabel?: string) => void;
  undo: (photoId: string) => EditRecipe | null;
  redo: (photoId: string) => EditRecipe | null;
  jumpTo: (photoId: string, index: number) => EditRecipe | null;
}

export const useHistoryStore = create<HistoryStoreState>((set, get) => ({
  byPhoto: {},

  initPhoto: (photoId, recipe) => {
    if (!photoId || get().byPhoto[photoId]) return;
    set((s) => ({
      byPhoto: {
        ...s.byPhoto,
        [photoId]: {
          entries: [
            {
              id: `${Date.now()}_0`,
              label: "Imported / Loaded",
              timestamp: Date.now(),
              recipe: cloneRecipe(recipe),
            },
          ],
          index: 0,
        },
      },
    }));
  },

  pushStep: (photoId, recipe, explicitLabel) => {
    if (!photoId) return;
    const state = get();
    const cur = state.byPhoto[photoId];
    const cloned = cloneRecipe(recipe);

    if (!cur) {
      set((s) => ({
        byPhoto: {
          ...s.byPhoto,
          [photoId]: {
            entries: [
              {
                id: `${Date.now()}_0`,
                label: explicitLabel ?? "Imported / Loaded",
                timestamp: Date.now(),
                recipe: cloned,
              },
            ],
            index: 0,
          },
        },
      }));
      return;
    }

    const activeEntry = cur.entries[cur.index];
    // Skip no-op duplicates
    if (activeEntry && JSON.stringify(activeEntry.recipe) === JSON.stringify(cloned)) {
      return;
    }

    const label = explicitLabel ?? inferEditLabel(activeEntry?.recipe ?? null, cloned);
    const truncated = cur.entries.slice(0, cur.index + 1);
    truncated.push({
      id: `${Date.now()}_${truncated.length}`,
      label,
      timestamp: Date.now(),
      recipe: cloned,
    });

    // Keep index 0 baseline + most recent MAX_HISTORY_STEPS - 1 edits
    let nextEntries = truncated;
    if (nextEntries.length > MAX_HISTORY_STEPS) {
      nextEntries = [nextEntries[0], ...nextEntries.slice(nextEntries.length - (MAX_HISTORY_STEPS - 1))];
    }

    set((s) => ({
      byPhoto: {
        ...s.byPhoto,
        [photoId]: {
          entries: nextEntries,
          index: nextEntries.length - 1,
        },
      },
    }));
  },

  undo: (photoId) => {
    const cur = get().byPhoto[photoId];
    if (!cur || cur.index <= 0) return null;
    const nextIdx = cur.index - 1;
    set((s) => ({
      byPhoto: {
        ...s.byPhoto,
        [photoId]: { ...cur, index: nextIdx },
      },
    }));
    return cloneRecipe(cur.entries[nextIdx].recipe);
  },

  redo: (photoId) => {
    const cur = get().byPhoto[photoId];
    if (!cur || cur.index >= cur.entries.length - 1) return null;
    const nextIdx = cur.index + 1;
    set((s) => ({
      byPhoto: {
        ...s.byPhoto,
        [photoId]: { ...cur, index: nextIdx },
      },
    }));
    return cloneRecipe(cur.entries[nextIdx].recipe);
  },

  jumpTo: (photoId, index) => {
    const cur = get().byPhoto[photoId];
    if (!cur || index < 0 || index >= cur.entries.length) return null;
    set((s) => ({
      byPhoto: {
        ...s.byPhoto,
        [photoId]: { ...cur, index },
      },
    }));
    return cloneRecipe(cur.entries[index].recipe);
  },
}));
