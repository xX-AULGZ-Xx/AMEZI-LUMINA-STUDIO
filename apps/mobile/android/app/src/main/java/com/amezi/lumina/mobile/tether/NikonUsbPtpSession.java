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
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Raw USB Bulk Nikon PTP Session (DSLR & Z-Series: D750/D850/D500/D7500/Z6/Z7/Z8/Z9/Zf/Z50/Zfc).
 *
 * Phase 108 Hardened Nikon D750 / EXPEED 4+ USB-PTP Implementation:
 *  1. Strictly prefers USB_CLASS_STILL_IMAGE (Class 6) + Interrupt-IN endpoint, clears ENDPOINT_HALT,
 *     and drains stale Android MTP bytes before GetDeviceInfo -> OpenSession.
 *  2. Android-safe 16KB bulk chunking (16384B usbdevfs cap) with ZLP (n == 0) skip, combined DATA+RESPONSE
 *     handling, and exact totalLen byte clamping (zero trailing corruption on 24MP+ .NEF files).
 *  3. Dual Event Listener: non-blocking USB Interrupt-IN (0x4002 / 0xC101) + Nikon GetEvent (0x90C7).
 *  4. Automatic DeviceBusy (0x2019) retry on GetObjectInfo / GetObject so shots never drop while
 *     Nikon D750 finishes flushing RAW/JPG to dual SD cards.
 *  5. Supports Nikon Remote Shutter (0x9207 InitiateCaptureRecInMedia + 0x100E fallback + 0x90C8 DeviceReady).
 */
public class NikonUsbPtpSession {
    static final int USB_BULK_CHUNK = 16384; // 16KB safe across all Android usbdevfs kernels

    static final int PTP_CONTAINER_COMMAND = 1;
    static final int PTP_CONTAINER_DATA = 2;
    static final int PTP_CONTAINER_RESPONSE = 3;
    static final int PTP_CONTAINER_EVENT = 4;

    // Standard PTP Opcodes & Response Codes
    static final int PTP_OC_GET_DEVICE_INFO = 0x1001;
    static final int PTP_OC_OPEN_SESSION = 0x1002;
    static final int PTP_OC_CLOSE_SESSION = 0x1003;
    static final int PTP_OC_GET_STORAGE_IDS = 0x1004;
    static final int PTP_OC_GET_OBJECT_HANDLES = 0x1007;
    static final int PTP_OC_GET_OBJECT_INFO = 0x1008;
    static final int PTP_OC_GET_OBJECT = 0x1009;
    static final int PTP_OC_INITIATE_CAPTURE = 0x100E;
    static final int PTP_RC_OK = 0x2001;
    static final int PTP_RC_SESSION_ALREADY_OPEN = 0x201E;
    static final int PTP_RC_DEVICE_BUSY = 0x2019;

    // Nikon Vendor Opcodes & Event Codes
    static final int NIKON_OC_GET_EVENT = 0x90C7;
    static final int NIKON_OC_DEVICE_READY = 0x90C8;
    static final int NIKON_OC_INITIATE_CAPTURE_REC_IN_MEDIA = 0x9207;
    static final int PTP_EC_OBJECT_ADDED = 0x4002;
    static final int NIKON_EC_OBJECT_ADDED_IN_SDRAM = 0xC101;
    static final int NIKON_SDRAM_DEFAULT_HANDLE = 0xFFFFC001;

    public static final class NikonEvent {
        public final int eventCode;
        public final int param;

        public NikonEvent(int eventCode, int param) {
            this.eventCode = eventCode;
            this.param = param;
        }
    }

    public static final class ObjectMeta {
        public final String fileName;
        public final long sizeBytes;

        public ObjectMeta(String fileName, long sizeBytes) {
            this.fileName = fileName;
            this.sizeBytes = sizeBytes;
        }
    }

    private static final class DataResult {
        final int rc;
        final byte[] data;

