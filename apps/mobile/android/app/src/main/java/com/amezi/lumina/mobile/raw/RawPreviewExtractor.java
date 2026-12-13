package com.amezi.lumina.mobile.raw;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.ImageDecoder;
import android.graphics.Matrix;
import android.os.Build;

import androidx.exifinterface.media.ExifInterface;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Pro Structured RAW Preview & EXIF Extractor for Android Mobile:
 *  1. Zero-RAM RandomAccessFile header parser (TIFF IFD0/SubIFD, Nikon MakerNote PreviewIFD,
 *     Canon CR3 ISOBMFF PRVW/THMB, Fujifilm RAF header offset) — reads only ~64KB headers + exact preview slice.
 *  2. Resilient SOI (FF D8 FF) -> SOF0/SOF2 -> EOI (FF D9) byte-scanner fallback.
 *  3. Android Native ImageDecoder (API 28+) real RAW decode fallback when embedded preview is missing
 *     or smaller than minEmbeddedEdge (default 1200px), capped at maxPreviewEdge (default 2560px).
 *  4. Automatic EXIF Orientation upright rotation so portrait .NEF/.CR2/.ARW/.JPG always render upright.
 */
public final class RawPreviewExtractor {
    public static final int DEFAULT_MAX_PREVIEW_EDGE = 2560;
    public static final int DEFAULT_MIN_EMBEDDED_EDGE = 1200;

    public static final class ExtractOptions {
        public final String decodeMode; // "auto" | "embedded_only" | "image_decoder"
        public final int maxPreviewEdge;
        public final int minEmbeddedEdge;
        public final boolean autoRotateExif;

        public ExtractOptions(String decodeMode, int maxPreviewEdge, int minEmbeddedEdge, boolean autoRotateExif) {
            this.decodeMode = decodeMode != null ? decodeMode : "auto";
            this.maxPreviewEdge = Math.max(800, Math.min(4096, maxPreviewEdge > 0 ? maxPreviewEdge : DEFAULT_MAX_PREVIEW_EDGE));
            this.minEmbeddedEdge = Math.max(320, Math.min(2400, minEmbeddedEdge > 0 ? minEmbeddedEdge : DEFAULT_MIN_EMBEDDED_EDGE));
            this.autoRotateExif = autoRotateExif;
        }

        public static ExtractOptions defaults() {
            return new ExtractOptions("auto", DEFAULT_MAX_PREVIEW_EDGE, DEFAULT_MIN_EMBEDDED_EDGE, true);
        }
    }

    public static final class RawInfo {
        public final File previewFile;
        public final File thumbFile;
        public final boolean isRaw;
        public final String cameraModel;
        public final String exifSummary;
        public final String previewSource; // "embedded" | "image_decoder" | "original"

        public RawInfo(File previewFile, boolean isRaw, String cameraModel, String exifSummary) {
            this(previewFile, null, isRaw, cameraModel, exifSummary, isRaw ? "embedded" : "original");
        }

        public RawInfo(File previewFile, boolean isRaw, String cameraModel, String exifSummary, String previewSource) {
            this(previewFile, null, isRaw, cameraModel, exifSummary, previewSource);
        }

        public RawInfo(File previewFile, File thumbFile, boolean isRaw, String cameraModel, String exifSummary, String previewSource) {
            this.previewFile = previewFile;
            this.thumbFile = thumbFile;
            this.isRaw = isRaw;
            this.cameraModel = cameraModel;
            this.exifSummary = exifSummary;
            this.previewSource = previewSource != null ? previewSource : "original";
        }
    }

    private static final class JpegSlice {
        final long offset;
        final int length;

