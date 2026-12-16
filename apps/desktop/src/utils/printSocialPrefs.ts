/**
 * Persistent last-used settings for Desktop Print & Social Studio.
 */

export type PrintInspectorTab = "layout" | "style" | "photos" | "output";
export type PhotoSourceFilter = "selected" | "picked" | "rated" | "all";

export interface PrintSocialSavedState {
  printMode: "contact_sheet" | "frame" | "collage" | "carousel" | "pro_layout";
  inspectorTab: PrintInspectorTab;
  photoSource: PhotoSourceFilter;
  paperSize: string;
  dpi: number;
  rows: number;
  cols: number;
  marginPct: number;
  gutterPct: number;
  bgColor: string;
  headerTitle: string;
  showFilename: boolean;
  showExif: boolean;
  showPageNumber: boolean;
  fitMode: "contain" | "cover";
  contactFormat: "pdf" | "jpeg";
  frameStyle:
    | "camera_exif"
    | "glass_blur"
    | "ambient_edge"
    | "polaroid"
    | "instax_wide"
    | "film_35mm"
    | "film_120"
    | "cinema_239"
    | "magazine_cover"
    | "gallery_mat"
    | "double_hairline"
    | "minimal_thin";
  borderScale: number;
  caption: string;
  aspectTarget: "original" | "4:5" | "1:1" | "9:16";
  frameFormat: "jpeg" | "png";
  collageTemplate:
    | "four_cut_strip"
    | "three_cut_strip"
    | "two_up_v"
    | "two_up_h"
    | "triptych_h"
    | "editorial_trio"
    | "hero_top_2"
    | "hero_top_3"
    | "grid_2x2"
    | "grid_2x3"
    | "grid_3x3"
    | "editorial_overlap";
  collageAspect: "4:5" | "9:16" | "1:1" | "16:9" | "4:6" | "6:4";
  collageFormat: "jpeg" | "png";
  collageFitMode: "cover_top" | "cover_center" | "contain";
  collageBgMode: "solid" | "glass_blur" | "ambient";
  collageHeader: string;
  cellBorderPx: number;
  dropShadow: boolean;
  cornerRadius: number;
  fontScale: number;
  accentColor: string;
  exifLayout: "split" | "center";
  showCamera: boolean;
  showLens: boolean;
  showExposure: boolean;
  showDate: boolean;
  customCamera: string;
  customLens: string;
  customDate: string;
  slideCount: number;
  slideAspect: "4:5" | "1:1";
  carouselLayout: "panoramic_split" | "multi_strip";
  paddingPct: number;
  carouselFormat: "jpeg" | "png";
  outputName: string;
  outputDir: string;
}

export const DEFAULT_PRINT_SOCIAL_STATE: PrintSocialSavedState = {
  printMode: "frame",
  inspectorTab: "layout",
  photoSource: "selected",
  paperSize: "a4_portrait",
  dpi: 200,
  rows: 3,
  cols: 3,
  marginPct: 5.0,
  gutterPct: 2.5,
  bgColor: "#ffffff",
  headerTitle: "AMEZI LUMINA STUDIO — CONTACT SHEET",
  showFilename: true,
  showExif: true,
  showPageNumber: true,
  fitMode: "contain",
  contactFormat: "pdf",
  frameStyle: "camera_exif",
  borderScale: 1.0,
  caption: "AMEZI LUMINA STUDIO",
  aspectTarget: "original",
  frameFormat: "jpeg",
  collageTemplate: "four_cut_strip",
  collageAspect: "9:16",
  collageFormat: "jpeg",
  collageFitMode: "cover_top",
  collageBgMode: "solid",
  collageHeader: "",
  cellBorderPx: 0,
  dropShadow: true,
  cornerRadius: 8,
  fontScale: 1.0,
  accentColor: "#e11d48",
  exifLayout: "split",
  showCamera: true,
  showLens: true,
  showExposure: true,
  showDate: false,
  customCamera: "",
  customLens: "",
  customDate: "",
  slideCount: 3,
  slideAspect: "4:5",
  carouselLayout: "panoramic_split",
  paddingPct: 0,
  carouselFormat: "jpeg",
  outputName: "AMEZI_Print",
  outputDir: "",
};

const LAST_STATE_KEY = "amezi.print_social.last_state.v1";

export function loadPrintSocialPrefs(): PrintSocialSavedState {
  try {
    const raw = window.localStorage.getItem(LAST_STATE_KEY);
    if (!raw) return { ...DEFAULT_PRINT_SOCIAL_STATE };
    const parsed = JSON.parse(raw) as Partial<PrintSocialSavedState>;
    return { ...DEFAULT_PRINT_SOCIAL_STATE, ...parsed };
  } catch {
    return { ...DEFAULT_PRINT_SOCIAL_STATE };
  }
}

export function savePrintSocialPrefs(state: PrintSocialSavedState): void {
  try {
    window.localStorage.setItem(LAST_STATE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function resetPrintSocialPrefs(): PrintSocialSavedState {
  try {
    window.localStorage.removeItem(LAST_STATE_KEY);
  } catch {
    // ignore
  }
  return { ...DEFAULT_PRINT_SOCIAL_STATE };
}
