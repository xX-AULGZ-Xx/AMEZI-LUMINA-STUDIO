import { Capacitor, registerPlugin } from "@capacitor/core";

export interface NativeCacheStats {
  rawCacheBytes: number;
  rawCacheFiles: number;
  tetherCacheBytes: number;
  tetherCacheFiles: number;
  totalBytes: number;
}

export interface NativeClearCacheResult {
  clearedBytes: number;
  clearedFiles: number;
}

interface RawPreviewPluginInterface {
  getCacheStats(): Promise<NativeCacheStats>;
  clearCache(): Promise<NativeClearCacheResult>;
}

const NativePlugin = registerPlugin<RawPreviewPluginInterface>("RawPreview");

export const RawPreview = {
  async getCacheStats(): Promise<NativeCacheStats> {
    if (!Capacitor.isNativePlatform()) {
      return {
        rawCacheBytes: 0,
        rawCacheFiles: 0,
        tetherCacheBytes: 0,
        tetherCacheFiles: 0,
        totalBytes: 0,
      };
    }
    return NativePlugin.getCacheStats();
  },
  async clearCache(): Promise<NativeClearCacheResult> {
    if (!Capacitor.isNativePlatform()) {
      return { clearedBytes: 0, clearedFiles: 0 };
    }
    return NativePlugin.clearCache();
  },
};
