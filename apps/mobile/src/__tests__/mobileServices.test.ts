import { describe, expect, it, vi, afterEach } from "vitest";
import { defaultRecipe } from "@studio-types/studio";
import { applyPresetToRecipe, BUILTIN_MOBILE_PRESETS } from "../presets/builtinPresets";
import {
  buildImmichHeaders,
  normalizeServerUrl,
  uploadBlobToImmich,
} from "../services/immichService";
import { buildPcHeaders, testPcServerConnection } from "../services/pcHybridClient";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AMEZI Lumina Mobile — Core Services", () => {
  it("normalizes server URLs and builds Immich API headers", () => {
    expect(normalizeServerUrl("192.168.1.50:2283/")).toBe("http://192.168.1.50:2283");
    expect(normalizeServerUrl("https://photos.example.com///")).toBe("https://photos.example.com");
    expect(buildImmichHeaders(" secret-key ")).toEqual({
      "x-api-key": "secret-key",
      Accept: "application/json",
    });
  });

  it("uploads blob to Immich /api/assets and links it to target album", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ id: "asset-123", duplicate: false }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([{ id: "asset-123", success: true }]),
      });
    vi.stubGlobal("fetch", fetchMock);

    const blob = new Blob(["jpeg-bytes"], { type: "image/jpeg" });
    const res = await uploadBlobToImmich({
      serverUrl: "http://192.168.1.10:2283",
      apiKey: "my-key",
      blob,
      fileName: "DSC0001.jpg",
      albumId: "album-99",
    });

    expect(res).toEqual({ assetId: "asset-123", duplicate: false, addedToAlbum: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe("http://192.168.1.10:2283/api/assets");
    expect(fetchMock.mock.calls[1][0]).toBe("http://192.168.1.10:2283/api/albums/album-99/assets");
  });

  it("applies built-in presets while preserving crop and full EditRecipe schema", () => {
    const base = defaultRecipe();
    base.crop.rotate90 = 90;
    const airy = BUILTIN_MOBILE_PRESETS.find((p) => p.id === "wedding_airy_ivory")!;
    const out = applyPresetToRecipe(base, airy);
    expect(out.basic.shadows).toBe(42);
    expect(out.crop.rotate90).toBe(90);
    expect(out.version).toBe("1.0");
  });

  it("handles PC Hybrid headers and offline fallback gracefully", async () => {
    expect(buildPcHeaders("4321")).toEqual({
      Accept: "application/json",
      "X-Studio-Pin": "4321",
    });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("Network offline")));
    const res = await testPcServerConnection("http://100.64.0.1:8765", "4321");
    expect(res.ok).toBe(false);
    expect(res.message).toContain("Network offline");
  });

  it("deduplicates native tether events and applies auto-preset cleanly", async () => {
    const { useMobileStore } = await import("../stores/mobileStore");
    useMobileStore.setState({
      photos: [],
      activePhotoId: null,
      tether: {
        ...useMobileStore.getState().tether,
        autoPresetId: "wedding_airy_ivory",
        autoUploadImmich: false,
      },
    });

    const ev = {
      fileName: "DSC_9001.JPG",
      filePath: "/data/user/0/com.amezi.lumina.mobile/cache/tether_incoming/DSC_9001.JPG",
      sizeBytes: 123456,
      channel: "wifi_ftp" as const,
      capturedAt: "2026-12-05T02:00:00.000Z",
    };

    await useMobileStore.getState().addPhotoFromNativeTether(ev);
    await useMobileStore.getState().addPhotoFromNativeTether(ev); // duplicate path ignored

    const photos = useMobileStore.getState().photos;
    expect(photos).toHaveLength(1);
    expect(photos[0].fileName).toBe("DSC_9001.JPG");
    expect(photos[0].source).toBe("wifi_ftp");
    expect(photos[0].recipe.basic.shadows).toBe(42);
  });

  it("computes Auto Tone & Bradford Auto WB from dark/warm RGBA pixels", async () => {
    const { computeAutoToneFromRgba } = await import("../services/autoToneService");
    // 100 dark warm pixels (R=90, G=60, B=40)
    const rgba = new Uint8ClampedArray(100 * 4);
    for (let i = 0; i < 100; i++) {
      rgba[i * 4] = 90;
      rgba[i * 4 + 1] = 60;
      rgba[i * 4 + 2] = 40;
      rgba[i * 4 + 3] = 255;
    }
    const tone = computeAutoToneFromRgba(rgba);
    expect(tone.exposure).toBeGreaterThan(0.3);
    expect(tone.temperature).toBeLessThan(0); // cools down warm cast
  });

  it("sends multipart payload to PC /api/mobile/offload-ai with PIN header", async () => {
    const { offloadHeavyAiToPc } = await import("../services/pcHybridClient");
    const outBlob = new Blob(["ai-jpg"], { type: "image/jpeg" });
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      blob: async () => outBlob,
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await offloadHeavyAiToPc({
      serverUrl: "http://192.168.1.50:8765",
      pin: "9999",
      blob: new Blob(["raw-jpg"], { type: "image/jpeg" }),
      fileName: "shot.jpg",
      mode: "ai_denoise",
    });
    expect(res).toBe(outBlob);
    expect(fetchMock.mock.calls[0][0]).toBe("http://192.168.1.50:8765/api/mobile/offload-ai");
    expect(fetchMock.mock.calls[0][1].headers["X-Studio-Pin"]).toBe("9999");
  });

  it("uses extracted previewPath and EXIF metadata for tethered RAW files", async () => {
    const { useMobileStore } = await import("../stores/mobileStore");
    useMobileStore.setState({ photos: [], activePhotoId: null });

    await useMobileStore.getState().addPhotoFromNativeTether({
      fileName: "DSC_5555.ARW",
      filePath: "/cache/tether_incoming/DSC_5555.ARW",
      previewPath: "/cache/raw_previews/DSC_5555_preview.jpg",
      isRaw: true,
      cameraModel: "ILCE-7M4",
      exifSummary: "ILCE-7M4 · f/1.8 · 1/500s · ISO 400",
      sizeBytes: 34_000_000,
      channel: "usb_otg",
      capturedAt: "2026-12-05T02:30:00.000Z",
    });

    const photo = useMobileStore.getState().photos[0];
    expect(photo.isRaw).toBe(true);
    expect(photo.previewUrl).toBe("/cache/raw_previews/DSC_5555_preview.jpg");
    expect(photo.exifSummary).toContain("ILCE-7M4");
  });

  it("parses Adobe Lightroom .xmp presets (Basic + 8-Band HSL)", async () => {
    const { parseXmpPreset } = await import("../services/xmpParser");
    const sampleXmp = `
      <rdf:Description
        crs:Exposure2012="+0.45"
        crs:Highlights2012="-40"
        crs:Shadows2012="+35"
        crs:LuminanceAdjustmentOrange="+18"
        crs:SaturationAdjustmentGreen="-25"
      />
    `;
    const preset = parseXmpPreset(sampleXmp, "Wedding_Soft_Glow.xmp");
    expect(preset.name).toBe("Wedding Soft Glow");
    expect(preset.recipePatch.basic?.exposure).toBe(0.45);
    expect(preset.recipePatch.basic?.highlights).toBe(-40);
    expect(preset.recipePatch.basic?.shadows).toBe(35);
    expect(preset.recipePatch.hsl?.luminance.orange).toBe(18);
    expect(preset.recipePatch.hsl?.saturation.green).toBe(-25);
  });

  it("extracts largest baseline RGB JPEG from raw bytes and skips Canon CR2 Lossless C3 strip", async () => {
    const { extractLargestEmbeddedJpegFromBuffer } = await import("../services/rawPreviewJs");
    const mkJpeg = (payloadLen: number, sof: number) => {
      const hdr = new Uint8Array([
        0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46,
        0xff, sof, 0x00, 0x04, 0x08, 0x01,
        0xff, 0xda, 0x00, 0x04, 0x01, 0x02,
      ]);
      const body = new Uint8Array(payloadLen).fill(0x33);
      const eoi = new Uint8Array([0xff, 0xd9]);
      const out = new Uint8Array(hdr.length + body.length + eoi.length);
      out.set(hdr, 0);
      out.set(body, hdr.length);
      out.set(eoi, hdr.length + body.length);
      return out;
    };
    const small = mkJpeg(2400, 0xc0);
    const large = mkJpeg(16000, 0xc0);
    const losslessRaw = mkJpeg(80000, 0xc3);
    const raw = new Uint8Array(256 + small.length + 256 + large.length + 256 + losslessRaw.length + 256);
    raw.set(small, 256);
    raw.set(large, 256 + small.length + 256);
    raw.set(losslessRaw, 256 + small.length + 256 + large.length + 256);

    const extracted = extractLargestEmbeddedJpegFromBuffer(raw);
    expect(extracted).not.toBeNull();
    expect(extracted!.length).toBe(large.length);
  });

  it("copies recipe and batch-pastes while preserving each photo's crop, and retries Immich upload", async () => {
    const { useMobileStore } = await import("../stores/mobileStore");
    const r1 = defaultRecipe();
    r1.basic.exposure = 0.75;
    r1.crop.rotate90 = 90;
    const r2 = defaultRecipe();
    r2.crop.rotate90 = 180;

    useMobileStore.setState({
      photos: [
        {
          id: "p1",
          fileName: "A.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 100,
          width: 100,
          height: 100,
          capturedAt: "2026-12-05T00:00:00Z",
          source: "gallery",
          previewUrl: "http://local/a.jpg",
          rating: 0,
          pickFlag: "pick",
          recipe: r1,
          immichStatus: "idle",
        },
        {
          id: "p2",
          fileName: "B.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 100,
          width: 100,
          height: 100,
          capturedAt: "2026-12-05T00:00:00Z",
          source: "gallery",
          previewUrl: "http://local/b.jpg",
          rating: 0,
          pickFlag: "none",
          recipe: r2,
          immichStatus: "idle",
        },
      ],
      activePhotoId: "p1",
      immich: {
        ...useMobileStore.getState().immich,
        serverUrl: "http://192.168.1.50:2283",
        apiKey: "test-key",
        uploadEdited: false,
      },
    });

    useMobileStore.getState().copyActiveRecipe();
    useMobileStore.getState().pasteRecipeToPhotos(["p2"]);
    const p2 = useMobileStore.getState().photos.find((p) => p.id === "p2")!;
    expect(p2.recipe.basic.exposure).toBe(0.75);
    expect(p2.recipe.crop.rotate90).toBe(180); // crop preserved!

    // Retry test: fail first Immich POST, succeed on second attempt
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, blob: async () => new Blob(["jpg"], { type: "image/jpeg" }) })
      .mockRejectedValueOnce(new Error("Temporary WiFi drop"))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: "asset-retry-ok", duplicate: false }) });
    vi.stubGlobal("fetch", fetchMock);

    const ok = await useMobileStore.getState().uploadPhotoToImmich("p1", [1, 1]);
    expect(ok).toBe(true);
    expect(useMobileStore.getState().photos.find((p) => p.id === "p1")?.immichStatus).toBe("uploaded");
  });

  it("checks GitHub mobile-v* releases for APK updates and handles offline gracefully", async () => {
    const { checkForMobileUpdate, compareSemver } = await import("../services/mobileUpdater");
    expect(compareSemver("mobile-v1.2.0", "1.1.5")).toBe(1);
    expect(compareSemver("mobile-v1.1.5", "1.1.5")).toBe(0);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => [
          { tag_name: "v2.5.8", html_url: "https://github.com/desktop", assets: [] },
          {
            tag_name: "mobile-v1.2.0",
            html_url: "https://github.com/mobile-v1.2.0",
            body: "New features",
            assets: [{ name: "AMEZI_Lumina_Mobile_v1.2.0_arm64.apk", browser_download_url: "https://github.com/dl.apk" }],
          },
        ],
      })
    );
    const info = await checkForMobileUpdate("1.1.5");
    expect(info.updateAvailable).toBe(true);
    expect(info.latestVersion).toBe("1.2.0");
    expect(info.apkUrl).toBe("https://github.com/dl.apk");

    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("No internet")));
    const off = await checkForMobileUpdate("1.1.5");
    expect(off.updateAvailable).toBe(false);
    expect(off.offline).toBe(true);
  });

  it("round-trips serializeRecipeToXmp -> parseXmpPreset preserving Basic and HSL", async () => {
    const { parseXmpPreset, serializeRecipeToXmp } = await import("../services/xmpParser");
    const rec = defaultRecipe();
    rec.basic.exposure = 0.65;
    rec.basic.highlights = -35;
    rec.basic.shadows = 40;
    rec.hsl.luminance.orange = 22;
    rec.hsl.saturation.blue = -18;

    const xml = serializeRecipeToXmp("Studio Warmth", rec);
    const parsed = parseXmpPreset(xml, "Studio Warmth.xmp");
    expect(parsed.name).toBe("Studio Warmth");
    expect(parsed.recipePatch.basic?.exposure).toBe(0.65);
    expect(parsed.recipePatch.basic?.highlights).toBe(-35);
    expect(parsed.recipePatch.basic?.shadows).toBe(40);
    expect(parsed.recipePatch.hsl?.luminance.orange).toBe(22);
    expect(parsed.recipePatch.hsl?.saturation.blue).toBe(-18);
  });

  it("computes 9-point watermark anchor coordinates accurately", async () => {
    const { computeWatermarkRect } = await import("../services/watermarkService");
    const tl = computeWatermarkRect(2000, 1000, 200, 50, "top-left", 5);
    expect(tl).toEqual({ x: 50, y: 50, w: 200, h: 50 });

    const center = computeWatermarkRect(2000, 1000, 200, 50, "center", 5);
    expect(center).toEqual({ x: 900, y: 475, w: 200, h: 50 });

    const br = computeWatermarkRect(2000, 1000, 200, 50, "bottom-right", 5);
    expect(br).toEqual({ x: 1750, y: 900, w: 200, h: 50 });
  });

  it("saves current photo recipe as a reusable user preset and deletes it cleanly", async () => {
    const { useMobileStore } = await import("../stores/mobileStore");
    const rec = defaultRecipe();
    rec.basic.contrast = 24;
    rec.crop.rotate90 = 90;

    useMobileStore.setState({
      photos: [
        {
          id: "preset_src",
          fileName: "A.jpg",
          mimeType: "image/jpeg",
          sizeBytes: 100,
          width: 100,
          height: 100,
          capturedAt: "2026-12-05T00:00:00Z",
          source: "gallery",
          previewUrl: "blob:test",
          rating: 0,
          pickFlag: "none",
          recipe: rec,
          immichStatus: "idle",
        },
      ],
      activePhotoId: "preset_src",
    });

    const saved = useMobileStore.getState().saveCurrentAsPreset("My Event Look", "Wedding");
    expect(saved).not.toBeNull();
    expect(saved!.recipePatch.basic?.contrast).toBe(24);
    expect((saved!.recipePatch as Record<string, unknown>).crop).toBeUndefined();

    useMobileStore.getState().deleteUserPreset(saved!.id);
    expect(useMobileStore.getState().presets.some((p) => p.id === saved!.id)).toBe(false);
  });

  it("reads EXIF Orientation (Tag 0x0112) from Big-Endian Nikon NEF, Little-Endian Canon CR2, and JPEG APP1", async () => {
    const { readJpegExifOrientation, readTiffOrientation } = await import("../services/imageOrientation");

    // Big-Endian TIFF (MM 00 2A) like Nikon .NEF with IFD0 Orientation = 6 (90 CW Portrait)
    const nefBE = new Uint8Array([
      0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // MM, 42, IFD0 offset = 8
      0x00, 0x01, // 1 entry
      0x01, 0x12, // Tag 0x0112 (Orientation)
      0x00, 0x03, // SHORT
      0x00, 0x00, 0x00, 0x01, // count = 1
      0x00, 0x06, 0x00, 0x00, // value = 6 (Big-Endian)
    ]);
    expect(readTiffOrientation(nefBE)).toBe(6);

    // Little-Endian TIFF (II 2A 00) like Canon .CR2 with IFD0 Orientation = 8 (270 CW Portrait)
    const cr2LE = new Uint8Array([
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, // II, 42, IFD0 offset = 8
      0x01, 0x00, // 1 entry
      0x12, 0x01, // Tag 0x0112
      0x03, 0x00, // SHORT
      0x01, 0x00, 0x00, 0x00, // count = 1
      0x08, 0x00, 0x00, 0x00, // value = 8 (Little-Endian)
    ]);
    expect(readTiffOrientation(cr2LE)).toBe(8);

    // JPEG APP1 Exif wrapper around Big-Endian TIFF
    const segLen = 2 + 6 + nefBE.length;
    const jpg = new Uint8Array(2 + 2 + segLen);
    jpg.set([0xff, 0xd8, 0xff, 0xe1, (segLen >> 8) & 0xff, segLen & 0xff], 0);
    jpg.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 6); // "Exif\0\0"
    jpg.set(nefBE, 12);
    expect(readJpegExifOrientation(jpg)).toBe(6);
  });

  it("swaps export dimensions when rotated 90 or 270 degrees for portrait/landscape fidelity", async () => {
    const { computeExportDimensions } = await import("../services/exportService");
    expect(computeExportDimensions(6000, 4000, 2048, 0)).toEqual({ w: 2048, h: 1365 });
    expect(computeExportDimensions(6000, 4000, 2048, 90)).toEqual({ w: 1365, h: 2048 });
    expect(computeExportDimensions(6000, 4000, 2048, 270)).toEqual({ w: 1365, h: 2048 });
    expect(computeExportDimensions(4000, 6000, 2048, 0)).toEqual({ w: 1365, h: 2048 });
  });

  it("extracts structured RAF preview offset and updates RawEngine & Display settings in store", async () => {
    const { extractStructuredEmbeddedJpegFromBuffer } = await import("../services/rawPreviewJs");
    const { useMobileStore } = await import("../stores/mobileStore");

    // Build minimal displayable baseline JPEG >= 2048 bytes
    const jpg = new Uint8Array(2100);
    jpg.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46, 0xff, 0xc0, 0x00, 0x04, 0x08, 0x01, 0xff, 0xda], 0);
    jpg[jpg.length - 2] = 0xff;
    jpg[jpg.length - 1] = 0xd9;

    // Synthetic Fujifilm .RAF
    const off = 0x80;
    const raf = new Uint8Array(off + jpg.length);
    const magic = "FUJIFILMCCD-RAW ";
    for (let i = 0; i < magic.length; i++) raf[i] = magic.charCodeAt(i);
    raf[0x54] = (off >>> 24) & 0xff;
    raf[0x55] = (off >>> 16) & 0xff;
    raf[0x56] = (off >>> 8) & 0xff;
    raf[0x57] = off & 0xff;
    raf[0x58] = (jpg.length >>> 24) & 0xff;
    raf[0x59] = (jpg.length >>> 16) & 0xff;
    raf[0x5a] = (jpg.length >>> 8) & 0xff;
    raf[0x5b] = jpg.length & 0xff;
    raf.set(jpg, off);

    const extracted = extractStructuredEmbeddedJpegFromBuffer(raf);
    expect(extracted).not.toBeNull();
    expect(extracted!.length).toBe(jpg.length);

    useMobileStore.getState().updateRawEngine({ decodeMode: "image_decoder", previewMaxEdge: 4096 });
    useMobileStore.getState().updateDisplay({ libraryColumns: 4, libraryFit: "cover" });
    expect(useMobileStore.getState().rawEngine.decodeMode).toBe("image_decoder");
    expect(useMobileStore.getState().rawEngine.previewMaxEdge).toBe(4096);
    expect(useMobileStore.getState().display.libraryColumns).toBe(4);
    expect(useMobileStore.getState().display.libraryFit).toBe("cover");
  });

  it("uploads photo + EditRecipe + Pick/Rating from Mobile to PC Studio", async () => {
    const { uploadPhotoToPc } = await import("../services/pcHybridClient");
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      json: async () => ({ ok: true, duplicate: false, fileName: "DSC_5001.NEF", itemId: "vc_99" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await uploadPhotoToPc({
      serverUrl: "http://192.168.1.50:8765",
      pin: "4321",
      blob: new Blob(["rawbytes"], { type: "application/octet-stream" }),
      fileName: "DSC_5001.NEF",
      recipeJson: JSON.stringify({ basic: { exposure: 0.5 } }),
      pickFlag: "pick",
      rating: 4,
    });
    expect(res.ok).toBe(true);
    expect(res.itemId).toBe("vc_99");
    expect(fetchMock).toHaveBeenCalledWith(
      "http://192.168.1.50:8765/api/mobile/upload-photo",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("parses PC Pairing QR JSON, plain URLs, and rejects invalid QR payloads", async () => {
    const { parseQrPairingPayload } = await import("../services/qrPairing");

    const jsonRes = parseQrPairingPayload(
      JSON.stringify({ type: "amezi_pc_pair", url: "http://172.16.1.176:8765/", pinRequired: true })
    );
    expect(jsonRes.ok).toBe(true);
    expect(jsonRes.url).toBe("http://172.16.1.176:8765");
    expect(jsonRes.pinRequired).toBe(true);

    const urlRes = parseQrPairingPayload("http://100.75.26.30:8765");
    expect(urlRes.ok).toBe(true);
    expect(urlRes.url).toBe("http://100.75.26.30:8765");

    const bad = parseQrPairingPayload("hello-not-a-url");
    expect(bad.ok).toBe(false);
  });

  it("builds monotone Tone Curve LUT, rasterizes Linear/Radial masks, solves WB, and blends Preset Amount + Selective Paste", async () => {
    const { buildCurveLut256, rasterizeManualMask, solveWbFromNeutralRgb } = await import(
      "../services/mobileDevelopRenderer"
    );
    const { applyPresetToRecipe, applySelectivePaste, BUILTIN_MOBILE_PRESETS } = await import(
      "../presets/builtinPresets"
    );
    const { defaultMaskAdjustments, defaultRecipe } = await import("@studio-types/studio");

    // 1. Tone Curve 256-entry RGBA8 LUT monotonicity
    const lut = buildCurveLut256({
      rgb: [[0, 0], [0.25, 0.2], [0.75, 0.82], [1, 1]],
      r: [[0, 0], [1, 1]],
      g: [[0, 0], [1, 1]],
      b: [[0, 0], [1, 1]],
    });
    expect(lut.length).toBe(256 * 4);
    expect(lut[0 * 4 + 3]).toBe(0);
    expect(lut[255 * 4 + 3]).toBe(255);
    expect(lut[64 * 4 + 3]).toBeLessThan(64);
    expect(lut[192 * 4 + 3]).toBeGreaterThan(192);

    // 2. Manual Linear & Radial Mask rasterizer
    const linPack = rasterizeManualMask(
      {
        id: "m1",
        name: "Linear",
        type: "linear",
        enabled: true,
        invert: false,
        opacity: 1,
        feather: 50,
        radial: { cx: 0.5, cy: 0.5, rx: 0.3, ry: 0.3, angleDeg: 0 },
        linear: { x0: 0.5, y0: 0.1, x1: 0.5, y1: 0.9 },
        strokes: [],
        adjustments: defaultMaskAdjustments(),
      },
      32
    );
    expect(linPack[0]).toBeGreaterThan(220); // top of gradient = strong
    expect(linPack[(31 * 32 + 16) * 4]).toBeLessThan(30); // bottom = 0

    const radPack = rasterizeManualMask(
      {
        id: "m2",
        name: "Radial",
        type: "radial",
        enabled: true,
        invert: false,
        opacity: 1,
        feather: 50,
        radial: { cx: 0.5, cy: 0.5, rx: 0.3, ry: 0.3, angleDeg: 0 },
        linear: { x0: 0.5, y0: 0.1, x1: 0.5, y1: 0.9 },
        strokes: [],
        adjustments: defaultMaskAdjustments(),
      },
      32
    );
    expect(radPack[(16 * 32 + 16) * 4]).toBe(255); // center = full
    expect(radPack[0]).toBe(0); // corner = outside

    // 3. WB neutral patch solver
    const coolPatch = solveWbFromNeutralRgb(160, 180, 220); // bluish cast -> warm positive temp
    expect(coolPatch.temperature).toBeGreaterThan(10);

    // 4. Preset Amount blending
    const chrome = BUILTIN_MOBILE_PRESETS.find((p) => p.id === "fuji_classic_chrome")!;
    const half = applyPresetToRecipe(defaultRecipe(), chrome, 0.5);
    const full = applyPresetToRecipe(defaultRecipe(), chrome, 1.0);
    expect(half.basic.contrast).toBe(Math.round(full.basic.contrast * 0.5));

    // 5. Selective Copy/Paste mask
    const src = defaultRecipe();
    src.basic.exposure = 1.25;
    src.basic.temperature = 25;
    src.crop.rotate90 = 90;
    const dst = defaultRecipe();
    dst.basic.exposure = -0.5;
    dst.crop.rotate90 = 180;
    const pasted = applySelectivePaste(dst, src, {
      light: false,
      color: true,
      curve: false,
      hsl: false,
      grading: false,
      detail: false,
      fx: false,
      crop: false,
    });
    expect(pasted.basic.temperature).toBe(25);
    expect(pasted.basic.exposure).toBe(-0.5); // untouched
    expect(pasted.crop.rotate90).toBe(180); // untouched
  });
});
