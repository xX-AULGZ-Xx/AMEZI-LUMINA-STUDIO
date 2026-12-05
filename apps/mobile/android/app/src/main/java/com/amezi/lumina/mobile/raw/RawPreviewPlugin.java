package com.amezi.lumina.mobile.raw;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;

@CapacitorPlugin(name = "RawPreview")
public class RawPreviewPlugin extends Plugin {
    @PluginMethod
    public void extractPreview(PluginCall call) {
        String filePath = call.getString("filePath", "");
        if (filePath == null || filePath.isEmpty()) {
            call.reject("filePath is required");
            return;
        }
        File src = new File(filePath);
        if (!src.exists()) {
            call.reject("File not found: " + filePath);
            return;
        }
        String decodeMode = call.getString("decodeMode", "auto");
        int maxPreviewEdge = call.getInt("maxPreviewEdge", RawPreviewExtractor.DEFAULT_MAX_PREVIEW_EDGE);
        int minEmbeddedEdge = call.getInt("minEmbeddedEdge", RawPreviewExtractor.DEFAULT_MIN_EMBEDDED_EDGE);
        boolean autoRotateExif = Boolean.TRUE.equals(call.getBoolean("autoRotateExif", true));

        File cacheDir = new File(getContext().getCacheDir(), "raw_previews");
        RawPreviewExtractor.ExtractOptions opts = new RawPreviewExtractor.ExtractOptions(
            decodeMode,
            maxPreviewEdge,
            minEmbeddedEdge,
            autoRotateExif
        );
        RawPreviewExtractor.RawInfo info = RawPreviewExtractor.extractPreviewAndExif(src, cacheDir, opts);
        JSObject ret = new JSObject();
        ret.put("previewPath", info.previewFile.getAbsolutePath());
        ret.put("isRaw", info.isRaw);
        ret.put("cameraModel", info.cameraModel);
        ret.put("exifSummary", info.exifSummary);
        ret.put("previewSource", info.previewSource);
        call.resolve(ret);
    }

    @PluginMethod
    public void getCacheStats(PluginCall call) {
        File rawDir = new File(getContext().getCacheDir(), "raw_previews");
        File tetherDir = new File(getContext().getCacheDir(), "tether_incoming");
        long[] rawStats = measureDir(rawDir);
        long[] tetherStats = measureDir(tetherDir);

        JSObject ret = new JSObject();
        ret.put("rawCacheBytes", rawStats[0]);
        ret.put("rawCacheFiles", (int) rawStats[1]);
        ret.put("tetherCacheBytes", tetherStats[0]);
        ret.put("tetherCacheFiles", (int) tetherStats[1]);
        ret.put("totalBytes", rawStats[0] + tetherStats[0]);
        call.resolve(ret);
    }

    @PluginMethod
    public void clearCache(PluginCall call) {
        File rawDir = new File(getContext().getCacheDir(), "raw_previews");
        File tetherDir = new File(getContext().getCacheDir(), "tether_incoming");
        long[] c1 = deleteDirContents(rawDir);
        long[] c2 = deleteDirContents(tetherDir);

        JSObject ret = new JSObject();
        ret.put("clearedBytes", c1[0] + c2[0]);
        ret.put("clearedFiles", (int) (c1[1] + c2[1]));
        call.resolve(ret);
    }

    private static long[] measureDir(File dir) {
        long bytes = 0;
        long files = 0;
        if (dir != null && dir.exists() && dir.isDirectory()) {
            File[] children = dir.listFiles();
            if (children != null) {
                for (File f : children) {
                    if (f.isFile()) {
                        bytes += f.length();
                        files++;
                    }
                }
            }
        }
        return new long[]{bytes, files};
    }

    private static long[] deleteDirContents(File dir) {
        long bytes = 0;
        long files = 0;
        if (dir != null && dir.exists() && dir.isDirectory()) {
            File[] children = dir.listFiles();
            if (children != null) {
                for (File f : children) {
                    if (f.isFile()) {
                        long len = f.length();
                        if (f.delete()) {
                            bytes += len;
                            files++;
                        }
                    }
                }
            }
        }
        return new long[]{bytes, files};
    }
}
