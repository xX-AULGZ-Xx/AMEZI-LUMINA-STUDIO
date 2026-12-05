package com.amezi.lumina.mobile.raw;

import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.util.Arrays;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

public class RawPreviewExtractorTest {

    private static byte[] buildFakeJpeg(int payloadBytes) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        // SOI + APP0 (length 4) + SOS + entropy bytes + EOI
        bos.write(new byte[]{(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 0x00, 0x04, 0x4A, 0x46});
        bos.write(new byte[]{(byte) 0xFF, (byte) 0xDA, 0x00, 0x04, 0x01, 0x02});
        byte[] entropy = new byte[payloadBytes];
        Arrays.fill(entropy, (byte) 0x42);
        bos.write(entropy);
        bos.write(new byte[]{(byte) 0xFF, (byte) 0xD9});
        return bos.toByteArray();
    }

    @Test
    public void testRecognizesRawExtensionsAndExtractsLargestEmbeddedJpeg() throws Exception {
        assertTrue(RawPreviewExtractor.isRawFileName("DSC_0001.ARW"));
        assertTrue(RawPreviewExtractor.isRawFileName("IMG_1234.CR3"));
        assertTrue(RawPreviewExtractor.isRawFileName("SHOT.NEF"));
        assertFalse(RawPreviewExtractor.isRawFileName("PHOTO.JPG"));

        byte[] smallThumb = buildFakeJpeg(2500);
        byte[] fullPreview = buildFakeJpeg(32000);

        ByteArrayOutputStream rawContainer = new ByteArrayOutputStream();
        rawContainer.write(new byte[512]); // TIFF/RAW header padding
        rawContainer.write(smallThumb);
        rawContainer.write(new byte[1024]); // IFD padding
        rawContainer.write(fullPreview);
        rawContainer.write(new byte[2048]); // Sensor CFA data padding

        byte[] extracted = RawPreviewExtractor.extractLargestEmbeddedJpeg(rawContainer.toByteArray());
        assertNotNull("Should extract full embedded JPEG preview", extracted);
        assertArrayEquals(fullPreview, extracted);
    }
}
