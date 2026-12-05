package com.amezi.lumina.mobile.tether;

import android.hardware.usb.UsbConstants;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbEndpoint;
import android.hardware.usb.UsbInterface;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Raw USB Bulk Sony PC Remote SDIO PTP Session (Sony Alpha A7/A9/A1/A6xxx/ZV/FX Series).
 *
 * Completes Sony's 3-phase SDIO handshake over USB-C OTG:
 *   1. OpenSession (0x1002)
 *   2. SDIO_Connect (0x9201) Phase 1 -> Phase 2 -> SDIO_GetExtDeviceInfo (0x9202) -> Phase 3
 *      (transitions `-PC-` indicator on Sony camera LCD from ORANGE to WHITE!)
 *   3. Polls SDIO_GetAllExtDevicePropInfo (0x9209) / GetDevicePropValue (0x1015) for ObjectInMemory (0xD215 >= 0x8000)
 *   4. Streams captured RAW (.ARW) / JPEG directly from Sony RAM handle 0xFFFFC001 in 64KB chunks (zero OOM)
 *   5. Supports Remote Shutter via SDIO_ControlDevice (0x9207: 0xD2C1 AF + 0xD2C2 Shutter)
 *   6. Returns false cleanly if camera is in MTP mode (0x9201 unsupported) so caller falls back to MtpDevice.
 */
public class SonyUsbPtpSession {
    static final int PTP_CONTAINER_COMMAND = 1;
    static final int PTP_CONTAINER_DATA = 2;
    static final int PTP_CONTAINER_RESPONSE = 3;

    // Standard PTP Opcodes & Response Codes
    static final int PTP_OC_OPEN_SESSION = 0x1002;
    static final int PTP_OC_CLOSE_SESSION = 0x1003;
    static final int PTP_OC_GET_OBJECT_INFO = 0x1008;
    static final int PTP_OC_GET_OBJECT = 0x1009;
    static final int PTP_OC_GET_DEVICE_PROP_VALUE = 0x1015;
    static final int PTP_RC_OK = 0x2001;
    static final int PTP_RC_DEVICE_BUSY = 0x2019;
    static final int PTP_RC_SESSION_ALREADY_OPEN = 0x201E;

    // Sony SDIO PC Remote Vendor Opcodes & Properties
    static final int SONY_OC_SDIO_CONNECT = 0x9201;
    static final int SONY_OC_SDIO_GET_EXT_DEV_INFO = 0x9202;
    static final int SONY_OC_SDIO_CONTROL_DEVICE = 0x9207;
    static final int SONY_OC_SDIO_GET_ALL_EXT_PROP_INFO = 0x9209;

    static final int SONY_PROP_OBJECT_IN_MEMORY = 0xD215;
    static final int SONY_PROP_AF_HALF_PRESS = 0xD2C1;
    static final int SONY_PROP_SHUTTER_FULL = 0xD2C2;
    static final int SONY_RAM_OBJECT_HANDLE = 0xFFFFC001;

    private final UsbDevice device;
    private final UsbDeviceConnection conn;
    private final File incomingDir;
    private final TetherCallback callback;
    private final AtomicBoolean running;
    private final String fileFilter;
    private final Object ioLock = new Object();

    private UsbInterface ptpInterface;
    private UsbEndpoint bulkOut;
    private UsbEndpoint bulkIn;
    private int txId = 1;
    private volatile boolean sdioReady = false;

    public SonyUsbPtpSession(
        UsbDevice device,
        UsbDeviceConnection conn,
        File incomingDir,
        TetherCallback callback,
        AtomicBoolean running,
        String fileFilter
    ) {
        this.device = device;
        this.conn = conn;
        this.incomingDir = incomingDir;
        this.callback = callback;
        this.running = running;
        this.fileFilter = EmbeddedFtpServer.normalizeFileFilter(fileFilter);
    }

