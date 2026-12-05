package com.amezi.lumina.mobile.tether;

import android.content.Context;
import android.content.Intent;
import android.os.Build;

import com.amezi.lumina.mobile.raw.RawPreviewExtractor;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "MobileTether")
public class MobileTetherPlugin extends Plugin {
    private EmbeddedFtpServer ftpServer;
    private CanonCcapiPoller ccapiPoller;
    private UsbOtgTetherManager usbManager;
    private FolderWatcherManager folderWatcher;
    private final ExecutorService previewExecutor = Executors.newFixedThreadPool(2);

    private boolean active = false;
    private String activeChannel = "";
    private String statusDetail = "Idle";
    private int receivedCount = 0;
    private volatile RawPreviewExtractor.ExtractOptions rawExtractOptions = RawPreviewExtractor.ExtractOptions.defaults();

    private File getIncomingDir() {
        File dir = new File(getContext().getCacheDir(), "tether_incoming");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return dir;
    }

    private final TetherCallback sharedCallback = new TetherCallback() {
        @Override
        public void onPhotoCaptured(File file, String channel, String originalName) {
            receivedCount++;
            final RawPreviewExtractor.ExtractOptions optsSnapshot = rawExtractOptions;
            // Run RAW preview & 320px thumbnail extraction asynchronously so USB-PTP / FTP threads
            // NEVER block between burst shots (<1ms handoff)!
            previewExecutor.submit(() -> {
                SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                iso.setTimeZone(TimeZone.getTimeZone("UTC"));

                File rawCache = new File(getContext().getCacheDir(), "raw_previews");
                RawPreviewExtractor.RawInfo rawInfo = RawPreviewExtractor.extractPreviewAndExif(file, rawCache, optsSnapshot);

                JSObject payload = new JSObject();
                payload.put("fileName", originalName);
                payload.put("filePath", file.getAbsolutePath());
                payload.put("previewPath", rawInfo.previewFile.getAbsolutePath());
                if (rawInfo.thumbFile != null && rawInfo.thumbFile.exists()) {
                    payload.put("thumbPath", rawInfo.thumbFile.getAbsolutePath());
                }
                payload.put("isRaw", rawInfo.isRaw);
                payload.put("previewSource", rawInfo.previewSource);
                payload.put("cameraModel", rawInfo.cameraModel);
                payload.put("exifSummary", rawInfo.exifSummary);
                payload.put("sizeBytes", file.length());
                payload.put("channel", channel);
                payload.put("capturedAt", iso.format(new Date()));
                notifyListeners("tetherPhotoReceived", payload, true);
            });
        }

        @Override
        public void onStatusChanged(String status, String detail) {
            statusDetail = detail;
            JSObject payload = new JSObject();
            payload.put("active", active);
            payload.put("channel", activeChannel);
            payload.put("status", status);
            payload.put("detail", detail);
            payload.put("receivedCount", receivedCount);
            notifyListeners("tetherStatus", payload, true);
        }
    };

