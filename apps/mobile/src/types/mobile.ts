import type { EditRecipe } from "@studio-types/studio";

export type MobileTab = "library" | "develop" | "tether" | "settings";

export type TetherChannel = "usb_otg" | "wifi_ftp" | "watched_folder";
export type TetherFileFilter = "all" | "jpeg_only" | "raw_only";
export type RawDecodeMode = "auto" | "embedded_only" | "image_decoder" | "pc_16bit";
export type RawPreviewSource = "embedded" | "image_decoder" | "pc_demosaic" | "original";

export type ImmichUploadStatus = "idle" | "queued" | "uploading" | "uploaded" | "error";
export type PcSyncStatus = "idle" | "uploading" | "synced" | "error";
export type PcSendMode = "original_with_recipe" | "baked_jpeg";

export interface PhotoVersion {
  id: string;
  name: string;
  createdAt: number;
  recipe: EditRecipe;
}

export interface CopySettingsMask {
  light: boolean;
  color: boolean;
  curve: boolean;
  hsl: boolean;
  grading: boolean;
  detail: boolean;
  fx: boolean;
  crop: boolean;
}

export const DEFAULT_COPY_SETTINGS_MASK: CopySettingsMask = {
  light: true,
  color: true,
  curve: true,
  hsl: true,
  grading: true,
  detail: true,
  fx: true,
  crop: false,
};

export interface MobilePhoto {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  capturedAt: string;
  source: "gallery" | "usb_otg" | "wifi_ftp" | "watched_folder";
  /** Object URL or data URL for fast display & WebGL2 texture upload */
  previewUrl: string;
  /** Lightweight 320px thumbnail URL for zero-lag Library/Tether grids */
  thumbUrl?: string;
  /** Live WYSIWYG 240px JPEG data URL captured after Develop edits (persisted in IndexedDB) */
  editedThumbUrl?: string;
  /** Optional native Android preview file URI */
  nativeUri?: string;
  /** Optional native Android original RAW file path (for PC Hybrid 16-bit demosaic) */
  rawFilePath?: string;
  isRaw?: boolean;
  rawSource?: RawPreviewSource;
  hasRaw16Buffer?: boolean;
  wbKelvin?: number | null;
  wbTint?: number | null;
  cameraModel?: string;
  exifSummary?: string;
  rating: number;
  pickFlag: "none" | "pick" | "reject";
  recipe: EditRecipe;
  immichStatus: ImmichUploadStatus;
  immichAssetId?: string;
  immichError?: string;
  pcSyncStatus?: PcSyncStatus;
  versions?: PhotoVersion[];
}

export interface MobilePreset {
  id: string;
  name: string;
  category: string;
  source: "builtin" | "pc_sync" | "user";
  recipePatch: Partial<EditRecipe>;
}

export interface ImmichSettings {
  serverUrl: string;
  apiKey: string;
  albumId: string;
  albumName: string;
  shareUrl: string;
  autoUploadTether: boolean;
  uploadEdited: boolean;
}

export interface PcHybridSettings {
  enabled: boolean;
  serverUrl: string;
  pin: string;
  connected: boolean;
  autoDecodeRawViaPc: boolean;
  autoSyncTetherToPc: boolean;
  sendMode: PcSendMode;
  lastCheckedAt?: string;
  serverVersion?: string;
}

export interface RawEngineSettings {
  decodeMode: RawDecodeMode;
  previewMaxEdge: 1600 | 2560 | 4096;
  minEmbeddedEdge: 800 | 1200 | 1600;
  autoRotateExif: boolean;
}

export interface DisplaySettings {
  libraryFit: "contain" | "cover";
  libraryColumns: 2 | 3 | 4;
  showRawSourceBadge: boolean;
}

export interface TetherSettings {
  channel: TetherChannel;
  fileFilter: TetherFileFilter;
  fastTetherMode: boolean;
  active: boolean;
  autoPresetId: string;
  autoUploadImmich: boolean;
  ftpPort: number;
  ftpUser: string;
  ftpPass: string;
  ccapiHost: string;
  watchedFolder: string;
  statusDetail: string;
}

export type WatermarkPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "mid-left"
  | "center"
  | "mid-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export interface WatermarkSettings {
  mode: "off" | "text" | "logo";
  text: string;
  textColor: string;
  logoDataUrl: string;
  position: WatermarkPosition;
  sizePct: number;
  opacity: number;
  marginPct: number;
  /** Fine horizontal offset in % of image width (-50..+50, default 0). */
  offsetXPct?: number;
  /** Fine vertical offset in % of image height (-50..+50, default 0). */
  offsetYPct?: number;
  applyOnImmich: boolean;
}

export type ExportFormat = "jpeg" | "webp" | "png";
export type ExportLocationMode = "pictures" | "dcim" | "download" | "saf";

export interface ExportSettings {
  /** 0 = Original full resolution, otherwise max long-edge pixels */
  maxEdge: number;
  format: ExportFormat;
  /** 60..100 */
  quality: number;
  locationMode: ExportLocationMode;
  subfolder: string;
  safTreeUri: string;
  safDisplayName: string;
  watermark: WatermarkSettings;
}
