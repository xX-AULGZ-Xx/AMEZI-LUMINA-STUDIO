package com.amezi.lumina.mobile.tether;

import org.junit.Test;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.List;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

public class UsbPtpSessionsTest {
    @Test
    public void testSonyParseObjectInMemoryFrom9209() {
        // Simulated Sony 0x9209 payload containing prop 0xD215 (type 0x0004 UINT16) with value 0x8001
        byte[] payload = new byte[]{
            0x00, 0x00, 0x01, 0x00,
            0x15, (byte) 0xD2, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00,
            0x01, (byte) 0x80,
            0x00, 0x00
        };
        int val = SonyUsbPtpSession.parseObjectInMemoryFrom9209(payload);
        assertEquals(0x8001, val);
    }

    @Test
    public void testSonyParseObjectInMemoryFrom1015() {
        assertEquals(0x8002, SonyUsbPtpSession.parseObjectInMemoryFrom1015(new byte[]{0x02, (byte) 0x80}));
        assertEquals(0, SonyUsbPtpSession.parseObjectInMemoryFrom1015(new byte[]{0x01}));
    }

    @Test
    public void testNikonParseEventBlockCardAndSdram() {
        ByteBuffer bb = ByteBuffer.allocate(2 + 6 * 2).order(ByteOrder.LITTLE_ENDIAN);
        bb.putShort((short) 2);
        bb.putShort((short) NikonUsbPtpSession.PTP_EC_OBJECT_ADDED);
        bb.putInt(0x11223344);
        bb.putShort((short) NikonUsbPtpSession.NIKON_EC_OBJECT_ADDED_IN_SDRAM);
        bb.putInt(NikonUsbPtpSession.NIKON_SDRAM_DEFAULT_HANDLE);

        List<NikonUsbPtpSession.NikonEvent> events = NikonUsbPtpSession.parseNikonEventBlock(bb.array());
        assertEquals(2, events.size());
        assertEquals(NikonUsbPtpSession.PTP_EC_OBJECT_ADDED, events.get(0).eventCode);
        assertEquals(0x11223344, events.get(0).param);
        assertEquals(NikonUsbPtpSession.NIKON_EC_OBJECT_ADDED_IN_SDRAM, events.get(1).eventCode);
        assertEquals(NikonUsbPtpSession.NIKON_SDRAM_DEFAULT_HANDLE, events.get(1).param);
    }

    @Test
    public void testParsePtpObjectInfoFilenameAndSize() {
        String name = "DSC_0750.NEF";
        int numChars = name.length() + 1; // NUL-terminated UTF-16LE
        ByteBuffer bb = ByteBuffer.allocate(53 + numChars * 2).order(ByteOrder.LITTLE_ENDIAN);
        bb.putInt(8, 28_500_000);
        bb.put(52, (byte) numChars);
        for (int i = 0; i < name.length(); i++) {
            bb.putChar(53 + i * 2, name.charAt(i));
        }
        bb.putChar(53 + name.length() * 2, (char) 0);

        NikonUsbPtpSession.ObjectMeta meta = NikonUsbPtpSession.parsePtpObjectInfo(bb.array());
        assertNotNull(meta);
        assertEquals("DSC_0750.NEF", meta.fileName);
        assertEquals(28_500_000L, meta.sizeBytes);
    }

    @Test
    public void testParseUint32Array() {
        ByteBuffer bb = ByteBuffer.allocate(4 + 12).order(ByteOrder.LITTLE_ENDIAN);
        bb.putInt(3);
        bb.putInt(10);
        bb.putInt(20);
        bb.putInt(30);
        assertArrayEquals(new int[]{10, 20, 30}, NikonUsbPtpSession.parseUint32Array(bb.array()));
    }
}
