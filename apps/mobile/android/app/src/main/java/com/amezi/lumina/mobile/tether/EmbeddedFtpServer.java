package com.amezi.lumina.mobile.tether;

import com.amezi.lumina.mobile.raw.RawPreviewExtractor;

import java.io.BufferedInputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.PrintWriter;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Zero-dependency Embedded WiFi FTP Server for Sony / Canon / Nikon camera FTP push.
 * Writes uploads to .amezi_tmp and atomically renames on completion so partial shots never fire.
 */
public class EmbeddedFtpServer {
    private final int port;
    private final String expectedUser;
    private final String expectedPass;
    private final File incomingDir;
    private final TetherCallback callback;
    private final String fileFilter;

    private final AtomicBoolean running = new AtomicBoolean(false);
    private ServerSocket serverSocket;
    private ExecutorService pool;
    private Thread acceptThread;

    public EmbeddedFtpServer(
        int port,
        String expectedUser,
        String expectedPass,
        File incomingDir,
        TetherCallback callback
    ) {
        this(port, expectedUser, expectedPass, incomingDir, callback, "all");
    }

    public EmbeddedFtpServer(
        int port,
        String expectedUser,
        String expectedPass,
        File incomingDir,
        TetherCallback callback,
        String fileFilter
    ) {
        this.port = port;
        this.expectedUser = expectedUser != null ? expectedUser.trim() : "";
        this.expectedPass = expectedPass != null ? expectedPass.trim() : "";
        this.incomingDir = incomingDir;
        this.callback = callback;
        this.fileFilter = normalizeFileFilter(fileFilter);
    }

    public static String normalizeFileFilter(String filter) {
        if ("jpeg_only".equalsIgnoreCase(filter)) return "jpeg_only";
        if ("raw_only".equalsIgnoreCase(filter)) return "raw_only";
        return "all";
    }

    public static boolean matchesFileFilter(String fileName, String filter) {
        if (!isSupportedImageName(fileName)) return false;
        String norm = normalizeFileFilter(filter);
        boolean isRaw = RawPreviewExtractor.isRawFileName(fileName);
        if ("jpeg_only".equals(norm)) return !isRaw;
        if ("raw_only".equals(norm)) return isRaw;
        return true;
    }

    public int getBoundPort() {
        return serverSocket != null ? serverSocket.getLocalPort() : port;
    }

    public boolean isRunning() {
        return running.get();
    }

    public void start() throws IOException {
        if (!running.compareAndSet(false, true)) return;
        if (!incomingDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            incomingDir.mkdirs();
        }
        serverSocket = new ServerSocket(port);
        pool = Executors.newCachedThreadPool();
        acceptThread = new Thread(() -> {
            callback.onStatusChanged("listening", "FTP Server listening on port " + getBoundPort());
            while (running.get()) {
                try {
                    Socket client = serverSocket.accept();
                    pool.submit(() -> handleClient(client));
                } catch (IOException e) {
                    if (running.get()) {
                        callback.onStatusChanged("error", "FTP accept error: " + e.getMessage());
                    }
                }
            }
        }, "AMEZI-FTP-Accept");
        acceptThread.setDaemon(true);
        acceptThread.start();
    }

    public void stop() {
        if (!running.compareAndSet(true, false)) return;
        if (serverSocket != null) {
            try {
                serverSocket.close();
            } catch (IOException ignored) {
            }
        }
        if (pool != null) {
            pool.shutdownNow();
        }
        callback.onStatusChanged("stopped", "FTP Server stopped");
    }