        JpegSlice(long offset, int length) {
            this.offset = offset;
            this.length = length;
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
     * Structured zero-RAM RandomAccessFile extractor:
     * parses TIFF IFD0/SubIFDs, Nikon MakerNote PreviewIFD, Canon CR3 ISOBMFF PRVW, and Fujifilm RAF offset
     * without loading the entire 50MB RAW file into JVM memory.
     */
    public static byte[] extractStructuredEmbeddedJpeg(File file) {
        if (file == null || !file.exists() || file.length() < 512) return null;
        try (RandomAccessFile raf = new RandomAccessFile(file, "r")) {
            long fileLen = raf.length();
            byte[] head = new byte[(int) Math.min(fileLen, 64)];
            raf.readFully(head);

            // 1. Fujifilm .RAF ("FUJIFILM"): Big-Endian JPEG offset @ 0x54, length @ 0x58
            if (head.length >= 16 && head[0] == 'F' && head[1] == 'U' && head[2] == 'J' && head[3] == 'I' && fileLen >= 0x60) {
                raf.seek(0x54);
                long off = raf.readInt() & 0xFFFFFFFFL;
                int len = raf.readInt();
                byte[] jpg = readValidatedJpegSlice(raf, fileLen, off, len);
                if (jpg != null) return jpg;
            }

            // 2. Canon .CR3 ISOBMFF ("ftypcrx")
            if (head.length >= 12 && head[4] == 'f' && head[5] == 't' && head[6] == 'y' && head[7] == 'p'
                && head[8] == 'c' && head[9] == 'r' && head[10] == 'x') {
                JpegSlice bestCr3 = findCr3PreviewSlice(raf, 0, fileLen, 0);
                if (bestCr3 != null) {
                    byte[] jpg = readValidatedJpegSlice(raf, fileLen, bestCr3.offset, bestCr3.length);
                    if (jpg != null) return jpg;
                }
            }

            // 3. TIFF-based RAW (.NEF, .CR2, .ARW, .DNG, .ORF, .RW2, .PEF)
            boolean le = head[0] == 'I' && head[1] == 'I';
            boolean be = head[0] == 'M' && head[1] == 'M';
            if (le || be) {
                List<JpegSlice> candidates = new ArrayList<>();
                collectTiffJpegSlices(raf, fileLen, 0, le, candidates);
                // Sort largest first and pick first valid displayable RGB JPEG
                candidates.sort((a, b) -> Integer.compare(b.length, a.length));
                for (JpegSlice s : candidates) {
                    byte[] jpg = readValidatedJpegSlice(raf, fileLen, s.offset, s.length);
                    if (jpg != null) return jpg;
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    /**
     * In-memory structured extractor (convenient for unit tests & byte arrays).
     */
    public static byte[] extractStructuredEmbeddedJpegFromBytes(byte[] data) {
        if (data == null || data.length < 64) return null;
        // 1. Fujifilm RAF
        if (data[0] == 'F' && data[1] == 'U' && data[2] == 'J' && data[3] == 'I' && data.length >= 0x60) {
            int off = readI32(data, 0x54, false);
            int len = readI32(data, 0x58, false);
            if (off > 0 && len >= 2048 && off + len <= data.length
                && isDisplayableRgbJpeg(data, off, off + len)) {
                byte[] out = new byte[len];
                System.arraycopy(data, off, out, 0, len);
                return out;
            }
        }
        // 2. TIFF IFD0 / SubIFD
        boolean le = data[0] == 'I' && data[1] == 'I';
        boolean be = data[0] == 'M' && data[1] == 'M';
        if (le || be) {
            int ifd0 = readI32(data, 4, le);
            List<JpegSlice> candidates = new ArrayList<>();
            collectTiffSlicesInMemory(data, 0, ifd0, le, candidates, 0);
            candidates.sort((a, b) -> Integer.compare(b.length, a.length));
            for (JpegSlice s : candidates) {
                int off = (int) s.offset;
                int len = s.length;
                if (off >= 0 && len >= 2048 && off + len <= data.length
                    && (data[off] & 0xFF) == 0xFF && (data[off + 1] & 0xFF) == 0xD8
                    && isDisplayableRgbJpeg(data, off, off + len)) {
                    byte[] out = new byte[len];
                    System.arraycopy(data, off, out, 0, len);
                    return out;
                }
            }
        }
        return null;
    }

    private static void collectTiffSlicesInMemory(
        byte[] data,
        int tiffBase,
        int ifdRel,
        boolean le,
        List<JpegSlice> out,
        int depth
    ) {
        if (depth > 4) return;
        int pos = tiffBase + ifdRel;
        if (pos < tiffBase + 8 || pos + 2 > data.length) return;
        int count = readU16(data, pos, le);
        if (count <= 0 || count > 256) return;

        int jpgOff = -1;
        int jpgLen = -1;
        int stripOff = -1;
        int stripLen = -1;
        List<Integer> subIfds = new ArrayList<>();

        for (int i = 0; i < count; i++) {
            int e = pos + 2 + i * 12;
            if (e + 12 > data.length) break;
            int tag = readU16(data, e, le);
            int valCount = readI32(data, e + 4, le);
            int val = readI32(data, e + 8, le);

            if (tag == 0x0201) jpgOff = val;
            else if (tag == 0x0202) jpgLen = val;
            else if (tag == 0x0111 && valCount == 1) stripOff = val;
            else if (tag == 0x0117 && valCount == 1) stripLen = val;
            else if (tag == 0x014A) { // SubIFDs
                if (valCount == 1) {
                    subIfds.add(val);
                } else if (valCount > 1 && valCount <= 16) {
                    int arrPos = tiffBase + val;
                    for (int k = 0; k < valCount && arrPos + (k + 1) * 4 <= data.length; k++) {
                        subIfds.add(readI32(data, arrPos + k * 4, le));
                    }
                }
            }
        }

        if (jpgOff > 0 && jpgLen >= 2048) {
            out.add(new JpegSlice(tiffBase + (long) jpgOff, jpgLen));
        }
        if (stripOff > 0 && stripLen >= 2048) {
            out.add(new JpegSlice(tiffBase + (long) stripOff, stripLen));
        }
        for (int sub : subIfds) {
            collectTiffSlicesInMemory(data, tiffBase, sub, le, out, depth + 1);
        }
        int nextPtrPos = pos + 2 + count * 12;
        if (nextPtrPos + 4 <= data.length) {
            int nextIfd = readI32(data, nextPtrPos, le);
            if (nextIfd > 0 && nextIfd != ifdRel) {
                collectTiffSlicesInMemory(data, tiffBase, nextIfd, le, out, depth + 1);
            }
        }
    }

    private static void collectTiffJpegSlices(
        RandomAccessFile raf,
        long fileLen,
        long tiffBase,
        boolean le,
        List<JpegSlice> out
    ) throws IOException {
        if (tiffBase + 8 > fileLen) return;
        raf.seek(tiffBase + 4);
        long ifd0 = readU32Raf(raf, le);
        walkTiffIfdRaf(raf, fileLen, tiffBase, ifd0, le, out, 0);
    }

    private static void walkTiffIfdRaf(
        RandomAccessFile raf,
        long fileLen,
        long tiffBase,
        long ifdRel,
        boolean le,
        List<JpegSlice> out,
        int depth
    ) throws IOException {
        if (depth > 4) return;
        long pos = tiffBase + ifdRel;
        if (pos < tiffBase + 8 || pos + 2 > fileLen) return;

        raf.seek(pos);
        int count = readU16Raf(raf, le);
        if (count <= 0 || count > 256) return;

        int entriesBytes = count * 12;
        if (pos + 2 + entriesBytes > fileLen) return;
        byte[] buf = new byte[entriesBytes];
        raf.readFully(buf);

        long nextIfd = 0;
        if (pos + 2 + entriesBytes + 4 <= fileLen) {
            nextIfd = readU32Raf(raf, le);
        }

        long jpgOff = -1;
        int jpgLen = -1;
        long stripOff = -1;
        int stripLen = -1;
        List<Long> subIfds = new ArrayList<>();
        long exifIfd = -1;

        for (int i = 0; i < count; i++) {
            int e = i * 12;
            int tag = readU16(buf, e, le);
            int valCount = readI32(buf, e + 4, le);
            long valU32 = readI32(buf, e + 8, le) & 0xFFFFFFFFL;

            if (tag == 0x0201) jpgOff = valU32;
            else if (tag == 0x0202) jpgLen = (int) Math.min(Integer.MAX_VALUE, valU32);
            else if (tag == 0x0111 && valCount == 1) stripOff = valU32;
            else if (tag == 0x0117 && valCount == 1) stripLen = (int) Math.min(Integer.MAX_VALUE, valU32);
            else if (tag == 0x8769) exifIfd = valU32;
            else if (tag == 0x014A) { // SubIFDs (Nikon NEF / DNG / ARW)
                if (valCount == 1) {
                    subIfds.add(valU32);
                } else if (valCount > 1 && valCount <= 16) {
                    long arrPos = tiffBase + valU32;
                    if (arrPos + valCount * 4L <= fileLen) {
                        raf.seek(arrPos);
                        for (int k = 0; k < valCount; k++) {
                            subIfds.add(readU32Raf(raf, le));
                        }
                    }
                }
            } else if (tag == 0x927C && valCount > 18) { // MakerNote (check Nikon Type 3 header -> PreviewIFD 0x0011)
                long mnPos = tiffBase + valU32;
                if (mnPos + 18 <= fileLen) {
                    raf.seek(mnPos);
                    byte[] mnHead = new byte[18];
                    raf.readFully(mnHead);
                    if (mnHead[0] == 'N' && mnHead[1] == 'i' && mnHead[2] == 'k' && mnHead[3] == 'o' && mnHead[4] == 'n') {
                        boolean mnLe = mnHead[10] == 'I' && mnHead[11] == 'I';
                        boolean mnBe = mnHead[10] == 'M' && mnHead[11] == 'M';
                        if (mnLe || mnBe) {
                            long mnTiffBase = mnPos + 10;
                            long mnIfd0 = readI32(mnHead, 14, mnLe) & 0xFFFFFFFFL;
                            walkNikonMakerNoteRaf(raf, fileLen, mnTiffBase, mnIfd0, mnLe, out);
                        }
                    }
                }
            }
        }

        if (jpgOff > 0 && jpgLen >= 2048) {
            out.add(new JpegSlice(tiffBase + jpgOff, jpgLen));
        }
        if (stripOff > 0 && stripLen >= 2048) {
            out.add(new JpegSlice(tiffBase + stripOff, stripLen));
        }
        for (long sub : subIfds) {
            walkTiffIfdRaf(raf, fileLen, tiffBase, sub, le, out, depth + 1);
        }
        if (exifIfd > 0 && depth < 2) {
            walkTiffIfdRaf(raf, fileLen, tiffBase, exifIfd, le, out, depth + 1);
        }
        if (nextIfd > 0 && nextIfd != ifdRel) {
            walkTiffIfdRaf(raf, fileLen, tiffBase, nextIfd, le, out, depth + 1);
        }
    }

    private static void walkNikonMakerNoteRaf(
        RandomAccessFile raf,
        long fileLen,
        long mnTiffBase,
        long mnIfdRel,
        boolean mnLe,
        List<JpegSlice> out
    ) throws IOException {
        long pos = mnTiffBase + mnIfdRel;
        if (pos < mnTiffBase + 8 || pos + 2 > fileLen) return;
        raf.seek(pos);
        int count = readU16Raf(raf, mnLe);
        if (count <= 0 || count > 256 || pos + 2 + count * 12L > fileLen) return;
        byte[] buf = new byte[count * 12];
        raf.readFully(buf);
        for (int i = 0; i < count; i++) {
            int tag = readU16(buf, i * 12, mnLe);
            if (tag == 0x0011) { // Nikon PreviewIFD
                long previewIfd = readI32(buf, i * 12 + 8, mnLe) & 0xFFFFFFFFL;
                walkTiffIfdRaf(raf, fileLen, mnTiffBase, previewIfd, mnLe, out, 2);
                return;
            }
        }
    }

    /**
     * Walks Canon .CR3 ISOBMFF boxes to locate the full-res PRVW (or THMB) JPEG preview directly.
     */
    private static JpegSlice findCr3PreviewSlice(RandomAccessFile raf, long start, long end, int depth) throws IOException {
        if (depth > 4) return null;
        JpegSlice best = null;
        long pos = start;
        byte[] hdr = new byte[16];
        while (pos + 8 <= end) {
            raf.seek(pos);
            int read = raf.read(hdr, 0, 8);
            if (read < 8) break;
            long size = readI32(hdr, 0, false) & 0xFFFFFFFFL;
            String type = new String(hdr, 4, 4);
            long hdrLen = 8;
            if (size == 1 && pos + 16 <= end) {
                raf.readFully(hdr, 8, 8);
                size = ((readI32(hdr, 8, false) & 0xFFFFFFFFL) << 32) | (readI32(hdr, 12, false) & 0xFFFFFFFFL);
                hdrLen = 16;
            } else if (size == 0) {
                size = end - pos;
            }
            if (size < hdrLen || pos + size > end) break;

            long payloadStart = pos + hdrLen;
            long payloadEnd = pos + size;

            if ("moov".equals(type) || "trak".equals(type) || "mdia".equals(type)) {
                JpegSlice sub = findCr3PreviewSlice(raf, payloadStart, payloadEnd, depth + 1);
                if (sub != null && (best == null || sub.length > best.length)) best = sub;
            } else if ("uuid".equals(type) && payloadStart + 16 < payloadEnd) {
                // Canon CR3 uuid box contains child boxes (PRVW, THMB, CMT1..4) after 16-byte UUID
                JpegSlice sub = findCr3PreviewSlice(raf, payloadStart + 16, payloadEnd, depth + 1);
                if (sub != null && (best == null || sub.length > best.length)) best = sub;
            } else if ("PRVW".equals(type) && payloadStart + 16 < payloadEnd) {
                // PRVW box: 16-byte header (flags/w/h/jpegSize) followed by raw JPEG bytes
                raf.seek(payloadStart + 12);
                int jpgSize = raf.readInt();
                long jpgOff = payloadStart + 16;
                if (jpgSize >= 2048 && jpgOff + jpgSize <= payloadEnd) {
                    JpegSlice cand = new JpegSlice(jpgOff, jpgSize);
                    if (best == null || cand.length > best.length) best = cand;
                }
            }
            pos += size;
        }
        return best;
    }

    private static byte[] readValidatedJpegSlice(RandomAccessFile raf, long fileLen, long offset, int length) throws IOException {
        if (offset < 0 || length < 2048 || length > 24 * 1024 * 1024 || offset + length > fileLen) {
            return null;
        }
        byte[] slice = new byte[length];
        raf.seek(offset);
        raf.readFully(slice);
        if ((slice[0] & 0xFF) != 0xFF || (slice[1] & 0xFF) != 0xD8) {
            return null;
        }
        if (!isDisplayableRgbJpeg(slice, 0, slice.length)) {
            return null;
        }
        return slice;
    }

    private static int readU16(byte[] b, int off, boolean le) {
        return le
            ? (b[off] & 0xFF) | ((b[off + 1] & 0xFF) << 8)
            : ((b[off] & 0xFF) << 8) | (b[off + 1] & 0xFF);
    }

    private static int readI32(byte[] b, int off, boolean le) {
        return le
            ? (b[off] & 0xFF) | ((b[off + 1] & 0xFF) << 8) | ((b[off + 2] & 0xFF) << 16) | ((b[off + 3] & 0xFF) << 24)
            : ((b[off] & 0xFF) << 24) | ((b[off + 1] & 0xFF) << 16) | ((b[off + 2] & 0xFF) << 8) | (b[off + 3] & 0xFF);
    }

    private static int readU16Raf(RandomAccessFile raf, boolean le) throws IOException {
        int b0 = raf.readUnsignedByte();
        int b1 = raf.readUnsignedByte();
        return le ? (b0 | (b1 << 8)) : ((b0 << 8) | b1);
    }

    private static long readU32Raf(RandomAccessFile raf, boolean le) throws IOException {
        long b0 = raf.readUnsignedByte();
        long b1 = raf.readUnsignedByte();
        long b2 = raf.readUnsignedByte();
        long b3 = raf.readUnsignedByte();
        return le
            ? (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24))
            : ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3);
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
                return p;
            }
            if (marker == 0x00 || (marker >= 0xD0 && marker <= 0xD8) || marker == 0x01) {
                continue;
            }
            if (marker == 0xDA) {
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
            if (p + 1 >= len) return -1;
            int segLen = ((data[p] & 0xFF) << 8) | (data[p + 1] & 0xFF);
            if (segLen < 2 || p + segLen > len) return -1;
            p += segLen;
        }
        return -1;
    }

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
                return true;
            }
            if (m == 0xDA || m == 0xD9) {
                return false;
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
        return extractPreviewAndExif(srcFile, previewCacheDir, ExtractOptions.defaults());
    }

    public static RawInfo extractPreviewAndExif(File srcFile, File previewCacheDir, ExtractOptions opts) {
        ExtractOptions cfg = opts != null ? opts : ExtractOptions.defaults();
        boolean isRaw = isRawFileName(srcFile.getName());
        File previewFile = srcFile;
        String previewSource = "original";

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
                String base = srcFile.getName().replaceAll("\\.[^.]+$", "");
                File outFile = new File(previewCacheDir, base + "_preview.jpg");

                boolean wantImageDecoderFirst = "image_decoder".equals(cfg.decodeMode);
                boolean allowImageDecoderFallback = !"embedded_only".equals(cfg.decodeMode);

                // Path A: User explicitly requested ImageDecoder first
                if (wantImageDecoderFirst && decodeRawWithImageDecoder(srcFile, outFile, cfg.maxPreviewEdge)) {
                    previewFile = outFile;
                    previewSource = "image_decoder";
                    File thumb = generateFastThumbnail(previewFile, previewCacheDir, base);
                    return new RawInfo(previewFile, thumb, true, model, summary, previewSource);
                }

                // Path B: Zero-RAM Structured Extractor first, then byte-scanner fallback
                byte[] jpegBytes = extractStructuredEmbeddedJpeg(srcFile);
                if (jpegBytes == null) {
                    byte[] allBytes = readUpToBytes(srcFile, 48 * 1024 * 1024);
                    jpegBytes = extractLargestEmbeddedJpeg(allBytes);
                }

                int embeddedMaxEdge = 0;
                if (jpegBytes != null) {
                    BitmapFactory.Options bounds = new BitmapFactory.Options();
                    bounds.inJustDecodeBounds = true;
                    BitmapFactory.decodeByteArray(jpegBytes, 0, jpegBytes.length, bounds);
                    embeddedMaxEdge = Math.max(bounds.outWidth, bounds.outHeight);
                }

                // Path C: Auto-upgrade via Android ImageDecoder when missing OR too small (< minEmbeddedEdge)
                if (allowImageDecoderFallback && (jpegBytes == null || embeddedMaxEdge < cfg.minEmbeddedEdge)) {
                    if (decodeRawWithImageDecoder(srcFile, outFile, cfg.maxPreviewEdge)) {
                        previewFile = outFile;
                        previewSource = "image_decoder";
                        File thumb = generateFastThumbnail(previewFile, previewCacheDir, base);
                        return new RawInfo(previewFile, thumb, true, model, summary, previewSource);
                    }
                }

                // Path D: Use Embedded Preview (upright rotated + capped at maxPreviewEdge)
                if (jpegBytes != null) {
                    int effectiveOri = cfg.autoRotateExif ? srcOrientation : ExifInterface.ORIENTATION_NORMAL;
                    if (cfg.autoRotateExif && effectiveOri <= ExifInterface.ORIENTATION_NORMAL) {
                        effectiveOri = readJpegOrientation(jpegBytes);
                    }
                    boolean needsResize = embeddedMaxEdge > cfg.maxPreviewEdge;
                    boolean needsAdobeRgbConvert = isAdobeRgbEmbeddedJpeg(jpegBytes, srcFile);
                    if (effectiveOri > ExifInterface.ORIENTATION_NORMAL || needsResize || needsAdobeRgbConvert) {
                        if (!writeUprightPreviewJpeg(jpegBytes, effectiveOri, cfg.maxPreviewEdge, outFile, needsAdobeRgbConvert)) {
                            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                                fos.write(jpegBytes);
                                fos.flush();
                            }
                        }
                    } else {
                        try (FileOutputStream fos = new FileOutputStream(outFile)) {
                            fos.write(jpegBytes);
                            fos.flush();
                        }
                    }
                    previewFile = outFile;
                    previewSource = "embedded";
                }
            } catch (Exception ignored) {
            }
        } else if (cfg.autoRotateExif && srcOrientation > ExifInterface.ORIENTATION_NORMAL) {
            try {
                if (!previewCacheDir.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    previewCacheDir.mkdirs();
                }
                byte[] jpegBytes = readUpToBytes(srcFile, 32 * 1024 * 1024);
                String base = srcFile.getName().replaceAll("\\.[^.]+$", "");
                File outFile = new File(previewCacheDir, base + "_upright.jpg");
                if (writeUprightPreviewJpeg(jpegBytes, srcOrientation, cfg.maxPreviewEdge, outFile, false)) {
                    previewFile = outFile;
                }
            } catch (Exception ignored) {
            }
        }

