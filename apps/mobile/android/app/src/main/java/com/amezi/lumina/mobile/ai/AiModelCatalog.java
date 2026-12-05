package com.amezi.lumina.mobile.ai;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/**
 * Mobile On-Demand ONNX AI Model Catalog (urls synced with AMEZI Desktop registry.py).
 * Models are downloaded on-demand to context.filesDir/models/ to keep the APK lightweight.
 */
public final class AiModelCatalog {
    public static final class ModelSpec {
        public final String id;
        public final String name;
        public final String task;
        public final String filename;
        public final String url;
        public final int inputSize;
        public final int approxMb;

        public ModelSpec(String id, String name, String task, String filename, String url, int inputSize, int approxMb) {
            this.id = id;
            this.name = name;
            this.task = task;
            this.filename = filename;
            this.url = url;
            this.inputSize = inputSize;
            this.approxMb = approxMb;
        }
    }

    public static final List<ModelSpec> MODELS = Collections.unmodifiableList(Arrays.asList(
        new ModelSpec(
            "modnet_portrait_matting",
            "AI Subject & Background Mask",
            "subject",
            "modnet_photographic_portrait_matting.onnx",
            "https://huggingface.co/Xenova/modnet/resolve/main/onnx/model.onnx",
            512,
            25
        ),
        new ModelSpec(
            "skyseg_u2net",
            "AI Sky Segmentation Mask",
            "sky",
            "skyseg.onnx",
            "https://huggingface.co/JianyuanWang/skyseg/resolve/main/skyseg.onnx",
            320,
            44
        ),
        new ModelSpec(
            "bisenet_face_parse",
            "AI Face & Skin Parsing Mask",
            "face_skin",
            "bisenet_resnet34_face_parsing.onnx",
            "https://github.com/yakhyo/face-parsing/releases/download/weights/resnet34.onnx",
            512,
            51
        )
    ));

    public static ModelSpec findById(String id) {
        if (id == null) return null;
        for (ModelSpec m : MODELS) {
            if (m.id.equals(id)) return m;
        }
        return null;
    }

    private AiModelCatalog() {}
}