    private void handleClient(Socket controlSocket) {
        ServerSocket passiveSocket = null;
        String activeHost = null;
        int activePort = -1;
        String pendingUser = "";
        boolean authed = expectedUser.isEmpty();

        try (
            BufferedReader in = new BufferedReader(
                new InputStreamReader(controlSocket.getInputStream(), StandardCharsets.UTF_8)
            );
            PrintWriter out = new PrintWriter(
                new OutputStreamWriter(controlSocket.getOutputStream(), StandardCharsets.UTF_8),
                true
            )
        ) {
            send(out, "220 AMEZI Lumina Mobile FTP Ready");

            String line;
            while (running.get() && (line = in.readLine()) != null) {
                line = line.trim();
                if (line.isEmpty()) continue;

                int space = line.indexOf(' ');
                String cmd = (space > 0 ? line.substring(0, space) : line).toUpperCase(Locale.US);
                String arg = space > 0 ? line.substring(space + 1).trim() : "";

                switch (cmd) {
                    case "USER":
                        pendingUser = arg;
                        if (expectedUser.isEmpty() && expectedPass.isEmpty()) {
                            authed = true;
                            send(out, "230 Logged in");
                        } else {
                            send(out, "331 Password required");
                        }
                        break;
                    case "PASS":
                        boolean userOk = expectedUser.isEmpty() || expectedUser.equals(pendingUser);
                        boolean passOk = expectedPass.isEmpty() || expectedPass.equals(arg);
                        if (userOk && passOk) {
                            authed = true;
                            send(out, "230 Login successful");
                        } else {
                            send(out, "530 Invalid credentials");
                        }
                        break;
                    case "SYST":
                        send(out, "215 UNIX Type: L8");
                        break;
                    case "FEAT":
                        send(out, "211-Features\r\n UTF8\r\n PASV\r\n EPSV\r\n SIZE\r\n211 End");
                        break;
                    case "OPTS":
                        send(out, "200 OK");
                        break;
                    case "PWD":
                    case "XPWD":
                        send(out, "257 \"/\" is current directory");
                        break;
                    case "CWD":
                    case "XCWD":
                    case "CDUP":
                        send(out, "250 Directory changed");
                        break;
                    case "MKD":
                    case "XMKD":
                        send(out, "257 \"" + arg + "\" created");
                        break;
                    case "TYPE":
                        send(out, "200 Type set to " + (arg.isEmpty() ? "I" : arg));
                        break;
                    case "NOOP":
                        send(out, "200 NOOP ok");
                        break;
                    case "SIZE":
                        send(out, "550 File not found");
                        break;
                    case "PASV":
                        closeQuietly(passiveSocket);
                        passiveSocket = new ServerSocket(0);
                        int pPort = passiveSocket.getLocalPort();
                        String ip = controlSocket.getLocalAddress().getHostAddress();
                        if (ip == null || ip.contains(":")) ip = "127.0.0.1";
                        String[] parts = ip.split("\\.");
                        if (parts.length == 4) {
                            send(
                                out,
                                String.format(
                                    Locale.US,
                                    "227 Entering Passive Mode (%s,%s,%s,%s,%d,%d)",
                                    parts[0], parts[1], parts[2], parts[3],
                                    (pPort >> 8) & 0xFF, pPort & 0xFF
                                )
                            );
                        } else {
                            send(out, "227 Entering Passive Mode (127,0,0,1," + ((pPort >> 8) & 0xFF) + "," + (pPort & 0xFF) + ")");
                        }
                        break;
                    case "EPSV":
                        closeQuietly(passiveSocket);
                        passiveSocket = new ServerSocket(0);
                        send(out, "229 Entering Extended Passive Mode (|||" + passiveSocket.getLocalPort() + "|)");
                        break;
                    case "PORT": {
                        String[] p = arg.split(",");
                        if (p.length == 6) {
                            activeHost = p[0] + "." + p[1] + "." + p[2] + "." + p[3];
                            activePort = (Integer.parseInt(p[4]) << 8) + Integer.parseInt(p[5]);
                            send(out, "200 PORT command successful");
                        } else {
                            send(out, "501 Invalid PORT argument");
                        }
                        break;
                    }
                    case "STOR":
                        if (!authed) {
                            send(out, "530 Please login first");
                            break;
                        }
                        String cleanName = sanitizeFileName(arg);
                        if (cleanName.isEmpty()) {
                            send(out, "550 Invalid filename");
                            break;
                        }
                        send(out, "150 Opening binary mode data connection for " + cleanName);
                        Socket dataSocket = null;
                        try {
                            if (passiveSocket != null) {
                                passiveSocket.setSoTimeout(15000);
                                dataSocket = passiveSocket.accept();
                            } else if (activeHost != null && activePort > 0) {
                                dataSocket = new Socket(activeHost, activePort);
                            } else {
                                send(out, "425 Use PASV or PORT first");
                                break;
                            }

                            File saved = receiveFileAtomic(dataSocket.getInputStream(), cleanName);
                            send(out, "226 Transfer complete");
                            if (saved != null) {
                                if (matchesFileFilter(saved.getName(), fileFilter)) {
                                    callback.onPhotoCaptured(saved, "wifi_ftp", cleanName);
                                } else {
                                    //noinspection ResultOfMethodCallIgnored
                                    saved.delete();
                                }
                            }
                        } catch (Exception ex) {
                            send(out, "426 Transfer aborted: " + ex.getMessage());
                        } finally {
                            closeQuietly(dataSocket);
                            closeQuietly(passiveSocket);
                            passiveSocket = null;
                        }
                        break;
                    case "QUIT":
                        send(out, "221 Goodbye");
                        return;
                    default:
                        send(out, "502 Command not implemented: " + cmd);
                        break;
                }
            }
        } catch (Exception ignored) {
        } finally {
            closeQuietly(passiveSocket);
            closeQuietly(controlSocket);
        }
    }

