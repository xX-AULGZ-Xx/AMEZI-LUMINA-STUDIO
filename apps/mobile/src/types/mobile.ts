import type { EditRecipe } from "@studio-types/studio";

export type MobileTab = "library" | "develop" | "tether" | "settings";

export type TetherChannel = "usb_otg" | "wifi_ftp" | "watched_folder";

export type ImmichUploadStatus = "idle" | "queued" | "uploading" | "uploaded" | "error";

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
  /** Optional native Android file URI */
  nativeUri?: string;
  isRaw?: boolean;
  cameraModel?: string;
  exifSummary?: string;
  rating: number;
  pickFlag: "none" | "pick" | "reject";
  recipe: EditRecipe;
  immichStatus: ImmichUploadStatus;
  immichAssetId?: string;
  immichError?: string;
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
  lastCheckedAt?: string;
  serverVersion?: string;
}

export interface TetherSettings {
  channel: TetherChannel;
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
