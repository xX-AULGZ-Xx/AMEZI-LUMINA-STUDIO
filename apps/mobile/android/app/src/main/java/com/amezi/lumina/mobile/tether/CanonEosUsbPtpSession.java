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
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Raw USB Bulk Canon EOS PTP Session (Zero-BUSY Unlock for Canon EOS DSLR & R-Series on Android).
 *
 * Why android.mtp.MtpDevice blinks BUSY on Canon EOS:
 *   Standard MTP OpenSession (0x1002) puts Canon EOS into Storage Lock (blinking BUSY).
 *   Canon EOS requires vendor PTP commands over raw USB Bulk endpoints:
 *     1. OpenSession (0x1002)
 *     2. SetRemoteMode (0x9114, 1)  -> unlocks physical shutter & stops BUSY blink!
 *     3. SetEventMode  (0x9115, 1)  -> enables Canon EOS event queue
 *     4. SetDevicePropValueEx (0x9110, prop=0xD11C, val=0x03 Card+Host)
 *     5. Non-blocking GetEvent (0x9116) loop -> receives ObjectAddedEx / RequestObjectTransfer
 *     6. Chunked GetPartialObject (0x9107) / GetObject (0x1009) + TransferComplete (0x9117)
 */
public class CanonEosUsbPtpSession {
    // Standard PTP Container Types
    static final int PTP_CONTAINER_COMMAND = 1;
    static final int PTP_CONTAINER_DATA = 2;
    static final int PTP_CONTAINER_RESPONSE = 3;

    // Standard PTP Opcodes & Responses
    static final int PTP_OC_OPEN_SESSION = 0x1002;
    static final int PTP_OC_CLOSE_SESSION = 0x1003;
    static final int PTP_OC_GET_OBJECT_INFO = 0x1008;
    static final int PTP_OC_GET_OBJECT = 0x1009;
    static final int PTP_RC_OK = 0x2001;
    static final int PTP_RC_SESSION_ALREADY_OPEN = 0x201E;

    // Canon EOS Vendor PTP Opcodes
    static final int CANON_OC_GET_PARTIAL_OBJECT = 0x9107;
    static final int CANON_OC_SET_DEVICE_PROP_VALUE_EX = 0x9110;
    static final int CANON_OC_SET_REMOTE_MODE = 0x9114;
    static final int CANON_OC_SET_EVENT_MODE = 0x9115;
    static final int CANON_OC_GET_EVENT = 0x9116;
    static final int CANON_OC_TRANSFER_COMPLETE = 0x9117;
    static final int CANON_OC_CANCEL_TRANSFER = 0x9118;

    // Canon EOS Property & Event Codes
    static final int CANON_PROP_CAPTURE_DESTINATION = 0xD11C;
    static final int CANON_EC_OBJECT_ADDED_EX = 0xC181;
    static final int CANON_EC_OBJECT_ADDED_EX64 = 0xC1A7;
    static final int CANON_EC_REQUEST_OBJECT_TRANSFER = 0xC1A8;
    static final int CANON_EC_REQUEST_OBJECT_TRANSFER64 = 0xC1A9;

    public static final class CanonEventObject {
        public final int eventCode;
        public final int objectHandle;
        public final long objectSize;
        public final String fileName;
        public final boolean requiresTransferComplete;

        public CanonEventObject(int eventCode, int objectHandle, long objectSize, String fileName, boolean requiresTransferComplete) {
            this.eventCode = eventCode;
            this.objectHandle = objectHandle;
            this.objectSize = objectSize;
            this.fileName = fileName;
            this.requiresTransferComplete = requiresTransferComplete;
        }
    }

    private final UsbDevice device;
    private final UsbDeviceConnection conn;
    private final File incomingDir;
    private final TetherCallback callback;
    private final AtomicBoolean running;
    private final String fileFilter;

    private UsbInterface ptpInterface;
    private UsbEndpoint bulkOut;
    private UsbEndpoint bulkIn;
    private int txId = 1;
    private final Set<Integer> seenHandles = new HashSet<>();

    public CanonEosUsbPtpSession(
        UsbDevice device,
        UsbDeviceConnection conn,
        File incomingDir,
        TetherCallback callback,
        AtomicBoolean running
    ) {
        this(device, conn, incomingDir, callback, running, "all");
    }

