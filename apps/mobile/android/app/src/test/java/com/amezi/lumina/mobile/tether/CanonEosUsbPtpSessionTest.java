package com.amezi.lumina.mobile.tether;

import org.junit.Test;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class CanonEosUsbPtpSessionTest {

    @Test
    public void testBuildsValidPtpCommandAndParsesCanonRequestObjectTransferEvent() {
        byte[] cmd = CanonEosUsbPtpSession.buildCommandPacket(
            CanonEosUsbPtpSession.CANON_OC_SET_REMOTE_MODE,
            2,
            new int[]{1}
        );
        assertEquals(16, cmd.length);
        ByteBuffer cb = ByteBuffer.wrap(cmd).order(ByteOrder.LITTLE_ENDIAN);
        assertEquals(16, cb.getInt(0));
        assertEquals(CanonEosUsbPtpSession.PTP_CONTAINER_COMMAND, cb.getShort(4) & 0xFFFF);
        assertEquals(CanonEosUsbPtpSession.CANON_OC_SET_REMOTE_MODE, cb.getShort(6) & 0xFFFF);
        assertEquals(2, cb.getInt(8));
        assertEquals(1, cb.getInt(12));

        // Build synthetic Canon GetEvent block containing RequestObjectTransfer (0xC1A8)
        byte[] nameBytes = "IMG_8842.CR3\0".getBytes(StandardCharsets.US_ASCII);
        int entrySize = 40 + nameBytes.length;
        ByteBuffer ev = ByteBuffer.allocate(entrySize + 8).order(ByteOrder.LITTLE_ENDIAN);
        ev.putInt(0, entrySize);
        ev.putInt(4, CanonEosUsbPtpSession.CANON_EC_REQUEST_OBJECT_TRANSFER);
        ev.putInt(8, 0x00010042); // objectHandle
        ev.putInt(32, 24_500_000); // objectSize
        ev.position(40);
        ev.put(nameBytes);
        ev.putInt(entrySize, 0); // terminator

        List<CanonEosUsbPtpSession.CanonEventObject> parsed = CanonEosUsbPtpSession.parseCanonEventBlock(ev.array());
        assertEquals(1, parsed.size());
        assertEquals(0x00010042, parsed.get(0).objectHandle);
        assertEquals(24_500_000L, parsed.get(0).objectSize);
        assertEquals("IMG_8842.CR3", parsed.get(0).fileName);
        assertTrue(parsed.get(0).requiresTransferComplete);
    }
}
