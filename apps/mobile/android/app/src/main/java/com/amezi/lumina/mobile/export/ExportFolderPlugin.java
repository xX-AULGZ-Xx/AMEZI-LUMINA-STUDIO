package com.amezi.lumina.mobile.export;

import android.app.Activity;
import android.content.Intent;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.util.Base64;

import androidx.activity.result.ActivityResult;
import androidx.documentfile.provider.DocumentFile;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.OutputStream;

/**
 * Native Android Storage Access Framework (SAF) Folder Picker & File Writer.
 * Persists URI write permissions across app restarts so photographers can export
 * directly to any Internal Storage or SD Card folder.
 */
@CapacitorPlugin(name = "ExportFolder")
public class ExportFolderPlugin extends Plugin {

    @PluginMethod
    public void pickFolder(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        intent.addFlags(
            Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
        );
        startActivityForResult(call, intent, "onFolderPicked");
    }

    @ActivityCallback
    private void onFolderPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Folder selection cancelled");
            return;
        }
        Uri treeUri = result.getData().getData();
        if (treeUri == null) {
            call.reject("No folder URI returned");
            return;
        }
        try {
            int takeFlags = result.getData().getFlags()
                & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            if (takeFlags == 0) {
                takeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
            }
            getContext().getContentResolver().takePersistableUriPermission(treeUri, takeFlags);
        } catch (Exception ignored) {
        }

        DocumentFile doc = DocumentFile.fromTreeUri(getContext(), treeUri);
        String name = (doc != null && doc.getName() != null) ? doc.getName() : treeUri.getLastPathSegment();

        JSObject ret = new JSObject();
        ret.put("treeUri", treeUri.toString());
        ret.put("displayName", name != null ? name : "Selected Folder");
        call.resolve(ret);
    }

    @PluginMethod
    public void saveFileToTree(PluginCall call) {
        String treeUriStr = call.getString("treeUri", "");
        String subfolder = call.getString("subfolder", "");
        String fileName = call.getString("fileName", "export.jpg");
        String mimeType = call.getString("mimeType", "image/jpeg");
        String base64Data = call.getString("base64Data", "");

        if (treeUriStr == null || treeUriStr.isEmpty()) {
            call.reject("treeUri is required");
            return;
        }

        try {
            Uri treeUri = Uri.parse(treeUriStr);
            DocumentFile targetDir = DocumentFile.fromTreeUri(getContext(), treeUri);
            if (targetDir == null || !targetDir.exists()) {
                call.reject("Selected folder is no longer accessible. Please pick folder again.");
                return;
            }

            String cleanSub = subfolder != null ? subfolder.trim().replaceAll("[<>:\"/\\\\|?*]+", "_") : "";
            if (!cleanSub.isEmpty()) {
                DocumentFile existingSub = targetDir.findFile(cleanSub);
                if (existingSub != null && existingSub.isDirectory()) {
                    targetDir = existingSub;
                } else {
                    DocumentFile createdSub = targetDir.createDirectory(cleanSub);
                    if (createdSub != null) {
                        targetDir = createdSub;
                    }
                }
            }

            // Replace existing file of same name if present
            DocumentFile existing = targetDir.findFile(fileName);
            if (existing != null && existing.isFile()) {
                existing.delete();
            }

            DocumentFile outDoc = targetDir.createFile(mimeType, fileName);
            if (outDoc == null) {
                call.reject("Failed to create file in selected folder");
                return;
            }

            byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
            try (OutputStream os = getContext().getContentResolver().openOutputStream(outDoc.getUri())) {
                if (os == null) {
                    call.reject("Unable to open output stream");
                    return;
                }
                os.write(bytes);
                os.flush();
            }

            JSObject ret = new JSObject();
            ret.put("uri", outDoc.getUri().toString());
            ret.put("fileName", outDoc.getName() != null ? outDoc.getName() : fileName);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("SAF export failed: " + ex.getMessage(), ex);
        }
    }

    @PluginMethod
    public void scanMediaFile(PluginCall call) {
        String filePath = call.getString("filePath", "");
        if (filePath != null && !filePath.isEmpty()) {
            String clean = filePath.startsWith("file://") ? Uri.parse(filePath).getPath() : filePath;
            if (clean != null) {
                MediaScannerConnection.scanFile(getContext(), new String[]{clean}, null, null);
            }
        }
        call.resolve();
    }
}