    public CanonEosUsbPtpSession(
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

    public void run() {
        if (!claimPtpEndpoints()) {
            callback.onStatusChanged("error", "No USB PTP Bulk endpoints found on Canon camera");
            return;
        }

        String camName = device.getProductName() != null ? device.getProductName() : "Canon EOS";
        boolean sessionOpened = false;
        try {
            // 1. OpenSession (txId=0)
            int rc = sendSimpleCommand(PTP_OC_OPEN_SESSION, 0, new int[]{1});
            if (rc != PTP_RC_OK && rc != PTP_RC_SESSION_ALREADY_OPEN) {
                callback.onStatusChanged("error", "Canon OpenSession failed (0x" + Integer.toHexString(rc) + ")");
                return;
            }
            sessionOpened = true;

            // 2. Unlock Canon EOS shutter (stops BUSY blink immediately!)
            sendSimpleCommand(CANON_OC_SET_REMOTE_MODE, nextTx(), new int[]{1});
            sendSimpleCommand(CANON_OC_SET_EVENT_MODE, nextTx(), new int[]{1});

            // 3. Set CaptureDestination = 0x03 (Save to Camera Card + Transfer to Host)
            byte[] propPayload = buildCanonPropPayload(CANON_PROP_CAPTURE_DESTINATION, 0x03);
            sendCommandWithDataOut(CANON_OC_SET_DEVICE_PROP_VALUE_EX, nextTx(), propPayload);

            callback.onStatusChanged(
                "listening",
                "Canon EOS Unlocked (Zero-BUSY): " + camName
            );

            // 4. Non-blocking Canon EOS GetEvent (0x9116) loop
            while (running.get()) {
                byte[] evData = sendCommandWithDataIn(CANON_OC_GET_EVENT, nextTx(), new int[0]);
                if (evData != null && evData.length >= 8) {
                    List<CanonEventObject> objects = parseCanonEventBlock(evData);
                    for (CanonEventObject obj : objects) {
                        if (obj.objectHandle == 0 || seenHandles.contains(obj.objectHandle)) continue;
                        seenHandles.add(obj.objectHandle);
                        downloadCanonObject(obj);
                    }
                }
                Thread.sleep(200);
            }
        } catch (InterruptedException ignored) {
        } catch (Exception ex) {
            if (running.get()) {
                callback.onStatusChanged("error", "Canon USB session ended: " + ex.getMessage());
            }
        } finally {
            if (sessionOpened) {
                try {
                    sendSimpleCommand(CANON_OC_SET_EVENT_MODE, nextTx(), new int[]{0});
                    sendSimpleCommand(CANON_OC_SET_REMOTE_MODE, nextTx(), new int[]{0});
                    sendSimpleCommand(PTP_OC_CLOSE_SESSION, nextTx(), new int[0]);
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

    private void downloadCanonObject(CanonEventObject obj) {
        String cleanName = EmbeddedFtpServer.sanitizeFileName(obj.fileName);
        if (cleanName.isEmpty()) {
            cleanName = "EOS_" + System.currentTimeMillis() + ".JPG";
        }
        if (!EmbeddedFtpServer.matchesFileFilter(cleanName, fileFilter)) {
            if (obj.requiresTransferComplete) {
                try {
                    sendSimpleCommand(CANON_OC_CANCEL_TRANSFER, nextTx(), new int[]{obj.objectHandle});
                } catch (Exception ignored) {
                }
            }
            return;
        }

        File tmp = new File(incomingDir, cleanName + "." + System.nanoTime() + ".amezi_tmp");
        boolean ok = false;
        try {
            if (obj.objectSize > 0) {
                ok = downloadChunkedPartial(obj.objectHandle, obj.objectSize, tmp);
            }
            if (!ok) {
                byte[] full = sendCommandWithDataIn(PTP_OC_GET_OBJECT, nextTx(), new int[]{obj.objectHandle});
                if (full != null && full.length > 0) {
                    try (FileOutputStream fos = new FileOutputStream(tmp)) {
                        fos.write(full);
                        fos.flush();
                    }
                    ok = true;
                }
            }

            if (ok && tmp.exists() && tmp.length() > 0) {
                File dest = EmbeddedFtpServer.uniqueFile(incomingDir, cleanName);
                if (tmp.renameTo(dest)) {
                    callback.onPhotoCaptured(dest, "usb_otg", cleanName);
                } else {
                    //noinspection ResultOfMethodCallIgnored
                    tmp.delete();
                }
            } else {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        } catch (Exception ignored) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        } finally {
            if (obj.requiresTransferComplete) {
                try {
                    sendSimpleCommand(
                        ok ? CANON_OC_TRANSFER_COMPLETE : CANON_OC_CANCEL_TRANSFER,
                        nextTx(),
                        new int[]{obj.objectHandle}
                    );
                } catch (Exception ignored) {
                }
            }
        }
    }

    private boolean downloadChunkedPartial(int handle, long totalSize, File tmpFile) throws IOException {
        final int chunkSize = 1024 * 1024; // 1 MB chunks keep Android RAM low even for 45MB CR3
        long offset = 0;
        try (FileOutputStream fos = new FileOutputStream(tmpFile)) {
            while (offset < totalSize && running.get()) {
                int reqLen = (int) Math.min(chunkSize, totalSize - offset);
                byte[] chunk = sendCommandWithDataIn(
                    CANON_OC_GET_PARTIAL_OBJECT,
                    nextTx(),
                    new int[]{handle, (int) offset, reqLen}
                );
                if (chunk == null || chunk.length == 0) {
                    return false;
                }
                fos.write(chunk);
                offset += chunk.length;
            }
            fos.flush();
        }
        return offset >= totalSize;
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

    public static byte[] buildCommandPacket(int opcode, int tx, int[] params) {
        int len = 12 + params.length * 4;
        ByteBuffer bb = ByteBuffer.allocate(len).order(ByteOrder.LITTLE_ENDIAN);
        bb.putInt(len);
        bb.putShort((short) PTP_CONTAINER_COMMAND);
        bb.putShort((short) opcode);
        bb.putInt(tx);
        for (int p : params) bb.putInt(p);
        return bb.array();
    }

    public static byte[] buildCanonPropPayload(int propCode, int value) {
        ByteBuffer bb = ByteBuffer.allocate(12).order(ByteOrder.LITTLE_ENDIAN);
        bb.putInt(12);
        bb.putInt(propCode);
        bb.putInt(value);
        return bb.array();
    }

    private int sendSimpleCommand(int opcode, int tx, int[] params) throws IOException {
        byte[] cmd = buildCommandPacket(opcode, tx, params);
        int sent = conn.bulkTransfer(bulkOut, cmd, cmd.length, 3000);
        if (sent < 0) throw new IOException("USB bulk OUT failed for 0x" + Integer.toHexString(opcode));
        return readResponseCode();
    }

    private int sendCommandWithDataOut(int opcode, int tx, byte[] dataPayload) throws IOException {
        byte[] cmd = buildCommandPacket(opcode, tx, new int[0]);
        if (conn.bulkTransfer(bulkOut, cmd, cmd.length, 3000) < 0) {
            throw new IOException("USB cmd OUT failed");
        }
        int totalLen = 12 + dataPayload.length;
        ByteBuffer bb = ByteBuffer.allocate(totalLen).order(ByteOrder.LITTLE_ENDIAN);
        bb.putInt(totalLen);
        bb.putShort((short) PTP_CONTAINER_DATA);
        bb.putShort((short) opcode);
        bb.putInt(tx);
        bb.put(dataPayload);
        byte[] dataPacket = bb.array();
        if (conn.bulkTransfer(bulkOut, dataPacket, dataPacket.length, 3000) < 0) {
            throw new IOException("USB data OUT failed");
        }
        return readResponseCode();
    }

    private byte[] sendCommandWithDataIn(int opcode, int tx, int[] params) throws IOException {
        byte[] cmd = buildCommandPacket(opcode, tx, params);
        if (conn.bulkTransfer(bulkOut, cmd, cmd.length, 3000) < 0) {
            throw new IOException("USB bulk OUT failed for 0x" + Integer.toHexString(opcode));
        }

        byte[] buf = new byte[Math.max(16384, bulkIn.getMaxPacketSize() * 32)];
        int n = conn.bulkTransfer(bulkIn, buf, buf.length, 6000);
        if (n < 12) return null;

        ByteBuffer hdr = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
        int totalLen = hdr.getInt();
        int containerType = hdr.getShort() & 0xFFFF;

        if (containerType == PTP_CONTAINER_RESPONSE) {
            return null;
        }
        if (containerType != PTP_CONTAINER_DATA) {
            return null;
        }

        int payloadExpected = Math.max(0, totalLen - 12);
        ByteArrayOutputStream bos = new ByteArrayOutputStream(Math.min(payloadExpected, 4 * 1024 * 1024));
        int firstChunk = Math.min(n - 12, payloadExpected);
        if (firstChunk > 0) {
            bos.write(buf, 12, firstChunk);
        }
        int received = 12 + firstChunk;
        while (received < totalLen && running.get()) {
            int r = conn.bulkTransfer(bulkIn, buf, buf.length, 6000);
            if (r <= 0) break;
            int take = Math.min(r, totalLen - received);
            bos.write(buf, 0, take);
            received += take;
        }
        // Drain trailing Response container
        readResponseCode();
        return bos.toByteArray();
    }

    private int readResponseCode() {
        byte[] buf = new byte[512];
        int n = conn.bulkTransfer(bulkIn, buf, buf.length, 4000);
        if (n < 12) return -1;
        ByteBuffer bb = ByteBuffer.wrap(buf, 0, 12).order(ByteOrder.LITTLE_ENDIAN);
        bb.getInt(); // len
        int type = bb.getShort() & 0xFFFF;
        int code = bb.getShort() & 0xFFFF;
        return type == PTP_CONTAINER_RESPONSE ? code : -1;
    }

    /**
     * Parses Canon EOS GetEvent (0x9116) binary event stream.
     * Each entry is: [uint32 size, uint32 eventCode, ...payload] terminated by size == 0.
     */
    public static List<CanonEventObject> parseCanonEventBlock(byte[] data) {
        List<CanonEventObject> out = new ArrayList<>();
        if (data == null || data.length < 8) return out;

        ByteBuffer bb = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        int pos = 0;
        while (pos + 8 <= data.length) {
            int entrySize = bb.getInt(pos);
            int eventCode = bb.getInt(pos + 4);
            if (entrySize < 8 || pos + entrySize > data.length) break;

            if (eventCode == CANON_EC_OBJECT_ADDED_EX || eventCode == CANON_EC_REQUEST_OBJECT_TRANSFER) {
                // Layout: [0]=size, [4]=code, [8]=handle, [12]=storage, [16]=format, [20..32]=meta, [32]=size(u32), [40+]=filename
                int handle = entrySize >= 12 ? bb.getInt(pos + 8) : 0;
                long objSize = entrySize >= 36 ? (bb.getInt(pos + 32) & 0xFFFFFFFFL) : 0L;
                String name = extractAsciiFilename(data, pos + 12, pos + entrySize);
                out.add(new CanonEventObject(
                    eventCode,
                    handle,
                    objSize,
                    name,
                    eventCode == CANON_EC_REQUEST_OBJECT_TRANSFER
                ));
            } else if (eventCode == CANON_EC_OBJECT_ADDED_EX64 || eventCode == CANON_EC_REQUEST_OBJECT_TRANSFER64) {
                int handle = entrySize >= 12 ? bb.getInt(pos + 8) : 0;
                long objSize = entrySize >= 44 ? bb.getLong(pos + 36) : 0L;
                String name = extractAsciiFilename(data, pos + 12, pos + entrySize);
                out.add(new CanonEventObject(
                    eventCode,
                    handle,
                    objSize,
                    name,
                    eventCode == CANON_EC_REQUEST_OBJECT_TRANSFER64
                ));
            }
            pos += entrySize;
        }
        return out;
    }

    private static String extractAsciiFilename(byte[] data, int start, int end) {
        // Scan for ASCII filename ending in known photo extension inside the event struct
        String raw = new String(data, start, Math.max(0, end - start), StandardCharsets.ISO_8859_1);
        StringBuilder best = new StringBuilder();
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c >= 0x20 && c <= 0x7E) {
                best.append(c);
            } else {
                String cand = best.toString().trim();
                if (EmbeddedFtpServer.isSupportedImageName(cand)) {
                    return EmbeddedFtpServer.sanitizeFileName(cand);
                }
                best.setLength(0);
            }
        }
        String tail = best.toString().trim();
        if (EmbeddedFtpServer.isSupportedImageName(tail)) {
            return EmbeddedFtpServer.sanitizeFileName(tail);
        }
        return "";
    }
}
