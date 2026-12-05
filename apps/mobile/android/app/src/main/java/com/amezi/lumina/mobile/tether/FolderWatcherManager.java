package com.amezi.lumina.mobile.tether;

import android.content.ContentResolver;
import android.content.Context;
import android.database.ContentObserver;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Watches Android MediaStore for new images saved by camera companion apps
 * (Sony Creators' App, Canon Camera Connect, Fujifilm XApp) or DCIM/SD readers.
 */
public class FolderWatcherManager {
    private final Context context;
    private final String folderFilter;
    private final File incomingDir;
    private final TetherCallback callback;
    private final String fileFilter;
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final Set<Long> seenIds = new HashSet<>();
    private ContentObserver observer;
    private ExecutorService executor;
    private long startTimestampSec;

    public FolderWatcherManager(Context context, String folderFilter, File incomingDir, TetherCallback callback) {
        this(context, folderFilter, incomingDir, callback, "all");
    }

    public FolderWatcherManager(Context context, String folderFilter, File incomingDir, TetherCallback callback, String fileFilter) {
        this.context = context.getApplicationContext();
        this.folderFilter = folderFilter != null ? folderFilter.trim().toLowerCase(Locale.US) : "";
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
        startTimestampSec = System.currentTimeMillis() / 1000L;
        executor = Executors.newSingleThreadExecutor();
        observer = new ContentObserver(new Handler(Looper.getMainLooper())) {
            @Override
            public void onChange(boolean selfChange) {
                if (running.get()) {
                    executor.submit(() -> scanRecentMedia());
                }
            }
        };
        context.getContentResolver().registerContentObserver(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            true,
            observer
        );
        callback.onStatusChanged(
            "listening",
            folderFilter.isEmpty() ? "Watching all new Gallery photos" : "Watching folder: " + folderFilter
        );
    }

    public void stop() {
        if (!running.compareAndSet(true, false)) return;
        if (observer != null) {
            try {
                context.getContentResolver().unregisterContentObserver(observer);
            } catch (Exception ignored) {
            }
            observer = null;
        }
        if (executor != null) {
            executor.shutdownNow();
        }
        callback.onStatusChanged("stopped", "Folder Watcher stopped");
    }

    private void scanRecentMedia() {
        ContentResolver resolver = context.getContentResolver();
        String relCol = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
            ? MediaStore.Images.Media.RELATIVE_PATH
            : MediaStore.Images.Media.DATA;
        String[] projection = new String[]{
            MediaStore.Images.Media._ID,
            MediaStore.Images.Media.DISPLAY_NAME,
            MediaStore.Images.Media.DATE_ADDED,
            relCol
        };
        String selection = MediaStore.Images.Media.DATE_ADDED + " >= ?";
        String[] selectionArgs = new String[]{String.valueOf(startTimestampSec)};
        String sortOrder = MediaStore.Images.Media.DATE_ADDED + " DESC";

        try (Cursor cursor = resolver.query(
            MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
            projection,
            selection,
            selectionArgs,
            sortOrder
        )) {
            if (cursor == null) return;
            int idCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media._ID);
            int nameCol = cursor.getColumnIndexOrThrow(MediaStore.Images.Media.DISPLAY_NAME);
            int pathCol = cursor.getColumnIndexOrThrow(relCol);

            while (cursor.moveToNext()) {
                long id = cursor.getLong(idCol);
                if (seenIds.contains(id)) continue;

                String name = EmbeddedFtpServer.sanitizeFileName(cursor.getString(nameCol));
                String relPath = cursor.getString(pathCol);
                String normPath = relPath != null ? relPath.toLowerCase(Locale.US) : "";

                // Avoid re-importing our own exported files
                if (normPath.contains("amezi_lumina")) {
                    seenIds.add(id);
                    continue;
                }
                if (!folderFilter.isEmpty() && !normPath.contains(folderFilter)) {
                    continue;
                }
                if (!EmbeddedFtpServer.matchesFileFilter(name, fileFilter)) {
                    seenIds.add(id);
                    continue;
                }

                seenIds.add(id);
                Uri contentUri = Uri.withAppendedPath(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, String.valueOf(id));
                copyUriToIncoming(resolver, contentUri, name);
            }
        } catch (Exception ignored) {
        }
    }

    private void copyUriToIncoming(ContentResolver resolver, Uri uri, String name) {
        File tmp = new File(incomingDir, name + "." + System.nanoTime() + ".amezi_tmp");
        try (InputStream is = resolver.openInputStream(uri); FileOutputStream fos = new FileOutputStream(tmp)) {
            if (is == null) return;
            byte[] buf = new byte[65536];
            int n;
            while ((n = is.read(buf)) != -1) {
                fos.write(buf, 0, n);
            }
            fos.flush();
            File dest = EmbeddedFtpServer.uniqueFile(incomingDir, name);
            if (tmp.renameTo(dest)) {
                callback.onPhotoCaptured(dest, "watched_folder", name);
            } else {
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        } catch (Exception ignored) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
        }
    }
}
