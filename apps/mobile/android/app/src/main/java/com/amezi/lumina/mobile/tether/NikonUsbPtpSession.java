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
 * Why Nikon needs a dedicated PTP session instead of generic MtpDevice:
 *  1. Android MtpDevice drops Nikon vendor event 0xC101 (ObjectAddedInSDRAM) and often times out on readEvent().
 *  2. Falling back to polling getObjectHandles() across a full SD/CFexpress card stalls Nikon shutters.
 *  3. Nikon's vendor GetEvent (0x90C7) is non-blocking, zero-card-scan, and immediately reports both:
 *     - 0x4002 (PTP_EC_OBJECT_ADDED) for card-saved shots
 *     - 0xC101 (NIKON_EC_OBJECT_ADDED_IN_SDRAM) for SDRAM live-buffer shots
 *  4. Streams GetObject (0x1009) directly to disk so 50MB+ Z8/Z9/D850 .NEF files never OOM Android RAM.
 */
public class NikonUsbPtpSession {
    static final int PTP_CONTAINER_COMMAND = 1;
    static final int PTP_CONTAINER_DATA = 2;
    static final int PTP_CONTAINER_RESPONSE = 3;

    // Standard PTP Opcodes & Response Codes
    static final int PTP_OC_GET_DEVICE_INFO = 0x1001;
    static final int PTP_OC_OPEN_SESSION = 0x1002;
    static final int PTP_OC_CLOSE_SESSION = 0x1003;
    static final int PTP_OC_GET_STORAGE_IDS = 0x1004;
    static final int PTP_OC_GET_OBJECT_HANDLES = 0x1007;
    static final int PTP_OC_GET_OBJECT_INFO = 0x1008;
    static final int PTP_OC_GET_OBJECT = 0x1009;
    static final int PTP_RC_OK = 0x2001;
    static final int PTP_RC_SESSION_ALREADY_OPEN = 0x201E;
    static final int PTP_RC_DEVICE_BUSY = 0x2019;

    // Nikon Vendor Opcodes & Event Codes
    static final int NIKON_OC_GET_EVENT = 0x90C7;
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
            // 1. OpenSession (txId = 0)
            int rc;
            synchronized (ioLock) {
                rc = sendSimpleCommand(PTP_OC_OPEN_SESSION, 0, new int[]{1});
            }
            if (rc != PTP_RC_OK && rc != PTP_RC_SESSION_ALREADY_OPEN) {
                return false;
            }
            sessionOpened = true;

            // 2. Verify Nikon GetEvent (0x90C7) support via one probe call
            byte[] probe;
            synchronized (ioLock) {
                probe = sendCommandWithDataIn(NIKON_OC_GET_EVENT, nextTx(), new int[0]);
            }
            if (probe == null) {
                // Legacy Nikon body without 0x90C7 -> cleanly release and fall back to MtpDevice
                return false;
            }

            // Snapshot current handles once on connect? NO — avoid scanning huge cards!
            // Instead we rely on live 0x4002 / 0xC101 events from this point onward.
            callback.onStatusChanged(
                "listening",
                "Nikon PTP Event Mode: " + camName
            );