        String baseName = srcFile.getName().replaceAll("\\.[^.]+$", "");
        File thumbFile = generateFastThumbnail(previewFile, previewCacheDir, baseName);
        return new RawInfo(previewFile, thumbFile, isRaw, model, summary, previewSource);
    }

    /**
     * Generates a lightweight 320px JPEG thumbnail (~15-25KB) for 60fps zero-lag Library/Tether grids
     * (reduces Android WebView decoded bitmap RAM by ~50x compared to rendering 2560px+ previews in grid tiles).
     */
    private static File generateFastThumbnail(File previewFile, File cacheDir, String baseName) {
        if (previewFile == null || !previewFile.exists() || cacheDir == null) return null;
        Bitmap src = null;
        Bitmap scaled = null;
        try {
            if (!cacheDir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                cacheDir.mkdirs();
            }
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeFile(previewFile.getAbsolutePath(), bounds);
            int maxDim = Math.max(bounds.outWidth, bounds.outHeight);
            if (maxDim <= 0) return null;

            int sample = 1;
            while (maxDim / (sample * 2) >= 320) {
                sample *= 2;
            }
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            src = BitmapFactory.decodeFile(previewFile.getAbsolutePath(), opts);
            if (src == null) return null;

            int curMax = Math.max(src.getWidth(), src.getHeight());
            Bitmap outBmp = src;
            if (curMax > 360) {
                float s = 320f / (float) curMax;
                int tw = Math.max(1, Math.round(src.getWidth() * s));
                int th = Math.max(1, Math.round(src.getHeight() * s));
                scaled = Bitmap.createScaledBitmap(src, tw, th, true);
                outBmp = scaled;
            }
            File thumbOut = new File(cacheDir, baseName + "_thumb.jpg");
            try (FileOutputStream fos = new FileOutputStream(thumbOut)) {
                outBmp.compress(Bitmap.CompressFormat.JPEG, 80, fos);
                fos.flush();
            }
            return thumbOut.exists() && thumbOut.length() > 0 ? thumbOut : null;
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (scaled != null && scaled != src) scaled.recycle();
            if (src != null) src.recycle();
        }
    }

    /**
     * Android API 28+ Native ImageDecoder RAW fallback (decodes DNG/NEF/CR2/ARW sensor data directly).
     */
    private static boolean decodeRawWithImageDecoder(File srcFile, File outFile, int maxEdge) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false;
        Bitmap bmp = null;
        try {
            ImageDecoder.Source source = ImageDecoder.createSource(srcFile);
            bmp = ImageDecoder.decodeBitmap(source, (decoder, info, s) -> {
                int w = info.getSize().getWidth();
                int h = info.getSize().getHeight();
                int longest = Math.max(w, h);
                if (longest > maxEdge && longest > 0) {
                    float scale = (float) maxEdge / (float) longest;
                    decoder.setTargetSize(
                        Math.max(1, Math.round(w * scale)),
                        Math.max(1, Math.round(h * scale))
                    );
                }
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            });
            if (bmp == null) return false;
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                bmp.compress(Bitmap.CompressFormat.JPEG, 94, fos);
                fos.flush();
            }
            return outFile.exists() && outFile.length() > 0;
        } catch (Throwable ignored) {
            return false;
        } finally {
            if (bmp != null) bmp.recycle();
        }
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

    private static final float[] ADOBE_GAMMA_LUT = new float[256];
    private static final int[] SRGB_ENCODE_LUT = new int[1025];

    static {
        final double adobeGamma = 563.0 / 256.0;
        for (int i = 0; i < 256; i++) {
            ADOBE_GAMMA_LUT[i] = (float) Math.pow(i / 255.0, adobeGamma);
        }
        for (int i = 0; i <= 1024; i++) {
            double lin = i / 1024.0;
            double s = (lin <= 0.0031308) ? (12.92 * lin) : (1.055 * Math.pow(lin, 1.0 / 2.4) - 0.055);
            int v = (int) Math.round(Math.max(0.0, Math.min(1.0, s)) * 255.0);
            SRGB_ENCODE_LUT[i] = v;
        }
    }

    /**
     * Phase 114: Detect whether a RAW file's embedded JPEG preview is encoded in Adobe RGB (1998).
     * Checks: (1) Embedded APP2 ICC profile bytes, (2) EXIF ColorSpace / InteropIndex (R03 vs R98),
     * (3) DCF 2.0 leading-underscore filename convention (_MG_, _DSC, _DSF) when not explicitly sRGB.
     */
    public static boolean isAdobeRgbEmbeddedJpeg(byte[] jpegBytes, File rawFile) {
        boolean explicitSrgb = false;
        if (jpegBytes != null && jpegBytes.length > 32) {
            int scanLen = Math.min(jpegBytes.length, 65536);
            String hdrAscii = new String(jpegBytes, 0, scanLen, java.nio.charset.StandardCharsets.ISO_8859_1)
                .toLowerCase(Locale.US);
            if (hdrAscii.contains("adobe rgb") || hdrAscii.contains("adobergb")) {
                return true;
            }
            if (hdrAscii.contains("srgb iec61966") || hdrAscii.contains("srgb")) {
                explicitSrgb = true;
            }
            try {
                ExifInterface exif = new ExifInterface(new ByteArrayInputStream(jpegBytes));
                String interop = exif.getAttribute(ExifInterface.TAG_INTEROPERABILITY_INDEX);
                if (interop != null) {
                    String idx = interop.trim().toUpperCase(Locale.US);
                    if ("R03".equals(idx)) return true;
                    if ("R98".equals(idx)) explicitSrgb = true;
                }
                int cs = exif.getAttributeInt(ExifInterface.TAG_COLOR_SPACE, -1);
                if (cs == 2) return true;
                if (cs == 1) explicitSrgb = true;
            } catch (Throwable ignored) {
            }
        }
        if (explicitSrgb) return false;
        if (rawFile != null && rawFile.getName().startsWith("_")) {
            return true;
        }
        return false;
    }

    /**
     * Phase 114: Exact analytical Adobe RGB (1998) -> sRGB conversion on ARGB_8888 pixels
     * with smooth gamut compression (preserves neutral grays & prevents harsh green/cyan clipping).
     */
    public static void convertAdobeRgbPixelsInPlace(int[] pixels) {
        if (pixels == null) return;
        final float t = 0.88f;
        final float span = 1.0f - t;
        for (int i = 0; i < pixels.length; i++) {
            int argb = pixels[i];
            int a = argb & 0xFF000000;
            float rAr = ADOBE_GAMMA_LUT[(argb >> 16) & 0xFF];
            float gAr = ADOBE_GAMMA_LUT[(argb >> 8) & 0xFF];
            float bAr = ADOBE_GAMMA_LUT[argb & 0xFF];

            float rLin = 1.3983557f * rAr - 0.3983557f * gAr;
            float gLin = gAr;
            float bLin = -0.0429383f * gAr + 1.0429383f * bAr;

            float ach = Math.max(1e-6f, Math.max(rLin, Math.max(gLin, bLin)));
            float dr = (ach - rLin) / ach;
            float dg = (ach - gLin) / ach;
            float db = (ach - bLin) / ach;
            if (dr > t) {
                float ov = dr - t;
                dr = t + span * (ov / (ov + span));
            }
            if (dg > t) {
                float ov = dg - t;
                dg = t + span * (ov / (ov + span));
            }
            if (db > t) {
                float ov = db - t;
                db = t + span * (ov / (ov + span));
            }
            rLin = Math.max(0f, Math.min(1f, ach * (1.0f - dr)));
            gLin = Math.max(0f, Math.min(1f, ach * (1.0f - dg)));
            bLin = Math.max(0f, Math.min(1f, ach * (1.0f - db)));

            int rOut = SRGB_ENCODE_LUT[(int) (rLin * 1024f + 0.5f)];
            int gOut = SRGB_ENCODE_LUT[(int) (gLin * 1024f + 0.5f)];
            int bOut = SRGB_ENCODE_LUT[(int) (bLin * 1024f + 0.5f)];
            pixels[i] = a | (rOut << 16) | (gOut << 8) | bOut;
        }
    }

    private static boolean writeUprightPreviewJpeg(byte[] jpegBytes, int orientation, int maxEdge, File outFile, boolean convertAdobeRgb) {
        Bitmap src = null;
        Bitmap transformed = null;
        try {
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(jpegBytes, 0, jpegBytes.length, bounds);
            int maxDim = Math.max(bounds.outWidth, bounds.outHeight);
            int sample = 1;
            while (maxDim / sample > maxEdge * 2) {
                sample *= 2;
            }

            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = sample;
            if (convertAdobeRgb) {
                opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
                opts.inMutable = true;
            }
            src = BitmapFactory.decodeByteArray(jpegBytes, 0, jpegBytes.length, opts);
            if (src == null) return false;

            Matrix matrix = new Matrix();
            int curMax = Math.max(src.getWidth(), src.getHeight());
            float scale = curMax > maxEdge ? ((float) maxEdge / (float) curMax) : 1.0f;
            if (scale < 1.0f) {
                matrix.postScale(scale, scale);
            }

            switch (orientation) {
                case ExifInterface.ORIENTATION_FLIP_HORIZONTAL:
                    matrix.postScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_ROTATE_180:
                    matrix.postRotate(180f);
                    break;
                case ExifInterface.ORIENTATION_FLIP_VERTICAL:
                    matrix.postRotate(180f);
                    matrix.postScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_TRANSPOSE:
                    matrix.postRotate(90f);
                    matrix.postScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_ROTATE_90:
                    matrix.postRotate(90f);
                    break;
                case ExifInterface.ORIENTATION_TRANSVERSE:
                    matrix.postRotate(-90f);
                    matrix.postScale(-1f, 1f);
                    break;
                case ExifInterface.ORIENTATION_ROTATE_270:
                    matrix.postRotate(270f);
                    break;
                default:
                    break;
            }

            transformed = Bitmap.createBitmap(src, 0, 0, src.getWidth(), src.getHeight(), matrix, true);
            if (convertAdobeRgb) {
                if (!transformed.isMutable() || transformed.getConfig() != Bitmap.Config.ARGB_8888) {
                    Bitmap mutable = transformed.copy(Bitmap.Config.ARGB_8888, true);
                    if (mutable != null) {
                        if (transformed != src) transformed.recycle();
                        transformed = mutable;
                    }
                }
                if (transformed.isMutable()) {
                    int w = transformed.getWidth();
                    int h = transformed.getHeight();
                    int[] px = new int[w * h];
                    transformed.getPixels(px, 0, w, 0, 0, w, h);
                    convertAdobeRgbPixelsInPlace(px);
                    transformed.setPixels(px, 0, w, 0, 0, w, h);
                }
            }
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                transformed.compress(Bitmap.CompressFormat.JPEG, 94, fos);
                fos.flush();
            }
            return outFile.exists() && outFile.length() > 0;
        } catch (Throwable ignored) {
            return false;
        } finally {
            if (transformed != null && transformed != src) transformed.recycle();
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