    /**
     * Runs the Sony PC Remote SDIO session.
     * @return true if handled by Sony SDIO, false if camera is in MTP mode (caller should fall back to MtpDevice).
     */
    public boolean run() {
        if (!claimPtpEndpoints()) {
            return false;
        }

        String camName = device.getProductName() != null ? device.getProductName() : "Sony Camera";
        boolean sessionOpened = false;
        try {
            // 1. OpenSession (txId = 0)
            int rc;
            synchronized (ioLock) {
                rc = sendSimpleCommand(PTP_OC_OPEN_SESSION, 0, new int[]{1});
            }
            if (rc != PTP_RC_OK && rc != PTP_RC_SESSION_ALREADY_OPEN) {
                return false;
            }
            sessionOpened = true;

            // 2. Sony 3-Phase SDIO Handshake (turns -PC- from ORANGE to WHITE)
            if (!performSonySdioHandshake()) {
                // Camera is likely in MTP / Mass Storage mode instead of PC Remote -> fall back to MtpDevice
                return false;
            }
            sdioReady = true;
            callback.onStatusChanged("listening", "Sony PC Remote Active (-PC- Ready): " + camName);

            // 3. Poll ObjectInMemory (0xD215 >= 0x8000) and stream RAM handle 0xFFFFC001
            while (running.get()) {
                int objInMem = pollObjectInMemory();
                if ((objInMem & 0x8000) != 0) {
                    downloadRamShot();
                    // Check immediately again in case RAW+JPEG queued a second object in RAM
                    continue;
                }
                Thread.sleep(200);
            }
            return true;
        } catch (InterruptedException ignored) {
            return true;
        } catch (Exception ex) {
            if (running.get()) {
                callback.onStatusChanged("error", "Sony USB session ended: " + ex.getMessage());
            }
            return true;
        } finally {
            sdioReady = false;
            if (sessionOpened) {
                try {
                    synchronized (ioLock) {
                        sendSimpleCommand(PTP_OC_CLOSE_SESSION, nextTx(), new int[0]);
                    }
                } catch (Exception ignored) {
                }
            }
            if (ptpInterface != null) {
                try {
                    conn.releaseInterface(ptpInterface);
                } catch (Exception ignored) {
                }
            }
        }
    }

    /**
     * Triggers Sony Remote Shutter via SDIO_ControlDevice (0x9207):
     * Half-press AF (0xD2C1=2) -> Full Shutter (0xD2C2=2) -> Release both (=1).
     */
    public boolean triggerShutter() {
        if (!sdioReady || !running.get()) return false;
        synchronized (ioLock) {
            try {
                byte[] down = new byte[]{0x02, 0x00};
                byte[] up = new byte[]{0x01, 0x00};
                sendCommandWithDataOut(SONY_OC_SDIO_CONTROL_DEVICE, nextTx(), new int[]{SONY_PROP_AF_HALF_PRESS}, down);
                Thread.sleep(220);
                int rc = sendCommandWithDataOut(SONY_OC_SDIO_CONTROL_DEVICE, nextTx(), new int[]{SONY_PROP_SHUTTER_FULL}, down);
                Thread.sleep(160);
                sendCommandWithDataOut(SONY_OC_SDIO_CONTROL_DEVICE, nextTx(), new int[]{SONY_PROP_SHUTTER_FULL}, up);
                sendCommandWithDataOut(SONY_OC_SDIO_CONTROL_DEVICE, nextTx(), new int[]{SONY_PROP_AF_HALF_PRESS}, up);
                return rc == PTP_RC_OK || rc == PTP_RC_DEVICE_BUSY;
            } catch (Exception ignored) {
                return false;
            }
        }
    }

    /**
     * On-demand check & pull of any pending shot sitting in Sony RAM (0xFFFFC001).
     */
    public int pullNewShotsOnce() {
        if (!sdioReady) return 0;
        int pulled = 0;
        for (int i = 0; i < 4; i++) {
            int val = pollObjectInMemory();
            if ((val & 0x8000) == 0) break;
            if (downloadRamShot()) {
                pulled++;
            } else {
                break;
            }
        }
        return pulled;
    }