        DataResult(int rc, byte[] data) {
            this.rc = rc;
            this.data = data;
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
    private UsbEndpoint interruptIn;
    private int txId = 1;
    private volatile boolean nikonReady = false;
    private final Set<Integer> seenHandles = Collections.synchronizedSet(new HashSet<>());

    public NikonUsbPtpSession(
        UsbDevice device,
        UsbDeviceConnection conn,
        File incomingDir,
        TetherCallback callback,
        AtomicBoolean running
    ) {
        this(device, conn, incomingDir, callback, running, "all");
    }

    public NikonUsbPtpSession(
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
     * Runs the Nikon PTP session.
     * @return true if handled by Nikon PTP, false if camera does not support Nikon 0x90C7 (caller should fall back to MtpDevice).
     */
    public boolean run() {
        if (!claimPtpEndpoints()) {
            return false;
        }

        String camName = device.getProductName() != null ? device.getProductName() : "Nikon Camera";
        boolean sessionOpened = false;
        try {
            // 0. Clear halted pipes & drain stale Android MTP bytes
            synchronized (ioLock) {
                clearEndpointHalt(bulkOut);
                clearEndpointHalt(bulkIn);
                if (interruptIn != null) clearEndpointHalt(interruptIn);
                drainStaleBulkIn();
            }

            // 1. Wake Nikon USB-PTP pipe with GetDeviceInfo (txId = 0)
            callback.onStatusChanged("waiting", "Nikon Step 1/3: Connecting (" + camName + ")...");
            synchronized (ioLock) {
                try {
                    sendCommandWithDataIn(PTP_OC_GET_DEVICE_INFO, 0, new int[0]);
                } catch (Exception ignored) {
                }
            }

            // 2. OpenSession (sessionId = 1) with DeviceBusy retry
            callback.onStatusChanged("waiting", "Nikon Step 2/3: OpenSession...");
            int rc = 0;
            synchronized (ioLock) {
                for (int attempt = 0; attempt < 4; attempt++) {
                    rc = sendSimpleCommand(PTP_OC_OPEN_SESSION, nextTx(), new int[]{1});
                    if (rc == PTP_RC_OK || rc == PTP_RC_SESSION_ALREADY_OPEN) break;
                    if (rc != PTP_RC_DEVICE_BUSY && rc != 0) break;
                    Thread.sleep(250);
                }
            }
            if (rc != PTP_RC_OK && rc != PTP_RC_SESSION_ALREADY_OPEN) {
                return false;
            }
            sessionOpened = true;

            // 3. Verify Nikon GetEvent (0x90C7) support (with DeviceBusy retry)
            callback.onStatusChanged("waiting", "Nikon Step 3/3: Initializing PTP Event Mode...");
            DataResult probe = new DataResult(0, null);
            synchronized (ioLock) {
                for (int attempt = 0; attempt < 4; attempt++) {
                    probe = sendCommandWithDataIn(NIKON_OC_GET_EVENT, nextTx(), new int[0]);
                    if (probe.rc == PTP_RC_OK) break;
                    if (probe.rc != PTP_RC_DEVICE_BUSY) break;
                    Thread.sleep(250);
                }
            }
            if (probe.rc != PTP_RC_OK && probe.rc != PTP_RC_DEVICE_BUSY) {
                // Legacy Nikon body without 0x90C7 -> cleanly release and fall back to MtpDevice
                return false;
            }

            nikonReady = true;
            callback.onStatusChanged("listening", "Nikon PTP Ready: " + camName);

            // 4. Dual Event Loop: Interrupt-IN + Non-blocking Nikon GetEvent (0x90C7) (zero card scan!)
            while (running.get()) {
                NikonEvent irqEv = pollInterruptEvent();
                if (irqEv != null) {
                    handleNikonEvent(irqEv);
                }

                DataResult evRes;
                synchronized (ioLock) {
                    evRes = sendCommandWithDataIn(NIKON_OC_GET_EVENT, nextTx(), new int[0]);
                }
                if (evRes.rc == PTP_RC_OK && evRes.data != null && evRes.data.length >= 2) {
                    List<NikonEvent> events = parseNikonEventBlock(evRes.data);
                    for (NikonEvent ev : events) {
                        handleNikonEvent(ev);
                    }
                }
                Thread.sleep(180);
            }
            return true;
        } catch (InterruptedException ignored) {
            return true;
        } catch (Exception ex) {
            if (running.get()) {
                callback.onStatusChanged("error", "Nikon USB session ended: " + ex.getMessage());
            }
            return true;
        } finally {
            nikonReady = false;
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

    private void handleNikonEvent(NikonEvent ev) {
        if (ev.eventCode == PTP_EC_OBJECT_ADDED || ev.eventCode == NIKON_EC_OBJECT_ADDED_IN_SDRAM) {
            int handle = ev.param;
            if (handle == 0 && ev.eventCode == NIKON_EC_OBJECT_ADDED_IN_SDRAM) {
                handle = NIKON_SDRAM_DEFAULT_HANDLE;
            }
            if (handle == 0) return;
            // SDRAM handle 0xFFFFC001 is reused per shot on Nikon, so only deduplicate card handles
            if (ev.eventCode == PTP_EC_OBJECT_ADDED) {
                if (!seenHandles.add(handle)) return;
            }
            downloadNikonObject(handle, ev.eventCode == NIKON_EC_OBJECT_ADDED_IN_SDRAM);
        }
    }

    /**
     * Triggers remote shutter on Nikon D750 / DSLR / Z-Series (records to SD card + fires 0x4002 ObjectAdded).
     */
    public boolean triggerShutter() {
        if (!nikonReady || !running.get()) return false;
        synchronized (ioLock) {
            try {
                // 0x9207 InitiateCaptureRecInMedia(storageId=-1 auto, mode=0 AF+Capture)
                int rc = sendSimpleCommand(
                    NIKON_OC_INITIATE_CAPTURE_REC_IN_MEDIA,
                    nextTx(),
                    new int[]{0xFFFFFFFF, 0x00000000}
                );
                if (rc != PTP_RC_OK && rc != PTP_RC_DEVICE_BUSY) {
                    // Fallback to standard PTP InitiateCapture (0x100E)
                    rc = sendSimpleCommand(PTP_OC_INITIATE_CAPTURE, nextTx(), new int[]{0, 0});
                }
                if (rc == PTP_RC_OK || rc == PTP_RC_DEVICE_BUSY) {
                    // Brief DeviceReady (0x90C8) wait so AF/shutter settles cleanly
                    for (int i = 0; i < 12 && running.get(); i++) {
                        Thread.sleep(120);
                        int rdy = sendSimpleCommand(NIKON_OC_DEVICE_READY, nextTx(), new int[0]);
                        if (rdy == PTP_RC_OK) break;
                    }
                    return true;
                }
            } catch (Exception ignored) {
            }
            return false;
        }
    }

    /**
     * On-demand manual pull of any shots on the Nikon card not yet imported.
     */
    public int pullNewShotsOnce() {
        int pulled = 0;
        synchronized (ioLock) {
            try {
                DataResult storageRes = sendCommandWithDataIn(PTP_OC_GET_STORAGE_IDS, nextTx(), new int[0]);
                int[] storages = parseUint32Array(storageRes.data);
                for (int sid : storages) {
                    DataResult handlesRes = sendCommandWithDataIn(
                        PTP_OC_GET_OBJECT_HANDLES,
                        nextTx(),
                        new int[]{sid, 0, 0}
                    );
                    int[] handles = parseUint32Array(handlesRes.data);
                    // Pull newest handles (up to last 10 unseen) to avoid flooding on 2000-shot cards
                    int start = Math.max(0, handles.length - 10);
                    for (int i = start; i < handles.length; i++) {
                        int h = handles[i];
                        if (h == 0 || !seenHandles.add(h)) continue;
                        if (downloadNikonObjectLocked(h, false)) {
                            pulled++;
                        }
                    }
                }
            } catch (Exception ignored) {
            }
        }
        return pulled;
    }

    private NikonEvent pollInterruptEvent() {
        if (interruptIn == null) return null;
        try {
            byte[] buf = new byte[Math.max(64, interruptIn.getMaxPacketSize())];
            int n = conn.bulkTransfer(interruptIn, buf, buf.length, 30);
            if (n >= 16) {
                ByteBuffer bb = ByteBuffer.wrap(buf, 0, n).order(ByteOrder.LITTLE_ENDIAN);
                bb.getInt(); // len
                int type = bb.getShort() & 0xFFFF;
                int code = bb.getShort() & 0xFFFF;
                bb.getInt(); // txId
                int param1 = bb.getInt();
                if (type == PTP_CONTAINER_EVENT) {
                    return new NikonEvent(code, param1);
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private boolean downloadNikonObject(int handle, boolean isSdram) {
        synchronized (ioLock) {
            return downloadNikonObjectLocked(handle, isSdram);
        }
    }

    private boolean downloadNikonObjectLocked(int handle, boolean isSdram) {
        try {
            // Retry GetObjectInfo up to 6 times on DeviceBusy (0x2019) while D750 finishes flushing to SD card!
            DataResult infoRes = new DataResult(0, null);
            for (int attempt = 0; attempt < 6 && running.get(); attempt++) {
                infoRes = sendCommandWithDataIn(PTP_OC_GET_OBJECT_INFO, nextTx(), new int[]{handle});
                if (infoRes.rc == PTP_RC_OK && infoRes.data != null && infoRes.data.length >= 53) {
                    break;
                }
                if (infoRes.rc != PTP_RC_DEVICE_BUSY && infoRes.rc != 0) {
                    break;
                }
                Thread.sleep(250);
            }
            if (infoRes.rc != PTP_RC_OK || infoRes.data == null) return false;

            ObjectMeta meta = parsePtpObjectInfo(infoRes.data);
            String cleanName = meta != null ? EmbeddedFtpServer.sanitizeFileName(meta.fileName) : "";
            if (cleanName.isEmpty()) {
                cleanName = (isSdram ? "DSC_SDRAM_" : "DSC_") + System.currentTimeMillis() + ".JPG";
            }
            if (!EmbeddedFtpServer.matchesFileFilter(cleanName, fileFilter)) {
                if (isSdram) {
                    drainCommandData(PTP_OC_GET_OBJECT, nextTx(), new int[]{handle});
                }
                return false;
            }

            File tmp = new File(incomingDir, cleanName + "." + System.nanoTime() + ".amezi_tmp");
            boolean ok = false;
            for (int attempt = 0; attempt < 4 && running.get(); attempt++) {
                ok = streamCommandDataToFile(PTP_OC_GET_OBJECT, nextTx(), new int[]{handle}, tmp);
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

    private boolean claimPtpEndpoints() {
        for (int pass = 0; pass < 2; pass++) {
            for (int i = 0; i < device.getInterfaceCount(); i++) {
                UsbInterface iface = device.getInterface(i);
                if (pass == 0 && iface.getInterfaceClass() != UsbConstants.USB_CLASS_STILL_IMAGE) {
                    continue;
                }
                UsbEndpoint outEp = null;
                UsbEndpoint inEp = null;
                UsbEndpoint intEp = null;
                for (int e = 0; e < iface.getEndpointCount(); e++) {
                    UsbEndpoint ep = iface.getEndpoint(e);
                    if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_BULK) {
                        if (ep.getDirection() == UsbConstants.USB_DIR_OUT) outEp = ep;
                        else if (ep.getDirection() == UsbConstants.USB_DIR_IN) inEp = ep;
                    } else if (ep.getType() == UsbConstants.USB_ENDPOINT_XFER_INT
                        && ep.getDirection() == UsbConstants.USB_DIR_IN) {
                        intEp = ep;
                    }
                }
                if (outEp != null && inEp != null && conn.claimInterface(iface, true)) {
                    this.ptpInterface = iface;
                    this.bulkOut = outEp;
                    this.bulkIn = inEp;
                    this.interruptIn = intEp;
                    return true;
                }
            }
        }
        return false;
    }

    private void clearEndpointHalt(UsbEndpoint ep) {
        if (ep == null) return;
        try {
            conn.controlTransfer(0x02, 0x01, 0, ep.getAddress(), null, 0, 1000);
        } catch (Exception ignored) {
        }
    }

    private void drainStaleBulkIn() {
        byte[] tmp = new byte[USB_BULK_CHUNK];
        for (int i = 0; i < 4; i++) {
            int n = conn.bulkTransfer(bulkIn, tmp, tmp.length, 40);
            if (n <= 0) break;
        }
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

    private DataResult sendCommandWithDataIn(int opcode, int tx, int[] params) throws IOException {
        byte[] cmd = CanonEosUsbPtpSession.buildCommandPacket(opcode, tx, params);
        int sent = conn.bulkTransfer(bulkOut, cmd, cmd.length, 3000);
        if (sent < 0) throw new IOException("USB bulk OUT failed for 0x" + Integer.toHexString(opcode));

        byte[] buf = new byte[USB_BULK_CHUNK];
        int n = readNonZlpChunk(buf, 5000);
        if (n < 12) return new DataResult(0, null);

        ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
        long totalLen = hdr.getInt() & 0xFFFFFFFFL;
        int type = hdr.getShort() & 0xFFFF;
        int code = hdr.getShort() & 0xFFFF;

        if (type == PTP_CONTAINER_RESPONSE) {
            return new DataResult(code, new byte[0]);
        }
        if (type != PTP_CONTAINER_DATA) {
            return new DataResult(0, null);
        }

        ByteArrayOutputStream payload = new ByteArrayOutputStream();
        int firstBytes = (int) Math.min(n - 12, Math.max(0, totalLen - 12));
        if (firstBytes > 0) payload.write(buf, 12, firstBytes);
        long readSoFar = n;
        int embeddedRc = (n > totalLen && (n - (int) totalLen) >= 12)
            ? tryReadEmbeddedResponse(buf, (int) totalLen)
            : -1;

        while (readSoFar < totalLen) {
            int r = conn.bulkTransfer(bulkIn, buf, buf.length, 5000);
            if (r <= 0) break;
            long remaining = totalLen - readSoFar;
            int toWrite = (int) Math.min(r, remaining);
            if (toWrite > 0) payload.write(buf, 0, toWrite);
            if (r > remaining && (r - (int) remaining) >= 12) {
                embeddedRc = tryReadEmbeddedResponse(buf, (int) remaining);
            }
            readSoFar += r;
        }
        int rc = embeddedRc >= 0 ? embeddedRc : readResponseCode();
        return new DataResult(rc, payload.toByteArray());
    }

    /**
     * Streams a large PTP Data-IN response (e.g. 24-50MB Nikon .NEF) directly to disk
     * using Android-safe 16KB chunks with exact totalLen clamping and ZLP handling.
     */
    private boolean streamCommandDataToFile(int opcode, int tx, int[] params, File outFile) throws IOException {
        byte[] cmd = CanonEosUsbPtpSession.buildCommandPacket(opcode, tx, params);
        int sent = conn.bulkTransfer(bulkOut, cmd, cmd.length, 4000);
        if (sent < 0) return false;

        byte[] buf = new byte[USB_BULK_CHUNK];
        int n = readNonZlpChunk(buf, 12000);
        if (n < 12) return false;

        ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
        long totalLen = hdr.getInt() & 0xFFFFFFFFL;
        int type = hdr.getShort() & 0xFFFF;
        if (type != PTP_CONTAINER_DATA || totalLen <= 12) {
            return false;
        }

        int embeddedRc = -1;
        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            int firstBytes = (int) Math.min(n - 12, totalLen - 12);
            if (firstBytes > 0) {
                fos.write(buf, 12, firstBytes);
            }
            long readSoFar = n;
            if (n > totalLen && (n - (int) totalLen) >= 12) {
                embeddedRc = tryReadEmbeddedResponse(buf, (int) totalLen);
            }
            while (readSoFar < totalLen && running.get()) {
                int r = conn.bulkTransfer(bulkIn, buf, buf.length, 12000);
                if (r <= 0) break;
                long remaining = totalLen - readSoFar;
                int toWrite = (int) Math.min(r, remaining);
                if (toWrite > 0) fos.write(buf, 0, toWrite);
                if (r > remaining && (r - (int) remaining) >= 12) {
                    embeddedRc = tryReadEmbeddedResponse(buf, (int) remaining);
                }
                readSoFar += r;
            }
            fos.flush();
            int rc = embeddedRc >= 0 ? embeddedRc : readResponseCode();
            return rc == PTP_RC_OK && readSoFar >= totalLen;
        }
    }

    private void drainCommandData(int opcode, int tx, int[] params) {
        try {
            byte[] cmd = CanonEosUsbPtpSession.buildCommandPacket(opcode, tx, params);
            if (conn.bulkTransfer(bulkOut, cmd, cmd.length, 4000) < 0) return;

            byte[] buf = new byte[USB_BULK_CHUNK];
            int n = readNonZlpChunk(buf, 10000);
            if (n < 12) return;
            ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
            long totalLen = hdr.getInt() & 0xFFFFFFFFL;
            int type = hdr.getShort() & 0xFFFF;
            if (type != PTP_CONTAINER_DATA) return;

            long readSoFar = n;
            boolean gotResp = (n > totalLen && tryReadEmbeddedResponse(buf, (int) totalLen) >= 0);
            while (readSoFar < totalLen && running.get()) {
                int r = conn.bulkTransfer(bulkIn, buf, buf.length, 10000);
                if (r <= 0) break;
                long remaining = totalLen - readSoFar;
                if (r > remaining && tryReadEmbeddedResponse(buf, (int) remaining) >= 0) {
                    gotResp = true;
                }
                readSoFar += r;
            }
            if (!gotResp) readResponseCode();
        } catch (Exception ignored) {
        }
    }

    private int readNonZlpChunk(byte[] buf, int timeoutMs) {
        for (int i = 0; i < 4; i++) {
            int n = conn.bulkTransfer(bulkIn, buf, buf.length, timeoutMs);
            if (n != 0) return n;
        }
        return 0;
    }

    private static int tryReadEmbeddedResponse(byte[] buf, int offset) {
        if (offset < 0 || offset + 12 > buf.length) return -1;
        ByteBuffer rh = ByteBuffer.wrap(buf, offset, 12).order(ByteOrder.LITTLE_ENDIAN);
        rh.getInt();
        int rType = rh.getShort() & 0xFFFF;
        int rCode = rh.getShort() & 0xFFFF;
        return rType == PTP_CONTAINER_RESPONSE ? rCode : -1;
    }

    private int readResponseCode() throws IOException {
        byte[] buf = new byte[512];
        int n = readNonZlpChunk(buf, 4000);
        if (n < 12) throw new IOException("No PTP response packet");
        ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
        hdr.getInt(); // length
        hdr.getShort(); // type
        return hdr.getShort() & 0xFFFF;
    }

    /**
     * Parses Nikon GetEvent (0x90C7) payload:
     *   uint16 count
     *   repeat count times:
     *     uint16 eventCode (e.g. 0x4002 ObjectAdded, 0xC101 ObjectAddedInSDRAM)
     *     uint32 param     (object handle)
     */
    public static List<NikonEvent> parseNikonEventBlock(byte[] data) {
        List<NikonEvent> out = new ArrayList<>();
        if (data == null || data.length < 2) return out;
        ByteBuffer bb = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        int count = bb.getShort() & 0xFFFF;
        for (int i = 0; i < count && bb.remaining() >= 6; i++) {
            int code = bb.getShort() & 0xFFFF;
            int param = bb.getInt();
            out.add(new NikonEvent(code, param));
        }
        return out;
    }

    /**
     * Parses standard PTP ObjectInfo dataset (0x1008):
     *   offset 8:  uint32 objectCompressedSize
     *   offset 52: PTP String filename (uint8 numChars + UTF-16LE chars including NUL)
     */
    public static ObjectMeta parsePtpObjectInfo(byte[] data) {
        if (data == null || data.length < 53) return null;
        ByteBuffer bb = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        long size = bb.getInt(8) & 0xFFFFFFFFL;
        int numChars = data[52] & 0xFF;
        if (numChars <= 0 || 53 + numChars * 2 > data.length) {
            return new ObjectMeta("", size);
        }
        StringBuilder sb = new StringBuilder(numChars);
        for (int i = 0; i < numChars; i++) {
            char ch = bb.getChar(53 + i * 2);
            if (ch == 0) break;
            sb.append(ch);
        }
        return new ObjectMeta(sb.toString().trim(), size);
    }

    public static int[] parseUint32Array(byte[] data) {
        if (data == null || data.length < 4) return new int[0];
        ByteBuffer bb = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        int count = bb.getInt();
        if (count <= 0) return new int[0];
        int safeCount = Math.min(count, (data.length - 4) / 4);
        int[] out = new int[safeCount];
        for (int i = 0; i < safeCount; i++) {
            out[i] = bb.getInt();
        }
        return out;
    }
}
