package com.amezi.lumina.mobile.raw;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;

import androidx.exifinterface.media.ExifInterface;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.Locale;

/**
 * Fast Pure-Java Embedded JPEG Preview & EXIF Extractor for Camera RAW files
 * (.ARW, .CR3, .CR2, .NEF, .DNG, .RAF, .ORF, .RW2).
 * Scans SOI (FF D8 FF) .. EOI (FF D9) blocks and extracts the largest valid embedded JPEG preview.
 */
public final class RawPreviewExtractor {
    public static final class RawInfo {
        public final File previewFile;
        public final boolean isRaw;
        public final String cameraModel;
        public final String exifSummary;

        public RawInfo(File previewFile, boolean isRaw, String cameraModel, String exifSummary) {
            this.previewFile = previewFile;
            this.isRaw = isRaw;
            this.cameraModel = cameraModel;
            this.exifSummary = exifSummary;
        }
    }

    public static boolean isRawFileName(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase(Locale.US);
        return lower.endsWith(".arw") || lower.endsWith(".cr3") || lower.endsWith(".cr2")
            || lower.endsWith(".nef") || lower.endsWith(".dng") || lower.endsWith(".raf")
            || lower.endsWith(".orf") || lower.endsWith(".rw2") || lower.endsWith(".pef");
    }

    /**
     * Scans a RAW byte buffer for embedded JPEG streams (FF D8 FF .. FF D9)
     * and returns the largest valid embedded JPEG byte slice, or null if none found.
     */
    public static byte[] extractLargestEmbeddedJpeg(byte[] data) {
        if (data == null || data.length < 4096) return null;

        int bestStart = -1;
        int bestLen = 0;
        int len = data.length;
        int i = 0;

        while (i < len - 4) {
            if ((data[i] & 0xFF) == 0xFF && (data[i + 1] & 0xFF) == 0xD8 && (data[i + 2] & 0xFF) == 0xFF) {
                int marker = data[i + 3] & 0xFF;
                // Valid JPEG starts with APP0..APP15 (E0..EF) or DQT (DB) or DHT (C4) or SOF (C0..C2)
                boolean validHeader = (marker >= 0xE0 && marker <= 0xEF)
                    || marker == 0xDB || marker == 0xC4 || marker == 0xC0 || marker == 0xC2;
                if (validHeader) {
                    int end = findJpegEnd(data, i + 2);
                    if (end < 0) {
                        end = findJpegEndFallback(data, i);
                    }
                    if (end > i) {
                        int segLen = end - i;
                        if (segLen > bestLen && isDisplayableRgbJpeg(data, i, end)) {
                            bestStart = i;
                            bestLen = segLen;
                        }
                        i += 4;
                        continue;
                    }
                }
            }
            i++;
        }

        if (bestStart >= 0 && bestLen >= 2048) {
            byte[] out = new byte[bestLen];
            System.arraycopy(data, bestStart, out, 0, bestLen);
            return out;
        }
        return null;
    }

    private static int findJpegEnd(byte[] data, int pos) {
        int len = data.length;
        // Walk JPEG segments cleanly when possible, then scan entropy-coded stream for FF D9
        int p = pos;
        while (p < len - 1) {
            if ((data[p] & 0xFF) != 0xFF) {
                p++;
                continue;
            }
            while (p < len && (data[p] & 0xFF) == 0xFF) p++;
            if (p >= len) return -1;
            int marker = data[p] & 0xFF;
            p++;

            if (marker == 0xD9) {
                return p; // Found EOI
            }
            if (marker == 0x00 || (marker >= 0xD0 && marker <= 0xD8) || marker == 0x01) {
                continue;
            }
            if (marker == 0xDA) {
                // Start of Scan: scan entropy data until unescaped FF D9
                while (p < len - 1) {
                    if ((data[p] & 0xFF) == 0xFF) {
                        int next = data[p + 1] & 0xFF;
                        if (next == 0xD9) {
                            return p + 2;
                        }
                        if (next == 0x00 || (next >= 0xD0 && next <= 0xD7)) {
                            p += 2;
                            continue;
                        }
                    }
                    p++;
                }
                return -1;
            }
            // Marker with 2-byte big-endian length
            if (p + 1 >= len) return -1;
            int segLen = ((data[p] & 0xFF) << 8) | (data[p + 1] & 0xFF);
            if (segLen < 2 || p + segLen > len) return -1;
            p += segLen;
        }
        return -1;
    }