    private boolean performSonySdioHandshake() {
        synchronized (ioLock) {
            try {
                int r1 = sendSimpleCommand(SONY_OC_SDIO_CONNECT, nextTx(), new int[]{1, 0, 0});
                if (r1 != PTP_RC_OK) return false;

                int r2 = sendSimpleCommand(SONY_OC_SDIO_CONNECT, nextTx(), new int[]{2, 0, 0});
                if (r2 != PTP_RC_OK) return false;

                byte[] ext = sendCommandWithDataIn(SONY_OC_SDIO_GET_EXT_DEV_INFO, nextTx(), new int[]{0x00C8, 0, 0});
                if (ext == null) {
                    sendCommandWithDataIn(SONY_OC_SDIO_GET_EXT_DEV_INFO, nextTx(), new int[]{0x012C, 0, 0});
                }

                int r3 = sendSimpleCommand(SONY_OC_SDIO_CONNECT, nextTx(), new int[]{3, 0, 0});
                return r3 == PTP_RC_OK;
            } catch (Exception ignored) {
                return false;
            }
        }
    }

    private int pollObjectInMemory() {
        synchronized (ioLock) {
            try {
                // 1. Primary Sony Alpha / ZV / FX method: SDIO_GetAllExtDevicePropInfo (0x9209)
                byte[] blob = sendCommandWithDataIn(SONY_OC_SDIO_GET_ALL_EXT_PROP_INFO, nextTx(), new int[]{0, 0});
                if (blob != null && blob.length >= 10) {
                    int val = parseObjectInMemoryFrom9209(blob);
                    if (val >= 0) return val;
                }
                // 2. Fallback: standard GetDevicePropValue (0x1015) for 0xD215
                byte[] prop = sendCommandWithDataIn(
                    PTP_OC_GET_DEVICE_PROP_VALUE,
                    nextTx(),
                    new int[]{SONY_PROP_OBJECT_IN_MEMORY}
                );
                if (prop != null && prop.length >= 2) {
                    return parseObjectInMemoryFrom1015(prop);
                }
            } catch (Exception ignored) {
            }
            return 0;
        }
    }

    private boolean downloadRamShot() {
        synchronized (ioLock) {
            try {
                byte[] infoBytes = null;
                for (int attempt = 0; attempt < 6 && running.get(); attempt++) {
                    infoBytes = sendCommandWithDataIn(
                        PTP_OC_GET_OBJECT_INFO,
                        nextTx(),
                        new int[]{SONY_RAM_OBJECT_HANDLE}
                    );
                    if (infoBytes != null && infoBytes.length >= 53) break;
                    Thread.sleep(200);
                }
                if (infoBytes == null) return false;

                NikonUsbPtpSession.ObjectMeta meta = NikonUsbPtpSession.parsePtpObjectInfo(infoBytes);
                String cleanName = meta != null ? EmbeddedFtpServer.sanitizeFileName(meta.fileName) : "";
                if (cleanName.isEmpty()) {
                    cleanName = "DSC_" + System.currentTimeMillis() + ".JPG";
                }

                // If filtered out by fileFilter (e.g. JPEG Only skipping .ARW), we MUST still drain 0xFFFFC001
                // so Sony's camera RAM buffer clears and never stalls subsequent shots!
                if (!EmbeddedFtpServer.matchesFileFilter(cleanName, fileFilter)) {
                    drainCommandData(PTP_OC_GET_OBJECT, nextTx(), new int[]{SONY_RAM_OBJECT_HANDLE});
                    return false;
                }

                File tmp = new File(incomingDir, cleanName + "." + System.nanoTime() + ".amezi_tmp");
                boolean ok = false;
                for (int attempt = 0; attempt < 4 && running.get(); attempt++) {
                    ok = streamCommandDataToFile(PTP_OC_GET_OBJECT, nextTx(), new int[]{SONY_RAM_OBJECT_HANDLE}, tmp);
                    if (ok) break;
                    Thread.sleep(250);
                }
                if (ok && tmp.exists() && tmp.length() > 0) {
                    File dest = EmbeddedFtpServer.uniqueFile(incomingDir, cleanName);
                    if (tmp.renameTo(dest)) {
                        callback.onPhotoCaptured(dest, "usb_otg", cleanName);
                        return true;
                    }
                }
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            } catch (Exception ignored) {
            }
            return false;
        }
    }

