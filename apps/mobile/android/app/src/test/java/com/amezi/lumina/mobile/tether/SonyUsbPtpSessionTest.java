package com.amezi.lumina.mobile.tether;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

public class SonyUsbPtpSessionTest {

    @Test
    public void parsesObjectInMemoryFrom9209Blob() {
        // Noise header + propCode=0xD215 (15 D2), dataType=0x0004 (04 00), getSet=0, isEnable=1, default=00 00, current=0x8001 (01 80)
        byte[] blob = new byte[]{
            0x01, 0x00, 0x00, 0x00,
            0x15, (byte) 0xD2, 0x04, 0x00, 0x00, 0x01, 0x00, 0x00, 0x01, (byte) 0x80
        };
        int val = SonyUsbPtpSession.parseObjectInMemoryFrom9209(blob);
        assertEquals(0x8001, val);

        // Idle state (0x0000)
        byte[] idle = new byte[]{
            0x15, (byte) 0xD2, 0x04, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00
        };
        assertEquals(0x0000, SonyUsbPtpSession.parseObjectInMemoryFrom9209(idle));
    }

    @Test
    public void parsesObjectInMemoryFrom1015PropValue() {
        assertEquals(0x8002, SonyUsbPtpSession.parseObjectInMemoryFrom1015(new byte[]{0x02, (byte) 0x80}));
        assertEquals(0, SonyUsbPtpSession.parseObjectInMemoryFrom1015(new byte[]{0x00, 0x00}));
    }
}