    /**
     * Walks JPEG marker segments properly (skipping APP1/EXIF/MakerNote/DQT/DHT payloads by segLen)
     * so random 0xFF 0xC3 bytes inside Canon MakerNotes never cause false rejection.
     * Accepts only standard displayable RGB JPEGs (SOF0 0xC0 / SOF1 0xC1 / SOF2 0xC2)
     * and rejects Canon CR2 / DNG Lossless JPEG RAW sensor strips (SOF3 0xC3).
     */
    private static boolean isDisplayableRgbJpeg(byte[] data, int start, int end) {
        int p = start + 2;
        while (p < end - 1) {
            if ((data[p] & 0xFF) != 0xFF) {
                return false;
            }
            while (p < end && (data[p] & 0xFF) == 0xFF) p++;
            if (p >= end) return false;
            int m = data[p] & 0xFF;
            p++;

            if (m == 0xC3 || m == 0xC7 || m == 0xCB || m == 0xCF) {
                return false; // Lossless JPEG = RAW Bayer sensor data!
            }
            if (m == 0xC0 || m == 0xC1 || m == 0xC2) {
                return true; // Confirmed Baseline / Progressive RGB JPEG!
            }
            if (m == 0xDA || m == 0xD9) {
                return false; // Reached SOS/EOI without seeing SOF0/SOF2
            }
            if (m == 0x00 || m == 0x01 || (m >= 0xD0 && m <= 0xD8)) {
                continue;
            }
            if (p + 1 >= end) return false;
            int segLen = ((data[p] & 0xFF) << 8) | (data[p + 1] & 0xFF);
            if (segLen < 2 || p + segLen > end) return false;
            p += segLen;
        }
        return false;
    }

    private static int findJpegEndFallback(byte[] data, int start) {
        int maxEnd = Math.min(data.length, start + 16 * 1024 * 1024);
        int sosLimit = Math.min(maxEnd - 2, start + 131072);
        int sosPos = -1;
        for (int p = start + 2; p < sosLimit; p++) {
            if ((data[p] & 0xFF) == 0xFF && (data[p + 1] & 0xFF) == 0xDA) {
                sosPos = p + 2;
                break;
            }
        }
        if (sosPos < 0) return -1;
        for (int p = sosPos; p < maxEnd - 1; p++) {
            if ((data[p] & 0xFF) == 0xFF && (data[p + 1] & 0xFF) == 0xD9) {
                return p + 2;
            }
        }
        return -1;
    }

    public static RawInfo extractPreviewAndExif(File srcFile, File previewCacheDir) {
        boolean isRaw = isRawFileName(srcFile.getName());
        File previewFile = srcFile;

        String model = "";
        String summary = "";
        int srcOrientation = ExifInterface.ORIENTATION_NORMAL;
        try {
            ExifInterface exif = new ExifInterface(srcFile.getAbsolutePath());
            srcOrientation = exif.getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL
            );
            String m = exif.getAttribute(ExifInterface.TAG_MODEL);
            String iso = exif.getAttribute(ExifInterface.TAG_PHOTOGRAPHIC_SENSITIVITY);
            String fNum = exif.getAttribute(ExifInterface.TAG_F_NUMBER);
            String exp = exif.getAttribute(ExifInterface.TAG_EXPOSURE_TIME);
            if (m != null) model = m.trim();

            StringBuilder sb = new StringBuilder();
            if (!model.isEmpty()) sb.append(model);
            if (fNum != null && !fNum.isEmpty()) {
                if (sb.length() > 0) sb.append(" · ");
                sb.append("f/").append(fNum);
            }
            if (exp != null && !exp.isEmpty()) {
                try {
                    double sec = Double.parseDouble(exp);
                    if (sb.length() > 0) sb.append(" · ");
                    sb.append(sec < 1.0 && sec > 0 ? "1/" + Math.round(1.0 / sec) + "s" : sec + "s");
                } catch (NumberFormatException ignored) {
                }
            }
            if (iso != null && !iso.isEmpty()) {
                if (sb.length() > 0) sb.append(" · ");
                sb.append("ISO ").append(iso);
            }
            summary = sb.toString();
        } catch (Exception ignored) {
        }

