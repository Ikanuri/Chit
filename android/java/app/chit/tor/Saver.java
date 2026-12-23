package app.chit.tor;

import android.content.*;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;

import java.io.*;

/** Menulis media yang disimpan pengguna ke folder Download (Android 10+) atau folder aplikasi (lebih lama). */
class Saver {
    private final Context ctx;
    private final OutputStream out;
    private Uri uri;
    private File file;

    Saver(Context ctx, String name, String mime) throws IOException {
        this.ctx = ctx;
        String safe = name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").replaceAll("^\\.+", "_");
        if (safe.isEmpty()) safe = "file";
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, safe);
            v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Chit");
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            uri = ctx.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new IOException("tidak bisa membuat file");
            out = ctx.getContentResolver().openOutputStream(uri);
        } else {
            File dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            file = new File(dir, System.currentTimeMillis() + "-" + safe);
            out = new FileOutputStream(file);
        }
    }

    boolean write(byte[] b) {
        try {
            out.write(b);
            return true;
        } catch (IOException e) {
            discard();
            return false;
        }
    }

    String finish() {
        try {
            out.close();
            if (uri == null) return "Tersimpan di " + file.getPath();
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.IS_PENDING, 0);
            ctx.getContentResolver().update(uri, v, null, null);
            return "Tersimpan di Download/Chit";
        } catch (IOException e) {
            discard();
            return "";
        }
    }

    private void discard() {
        try {
            out.close();
        } catch (IOException ignored) {
        }
        if (uri != null) ctx.getContentResolver().delete(uri, null, null);
        else if (file != null) file.delete();
    }
}
