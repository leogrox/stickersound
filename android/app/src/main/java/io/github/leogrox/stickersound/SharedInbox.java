package io.github.leogrox.stickersound;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Lo que otra app le comparte a StickerSound desde su menú "Compartir": un video (por ejemplo el que
 * TikTok guardó en la galería con "Guardar video") o un texto con un enlace. Guarda una sola cosa a la vez,
 * en cache/inbox/, hasta que la web la lea y la descarte.
 *
 * Solo acepta Uris content:// de otras apps: un file:// o una Uri nuestra podría hacer que la app se leyera
 * a sí misma sus archivos privados.
 */
final class SharedInbox {
    static final long MAX_BYTES = 150L * 1024 * 1024;
    static final int MAX_CHUNK = 2 * 1024 * 1024;
    private static final Pattern URL = Pattern.compile("https?://[^\\s<>\"']+", Pattern.CASE_INSENSITIVE);

    private final File dir;
    private final String ownPackage;
    private String kind = "none";
    private File file;
    private String name = "", mime = "", url = "", code = "", error = "";
    private long size;
    private int seq;

    SharedInbox(File dir, String ownPackage) {
        this.dir = dir;
        this.ownPackage = ownPackage;
    }

    /** ¿Es un "Compartir" que esta pantalla sabe recibir? */
    static boolean isShare(Intent i) {
        if (i == null || !Intent.ACTION_SEND.equals(i.getAction())) return false;
        String t = i.getType();
        return t != null && (t.startsWith("video/") || t.startsWith("text/"));
    }

    /** Primer enlace http(s) del texto, sin la puntuación final que suele ir pegada. */
    static String firstUrl(String text) {
        if (text == null) return "";
        Matcher m = URL.matcher(text);
        if (!m.find()) return "";
        String u = m.group();
        while (!u.isEmpty() && ".,;:!?)]}".indexOf(u.charAt(u.length() - 1)) >= 0) u = u.substring(0, u.length() - 1);
        return u;
    }

    static boolean isTikTok(String url) {
        try {
            String h = Uri.parse(url).getHost();
            if (h == null) return false;
            h = h.toLowerCase(Locale.ROOT);
            return h.equals("tiktok.com") || h.endsWith(".tiktok.com");
        } catch (RuntimeException e) {
            return false;
        }
    }

    /**
     * Marca el inicio de una entrega y devuelve su número. La copia del video va en otro hilo con {@link #accept};
     * mientras tanto la web ve "loading".
     */
    synchronized int begin() {
        clearLocked();
        kind = "loading";
        return ++seq;
    }

    /** Lee el Intent (fuera del hilo de la interfaz: copia el video entero). Devuelve false si llegó otro después. */
    boolean accept(int ticket, ContentResolver cr, Intent i) {
        String type = i.getType() == null ? "" : i.getType();
        if (type.startsWith("text/")) {
            String text = i.getStringExtra(Intent.EXTRA_TEXT);
            String u = firstUrl(text);
            synchronized (this) {
                if (ticket != seq) return false;
                if (u.isEmpty()) return failLocked("no_link", "Lo que compartiste no trae ningún video ni enlace.");
                kind = "link";
                url = u;
                return true;
            }
        }
        Uri uri = stream(i);
        if (uri == null || !"content".equals(uri.getScheme()) || isOwn(uri)) {
            synchronized (this) {
                return ticket == seq && failLocked("no_video", "No se pudo leer el video compartido.");
            }
        }
        String gotMime = safe(() -> cr.getType(uri));
        if (gotMime == null || gotMime.isEmpty()) gotMime = type;
        if (!gotMime.startsWith("video/")) {
            synchronized (this) {
                return ticket == seq && failLocked("not_video", "Eso no es un video. Comparte el video que guardaste.");
            }
        }
        String display = displayName(cr, uri);
        File target = new File(dir, "shared-" + ticket + ".bin");
        try {
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("sin carpeta");
            long n;
            try (InputStream in = cr.openInputStream(uri); OutputStream out = new FileOutputStream(target)) {
                if (in == null) throw new IOException("sin datos");
                n = copy(in, out);
            }
            synchronized (this) {
                if (ticket != seq) {
                    target.delete();
                    return false;
                }
                if (n < 0) {
                    target.delete();
                    return failLocked("too_big", "El video pesa más de " + (MAX_BYTES >> 20) + " MB. Recórtalo en la galería y vuelve a compartirlo.");
                }
                if (n == 0) {
                    target.delete();
                    return failLocked("empty", "El video compartido llegó vacío.");
                }
                kind = "video";
                file = target;
                size = n;
                mime = gotMime;
                name = SharedFilesProvider.safeName(display, "video-compartido.mp4");
                return true;
            }
        } catch (IOException | SecurityException e) {
            target.delete();
            synchronized (this) {
                return ticket == seq && failLocked("unreadable", "No se pudo leer el video compartido.");
            }
        }
    }

    synchronized JSONObject info() throws JSONException {
        JSONObject o = new JSONObject();
        o.put("ok", true);
        o.put("kind", kind);
        o.put("id", seq);
        switch (kind) {
            case "video":
                o.put("name", name);
                o.put("mime", mime);
                o.put("size", size);
                break;
            case "link":
                o.put("url", url);
                o.put("tiktok", isTikTok(url));
                break;
            case "error":
                o.put("code", code);
                o.put("error", error);
                break;
            default:
                break;
        }
        return o;
    }

    /** Un trozo del video compartido (como mucho {@link #MAX_CHUNK} bytes); vacío al llegar al final. */
    synchronized byte[] read(long offset, int length) throws PackException, IOException {
        if (!"video".equals(kind) || file == null) throw new PackException("no_shared", "No hay ningún video compartido");
        if (offset < 0 || offset > size || length < 1) throw new PackException("bad_request", "Trozo no válido");
        int n = (int) Math.min(Math.min(length, MAX_CHUNK), size - offset);
        byte[] out = new byte[n];
        try (RandomAccessFile f = new RandomAccessFile(file, "r")) {
            f.seek(offset);
            f.readFully(out);
        }
        return out;
    }

    synchronized void clear() {
        clearLocked();
        seq++;
    }

    private void clearLocked() {
        if (file != null) file.delete();
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) f.delete();
        file = null;
        kind = "none";
        name = mime = url = code = error = "";
        size = 0;
    }

    private boolean failLocked(String c, String message) {
        kind = "error";
        code = c;
        error = message;
        return true;
    }

    private boolean isOwn(Uri uri) {
        String a = uri.getAuthority();
        return a == null || a.equals(ownPackage) || a.startsWith(ownPackage + ".");
    }

    @SuppressWarnings("deprecation")
    private static Uri stream(Intent i) {
        if (Build.VERSION.SDK_INT >= 33) return i.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        return i.getParcelableExtra(Intent.EXTRA_STREAM);
    }

    private static String displayName(ContentResolver cr, Uri uri) {
        try (Cursor c = cr.query(uri, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
        } catch (RuntimeException e) {
            // Algunas apps no responden a la consulta del nombre: se usa uno genérico.
        }
        return "";
    }

    /** Copia hasta MAX_BYTES; devuelve -1 si el archivo es más grande. */
    private static long copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[64 * 1024];
        long total = 0;
        for (int r; (r = in.read(buf)) > 0; ) {
            total += r;
            if (total > MAX_BYTES) return -1;
            out.write(buf, 0, r);
        }
        return total;
    }

    private interface Get {
        String get();
    }

    private static String safe(Get g) {
        try {
            return g.get();
        } catch (RuntimeException e) {
            return null;
        }
    }
}
