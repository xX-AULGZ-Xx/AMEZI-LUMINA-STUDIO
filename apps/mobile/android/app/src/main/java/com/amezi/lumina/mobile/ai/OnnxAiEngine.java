package com.amezi.lumina.mobile.ai;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;

import java.io.File;
import java.nio.FloatBuffer;
import java.util.Collections;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

/**
 * Single-slot LRU ONNX Runtime Android Engine with NNAPI acceleration + CPU fallback
 * and 30-second idle auto-unload to protect mobile RAM.
 */
public class OnnxAiEngine {
    private static final long IDLE_UNLOAD_MS = 30_000L;

    private final Context context;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private OrtEnvironment env;
    private OrtSession activeSession;
    private String activeModelId;
    private final Runnable idleUnloadTask = this::releaseSessions;

    public OnnxAiEngine(Context context) {
        this.context = context.getApplicationContext();
    }

    public File getModelsDir() {
        File dir = new File(context.getFilesDir(), "models");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    public File getModelFile(AiModelCatalog.ModelSpec spec) {
        return new File(getModelsDir(), spec.filename);
    }

    public synchronized void releaseSessions() {
        handler.removeCallbacks(idleUnloadTask);
        if (activeSession != null) {
            try {
                activeSession.close();
            } catch (Exception ignored) {
            }
            activeSession = null;
            activeModelId = null;
        }
    }

    private synchronized OrtSession getOrLoadSession(AiModelCatalog.ModelSpec spec) throws Exception {
        File modelFile = getModelFile(spec);
        if (!modelFile.exists() || modelFile.length() < 1024) {
            throw new IllegalStateException("Model not downloaded: " + spec.name);
        }
        if (activeSession != null && spec.id.equals(activeModelId)) {
            rescheduleIdleUnload();
            return activeSession;
        }
        releaseSessions();
        if (env == null) {
            env = OrtEnvironment.getEnvironment();
        }
        OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
        opts.setIntraOpNumThreads(Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors())));
        try {
            opts.addNnapi();
        } catch (Throwable ignored) {
            // Fallback gracefully to CPU if NNAPI unsupported for this graph
        }
        try {
            activeSession = env.createSession(modelFile.getAbsolutePath(), opts);
        } catch (Throwable nnapiErr) {
            // Retry pure CPU if NNAPI graph partitioning fails
            OrtSession.SessionOptions cpuOpts = new OrtSession.SessionOptions();
            cpuOpts.setIntraOpNumThreads(Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors())));
            activeSession = env.createSession(modelFile.getAbsolutePath(), cpuOpts);
        }
        activeModelId = spec.id;
        rescheduleIdleUnload();
        return activeSession;
    }

    private void rescheduleIdleUnload() {
        handler.removeCallbacks(idleUnloadTask);
        handler.postDelayed(idleUnloadTask, IDLE_UNLOAD_MS);
    }

    /**
     * Runs ONNX segmentation and returns a 256x256 single-channel uint8 alpha mask (65536 bytes).
     */
    public synchronized byte[] runSegmentationMask(AiModelCatalog.ModelSpec spec, String imageBase64, boolean invert) throws Exception {
        String cleanB64 = imageBase64;
        int comma = cleanB64.indexOf(',');
        if (comma >= 0) cleanB64 = cleanB64.substring(comma + 1);
        byte[] imgBytes = Base64.decode(cleanB64, Base64.DEFAULT);
        Bitmap src = BitmapFactory.decodeByteArray(imgBytes, 0, imgBytes.length);
        if (src == null) throw new IllegalArgumentException("Unable to decode input image");

        int sz = spec.inputSize;
        Bitmap resized = Bitmap.createScaledBitmap(src, sz, sz, true);
        if (resized != src) src.recycle();

        int[] pixels = new int[sz * sz];
        resized.getPixels(pixels, 0, sz, 0, 0, sz, sz);
        resized.recycle();

        FloatBuffer inputBuf = FloatBuffer.allocate(3 * sz * sz);
        int plane = sz * sz;
        boolean useImageNet = !"modnet_portrait_matting".equals(spec.id);
        float[] mean = useImageNet ? new float[]{0.485f, 0.456f, 0.406f} : new float[]{0.5f, 0.5f, 0.5f};
        float[] std = useImageNet ? new float[]{0.229f, 0.224f, 0.225f} : new float[]{0.5f, 0.5f, 0.5f};

        for (int i = 0; i < plane; i++) {
            int p = pixels[i];
            float r = ((p >> 16) & 0xFF) / 255.0f;
            float g = ((p >> 8) & 0xFF) / 255.0f;
            float b = (p & 0xFF) / 255.0f;
            inputBuf.put(i, (r - mean[0]) / std[0]);
            inputBuf.put(plane + i, (g - mean[1]) / std[1]);
            inputBuf.put(2 * plane + i, (b - mean[2]) / std[2]);
        }
        inputBuf.rewind();

        OrtSession session = getOrLoadSession(spec);
        String inputName = session.getInputNames().iterator().next();
        long[] shape = new long[]{1, 3, sz, sz};

        try (
            OnnxTensor tensor = OnnxTensor.createTensor(env, inputBuf, shape);
            OrtSession.Result result = session.run(Collections.singletonMap(inputName, tensor))
        ) {
            OnnxTensor outTensor = (OnnxTensor) result.get(0);
            long[] outShape = outTensor.getInfo().getShape();
            FloatBuffer outBuf = outTensor.getFloatBuffer();

            int outH = (int) outShape[outShape.length - 2];
            int outW = (int) outShape[outShape.length - 1];
            int outC = outShape.length == 4 ? (int) outShape[1] : 1;

            float[] maskF = new float[outH * outW];
            if ("bisenet_face_parse".equals(spec.id) && outC > 1) {
                // Argmax across classes; skin/face/eyes/nose/lips = classes 1..13
                int hw = outH * outW;
                for (int i = 0; i < hw; i++) {
                    int bestC = 0;
                    float bestV = -1e9f;
                    for (int c = 0; c < outC; c++) {
                        float v = outBuf.get(c * hw + i);
                        if (v > bestV) {
                            bestV = v;
                            bestC = c;
                        }
                    }
                    maskF[i] = (bestC >= 1 && bestC <= 13) ? 1.0f : 0.0f;
                }
            } else {
                // Single-channel probability/matte
                float minV = Float.MAX_VALUE;
                float maxV = -Float.MAX_VALUE;
                int hw = outH * outW;
                for (int i = 0; i < hw; i++) {
                    float v = outBuf.get(i);
                    maskF[i] = v;
                    if (v < minV) minV = v;
                    if (v > maxV) maxV = v;
                }
                boolean needsNorm = minV < 0.0f || maxV > 1.0f;
                float span = Math.max(1e-5f, maxV - minV);
                for (int i = 0; i < hw; i++) {
                    float v = needsNorm ? (maskF[i] - minV) / span : maskF[i];
                    maskF[i] = Math.max(0.0f, Math.min(1.0f, v));
                }
            }

            // Downsample/resample to 256x256 uint8 alpha bytes
            final int target = 256;
            byte[] outBytes = new byte[target * target];
            for (int y = 0; y < target; y++) {
                int sy = Math.min(outH - 1, (y * outH) / target);
                for (int x = 0; x < target; x++) {
                    int sx = Math.min(outW - 1, (x * outW) / target);
                    float v = maskF[sy * outW + sx];
                    if (invert) v = 1.0f - v;
                    outBytes[y * target + x] = (byte) Math.round(Math.max(0f, Math.min(1f, v)) * 255f);
                }
            }
            return outBytes;
        }
    }
}
