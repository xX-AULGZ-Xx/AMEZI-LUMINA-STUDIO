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
import android.mtp.MtpObjectInfo;
import android.os.Build;

import java.io.File;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * USB-C OTG Direct Camera Tether via Android UsbManager + MtpDevice.
 * Snapshots existing SD card handles on connect so only NEW shots are pulled automatically.
 */
public class UsbOtgTetherManager {
    private static final String ACTION_USB_PERMISSION = "com.amezi.lumina.mobile.USB_PERMISSION";

    private final Context context;
    private final File incomingDir;
    private final TetherCallback callback;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private Thread pollThread;
    private BroadcastReceiver permReceiver;

    public UsbOtgTetherManager(Context context, File incomingDir, TetherCallback callback) {
        this.context = context.getApplicationContext();
        this.incomingDir = incomingDir;
        this.callback = callback;
    }

    public List<String> listConnectedCameras() {
        List<String> out = new ArrayList<>();
        UsbManager usbManager = (UsbManager) context.getSystemService(Context.USB_SERVICE);
        if (usbManager == null) return out;
        HashMap<String, UsbDevice> devices = usbManager.getDeviceList();
        for (UsbDevice d : devices.values()) {
            String label = (d.getManufacturerName() != null ? d.getManufacturerName() + " " : "")
                + (d.getProductName() != null ? d.getProductName() : "USB Camera (" + d.getVendorId() + ":" + d.getProductId() + ")");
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
            beginMtpPolling(usbManager, target);
        } else {
            requestPermissionAndStart(usbManager, target);
        }
    }

    public void stop() {
        running.set(false);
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
                    beginMtpPolling(usbManager, device);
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

    private void beginMtpPolling(UsbManager usbManager, UsbDevice device) {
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
        MtpDevice mtp = new MtpDevice(device);
        if (!mtp.open(conn)) {
            conn.close();
            callback.onStatusChanged("error", "Camera did not open MTP/PTP session");
            return;
        }

        try {
            Set<Integer> knownHandles = new HashSet<>();
            int[] storages = mtp.getStorageIds();
            if (storages != null) {
                for (int sid : storages) {
                    int[] handles = mtp.getObjectHandles(sid, 0, 0);
                    if (handles != null) {
                        for (int h : handles) knownHandles.add(h);
                    }
                }
            }

            String camName = device.getProductName() != null ? device.getProductName() : "USB Camera";
            callback.onStatusChanged("listening", "USB-C OTG connected: " + camName + " (" + knownHandles.size() + " existing)");

            while (running.get()) {
                int[] curStorages = mtp.getStorageIds();
                if (curStorages == null) break;
                for (int sid : curStorages) {
                    int[] handles = mtp.getObjectHandles(sid, 0, 0);
                    if (handles == null) continue;
                    for (int h : handles) {
                        if (knownHandles.contains(h)) continue;
                        knownHandles.add(h);
                        MtpObjectInfo info = mtp.getObjectInfo(h);
                        if (info == null) continue;
                        String name = EmbeddedFtpServer.sanitizeFileName(info.getName());
                        if (!EmbeddedFtpServer.isSupportedImageName(name)) continue;

                        File dest = EmbeddedFtpServer.uniqueFile(incomingDir, name);
                        boolean ok = mtp.importFile(h, dest.getAbsolutePath());
                        if (ok && dest.exists() && dest.length() > 0) {
                            callback.onPhotoCaptured(dest, "usb_otg", name);
                        }
                    }
                }
                Thread.sleep(700);
            }
        } catch (InterruptedException ignored) {
        } catch (Exception ex) {
            callback.onStatusChanged("error", "USB-C OTG session ended: " + ex.getMessage());
        } finally {
            try {
                mtp.close();
            } catch (Exception ignored) {
            }
        }
    }
}
