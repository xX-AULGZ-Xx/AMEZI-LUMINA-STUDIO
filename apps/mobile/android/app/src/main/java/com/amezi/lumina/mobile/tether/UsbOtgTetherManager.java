package com.amezi.lumina.mobile.tether;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbManager;
import android.mtp.MtpDevice;
import android.mtp.MtpEvent;
import android.mtp.MtpObjectInfo;
import android.os.Build;
import android.os.CancellationSignal;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * USB-C OTG Direct Camera Tether via Android UsbManager + MtpDevice.
 *
 * Canon Anti-BUSY Architecture:
 * - Canon EOS cameras (USB VID 0x04A9) blink "BUSY" and lock the shutter if a host polls
 *   getStorageIds()/getObjectHandles() in a loop.
 * - Therefore we use Android's passive interrupt-driven MtpDevice.readEvent(CancellationSignal)
 *   to listen for EVENT_OBJECT_ADDED with ZERO polling while idle, keeping Canon's shutter 100% free!
 * - Also exposes pullNewShotsOnce() for manual on-demand pull on legacy Canon DSLRs.
 */
public class UsbOtgTetherManager {
    private static final String ACTION_USB_PERMISSION = "com.amezi.lumina.mobile.USB_PERMISSION";
    public static final int CANON_USB_VENDOR_ID = 0x04A9;
    public static final int NIKON_USB_VENDOR_ID = 0x04B0;
    public static final int SONY_USB_VENDOR_ID = 0x054C;

    private final Context context;
    private final File incomingDir;
    private final TetherCallback callback;
    private final String fileFilter;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final Set<Integer> knownHandles = Collections.synchronizedSet(new HashSet<>());

    private Thread pollThread;
    private BroadcastReceiver permReceiver;
    private volatile CancellationSignal eventCancelSignal;
    private volatile MtpDevice activeMtp;
    private volatile NikonUsbPtpSession activeNikon;
    private volatile SonyUsbPtpSession activeSony;

    public UsbOtgTetherManager(Context context, File incomingDir, TetherCallback callback) {
        this(context, incomingDir, callback, "all");
    }

    public UsbOtgTetherManager(Context context, File incomingDir, TetherCallback callback, String fileFilter) {
        this.context = context.getApplicationContext();
        this.incomingDir = incomingDir;
        this.callback = callback;
        this.fileFilter = EmbeddedFtpServer.normalizeFileFilter(fileFilter);
    }

    public static boolean isCanonDevice(UsbDevice device) {
        if (device == null) return false;
        if (device.getVendorId() == CANON_USB_VENDOR_ID) return true;
        String mfg = device.getManufacturerName() != null ? device.getManufacturerName().toLowerCase(Locale.US) : "";
        String prod = device.getProductName() != null ? device.getProductName().toLowerCase(Locale.US) : "";
        return mfg.contains("canon") || prod.contains("canon") || prod.contains("eos");
    }

    public static boolean isNikonDevice(UsbDevice device) {
        if (device == null) return false;
        if (device.getVendorId() == NIKON_USB_VENDOR_ID) return true;
        String mfg = device.getManufacturerName() != null ? device.getManufacturerName().toLowerCase(Locale.US) : "";
        String prod = device.getProductName() != null ? device.getProductName().toLowerCase(Locale.US) : "";
        return mfg.contains("nikon") || prod.contains("nikon");
    }

    public static boolean isSonyDevice(UsbDevice device) {
        if (device == null) return false;
        if (device.getVendorId() == SONY_USB_VENDOR_ID) return true;
        String mfg = device.getManufacturerName() != null ? device.getManufacturerName().toLowerCase(Locale.US) : "";
        String prod = device.getProductName() != null ? device.getProductName().toLowerCase(Locale.US) : "";
        return mfg.contains("sony") || prod.contains("sony") || prod.contains("ilce")
            || prod.contains("zv-") || prod.contains("fx3") || prod.contains("dsc-");
    }

