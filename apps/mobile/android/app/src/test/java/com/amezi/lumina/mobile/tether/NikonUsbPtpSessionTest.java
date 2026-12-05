package com.amezi.lumina.mobile.tether;

import org.junit.Test;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

public class NikonUsbPtpSessionTest {

    @Test
    public void parsesNikonGetEventCardAndSdramObjects() {
        // count = 2:
        //  1) 0x4002 (ObjectAdded) handle = 0x10002001
        //  2) 0xC101 (ObjectAddedInSDRAM) handle = 0xFFFFC001
        ByteBuffer bb = ByteBuffer.allocate(2 + 2 * 6).order(ByteOrder.LITTLE_ENDIAN);
        bb.putShort((short) 2);
        bb.putShort((short) NikonUsbPtpSession.PTP_EC_OBJECT_ADDED);
        bb.putInt(0x10002001);
        bb.putShort((short) NikonUsbPtpSession.NIKON_EC_OBJECT_ADDED_IN_SDRAM);
        bb.putInt(NikonUsbPtpSession.NIKON_SDRAM_DEFAULT_HANDLE);

        List<NikonUsbPtpSession.NikonEvent> events = NikonUsbPtpSession.parseNikonEventBlock(bb.array());
        assertEquals(2, events.size());
        assertEquals(NikonUsbPtpSession.PTP_EC_OBJECT_ADDED, events.get(0).eventCode);
        assertEquals(0x10002001, events.get(0).param);
        assertEquals(NikonUsbPtpSession.NIKON_EC_OBJECT_ADDED_IN_SDRAM, events.get(1).eventCode);
        assertEquals(NikonUsbPtpSession.NIKON_SDRAM_DEFAULT_HANDLE, events.get(1).param);
    }

    @Test
    public void parsesPtpObjectInfoNefFilenameAndSize() {
        String name = "DSC_9001.NEF";
        int numChars = name.length() + 1; // include NUL terminator
        ByteBuffer bb = ByteBuffer.allocate(53 + numChars * 2).order(ByteOrder.LITTLE_ENDIAN);
        bb.putInt(8, 28_500_000);
        bb.put(52, (byte) numChars);
        for (int i = 0; i < name.length(); i++) {
            bb.putChar(53 + i * 2, name.charAt(i));
        }
        bb.putChar(53 + name.length() * 2, '\0');

        NikonUsbPtpSession.ObjectMeta meta = NikonUsbPtpSession.parsePtpObjectInfo(bb.array());
        assertNotNull(meta);
        assertEquals("DSC_9001.NEF", meta.fileName);
        assertEquals(28_500_000L, meta.sizeBytes);
    }
}
