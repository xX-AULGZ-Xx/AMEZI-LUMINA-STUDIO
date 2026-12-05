import { Capacitor, registerPlugin } from "@capacitor/core";

export interface PickFolderResult {
  treeUri: string;
  displayName: string;
}

export interface SaveToTreeOptions {
  treeUri: string;
  subfolder?: string;
  fileName: string;
  mimeType: string;
  base64Data: string;
}

export interface ExportFolderPluginInterface {
  pickFolder(): Promise<PickFolderResult>;
  saveFileToTree(options: SaveToTreeOptions): Promise<{ uri: string; fileName: string }>;
  scanMediaFile(options: { filePath: string }): Promise<void>;
}

const NativeExportFolder = registerPlugin<ExportFolderPluginInterface>("ExportFolder");

export const ExportFolder = {
  isNative(): boolean {
    return Capacitor.isNativePlatform();
  },
  async pickFolder(): Promise<PickFolderResult> {
    if (!Capacitor.isNativePlatform()) {
      throw new Error("Native folder picker is available on Android APK");
    }
    return NativeExportFolder.pickFolder();
  },
  async saveFileToTree(options: SaveToTreeOptions) {
    return NativeExportFolder.saveFileToTree(options);
  },
  async scanMediaFile(filePath: string) {
    if (!Capacitor.isNativePlatform()) return;
    await NativeExportFolder.scanMediaFile({ filePath }).catch(() => {});
  },
};
