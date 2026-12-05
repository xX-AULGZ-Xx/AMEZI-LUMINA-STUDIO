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
 * Phase 84 Hardened USB-PTP Implementation:
 *  1. Strictly prefers USB Interface Class 6 (USB_CLASS_STILL_IMAGE / PTP) over Audio/Composite interfaces.
 *  2. Unified DATA + RESPONSE container reader (handles optional DATA packets during 0x9201/0x9202 and combined USB transfers).
 *  3. Exact Sony USB Boot & 3-Phase SDIO Handshake:
 *       GetDeviceInfo (0x1001) -> OpenSession (0x1002) ->
 *       0x9201([1,0,0]) -> 0x9201([2,0,0]) -> 0x9202([0x12C] / [0xC8]) -> 0x9201([3,0,0])
 *     with automatic DeviceBusy (0x2019) retry -> transitions `-PC-` from ORANGE to WHITE!
 *  4. Streams RAW (.ARW) / JPEG from Sony RAM handle 0xFFFFC001 in 64KB chunks (zero OOM) + Remote Shutter (0x9207).
 */
public class SonyUsbPtpSession {
    static final int PTP_CONTAINER_COMMAND = 1;
    static final int PTP_CONTAINER_DATA = 2;
    static final int PTP_CONTAINER_RESPONSE = 3;

    // Standard PTP Opcodes & Response Codes
    static final int PTP_OC_GET_DEVICE_INFO = 0x1001;
    static final int PTP_OC_OPEN_SESSION = 0x1002;
    static final int PTP_OC_CLOSE_SESSION = 0x1003;
    static final int PTP_OC_GET_OBJECT_INFO = 0x1008;
    static final int PTP_OC_GET_OBJECT = 0x1009;
    static final int PTP_OC_GET_DEVICE_PROP_VALUE = 0x1015;
    static final int PTP_RC_OK = 0x2001;
    static final int PTP_RC_ACCESS_DENIED = 0x200F;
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

    private static final class PtpResult {
        final int rc;
        final byte[] data;

        PtpResult(int rc, byte[] data) {
            this.rc = rc;
            this.data = data != null ? data : new byte[0];
        }
    }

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
    private volatile String lastDiagnostic = "";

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

    public String getLastDiagnostic() {
        return lastDiagnostic;
    }

