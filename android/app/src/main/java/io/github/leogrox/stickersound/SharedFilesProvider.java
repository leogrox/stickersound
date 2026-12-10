package io.github.leogrox.stickersound;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.file.Files;
import java.security.SecureRandom;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Entrega archivos temporales a otras apps (por ejemplo WhatsApp) al compartir. No está exportado:
 * solo lo lee quien reciba un permiso puntual en el Intent. Cada archivo vive en cache/shared/&lt;id&gt;/&lt;nombre&gt;.
 */
public class SharedFilesProvider extends ContentProvider {
    private static final Pattern DIR = Pattern.compile("^[a-f0-9]{16}$");
    private static final Pattern NAME = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$");
    private static final long MAX_AGE_MS = 24L * 3600 * 1000;
    private static final SecureRandom RANDOM = new SecureRandom();

    static File root(Context c) {
        return new File(c.getCacheDir(), "shared");
    }

    /** Nombre seguro para guardar: solo letras, números, punto, guion y guion bajo. */
    static String safeName(String name, String fallback) {
        String n = name == null ? "" : name.replaceAll("[^A-Za-z0-9._-]", "_").replace("..", "_");
        while (n.startsWith(".") || n.startsWith("_")) n = n.substring(1);
        if (n.length() > 80) {
            int dot = n.lastIndexOf('.');
            String ext = dot > 0 && n.length() - dot <= 8 ? n.substring(dot) : "";
            n = n.substring(0, 80 - ext.length()) + ext;
        }
        return n.isEmpty() ? fallback : n;
    }

    /** Guarda los bytes y devuelve el identificador "carpeta/nombre" que luego se pasa a {@link #uriFor}. */
    static String stage(Context c, String name, byte[] data) throws IOException {
        purgeOld(c);
        byte[] r = new byte[8];
        RANDOM.nextBytes(r);
        StringBuilder dir = new StringBuilder();
        for (byte b : r) dir.append(String.format(Locale.ROOT, "%02x", b));
        String file = safeName(name, "archivo");
        File d = new File(root(c), dir.toString());
        if (!d.mkdirs()) throw new IOException("No se pudo crear la carpeta temporal");
        Files.write(new File(d, file).toPath(), data);
        return dir + "/" + file;
    }

    /** Dirección content:// de un archivo preparado, o null si el identificador no es válido. */
    static Uri uriFor(Context c, String token) {
        File f = resolve(c, token);
        if (f == null) return null;
        String[] p = token.split("/");
        return new Uri.Builder().scheme("content").authority(BuildConfig.SHARED_AUTHORITY).appendPath(p[0]).appendPath(p[1]).build();
    }

    static File resolve(Context c, String token) {
        if (token == null) return null;
        String[] p = token.split("/", -1);
        if (p.length != 2 || !DIR.matcher(p[0]).matches() || !NAME.matcher(p[1]).matches() || p[1].contains("..")) return null;
        File f = new File(new File(root(c), p[0]), p[1]);
        return f.isFile() ? f : null;
    }

    /** Tipo de archivo según la extensión; los habituales van fijos para que no cambien según la versión de Android. */
    static String mimeOf(String name) {
        int dot = name.lastIndexOf('.');
        String ext = dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
        switch (ext) {
            case "webp": return "image/webp";
            case "png": return "image/png";
            case "wav": return "audio/wav";
            case "webm": return "video/webm";
            case "mp4": return "video/mp4";
            default:
                String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                return mime != null ? mime : "application/octet-stream";
        }
    }

    private static void purgeOld(Context c) {
        File[] dirs = root(c).listFiles();
        if (dirs == null) return;
        long limit = System.currentTimeMillis() - MAX_AGE_MS;
        for (File d : dirs) {
            if (d.lastModified() >= limit) continue;
            File[] kids = d.listFiles();
            if (kids != null) for (File k : kids) k.delete();
            d.delete();
        }
    }

    private File fromUri(Uri uri) {
        List<String> seg = uri.getPathSegments();
        return seg.size() == 2 ? resolve(getContext(), seg.get(0) + "/" + seg.get(1)) : null;
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("Solo lectura");
        File f = fromUri(uri);
        if (f == null) throw new FileNotFoundException("No existe: " + uri);
        return ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        File f = fromUri(uri);
        if (f == null) return null;
        String[] cols = projection != null ? projection : new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor c = new MatrixCursor(cols);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
            else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = f.length();
        }
        c.addRow(row);
        return c;
    }

    @Override
    public String getType(Uri uri) {
        File f = fromUri(uri);
        return f == null ? null : mimeOf(f.getName());
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException("Not supported");
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Not supported");
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        throw new UnsupportedOperationException("Not supported");
    }
}