    @PluginMethod
    public void getDeviceIps(PluginCall call) {
        List<String> ips = EmbeddedFtpServer.getLocalIpv4Addresses();
        JSArray arr = new JSArray();
        for (String ip : ips) {
            arr.put(ip);
        }
        JSObject ret = new JSObject();
        ret.put("ips", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void listUsbCameras(PluginCall call) {
        UsbOtgTetherManager mgr = new UsbOtgTetherManager(getContext(), getIncomingDir(), sharedCallback);
        List<String> cams = mgr.listConnectedCameras();
        JSArray arr = new JSArray();
        for (String c : cams) {
            arr.put(c);
        }
        JSObject ret = new JSObject();
        ret.put("cameras", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", active);
        ret.put("channel", activeChannel);
        ret.put("detail", statusDetail);
        ret.put("receivedCount", receivedCount);
        call.resolve(ret);
    }

    @PluginMethod
    public void startTether(PluginCall call) {
        stopInternal();

        String channel = call.getString("channel", "wifi_ftp");
        int ftpPort = call.getInt("ftpPort", 2121);
        String ftpUser = call.getString("ftpUser", "amezi");
        String ftpPass = call.getString("ftpPass", "1234");
        String ccapiHost = call.getString("ccapiHost", "");
        String watchedFolder = call.getString("watchedFolder", "DCIM/Camera");
        String fileFilter = EmbeddedFtpServer.normalizeFileFilter(call.getString("fileFilter", "all"));
        String rawDecodeMode = call.getString("rawDecodeMode", "auto");
        int rawMaxPreviewEdge = call.getInt("rawMaxPreviewEdge", RawPreviewExtractor.DEFAULT_MAX_PREVIEW_EDGE);
        int rawMinEmbeddedEdge = call.getInt("rawMinEmbeddedEdge", RawPreviewExtractor.DEFAULT_MIN_EMBEDDED_EDGE);
        boolean autoRotateExif = Boolean.TRUE.equals(call.getBoolean("autoRotateExif", true));
        rawExtractOptions = new RawPreviewExtractor.ExtractOptions(
            rawDecodeMode,
            rawMaxPreviewEdge,
            rawMinEmbeddedEdge,
            autoRotateExif
        );

        File incomingDir = getIncomingDir();
        active = true;
        activeChannel = channel;

        try {
            if ("wifi_ftp".equals(channel)) {
                ftpServer = new EmbeddedFtpServer(ftpPort, ftpUser, ftpPass, incomingDir, sharedCallback, fileFilter);
                ftpServer.start();
                if (ccapiHost != null && !ccapiHost.trim().isEmpty()) {
                    ccapiPoller = new CanonCcapiPoller(ccapiHost.trim(), incomingDir, sharedCallback, fileFilter);
                    ccapiPoller.start();
                }
                startForegroundKeepAlive("WiFi Tether Active", "FTP :" + ftpServer.getBoundPort() + " listening");
            } else if ("usb_otg".equals(channel)) {
                usbManager = new UsbOtgTetherManager(getContext(), incomingDir, sharedCallback, fileFilter);
                usbManager.start();
                startForegroundKeepAlive("USB-C OTG Tether Active", "Pulling new camera shots over USB");
            } else {
                folderWatcher = new FolderWatcherManager(getContext(), watchedFolder, incomingDir, sharedCallback, fileFilter);
                folderWatcher.start();
                startForegroundKeepAlive("Watched Folder Active", "Monitoring " + (watchedFolder.isEmpty() ? "Gallery" : watchedFolder));
            }

            JSObject ret = new JSObject();
            ret.put("active", true);
            ret.put("channel", activeChannel);
            ret.put("boundPort", ftpServer != null ? ftpServer.getBoundPort() : 0);
            call.resolve(ret);
        } catch (Exception ex) {
            stopInternal();
            call.reject("Failed to start tether: " + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void stopTether(PluginCall call) {
        stopInternal();
        JSObject ret = new JSObject();
        ret.put("active", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void pullUsbNow(PluginCall call) {
        int pulled = usbManager != null ? usbManager.pullNewShotsOnce() : 0;
        JSObject ret = new JSObject();
        ret.put("pulled", pulled);
        call.resolve(ret);
    }

    @PluginMethod
    public void triggerShutter(PluginCall call) {
        boolean ok = usbManager != null && usbManager.triggerShutter();
        JSObject ret = new JSObject();
        ret.put("triggered", ok);
        call.resolve(ret);
    }

    private void stopInternal() {
        active = false;
        if (ftpServer != null) {
            ftpServer.stop();
            ftpServer = null;
        }
        if (ccapiPoller != null) {
            ccapiPoller.stop();
            ccapiPoller = null;
        }
        if (usbManager != null) {
            usbManager.stop();
            usbManager = null;
        }
        if (folderWatcher != null) {
            folderWatcher.stop();
            folderWatcher = null;
        }
        stopForegroundKeepAlive();
    }

    private void startForegroundKeepAlive(String title, String detail) {
        try {
            Context ctx = getContext();
            Intent svc = new Intent(ctx, TetherForegroundService.class);
            svc.putExtra(TetherForegroundService.EXTRA_TITLE, title);
            svc.putExtra(TetherForegroundService.EXTRA_DETAIL, detail);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(svc);
            } else {
                ctx.startService(svc);
            }
        } catch (Exception ignored) {
        }
    }

    private void stopForegroundKeepAlive() {
        try {
            Context ctx = getContext();
            ctx.stopService(new Intent(ctx, TetherForegroundService.class));
        } catch (Exception ignored) {
        }
    }

    @Override
    protected void handleOnDestroy() {
        stopInternal();
        super.handleOnDestroy();
    }
}
