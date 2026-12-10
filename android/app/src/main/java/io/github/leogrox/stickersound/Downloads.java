package io.github.leogrox.stickersound;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;

import java.io.IOException;
import java.io.OutputStream;

/** Guarda un archivo en la carpeta Descargas/StickerSound (no necesita permisos desde Android 10). */
final class Downloads {
    private Downloads() {}

    static String save(Context c, String name, String mime, byte[] data) throws IOException {
        ContentResolver r = c.getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/StickerSound");
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = r.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (uri == null) throw new IOException("No se pudo crear el archivo en Descargas");
        try (OutputStream out = r.openOutputStream(uri)) {
            if (out == null) throw new IOException("No se pudo escribir en Descargas");
            out.write(data);
        } catch (IOException | RuntimeException e) {
            r.delete(uri, null, null);
            throw e;
        }
        ContentValues done = new ContentValues();
        done.put(MediaStore.MediaColumns.IS_PENDING, 0);
        r.update(uri, done, null, null);
        return "Descargas/StickerSound/" + name;
    }
}