    public List<String> listConnectedCameras() {
        List<String> out = new ArrayList<>();
        UsbManager usbManager = (UsbManager) context.getSystemService(Context.USB_SERVICE);
        if (usbManager == null) return out;
        HashMap<String, UsbDevice> devices = usbManager.getDeviceList();
        for (UsbDevice d : devices.values()) {
            String label = (d.getManufacturerName() != null ? d.getManufacturerName() + " " : "")
                + (d.getProductName() != null ? d.getProductName() : "USB Camera (" + d.getVendorId() + ":" + d.getProductId() + ")");
            if (isCanonDevice(d)) {
                label = label.trim() + " [Anti-BUSY Event Mode]";
            } else if (isNikonDevice(d)) {
                label = label.trim() + " [Nikon PTP Event Mode]";
            } else if (isSonyDevice(d)) {
                label = label.trim() + " [Sony PC Remote SDIO Mode]";
            }
            out.add(label.trim());
        }
        return out;
    }

    public void start() {
        if (!running.compareAndSet(false, true)) return;
        if (!incomingDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            incomingDir.mkdirs();
        }

        UsbManager usbManager = (UsbManager) context.getSystemService(Context.USB_SERVICE);
        if (usbManager == null) {
            callback.onStatusChanged("error", "USB Host service unavailable on this device");
            running.set(false);
            return;
        }

        UsbDevice target = pickFirstDevice(usbManager);
        if (target == null) {
            callback.onStatusChanged("waiting", "Waiting for USB-C OTG camera connection...");
            startWaitLoop(usbManager);
            return;
        }

        if (usbManager.hasPermission(target)) {
            beginMtpSession(usbManager, target);
        } else {
            requestPermissionAndStart(usbManager, target);
        }
    }

    public void stop() {
        running.set(false);
        CancellationSignal sig = eventCancelSignal;
        if (sig != null) {
            try {
                sig.cancel();
            } catch (Exception ignored) {
            }
        }
        if (pollThread != null) pollThread.interrupt();
        if (permReceiver != null) {
            try {
                context.unregisterReceiver(permReceiver);
            } catch (Exception ignored) {
            }
            permReceiver = null;
        }
        callback.onStatusChanged("stopped", "USB-C OTG Tether stopped");
    }

    /**
     * One-shot manual pull of any new photos not yet imported (safe for Canon when triggered between shots).
     */
    public int pullNewShotsOnce() {
        SonyUsbPtpSession sony = activeSony;
        if (sony != null) {
            return sony.pullNewShotsOnce();
        }
        NikonUsbPtpSession nikon = activeNikon;
        if (nikon != null) {
            return nikon.pullNewShotsOnce();
        }
        MtpDevice mtp = activeMtp;
        if (mtp == null) return 0;
        int pulled = 0;
        synchronized (mtp) {
            int[] storages = mtp.getStorageIds();
            if (storages == null) return 0;
            for (int sid : storages) {
                int[] handles = mtp.getObjectHandles(sid, 0, 0);
                if (handles == null) continue;
                for (int h : handles) {
                    if (knownHandles.contains(h)) continue;
                    knownHandles.add(h);
                    if (importHandle(mtp, h)) {
                        pulled++;
                    }
                }
            }
        }
        return pulled;
    }

    public boolean triggerShutter() {
        SonyUsbPtpSession sony = activeSony;
        if (sony != null) {
            return sony.triggerShutter();
        }
        NikonUsbPtpSession nikon = activeNikon;
        if (nikon != null) {
            return nikon.triggerShutter();
        }
        return false;
    }

    private UsbDevice pickFirstDevice(UsbManager usbManager) {
        for (UsbDevice d : usbManager.getDeviceList().values()) {
            return d;
        }
        return null;
    }

    private void startWaitLoop(UsbManager usbManager) {
        pollThread = new Thread(() -> {
            while (running.get()) {
                UsbDevice d = pickFirstDevice(usbManager);
                if (d != null) {
                    if (usbManager.hasPermission(d)) {
                        runMtpSession(usbManager, d);
                    } else {
                        requestPermissionAndStart(usbManager, d);
                    }
                    return;
                }
                try {
                    Thread.sleep(1200);
                } catch (InterruptedException e) {
                    break;
                }
            }
        }, "AMEZI-USB-Wait");
        pollThread.setDaemon(true);
        pollThread.start();
    }

