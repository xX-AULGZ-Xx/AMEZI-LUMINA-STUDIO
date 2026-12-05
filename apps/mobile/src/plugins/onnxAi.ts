import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export interface OnnxModelInfo {
  id: string;
  name: string;
  task: "subject" | "sky" | "face_skin" | string;
  approxMb: number;
  installed: boolean;
  sizeBytes: number;
}

export interface AiDownloadProgressEvent {
  modelId: string;
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface OnnxAiPluginInterface {
  listModels(): Promise<{ models: OnnxModelInfo[] }>;
  downloadModel(options: { modelId: string }): Promise<{ modelId: string; installed: boolean; sizeBytes: number }>;
  deleteModel(options: { modelId: string }): Promise<{ modelId: string; deleted: boolean }>;
  generateMask(options: {
    modelId: string;
    imageBase64: string;
    invert?: boolean;
  }): Promise<{ width: number; height: number; maskBase64: string }>;
  releaseSessions(): Promise<void>;
  addListener(
    eventName: "aiDownloadProgress",
    listenerFunc: (event: AiDownloadProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

const NativeOnnxAi = registerPlugin<OnnxAiPluginInterface>("OnnxAi");

const WEB_FALLBACK_MODELS: OnnxModelInfo[] = [
  { id: "modnet_portrait_matting", name: "AI Subject & Background Mask", task: "subject", approxMb: 25, installed: false, sizeBytes: 0 },
  { id: "skyseg_u2net", name: "AI Sky Segmentation Mask", task: "sky", approxMb: 44, installed: false, sizeBytes: 0 },
  { id: "bisenet_face_parse", name: "AI Face & Skin Parsing Mask", task: "face_skin", approxMb: 51, installed: false, sizeBytes: 0 },
];

export const OnnxAi = {
  isNative(): boolean {
    return Capacitor.isNativePlatform();
  },
  async listModels(): Promise<OnnxModelInfo[]> {
    if (!Capacitor.isNativePlatform()) return WEB_FALLBACK_MODELS;
    const res = await NativeOnnxAi.listModels();
    return res.models ?? [];
  },
  async downloadModel(modelId: string) {
    if (!Capacitor.isNativePlatform()) {
      throw new Error("On-device ONNX model download is available on Android APK");
    }
    return NativeOnnxAi.downloadModel({ modelId });
  },
  async deleteModel(modelId: string) {
    if (!Capacitor.isNativePlatform()) return { modelId, deleted: true };
    return NativeOnnxAi.deleteModel({ modelId });
  },
  async generateMask(modelId: string, imageBase64: string, invert = false) {
    if (!Capacitor.isNativePlatform()) {
      throw new Error("On-device ONNX inference runs on Android APK (or use Hybrid PC Offload)");
    }
    return NativeOnnxAi.generateMask({ modelId, imageBase64, invert });
  },
  async onDownloadProgress(cb: (ev: AiDownloadProgressEvent) => void): Promise<PluginListenerHandle | null> {
    if (!Capacitor.isNativePlatform()) return null;
    return NativeOnnxAi.addListener("aiDownloadProgress", cb);
  },
};

export function decodeBase64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}
