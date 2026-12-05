package com.amezi.lumina.mobile.raw;

import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.util.Arrays;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

public class RawPreviewExtractorTest {

    private static byte[] buildFakeJpeg(int payloadBytes, int sofMarker) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        // SOI + APP0 (length 4) + SOF(sofMarker) + SOS + entropy bytes + EOI
        bos.write(new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 0x00, 0x04, 0x4A, 0x46});
        bos.write(new byte[]{(byte) 0xFF, (byte) sofMarker, 0x00, 0x04, 0x08, 0x01});
        bos.write(new byte[]{(byte) 0xFF, (byte) 0xDA, 0x00, 0x04, 0x01, 0x02});
        byte[] entropy = new byte[payloadBytes];
        Arrays.fill(entropy, (byte) 0x42);
        bos.write(entropy);
        bos.write(new byte[]{(byte) 0xFF, (byte) 0xD9});
        return bos.toByteArray();
    }

    @Test
    public void testSkipsCanonCr2LosslessRawAndExtractsLargestBaselinePreview() throws Exception {
        assertTrue(RawPreviewExtractor.isRawFileName("DSC_0001.ARW"));
        assertTrue(RawPreviewExtractor.isRawFileName("Q_MG_3031.CR2"));
        assertTrue(RawPreviewExtractor.isRawFileName("IMG_1234.CR3"));
        assertFalse(RawPreviewExtractor.isRawFileName("PHOTO.JPG"));

        byte[] smallThumb = buildFakeJpeg(2500, 0xC0);       // Baseline tiny thumb
        byte[] fullPreview = buildFakeJpeg(32000, 0xC0);     // Baseline full RGB preview
        byte[] losslessRawCfa = buildFakeJpeg(120000, 0xC3); // Canon CR2 Lossless JPEG RAW Bayer data (MUST SKIP!)

        ByteArrayOutputStream rawContainer = new ByteArrayOutputStream();
        rawContainer.write(new byte[512]);
        rawContainer.write(smallThumb);
        rawContainer.write(new byte[1024]);
        rawContainer.write(fullPreview);
        rawContainer.write(new byte[1024]);
        rawContainer.write(losslessRawCfa);

        byte[] extracted = RawPreviewExtractor.extractLargestEmbeddedJpeg(rawContainer.toByteArray());
        assertNotNull("Should extract full baseline RGB JPEG preview", extracted);
        assertArrayEquals("Must pick 32KB Baseline preview, NOT 120KB Lossless C3 RAW strip!", fullPreview, extracted);
    }

    @Test
    public void testStructuredRafAndTiffExtractorDirectlyReadsHeaderOffsets() throws Exception {
        byte[] preview = buildFakeJpeg(4096, 0xC0);

        // Synthetic Fujifilm .RAF header: "FUJIFILM" + offset @ 0x54, length @ 0x58
        int jpegOff = 0x80;
        byte[] raf = new byte[jpegOff + preview.length];
        byte[] magic = "FUJIFILMCCD-RAW ".getBytes("US-ASCII");
        System.arraycopy(magic, 0, raf, 0, magic.length);
        raf[0x54] = (byte) ((jpegOff >>> 24) & 0xFF);
        raf[0x55] = (byte) ((jpegOff >>> 16) & 0xFF);
        raf[0x56] = (byte) ((jpegOff >>> 8) & 0xFF);
        raf[0x57] = (byte) (jpegOff & 0xFF);
        int len = preview.length;
        raf[0x58] = (byte) ((len >>> 24) & 0xFF);
        raf[0x59] = (byte) ((len >>> 16) & 0xFF);
        raf[0x5A] = (byte) ((len >>> 8) & 0xFF);
        raf[0x5B] = (byte) (len & 0xFF);
        System.arraycopy(preview, 0, raf, jpegOff, preview.length);

        byte[] extractedRaf = RawPreviewExtractor.extractStructuredEmbeddedJpegFromBytes(raf);
        assertNotNull("RAF structured extractor should locate JPEG by header offset", extractedRaf);
        assertArrayEquals(preview, extractedRaf);
    }
}