    private void requestPermissionAndStart(UsbManager usbManager, UsbDevice device) {
        callback.onStatusChanged("waiting", "Requesting Android USB permission...");
        permReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent intent) {
                if (!ACTION_USB_PERMISSION.equals(intent.getAction())) return;
                boolean granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false);
                if (granted && running.get()) {
                    beginMtpSession(usbManager, device);
                } else {
                    callback.onStatusChanged("error", "USB permission denied by user");
                }
            }
        };
        IntentFilter filter = new IntentFilter(ACTION_USB_PERMISSION);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            context.registerReceiver(permReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            context.registerReceiver(permReceiver, filter);
        }
        int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
            ? PendingIntent.FLAG_MUTABLE
            : 0;
        PendingIntent pi = PendingIntent.getBroadcast(context, 0, new Intent(ACTION_USB_PERMISSION), piFlags);
        usbManager.requestPermission(device, pi);
    }

    private void beginMtpSession(UsbManager usbManager, UsbDevice device) {
        pollThread = new Thread(() -> runMtpSession(usbManager, device), "AMEZI-USB-MTP");
        pollThread.setDaemon(true);
        pollThread.start();
    }

    private void runMtpSession(UsbManager usbManager, UsbDevice device) {
        UsbDeviceConnection conn = usbManager.openDevice(device);
        if (conn == null) {
            callback.onStatusChanged("error", "Failed to open USB camera connection");
            return;
        }

        // Canon EOS: bypass android.mtp.MtpDevice completely!
        // Use raw USB Bulk Canon EOS PTP (0x9114 SetRemoteMode + 0x9115 SetEventMode + 0x9116 GetEvent)
        // which unlocks the physical shutter and eliminates BUSY blink 100%.
        if (isCanonDevice(device)) {
            try {
                CanonEosUsbPtpSession canonSession = new CanonEosUsbPtpSession(
                    device,
                    conn,
                    incomingDir,
                    callback,
                    running,
                    fileFilter
                );
                canonSession.run();
            } finally {
                try {
                    conn.close();
                } catch (Exception ignored) {
                }
            }
            return;
        }

        // Nikon DSLR & Z-Series: use dedicated Nikon PTP Event session (0x90C7 GetEvent + 0xC101 SDRAM + streaming GetObject)
        if (isNikonDevice(device)) {
            NikonUsbPtpSession nikonSession = new NikonUsbPtpSession(
                device,
                conn,
                incomingDir,
                callback,
                running,
                fileFilter
            );
            activeNikon = nikonSession;
            boolean handled = false;
            try {
                handled = nikonSession.run();
            } finally {
                activeNikon = null;
            }
            if (handled) {
                try {
                    conn.close();
                } catch (Exception ignored) {
                }
                return;
            }
            // Legacy Nikon without 0x90C7: fall through cleanly to standard MtpDevice below
        }

        // Sony Alpha / ZV / FX: run 3-phase SDIO PC Remote handshake (0x9201/0x9202/0x9209/0xFFFFC001)
        String sonyFallbackDiag = "";
        if (isSonyDevice(device)) {
            SonyUsbPtpSession sonySession = new SonyUsbPtpSession(
                device,
                conn,
                incomingDir,
                callback,
                running,
                fileFilter
            );
            activeSony = sonySession;
            boolean handled = false;
            try {
                handled = sonySession.run();
            } finally {
                activeSony = null;
            }
            if (handled) {
                try {
                    conn.close();
                } catch (Exception ignored) {
                }
                return;
            }
            String diag = sonySession.getLastDiagnostic();
            if (!sonySession.isOperationNotSupported()) {
                // Camera IS in PC Remote mode (not MTP) -> do NOT open a conflicting MtpDevice session
                // that locks -PC- orange; surface the exact diagnostic so the user can tap Reconnect.
                try {
                    conn.close();
                } catch (Exception ignored) {
                }
                callback.onStatusChanged(
                    "error",
                    "Sony PC Remote handshake failed (" + (diag != null && !diag.isEmpty() ? diag : "retry") + ") — tap Reconnect USB"
                );
                return;
            }
            if (diag != null && !diag.isEmpty()) {
                sonyFallbackDiag = diag;
                callback.onStatusChanged("waiting", "Sony MTP mode detected -> MtpDevice...");
            }
            // Camera is genuinely in MTP mode -> fall through cleanly to MtpDevice below
        }

        MtpDevice mtp = new MtpDevice(device);
        if (!mtp.open(conn)) {
            conn.close();
            callback.onStatusChanged("error", "Camera did not open MTP/PTP session");
            return;
        }

        activeMtp = mtp;
        knownHandles.clear();
        String camName = device.getProductName() != null ? device.getProductName() : "USB Camera";

        try {
            // Non-Canon: Snapshot existing handles once, then prefer passive readEvent() with gentle fallback
            int[] storages = mtp.getStorageIds();
            if (storages != null) {
                for (int sid : storages) {
                    int[] handles = mtp.getObjectHandles(sid, 0, 0);
                    if (handles != null) {
                        for (int h : handles) knownHandles.add(h);
                    }
                }
            }
            String statusMsg = "USB-C OTG connected: " + camName + " (" + knownHandles.size() + " existing)";
            if (!sonyFallbackDiag.isEmpty()) {
                statusMsg += " [SDIO: " + sonyFallbackDiag + "]";
            }
            callback.onStatusChanged("listening", statusMsg);
            boolean eventOk = runEventDrivenLoop(mtp, false);
            if (!eventOk && running.get()) {
                runGentleFallbackPollLoop(mtp);
            }
        } catch (InterruptedException ignored) {
        } catch (Exception ex) {
            callback.onStatusChanged("error", "USB-C OTG session ended: " + ex.getMessage());
        } finally {
            activeMtp = null;
            eventCancelSignal = null;
            try {
                mtp.close();
            } catch (Exception ignored) {
            }
        }
    }

    /**
     * Passive USB Interrupt-IN event listener (zero storage polling -> zero Canon BUSY blink).
     * Returns true if exited normally on stop, false if camera does not support readEvent().
     */
    private boolean runEventDrivenLoop(MtpDevice mtp, boolean canonStrict) throws InterruptedException {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            return canonStrict;
        }
        int consecutiveErrors = 0;
        while (running.get()) {
            CancellationSignal sig = new CancellationSignal();
            eventCancelSignal = sig;
            try {
                MtpEvent ev = mtp.readEvent(sig);
                consecutiveErrors = 0;
                if (ev == null) continue;
                int code = ev.getEventCode();
                if (code == MtpEvent.EVENT_OBJECT_ADDED) {
                    int handle = ev.getObjectHandle();
                    if (handle != 0 && !knownHandles.contains(handle)) {
                        knownHandles.add(handle);
                        synchronized (mtp) {
                            importHandle(mtp, handle);
                        }
                    }
                }
            } catch (Exception ex) {
                if (!running.get()) return true;
                consecutiveErrors++;
                if (!canonStrict && consecutiveErrors >= 3) {
                    return false; // Allow non-Canon cameras to fall back to gentle polling
                }
                // For Canon: NEVER fall back to polling getObjectHandles() — wait quietly
                Thread.sleep(1000);
            }
        }
        return true;
    }

    private void runGentleFallbackPollLoop(MtpDevice mtp) throws InterruptedException {
        while (running.get()) {
            synchronized (mtp) {
                int[] curStorages = mtp.getStorageIds();
                if (curStorages == null) break;
                for (int sid : curStorages) {
                    int[] handles = mtp.getObjectHandles(sid, 0, 0);
                    if (handles == null) continue;
                    for (int h : handles) {
                        if (knownHandles.contains(h)) continue;
                        knownHandles.add(h);
                        importHandle(mtp, h);
                    }
                }
            }
            Thread.sleep(1500);
        }
    }

    private boolean importHandle(MtpDevice mtp, int handle) {
        try {
            MtpObjectInfo info = mtp.getObjectInfo(handle);
            if (info == null) return false;
            String name = EmbeddedFtpServer.sanitizeFileName(info.getName());
            if (!EmbeddedFtpServer.matchesFileFilter(name, fileFilter)) return false;

            File dest = EmbeddedFtpServer.uniqueFile(incomingDir, name);
            boolean ok = mtp.importFile(handle, dest.getAbsolutePath());
            if (ok && dest.exists() && dest.length() > 0) {
                callback.onPhotoCaptured(dest, "usb_otg", name);
                return true;
            }
        } catch (Exception ignored) {
        }
        return false;
    }
}
