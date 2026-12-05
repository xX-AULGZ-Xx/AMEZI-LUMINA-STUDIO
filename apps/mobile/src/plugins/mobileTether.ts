import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { RawDecodeMode, RawPreviewSource, TetherChannel, TetherFileFilter } from "../types/mobile";

export interface NativeTetherPhotoEvent {
  fileName: string;
  filePath: string;
  previewPath?: string;
  thumbPath?: string;
  isRaw?: boolean;
  previewSource?: RawPreviewSource;
  cameraModel?: string;
  exifSummary?: string;
  sizeBytes: number;
  channel: TetherChannel;
  capturedAt: string;
}

export interface NativeTetherStatusEvent {
  active: boolean;
  channel: string;
  status: string;
  detail: string;
  receivedCount: number;
}

export interface StartTetherOptions {
  channel: TetherChannel;
  fileFilter?: TetherFileFilter;
  rawDecodeMode?: RawDecodeMode;
  rawMaxPreviewEdge?: number;
  rawMinEmbeddedEdge?: number;
  autoRotateExif?: boolean;
  ftpPort?: number;
  ftpUser?: string;
  ftpPass?: string;
  ccapiHost?: string;
  watchedFolder?: string;
}

export interface MobileTetherPluginInterface {
  getDeviceIps(): Promise<{ ips: string[] }>;
  listUsbCameras(): Promise<{ cameras: string[] }>;
  getStatus(): Promise<{ active: boolean; channel: string; detail: string; receivedCount: number }>;
  startTether(options: StartTetherOptions): Promise<{ active: boolean; channel: string; boundPort: number }>;
  stopTether(): Promise<{ active: boolean }>;
  pullUsbNow(): Promise<{ pulled: number }>;
  triggerShutter(): Promise<{ triggered: boolean }>;
  addListener(
    eventName: "tetherPhotoReceived",
    listenerFunc: (event: NativeTetherPhotoEvent) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "tetherStatus",
    listenerFunc: (event: NativeTetherStatusEvent) => void
  ): Promise<PluginListenerHandle>;
}

const NativePlugin = registerPlugin<MobileTetherPluginInterface>("MobileTether");

export const MobileTether = {
  isNative(): boolean {
    return Capacitor.isNativePlatform();
  },
  async getDeviceIps(): Promise<string[]> {
    if (!Capacitor.isNativePlatform()) return ["127.0.0.1"];
    const res = await NativePlugin.getDeviceIps();
    return res.ips ?? [];
  },
  async listUsbCameras(): Promise<string[]> {
    if (!Capacitor.isNativePlatform()) return [];
    const res = await NativePlugin.listUsbCameras();
    return res.cameras ?? [];
  },
  async startTether(options: StartTetherOptions) {
    if (!Capacitor.isNativePlatform()) {
      return { active: true, channel: options.channel, boundPort: options.ftpPort ?? 2121 };
    }
    return NativePlugin.startTether(options);
  },
  async stopTether() {
    if (!Capacitor.isNativePlatform()) return { active: false };
    return NativePlugin.stopTether();
  },
  async pullUsbNow(): Promise<number> {
    if (!Capacitor.isNativePlatform()) return 0;
    const res = await NativePlugin.pullUsbNow();
    return res.pulled ?? 0;
  },
  async triggerShutter(): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return false;
    const res = await NativePlugin.triggerShutter();
    return Boolean(res.triggered);
  },
  async onPhotoReceived(cb: (ev: NativeTetherPhotoEvent) => void): Promise<PluginListenerHandle | null> {
    if (!Capacitor.isNativePlatform()) return null;
    return NativePlugin.addListener("tetherPhotoReceived", cb);
  },
  async onStatus(cb: (ev: NativeTetherStatusEvent) => void): Promise<PluginListenerHandle | null> {
    if (!Capacitor.isNativePlatform()) return null;
    return NativePlugin.addListener("tetherStatus", cb);
  },
};