    private boolean claimPtpEndpoints() {
        for (int i = 0; i < device.getInterfaceCount(); i++) {
            UsbInterface iface = device.getInterface(i);
            UsbEndpoint outEp = null;
            UsbEndpoint inEp = null;
            for (int e = 0; e < iface.getEndpointCount(); e++) {
                UsbEndpoint ep = iface.getEndpoint(e);
                if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                    if (ep.getDirection() == UsbConstants.USB_DIR_OUT) outEp = ep;
                    else if (ep.getDirection() == UsbConstants.USB_DIR_IN) inEp = ep;
                }
            }
            if (outEp != null && inEp != null && conn.claimInterface(iface, true)) {
                this.ptpInterface = iface;
                this.bulkOut = outEp;
                this.bulkIn = inEp;
                return true;
            }
        }
        return false;
    }

    private int nextTx() {
        int cur = txId++;
        if (txId <= 0) txId = 1;
        return cur;
    }

    private int sendSimpleCommand(int opcode, int tx, int[] params) throws IOException {
        byte[] cmd = CanonEosUsbPtpSession.buildCommandPacket(opcode, tx, params);
        int sent = conn.bulkTransfer(bulkOut, cmd, cmd.length, 3000);
        if (sent < 0) throw new IOException("USB bulk OUT failed for 0x" + Integer.toHexString(opcode));
        return readResponseCode();
    }

    private int sendCommandWithDataOut(int opcode, int tx, int[] params, byte[] payload) throws IOException {
        byte[] cmd = CanonEosUsbPtpSession.buildCommandPacket(opcode, tx, params);
        int sent = conn.bulkTransfer(bulkOut, cmd, cmd.length, 3000);
        if (sent < 0) throw new IOException("USB bulk OUT cmd failed for 0x" + Integer.toHexString(opcode));

        int totalLen = 12 + payload.length;
        ByteBuffer dataPkt = ByteBuffer.allocate(totalLen).order(ByteOrder.LITTLE_ENDIAN);
        dataPkt.putInt(totalLen);
        dataPkt.putShort((short) PTP_CONTAINER_DATA);
        dataPkt.putShort((short) opcode);
        dataPkt.putInt(tx);
        dataPkt.put(payload);
        byte[] outBytes = dataPkt.array();
        int dSent = conn.bulkTransfer(bulkOut, outBytes, outBytes.length, 3000);
        if (dSent < 0) throw new IOException("USB bulk OUT data failed for 0x" + Integer.toHexString(opcode));
        return readResponseCode();
    }

    private byte[] sendCommandWithDataIn(int opcode, int tx, int[] params) throws IOException {
        byte[] cmd = CanonEosUsbPtpSession.buildCommandPacket(opcode, tx, params);
        int sent = conn.bulkTransfer(bulkOut, cmd, cmd.length, 3000);
        if (sent < 0) throw new IOException("USB bulk OUT failed for 0x" + Integer.toHexString(opcode));

        byte[] buf = new byte[65536];
        int n = conn.bulkTransfer(bulkIn, buf, buf.length, 5000);
        if (n < 12) return null;

        ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
        long totalLen = hdr.getInt() & 0xFFFFFFFFL;
        int type = hdr.getShort() & 0xFFFF;
        int code = hdr.getShort() & 0xFFFF;

        if (type == PTP_CONTAINER_RESPONSE) {
            return (code == PTP_RC_OK || code == PTP_RC_DEVICE_BUSY) ? new byte[0] : null;
        }
        if (type != PTP_CONTAINER_DATA) return null;

        ByteArrayOutputStream payload = new ByteArrayOutputStream();
        if (n > 12) payload.write(buf, 12, n - 12);
        long readSoFar = n;
        while (readSoFar < totalLen) {
            int r = conn.bulkTransfer(bulkIn, buf, buf.length, 5000);
            if (r <= 0) break;
            payload.write(buf, 0, r);
            readSoFar += r;
        }
        int rc = readResponseCode();
        if (rc != PTP_RC_OK) return null;
        return payload.toByteArray();
    }

    private boolean streamCommandDataToFile(int opcode, int tx, int[] params, File outFile) throws IOException {
        byte[] cmd = CanonEosUsbPtpSession.buildCommandPacket(opcode, tx, params);
        int sent = conn.bulkTransfer(bulkOut, cmd, cmd.length, 4000);
        if (sent < 0) return false;

        byte[] buf = new byte[65536];
        int n = conn.bulkTransfer(bulkIn, buf, buf.length, 15000);
        if (n < 12) return false;

        ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
        long totalLen = hdr.getInt() & 0xFFFFFFFFL;
        int type = hdr.getShort() & 0xFFFF;
        if (type != PTP_CONTAINER_DATA || totalLen <= 12) return false;

        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            if (n > 12) fos.write(buf, 12, n - 12);
            long readSoFar = n;
            while (readSoFar < totalLen && running.get()) {
                int r = conn.bulkTransfer(bulkIn, buf, buf.length, 15000);
                if (r <= 0) break;
                fos.write(buf, 0, r);
                readSoFar += r;
            }
            fos.flush();
            int rc = readResponseCode();
            return rc == PTP_RC_OK && readSoFar >= totalLen;
        }
    }

    private void drainCommandData(int opcode, int tx, int[] params) {
        try {
            byte[] cmd = CanonEosUsbPtpSession.buildCommandPacket(opcode, tx, params);
            if (conn.bulkTransfer(bulkOut, cmd, cmd.length, 4000) < 0) return;

            byte[] buf = new byte[65536];
            int n = conn.bulkTransfer(bulkIn, buf, buf.length, 10000);
            if (n < 12) return;
            ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
            long totalLen = hdr.getInt() & 0xFFFFFFFFL;
            int type = hdr.getShort() & 0xFFFF;
            if (type != PTP_CONTAINER_DATA) return;

            long readSoFar = n;
            while (readSoFar < totalLen && running.get()) {
                int r = conn.bulkTransfer(bulkIn, buf, buf.length, 10000);
                if (r <= 0) break;
                readSoFar += r;
            }
            readResponseCode();
        } catch (Exception ignored) {
        }
    }

    private int readResponseCode() throws IOException {
        byte[] buf = new byte[512];
        int n = conn.bulkTransfer(bulkIn, buf, buf.length, 4000);
        if (n < 12) throw new IOException("No PTP response packet");
        ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
        hdr.getInt();
        hdr.getShort();
        return hdr.getShort() & 0xFFFF;
    }

    /**
     * Scans Sony SDIO_GetAllExtDevicePropInfo (0x9209) binary blob for property 0xD215
     * (ObjectInMemory, DataType=0x0004 uint16).
     * Layout: [0x15, 0xD2] propCode, [0x04, 0x00] dataType, [getSet], [isEnable], [factoryDefault:2], [currentValue:2]
     * Returns uint16 value (0..65535), or -1 if not found.
     */
    public static int parseObjectInMemoryFrom9209(byte[] data) {
        if (data == null || data.length < 10) return -1;
        for (int i = 0; i <= data.length - 10; i++) {
            if ((data[i] & 0xFF) == 0x15
                && (data[i + 1] & 0xFF) == 0xD2
                && (data[i + 2] & 0xFF) == 0x04
                && (data[i + 3] & 0xFF) == 0x00) {
                return (data[i + 8] & 0xFF) | ((data[i + 9] & 0xFF) << 8);
            }
        }
        return -1;
    }

    public static int parseObjectInMemoryFrom1015(byte[] data) {
        if (data == null || data.length < 2) return 0;
        return (data[0] & 0xFF) | ((data[1] & 0xFF) << 8);
    }
}
