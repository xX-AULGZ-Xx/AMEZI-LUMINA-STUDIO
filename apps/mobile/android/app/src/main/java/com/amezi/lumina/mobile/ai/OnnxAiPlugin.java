package com.amezi.lumina.mobile.ai;

import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "OnnxAi")
public class OnnxAiPlugin extends Plugin {
    private OnnxAiEngine engine;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private OnnxAiEngine getEngine() {
        if (engine == null) {
            engine = new OnnxAiEngine(getContext());
        }
        return engine;
    }

    @PluginMethod
    public void listModels(PluginCall call) {
        JSArray arr = new JSArray();
        OnnxAiEngine eng = getEngine();
        for (AiModelCatalog.ModelSpec m : AiModelCatalog.MODELS) {
            File f = eng.getModelFile(m);
            JSObject obj = new JSObject();
            obj.put("id", m.id);
            obj.put("name", m.name);
            obj.put("task", m.task);
            obj.put("approxMb", m.approxMb);
            obj.put("installed", f.exists() && f.length() > 1024);
            obj.put("sizeBytes", f.exists() ? f.length() : 0L);
            arr.put(obj);
        }
        JSObject ret = new JSObject();
        ret.put("models", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void downloadModel(PluginCall call) {
        String modelId = call.getString("modelId", "");
        AiModelCatalog.ModelSpec spec = AiModelCatalog.findById(modelId);
        if (spec == null) {
            call.reject("Unknown model ID: " + modelId);
            return;
        }

        executor.submit(() -> {
            File dest = getEngine().getModelFile(spec);
            File tmp = new File(dest.getParentFile(), spec.filename + ".amezi_dl");
            HttpURLConnection conn = null;
            try {
                URL url = new URL(spec.url);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(60000);
                int status = conn.getResponseCode();
                if (status != 200) {
                    call.reject("Download HTTP error: " + status);
                    return;
                }
                long total = conn.getContentLengthLong();
                long downloaded = 0;
                int lastPct = -1;

                try (
                    InputStream is = new BufferedInputStream(conn.getInputStream(), 65536);
                    FileOutputStream fos = new FileOutputStream(tmp)
                ) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                        downloaded += n;
                        int pct = total > 0 ? (int) Math.min(100, (downloaded * 100L) / total) : 0;
                        if (pct != lastPct && (pct % 5 == 0 || pct == 100)) {
                            lastPct = pct;
                            JSObject ev = new JSObject();
                            ev.put("modelId", spec.id);
                            ev.put("progress", pct);
                            ev.put("downloadedBytes", downloaded);
                            ev.put("totalBytes", total);
                            notifyListeners("aiDownloadProgress", ev, true);
                        }
                    }
                    fos.flush();
                }

                if (dest.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    dest.delete();
                }
                if (!tmp.renameTo(dest)) {
                    throw new IllegalStateException("Failed to finalize model file");
                }

                JSObject ret = new JSObject();
                ret.put("modelId", spec.id);
                ret.put("installed", true);
                ret.put("sizeBytes", dest.length());
                call.resolve(ret);
            } catch (Exception ex) {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
                call.reject("Model download failed: " + ex.getMessage(), ex);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @PluginMethod
    public void deleteModel(PluginCall call) {
        String modelId = call.getString("modelId", "");
        AiModelCatalog.ModelSpec spec = AiModelCatalog.findById(modelId);
        if (spec == null) {
            call.reject("Unknown model ID: " + modelId);
            return;
        }
        getEngine().releaseSessions();
        File f = getEngine().getModelFile(spec);
        boolean deleted = !f.exists() || f.delete();
        JSObject ret = new JSObject();
        ret.put("modelId", spec.id);
        ret.put("deleted", deleted);
        call.resolve(ret);
    }

    @PluginMethod
    public void generateMask(PluginCall call) {
        String modelId = call.getString("modelId", "");
        String imageBase64 = call.getString("imageBase64", "");
        boolean invert = Boolean.TRUE.equals(call.getBoolean("invert", false));
        AiModelCatalog.ModelSpec spec = AiModelCatalog.findById(modelId);
        if (spec == null) {
            call.reject("Unknown model ID: " + modelId);
            return;
        }
        if (imageBase64 == null || imageBase64.isEmpty()) {
            call.reject("imageBase64 is required");
            return;
        }

        executor.submit(() -> {
            try {
                byte[] maskBytes = getEngine().runSegmentationMask(spec, imageBase64, invert);
                JSObject ret = new JSObject();
                ret.put("width", 256);
                ret.put("height", 256);
                ret.put("maskBase64", Base64.encodeToString(maskBytes, Base64.NO_WRAP));
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("ONNX inference failed: " + ex.getMessage(), ex);
            }
        });
    }

    @PluginMethod
    public void releaseSessions(PluginCall call) {
        getEngine().releaseSessions();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        if (engine != null) engine.releaseSessions();
        executor.shutdownNow();
        super.handleOnDestroy();
    }
}