        if (isRaw) {
            try {
                if (!previewCacheDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    previewCacheDir.mkdirs();
                }
                byte[] allBytes = readUpToBytes(srcFile, 64 * 1024 * 1024);
                byte[] jpegBytes = extractLargestEmbeddedJpeg(allBytes);
                if (jpegBytes != null) {
                    String base = srcFile.getName().replaceAll("\\.[^.]+$", "");
                    File outFile = new File(previewCacheDir, base + "_preview.jpg");
                    int effectiveOri = srcOrientation;
                    if (effectiveOri <= ExifInterface.ORIENTATION_NORMAL) {
                        effectiveOri = readJpegOrientation(jpegBytes);
                    }
                    if (!writeUprightPreviewJpeg(jpegBytes, effectiveOri, outFile)) {
                        try (FileOutputStream fos = new FileOutputStream(outFile)) {
                            fos.write(jpegBytes);
                            fos.flush();
                        }
                    }
                    previewFile = outFile;
                }
            } catch (Exception ignored) {
            }
        } else if (srcOrientation > ExifInterface.ORIENTATION_NORMAL) {
            // Standard tethered portrait JPEG: write an upright preview copy so WebView + WebGL2
            // display portrait photos upright 100% consistently while keeping srcFile untouched.
            try {
                if (!previewCacheDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    previewCacheDir.mkdirs();
                }
                byte[] jpegBytes = readUpToBytes(srcFile, 32 * 1024 * 1024);
                String base = srcFile.getName().replaceAll("\\.[^.]+$", "");
                File outFile = new File(previewCacheDir, base + "_upright.jpg");
                if (writeUprightPreviewJpeg(jpegBytes, srcOrientation, outFile)) {
                    previewFile = outFile;
                }
            } catch (Exception ignored) {
            }
        }

        return new RawInfo(previewFile, isRaw, model, summary);
    }

    private static int readJpegOrientation(byte[] jpegBytes) {
        try {
            ExifInterface exif = new ExifInterface(new ByteArrayInputStream(jpegBytes));
            return exif.getAttributeInt(
                ExifInterface.TAG_ORIENTATION,
                ExifInterface.ORIENTATION_NORMAL
            );
        } catch (Exception ignored) {
            return ExifInterface.ORIENTATION_NORMAL;
        }
    }

    private static boolean writeUprightPreviewJpeg(byte[] jpegBytes, int orientation, File outFile) {
        if (orientation <= ExifInterface.ORIENTATION_NORMAL) {
            return false;
        }
        Bitmap src = null;
        Bitmap rotated = null;
        try {
            // Check bounds first to avoid OOM on 45MP+ previews
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(jpegBytes, 0, jpegBytes.length, bounds);
            int maxDim = Math.max(bounds.outWidth, bounds.outHeight);
            int sample = 1;
            while (maxDim / sample > 3200) {
                sample *= 2;
            }

            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            src = BitmapFactory.decodeByteArray(jpegBytes, 0, jpegBytes.length, opts);
            if (src == null) return false;

            Matrix matrix = new Matrix();
            switch (orientation) {
                case ExifInterface.ORIENTATION_FLIP_HORIZONTAL:
                    matrix.setScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_ROTATE_180:
                    matrix.setRotate(180f);
                    break;
                case ExifInterface.ORIENTATION_FLIP_VERTICAL:
                    matrix.setRotate(180f);
                    matrix.postScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_TRANSPOSE:
                    matrix.setRotate(90f);
                    matrix.postScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_ROTATE_90:
                    matrix.setRotate(90f);
                    break;
                case ExifInterface.ORIENTATION_TRANSVERSE:
                    matrix.setRotate(-90f);
                    matrix.postScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_ROTATE_270:
                    matrix.setRotate(270f);
                    break;
                default:
                    return false;
            }

            rotated = Bitmap.createBitmap(src, 0, 0, src.getWidth(), src.getHeight(), matrix, true);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                rotated.compress(Bitmap.CompressFormat.JPEG, 94, fos);
                fos.flush();
            }
            return outFile.exists() && outFile.length() > 0;
        } catch (Throwable ignored) {
            return false;
        } finally {
            if (rotated != null && rotated != src) rotated.recycle();
            if (src != null) src.recycle();
        }
    }

    private static byte[] readUpToBytes(File file, int maxBytes) throws IOException {
        int size = (int) Math.min(file.length(), maxBytes);
        ByteArrayOutputStream bos = new ByteArrayOutputStream(size);
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] buf = new byte[65536];
            int remaining = size;
            while (remaining > 0) {
                int n = fis.read(buf, 0, Math.min(buf.length, remaining));
                if (n < 0) break;
                bos.write(buf, 0, n);
                remaining -= n;
            }
        }
        return bos.toByteArray();
    }

    private RawPreviewExtractor() {}
}
