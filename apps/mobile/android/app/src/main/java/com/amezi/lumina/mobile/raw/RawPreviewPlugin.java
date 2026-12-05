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
        File cacheDir = new File(getContext().getCacheDir(), "raw_previews");
        RawPreviewExtractor.RawInfo info = RawPreviewExtractor.extractPreviewAndExif(src, cacheDir);
        JSObject ret = new JSObject();
        ret.put("previewPath", info.previewFile.getAbsolutePath());
        ret.put("isRaw", info.isRaw);
        ret.put("cameraModel", info.cameraModel);
        ret.put("exifSummary", info.exifSummary);
        call.resolve(ret);
    }
}