    private File receiveFileAtomic(InputStream in, String cleanName) throws IOException {
        File tmp = new File(incomingDir, cleanName + "." + System.nanoTime() + ".amezi_tmp");
        try (
            BufferedInputStream bis = new BufferedInputStream(in, 65536);
            FileOutputStream fos = new FileOutputStream(tmp)
        ) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = bis.read(buf)) != -1) {
                fos.write(buf, 0, n);
            }
            fos.flush();
        } catch (IOException e) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw e;
        }

        File dest = uniqueFile(incomingDir, cleanName);
        if (!tmp.renameTo(dest)) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw new IOException("Atomic rename failed for " + cleanName);
        }
        return dest;
    }

    public static File uniqueFile(File dir, String name) {
        File cand = new File(dir, name);
        if (!cand.exists()) return cand;
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        int i = 1;
        while (cand.exists()) {
            cand = new File(dir, stem + "_" + i + ext);
            i++;
        }
        return cand;
    }

    public static String sanitizeFileName(String raw) {
        if (raw == null) return "";
        String norm = raw.replace('\\', '/');
        int slash = norm.lastIndexOf('/');
        String base = slash >= 0 ? norm.substring(slash + 1) : norm;
        return base.replaceAll("[<>:\"/\\\\|?*]", "_").trim();
    }

    public static boolean isSupportedImageName(String name) {
        String lower = name.toLowerCase(Locale.US);
        return lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".png")
            || lower.endsWith(".webp") || lower.endsWith(".heic") || lower.endsWith(".heif")
            || lower.endsWith(".arw") || lower.endsWith(".cr3") || lower.endsWith(".cr2")
            || lower.endsWith(".nef") || lower.endsWith(".dng") || lower.endsWith(".raf")
            || lower.endsWith(".orf") || lower.endsWith(".rw2");
    }

    public static List<String> getLocalIpv4Addresses() {
        List<String> out = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface nif = ifaces.nextElement();
                if (!nif.isUp() || nif.isLoopback()) continue;
                for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress()) {
                        out.add(addr.getHostAddress());
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return out;
    }

    private static void send(PrintWriter out, String msg) {
        out.print(msg + "\r\n");
        out.flush();
    }

    private static void closeQuietly(AutoCloseable c) {
        if (c != null) {
            try {
                c.close();
            } catch (Exception ignored) {
            }
        }
    }
}