            // 3. Non-blocking Nikon GetEvent (0x90C7) loop (zero card scan, shutter 100% free)
            while (running.get()) {
                byte[] evData;
                synchronized (ioLock) {
                    evData = sendCommandWithDataIn(NIKON_OC_GET_EVENT, nextTx(), new int[0]);
                }
                if (evData != null && evData.length >= 2) {
                    List<NikonEvent> events = parseNikonEventBlock(evData);
                    for (NikonEvent ev : events) {
                        if (ev.eventCode == PTP_EC_OBJECT_ADDED || ev.eventCode == NIKON_EC_OBJECT_ADDED_IN_SDRAM) {
                            int handle = ev.param;
                            if (handle == 0 && ev.eventCode == NIKON_EC_OBJECT_ADDED_IN_SDRAM) {
                                handle = NIKON_SDRAM_DEFAULT_HANDLE;
                            }
                            if (handle == 0) continue;
                            // SDRAM handle 0xFFFFC001 is reused per shot on Nikon, so only deduplicate card handles
                            if (ev.eventCode == PTP_EC_OBJECT_ADDED) {
                                if (!seenHandles.add(handle)) continue;
                            }
                            downloadNikonObject(handle, ev.eventCode == NIKON_EC_OBJECT_ADDED_IN_SDRAM);
                        }
                    }
                }
                Thread.sleep(240);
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
     * On-demand manual pull of any shots on the Nikon card not yet imported.
     */
    public int pullNewShotsOnce() {
        int pulled = 0;
        synchronized (ioLock) {
            try {
                byte[] storageBytes = sendCommandWithDataIn(PTP_OC_GET_STORAGE_IDS, nextTx(), new int[0]);
                int[] storages = parseUint32Array(storageBytes);
                for (int sid : storages) {
                    byte[] handlesBytes = sendCommandWithDataIn(
                        PTP_OC_GET_OBJECT_HANDLES,
                        nextTx(),
                        new int[]{sid, 0, 0}
                    );
                    int[] handles = parseUint32Array(handlesBytes);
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

    private boolean downloadNikonObject(int handle, boolean isSdram) {
        synchronized (ioLock) {
            return downloadNikonObjectLocked(handle, isSdram);
        }
    }

    private boolean downloadNikonObjectLocked(int handle, boolean isSdram) {
        try {
            byte[] infoBytes = sendCommandWithDataIn(PTP_OC_GET_OBJECT_INFO, nextTx(), new int[]{handle});
            ObjectMeta meta = parsePtpObjectInfo(infoBytes);
            String cleanName = meta != null ? EmbeddedFtpServer.sanitizeFileName(meta.fileName) : "";
            if (cleanName.isEmpty()) {
                cleanName = (isSdram ? "DSC_SDRAM_" : "DSC_") + System.currentTimeMillis() + ".JPG";
            }
            if (!EmbeddedFtpServer.matchesFileFilter(cleanName, fileFilter)) {
                return false;
            }

            File tmp = new File(incomingDir, cleanName + "." + System.nanoTime() + ".amezi_tmp");
            boolean ok = streamCommandDataToFile(PTP_OC_GET_OBJECT, nextTx(), new int[]{handle}, tmp);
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
        if (type != PTP_CONTAINER_DATA) {
            return null;
        }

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

    /**
     * Streams a large PTP Data-IN response (e.g. 50MB Nikon .NEF) directly to disk
     * without holding the entire file in Android JVM heap memory.
     */
    private boolean streamCommandDataToFile(int opcode, int tx, int[] params, File outFile) throws IOException {
        byte[] cmd = CanonEosUsbPtpSession.buildCommandPacket(opcode, tx, params);
        int sent = conn.bulkTransfer(bulkOut, cmd, cmd.length, 4000);
        if (sent < 0) return false;

        byte[] buf = new byte[65536]; // Keep <= 64KB (Android usbdevfs bulkTransfer limit)
        int n = conn.bulkTransfer(bulkIn, buf, buf.length, 10000);
        if (n < 12) return false;

        ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
        long totalLen = hdr.getInt() & 0xFFFFFFFFL;
        int type = hdr.getShort() & 0xFFFF;
        if (type != PTP_CONTAINER_DATA || totalLen <= 12) {
            return false;
        }

        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            if (n > 12) {
                fos.write(buf, 12, n - 12);
            }
            long readSoFar = n;
            while (readSoFar < totalLen && running.get()) {
                int r = conn.bulkTransfer(bulkIn, buf, buf.length, 10000);
                if (r <= 0) break;
                fos.write(buf, 0, r);
                readSoFar += r;
            }
            fos.flush();
            int rc = readResponseCode();
            return rc == PTP_RC_OK && readSoFar >= totalLen;
        }
    }

    private int readResponseCode() throws IOException {
        byte[] buf = new byte[512];
        int n = conn.bulkTransfer(bulkIn, buf, buf.length, 4000);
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
