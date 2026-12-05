package com.amezi.lumina.mobile.tether;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Canon CCAPI WiFi Event Poller (http://<camera-ip>:8080/ccapi/ver100/event/polling).
 * Pulls newly captured images into incomingDir atomically.
 */
public class CanonCcapiPoller {
    private final String baseUrl;
    private final File incomingDir;
    private final TetherCallback callback;
    private final String fileFilter;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final Set<String> seenUrls = new HashSet<>();
    private Thread worker;

    public CanonCcapiPoller(String cameraHost, File incomingDir, TetherCallback callback) {
        this(cameraHost, incomingDir, callback, "all");
    }

    public CanonCcapiPoller(String cameraHost, File incomingDir, TetherCallback callback, String fileFilter) {
        String h = cameraHost.trim().replaceAll("/+$", "");
        if (!h.startsWith("http://") && !h.startsWith("https://")) {
            h = "http://" + h;
        }
        if (!h.matches(".*:\\d+$")) {
            h = h + ":8080";
        }
        this.baseUrl = h;
        this.incomingDir = incomingDir;
        this.callback = callback;
        this.fileFilter = EmbeddedFtpServer.normalizeFileFilter(fileFilter);
    }

    public void start() {
        if (!running.compareAndSet(false, true)) return;
        if (!incomingDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            incomingDir.mkdirs();
        }
        worker = new Thread(this::pollLoop, "AMEZI-CCAPI-Poller");
        worker.setDaemon(true);
        worker.start();
    }

    public void stop() {
        running.set(false);
        if (worker != null) worker.interrupt();
    }

    private void pollLoop() {
        String pollUrl = baseUrl + "/ccapi/ver100/event/polling?continue=on";
        callback.onStatusChanged("listening", "Canon CCAPI polling " + baseUrl);
        while (running.get()) {
            try {
                String body = httpGetString(pollUrl, 12000);
                if (body != null && !body.isEmpty()) {
                    JSONObject obj = new JSONObject(body);
                    JSONArray added = obj.optJSONArray("addedcontents");
                    if (added != null) {
                        for (int i = 0; i < added.length(); i++) {
                            String itemUrl = added.optString(i, "");
                            if (itemUrl.isEmpty() || seenUrls.contains(itemUrl)) continue;
                            seenUrls.add(itemUrl);
                            downloadImage(itemUrl);
                        }
                    }
                }
            } catch (Exception ignored) {
                try {
                    Thread.sleep(1500);
                } catch (InterruptedException ie) {
                    break;
                }
            }
        }
    }

    private void downloadImage(String urlStr) {
        String fileName = EmbeddedFtpServer.sanitizeFileName(urlStr);
        if (fileName.isEmpty() || !EmbeddedFtpServer.matchesFileFilter(fileName, fileFilter)) return;

        HttpURLConnection conn = null;
        File tmp = new File(incomingDir, fileName + "." + System.nanoTime() + ".amezi_tmp");
        try {
            conn = (HttpURLConnection) new URL(urlStr).openConnection();
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(20000);
            if (conn.getResponseCode() != 200) return;

            try (
                InputStream is = new BufferedInputStream(conn.getInputStream(), 65536);
                FileOutputStream fos = new FileOutputStream(tmp)
            ) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = is.read(buf)) != -1) {
                    fos.write(buf, 0, n);
                }
                fos.flush();
            }

            File dest = EmbeddedFtpServer.uniqueFile(incomingDir, fileName);
            if (tmp.renameTo(dest)) {
                callback.onPhotoCaptured(dest, "wifi_ftp", fileName);
            } else {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        } catch (Exception ignored) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private String httpGetString(String urlStr, int timeoutMs) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setConnectTimeout(4000);
        conn.setReadTimeout(timeoutMs);
        try {
            if (conn.getResponseCode() != 200) return null;
            try (InputStream is = conn.getInputStream(); ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[4096];
                int n;
                while ((n = is.read(buf)) != -1) {
                    bos.write(buf, 0, n);
                }
                return bos.toString(StandardCharsets.UTF_8.name());
            }
        } finally {
            conn.disconnect();
        }
    }
}