    /**
     * Runs the Sony PC Remote SDIO session.
     * @return true if handled by Sony SDIO, false if camera is in MTP mode (caller should fall back to MtpDevice).
     */
    public boolean run() {
        if (!claimPtpEndpoints()) {
            lastDiagnostic = "No USB PTP interface";
            return false;
        }

        String camName = device.getProductName() != null ? device.getProductName() : "Sony Camera";
        boolean sessionOpened = false;
        try {
            // 1. Wake Sony USB-PTP pipe with GetDeviceInfo (txId = 0)
            synchronized (ioLock) {
                try {
                    sendPtpCommand(PTP_OC_GET_DEVICE_INFO, 0, new int[0], 3000);
                } catch (Exception ignored) {
                }
            }

            // 2. OpenSession (txId = 1, sessionId = 1) — if SessionAlreadyOpen (0x201E), reset cleanly first!
            PtpResult openRes;
            synchronized (ioLock) {
                openRes = sendPtpWithRetry(PTP_OC_OPEN_SESSION, new int[]{1}, 4000, 3);
                if (openRes.rc == PTP_RC_SESSION_ALREADY_OPEN) {
                    try {
                        sendPtpCommand(PTP_OC_CLOSE_SESSION, nextTx(), new int[0], 2000);
                        Thread.sleep(150);
                        openRes = sendPtpWithRetry(PTP_OC_OPEN_SESSION, new int[]{1}, 4000, 3);
                    } catch (Exception ignored) {
                    }
                }
            }
            if (openRes.rc != PTP_RC_OK && openRes.rc != PTP_RC_SESSION_ALREADY_OPEN) {
                lastDiagnostic = "OpenSession rc=0x" + Integer.toHexString(openRes.rc);
                return false;
            }
            sessionOpened = true;

            // 3. Sony 3-Phase SDIO Handshake (turns -PC- from ORANGE to WHITE)
            if (!performSonySdioHandshake()) {
                return false;
            }
            sdioReady = true;
            callback.onStatusChanged("listening", "Sony PC Remote Active (-PC- Ready): " + camName);

            // 4. Poll ObjectInMemory (0xD215 >= 0x8000) and stream RAM handle 0xFFFFC001
            while (running.get()) {
                int objInMem = pollObjectInMemory();
                if ((objInMem & 0x8000) != 0) {
                    downloadRamShot();
                    continue;
                }
                Thread.sleep(180);
            }
            return true;
        } catch (InterruptedException ignored) {
            return true;
        } catch (Exception ex) {
            lastDiagnostic = "Exception: " + ex.getMessage();
            if (running.get()) {
                callback.onStatusChanged("error", "Sony USB session ended: " + ex.getMessage());
            }
            return true;
        } finally {
            sdioReady = false;
            if (sessionOpened) {
                try {
                    synchronized (ioLock) {
                        sendPtpCommand(PTP_OC_CLOSE_SESSION, nextTx(), new int[0], 2000);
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
                callback.onStatusChanged(
                    "waiting",
                    "Sony Pairing: Press OK / Confirm on camera LCD if prompted..."
                );

                // Phase 1: SDIO_Connect(1, 0, 0) — allow up to ~30s while user presses OK on Sony LCD
                PtpResult r1 = sendPtpPairingWait(SONY_OC_SDIO_CONNECT, new int[]{1, 0, 0}, 8000, 40);
                if (r1.rc != PTP_RC_OK) {
                    lastDiagnostic = "0x9201(1) rc=0x" + Integer.toHexString(r1.rc);
                    return false;
                }

                // Phase 2: SDIO_Connect(2, 0, 0)
                PtpResult r2 = sendPtpPairingWait(SONY_OC_SDIO_CONNECT, new int[]{2, 0, 0}, 8000, 30);
                if (r2.rc != PTP_RC_OK) {
                    lastDiagnostic = "0x9201(2) rc=0x" + Integer.toHexString(r2.rc);
                    return false;
                }

                // Query Sony Extended Device Info: try v300 (0x012C, 1 param) first, then v200 (0x00C8, 1 param)
                PtpResult rExt = sendPtpWithRetry(SONY_OC_SDIO_GET_EXT_DEV_INFO, new int[]{0x0000012C}, 6000, 3);
                if (rExt.rc != PTP_RC_OK) {
                    rExt = sendPtpWithRetry(SONY_OC_SDIO_GET_EXT_DEV_INFO, new int[]{0x000000C8}, 6000, 3);
                }
                if (rExt.rc != PTP_RC_OK) {
                    sendPtpWithRetry(SONY_OC_SDIO_GET_EXT_DEV_INFO, new int[]{0x000000C8, 0, 0}, 6000, 2);
                }

                // Phase 3: SDIO_Connect(3, 0, 0) — camera may show Pairing confirmation dialog here!
                PtpResult r3 = sendPtpPairingWait(SONY_OC_SDIO_CONNECT, new int[]{3, 0, 0}, 8000, 40);
                if (r3.rc != PTP_RC_OK) {
                    lastDiagnostic = "0x9201(3) rc=0x" + Integer.toHexString(r3.rc);
                    return false;
                }

                lastDiagnostic = "SDIO Ready";
                return true;
            } catch (Exception ex) {
                lastDiagnostic = "Handshake err: " + ex.getMessage();
                return false;
            }
        }
    }

    /**
     * Waits patiently (up to ~30s) for the photographer to press OK / Confirm Pairing on the Sony LCD
     * when the camera returns DeviceBusy (0x2019), AccessDenied (0x200F), or blocks waiting for confirmation.
     */
    private PtpResult sendPtpPairingWait(int opcode, int[] params, int timeoutMs, int maxAttempts)
        throws IOException, InterruptedException {
        PtpResult last = new PtpResult(0, new byte[0]);
        for (int i = 0; i < maxAttempts && running.get(); i++) {
            last = sendPtpCommand(opcode, nextTx(), params, timeoutMs);
            if (last.rc == PTP_RC_OK || last.rc == PTP_RC_SESSION_ALREADY_OPEN) {
                return last;
            }
            // Retry while camera is waiting for user to press OK on LCD
            if (last.rc == PTP_RC_DEVICE_BUSY || last.rc == PTP_RC_ACCESS_DENIED || last.rc == 0) {
                Thread.sleep(500);
                continue;
            }
            // Definitive unsupported opcode (e.g. 0x2005 OperationNotSupported in MTP mode) -> stop immediately
            return last;
        }
        return last;
    }

    private int pollObjectInMemory() {
        synchronized (ioLock) {
            try {
                // 1. Primary Sony Alpha / ZV / FX method: SDIO_GetAllExtDevicePropInfo (0x9209)
                PtpResult r = sendPtpCommand(SONY_OC_SDIO_GET_ALL_EXT_PROP_INFO, nextTx(), new int[]{0, 0}, 4000);
                if (r.rc == PTP_RC_OK && r.data.length >= 10) {
                    int val = parseObjectInMemoryFrom9209(r.data);
                    if (val >= 0) return val;
                }
                // 2. Fallback: standard GetDevicePropValue (0x1015) for 0xD215
                PtpResult p = sendPtpCommand(
                    PTP_OC_GET_DEVICE_PROP_VALUE,
                    nextTx(),
                    new int[]{SONY_PROP_OBJECT_IN_MEMORY},
                    4000
                );
                if (p.rc == PTP_RC_OK && p.data.length >= 2) {
                    return parseObjectInMemoryFrom1015(p.data);
                }
            } catch (Exception ignored) {
            }
            return 0;
        }
    }

    private boolean downloadRamShot() {
        synchronized (ioLock) {
            try {
                PtpResult infoRes = sendPtpWithRetry(
                    PTP_OC_GET_OBJECT_INFO,
                    new int[]{SONY_RAM_OBJECT_HANDLE},
                    6000,
                    6
                );
                if (infoRes.rc != PTP_RC_OK || infoRes.data.length < 53) return false;

                NikonUsbPtpSession.ObjectMeta meta = NikonUsbPtpSession.parsePtpObjectInfo(infoRes.data);
                String cleanName = meta != null ? EmbeddedFtpServer.sanitizeFileName(meta.fileName) : "";
                if (cleanName.isEmpty()) {
                    cleanName = "DSC_" + System.currentTimeMillis() + ".JPG";
                }

                // If filtered out by fileFilter (e.g. JPEG Only skipping .ARW), still drain 0xFFFFC001
                // so Sony's RAM buffer clears and never stalls subsequent shots!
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

    /**
     * Pass 1: Strictly claim USB_CLASS_STILL_IMAGE (class 6 = PTP/MTP).
     * Pass 2: Fallback to any interface with Bulk OUT + Bulk IN.
     */
    private boolean claimPtpEndpoints() {
        for (int pass = 0; pass < 2; pass++) {
            for (int i = 0; i < device.getInterfaceCount(); i++) {
                UsbInterface iface = device.getInterface(i);
                if (pass == 0 && iface.getInterfaceClass() != UsbConstants.USB_CLASS_STILL_IMAGE) {
                    continue;
                }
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
        }
        return false;
    }

    private int nextTx() {
        int cur = txId++;
        if (txId <= 0) txId = 1;
        return cur;
    }

    private PtpResult sendPtpWithRetry(int opcode, int[] params, int timeoutMs, int maxAttempts)
        throws IOException, InterruptedException {
        PtpResult last = new PtpResult(0, new byte[0]);
        for (int i = 0; i < maxAttempts; i++) {
            last = sendPtpCommand(opcode, nextTx(), params, timeoutMs);
            if (last.rc == PTP_RC_OK || last.rc == PTP_RC_SESSION_ALREADY_OPEN) {
                return last;
            }
            if (last.rc != PTP_RC_DEVICE_BUSY && last.rc != 0) {
                return last;
            }
            Thread.sleep(250);
        }
        return last;
    }

    /**
     * Unified PTP command executor: sends COMMAND container, then transparently consumes
     * optional DATA container(s) until the final RESPONSE container arrives.
     */
    private PtpResult sendPtpCommand(int opcode, int tx, int[] params, int timeoutMs) throws IOException {
        byte[] cmd = CanonEosUsbPtpSession.buildCommandPacket(opcode, tx, params);
        int sent = conn.bulkTransfer(bulkOut, cmd, cmd.length, timeoutMs);
        if (sent < 0) throw new IOException("USB bulk OUT failed for 0x" + Integer.toHexString(opcode));

        byte[] buf = new byte[65536];
        ByteArrayOutputStream dataOut = new ByteArrayOutputStream();

        for (int guard = 0; guard < 16; guard++) {
            int n = conn.bulkTransfer(bulkIn, buf, buf.length, timeoutMs);
            if (n < 12) return new PtpResult(0, dataOut.toByteArray());

            ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
            long totalLen = hdr.getInt() & 0xFFFFFFFFL;
            int type = hdr.getShort() & 0xFFFF;
            int code = hdr.getShort() & 0xFFFF;

            if (type == PTP_CONTAINER_RESPONSE) {
                return new PtpResult(code, dataOut.toByteArray());
            }

            if (type == PTP_CONTAINER_DATA) {
                int firstDataBytes = (int) Math.min(n - 12, Math.max(0, totalLen - 12));
                if (firstDataBytes > 0) {
                    dataOut.write(buf, 12, firstDataBytes);
                }
                long readSoFar = n;
                // Handle case where RESPONSE arrived appended inside the same bulk read after DATA
                if (totalLen > 0 && n > totalLen && n - (int) totalLen >= 12) {
                    int respOff = (int) totalLen;
                    ByteBuffer rh = ByteBuffer.wrap(buf, respOff, 12).order(ByteOrder.LITTLE_ENDIAN);
                    rh.getInt();
                    int rType = rh.getShort() & 0xFFFF;
                    int rCode = rh.getShort() & 0xFFFF;
                    if (rType == PTP_CONTAINER_RESPONSE) {
                        return new PtpResult(rCode, dataOut.toByteArray());
                    }
                }
                while (readSoFar < totalLen) {
                    int r = conn.bulkTransfer(bulkIn, buf, buf.length, timeoutMs);
                    if (r <= 0) break;
                    int toWrite = (int) Math.min(r, totalLen - readSoFar);
                    if (toWrite > 0) dataOut.write(buf, 0, toWrite);
                    readSoFar += r;
                }
                // Next loop iteration reads the RESPONSE container
                continue;
            }
        }
        return new PtpResult(0, dataOut.toByteArray());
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

    private boolean streamCommandDataToFile(int opcode, int tx, int[] params, File outFile) throws IOException {
        byte[] cmd = CanonEosUsbPtpSession.buildCommandPacket(opcode, tx, params);
        int sent = conn.bulkTransfer(bulkOut, cmd, cmd.length, 4000);
        if (sent < 0) return false;

        byte[] buf = new byte[65536]; // Keep <= 64KB (Android usbdevfs bulkTransfer limit)
        int n = conn.bulkTransfer(bulkIn, buf, buf.length, 15000);
        if (n < 12) return false;

        ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
        long totalLen = hdr.getInt() & 0xFFFFFFFFL;
        int type = hdr.getShort() & 0xFFFF;
        if (type != PTP_CONTAINER_DATA || totalLen <= 12) return false;

        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            int firstBytes = (int) Math.min(n - 12, totalLen - 12);
            if (firstBytes > 0) fos.write(buf, 12, firstBytes);
            long readSoFar = n;
            while (readSoFar < totalLen && running.get()) {
                int r = conn.bulkTransfer(bulkIn, buf, buf.length, 15000);
                if (r <= 0) break;
                int toWrite = (int) Math.min(r, totalLen - readSoFar);
                if (toWrite > 0) fos.write(buf, 0, toWrite);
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
