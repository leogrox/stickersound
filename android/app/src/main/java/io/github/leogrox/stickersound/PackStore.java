package io.github.leogrox.stickersound;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Guarda en disco los packs que la web entrega a la app y los valida con las reglas de WhatsApp
 * antes de publicarlos. Un pack se prepara en una carpeta temporal y solo pasa a su sitio definitivo
 * (de una vez) si todo es válido, así WhatsApp nunca lee un pack a medias.
 */
final class PackStore {
    static final class Sticker {
        final String file;
        final String alt;
        final List<String> emojis;

        Sticker(String file, List<String> emojis, String alt) {
            this.file = file;
            this.emojis = emojis;
            this.alt = alt;
        }
    }

    static final class Pack {
        final String id;
        final String name;
        final String publisher;
        final String website;
        final String tray;
        final String version;
        final boolean animated;
        final long createdAt;
        final List<Sticker> stickers;
        final File dir;

        Pack(String id, String name, String publisher, String website, String tray, String version,
             boolean animated, long createdAt, List<Sticker> stickers, File dir) {
            this.id = id;
            this.name = name;
            this.publisher = publisher;
            this.website = website;
            this.tray = tray;
            this.version = version;
            this.animated = animated;
            this.createdAt = createdAt;
            this.stickers = stickers;
            this.dir = dir;
        }
    }

    static final int MAX_PACKS = 40;
    static final long MAX_STAGING_BYTES = 20L * 1024 * 1024;
    private static final Object LOCK = new Object();
    private static final Pattern ID = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$");
    private static final Pattern FILE = Pattern.compile("^[A-Za-z0-9_-]{1,40}\\.(webp|png)$");
    private static final String META = "pack.json";

    private final File root;
    private final File staging;

    PackStore(File filesDir) {
        root = new File(filesDir, "packs");
        staging = new File(root, ".staging");
    }

    static boolean validId(String id) {
        return id != null && ID.matcher(id).matches();
    }

    static boolean validFileName(String name) {
        return name != null && FILE.matcher(name).matches();
    }

    /* ---------- Preparación ---------- */

    void begin(String id) throws PackException {
        requireId(id);
        synchronized (LOCK) {
            File dir = new File(staging, id);
            deleteTree(dir);
            if (!dir.mkdirs()) throw new PackException("io", "No se pudo preparar el pack en el teléfono");
        }
    }

    void putFile(String id, String name, byte[] data) throws PackException {
        requireId(id);
        if (!validFileName(name)) throw new PackException("bad_name", "Nombre de archivo no válido: " + name);
        synchronized (LOCK) {
            File dir = new File(staging, id);
            if (!dir.isDirectory()) throw new PackException("no_begin", "El pack no se había iniciado");
            long used = 0;
            File[] have = dir.listFiles();
            if (have != null) for (File f : have) if (!f.getName().equals(name)) used += f.length();
            if (used + data.length > MAX_STAGING_BYTES) throw new PackException("too_big", "El pack pesa demasiado");
            try {
                Files.write(new File(dir, name).toPath(), data);
            } catch (IOException e) {
                throw new PackException("io", "No se pudo guardar el archivo " + name);
            }
        }
    }

    /** Valida lo recibido y lo publica. {@code metaJson}: name, publisher, tray, animated, stickers[{file, emojis, alt}]. */
    Pack commit(String id, String metaJson) throws PackException {
        requireId(id);
        synchronized (LOCK) {
            File stage = new File(staging, id);
            if (!stage.isDirectory()) throw new PackException("no_begin", "El pack no se había iniciado");
            JSONObject m;
            try {
                m = new JSONObject(metaJson);
            } catch (JSONException e) {
                throw new PackException("bad_meta", "Los datos del pack no son válidos");
            }
            String name = limited(m.optString("name", "").trim(), "El nombre del pack");
            String publisher = limited(m.optString("publisher", "").trim(), "El editor del pack");
            String website = m.optString("website", "").trim();
            if (!website.isEmpty() && (!website.startsWith("https://") || website.length() > 200)) {
                throw new PackException("bad_meta", "La web del editor debe empezar por https://");
            }
            String tray = m.optString("tray", "tray.png");
            boolean animated = m.optBoolean("animated", false);

            JSONArray arr = m.optJSONArray("stickers");
            int n = arr == null ? 0 : arr.length();
            if (n < PackRules.STICKERS_MIN || n > PackRules.STICKERS_MAX) {
                throw new PackException("bad_count", "Un pack necesita entre " + PackRules.STICKERS_MIN + " y "
                        + PackRules.STICKERS_MAX + " stickers (tiene " + n + ")");
            }
            if (!validFileName(tray) || !tray.endsWith(".png")) throw new PackException("bad_name", "El icono del pack debe ser un PNG");

            MessageDigest sha = digest();
            update(sha, name + "\n" + publisher + "\n" + animated + "\n");
            List<Sticker> list = new ArrayList<>();
            Set<String> files = new HashSet<>();
            files.add(tray);
            for (int i = 0; i < n; i++) {
                JSONObject o = arr.optJSONObject(i);
                int num = i + 1;
                if (o == null) throw new PackException("bad_meta", "Falta el sticker " + num);
                String file = o.optString("file", "");
                if (!validFileName(file) || !file.endsWith(".webp")) throw new PackException("bad_name", "El sticker " + num + " debe ser un archivo .webp");
                if (!files.add(file)) throw new PackException("bad_name", "El archivo " + file + " está repetido");
                List<String> emojis = emojisOf(o.optJSONArray("emojis"), num);
                String alt = o.optString("alt", "").trim();
                int altMax = animated ? PackRules.ALT_ANIMATED_MAX : PackRules.ALT_STATIC_MAX;
                if (alt.length() > altMax) alt = alt.substring(0, altMax);
                byte[] bytes = read(new File(stage, file), "Falta el archivo del sticker " + num);
                checkSticker(num, bytes, animated);
                update(sha, file + "\n" + String.join(",", emojis) + "\n" + alt + "\n");
                sha.update(bytes);
                list.add(new Sticker(file, Collections.unmodifiableList(emojis), alt));
            }
            byte[] trayBytes = read(new File(stage, tray), "Falta el icono del pack");
            checkTray(trayBytes);
            sha.update(trayBytes);

            String version = hex(sha.digest()).substring(0, 16);
            long now = System.currentTimeMillis();
            JSONObject out = new JSONObject();
            try {
                out.put("v", 1).put("identifier", id).put("name", name).put("publisher", publisher).put("website", website)
                        .put("tray", tray).put("animated", animated).put("version", version).put("createdAt", now);
                JSONArray st = new JSONArray();
                for (Sticker s : list) {
                    st.put(new JSONObject().put("file", s.file).put("emojis", new JSONArray(s.emojis)).put("alt", s.alt));
                }
                out.put("stickers", st);
                Files.write(new File(stage, META).toPath(), out.toString().getBytes(StandardCharsets.UTF_8));
            } catch (JSONException | IOException e) {
                throw new PackException("io", "No se pudo guardar el pack");
            }
            // Fuera lo que el pack no usa.
            File[] extra = stage.listFiles();
            if (extra != null) for (File f : extra) if (!files.contains(f.getName()) && !f.getName().equals(META)) deleteTree(f);

            publish(id, stage);
            evictOld();
            return get(id);
        }
    }

    /* ---------- Lectura ---------- */

    List<Pack> list() {
        List<Pack> out = new ArrayList<>();
        synchronized (LOCK) {
            File[] dirs = root.listFiles();
            if (dirs == null) return out;
            for (File d : dirs) {
                if (!d.isDirectory() || d.getName().startsWith(".") || !validId(d.getName())) continue;
                Pack p = parse(d);
                if (p != null) out.add(p);
            }
        }
        Collections.sort(out, (a, b) -> Long.compare(a.createdAt, b.createdAt));
        return out;
    }

    Pack get(String id) {
        if (!validId(id)) return null;
        synchronized (LOCK) {
            File dir = new File(root, id);
            return dir.isDirectory() ? parse(dir) : null;
        }
    }

    /** Archivo de un pack (sticker o icono) o null si no pertenece a él; nunca sale de la carpeta del pack. */
    File fileFor(String id, String name) {
        Pack p = get(id);
        if (p == null || name == null) return null;
        boolean known = name.equals(p.tray);
        for (Sticker s : p.stickers) known |= s.file.equals(name);
        if (!known || !validFileName(name)) return null;
        File f = new File(p.dir, name);
        return f.isFile() ? f : null;
    }

    boolean delete(String id) {
        if (!validId(id)) return false;
        synchronized (LOCK) {
            File dir = new File(root, id);
            boolean had = dir.exists();
            deleteTree(dir);
            deleteTree(new File(staging, id));
            return had;
        }
    }

    /* ---------- Reglas de WhatsApp ---------- */

    private static void checkSticker(int num, byte[] bytes, boolean animated) throws PackException {
        int max = animated ? PackRules.ANIMATED_MAX_BYTES : PackRules.STATIC_MAX_BYTES;
        if (bytes.length > max) {
            throw new PackException("too_big", "El sticker " + num + " pesa " + kb(bytes.length) + " KB y el máximo es " + (max / 1024) + " KB");
        }
        ImageInfo info;
        try {
            info = ImageInfo.webp(bytes);
        } catch (PackException e) {
            throw new PackException("bad_image", "El sticker " + num + ": " + e.getMessage());
        }
        if (info.width != PackRules.STICKER_PX || info.height != PackRules.STICKER_PX) {
            throw new PackException("bad_size", "El sticker " + num + " mide " + info.width + "×" + info.height + " px y debe medir 512×512");
        }
        if (animated) {
            if (info.frames <= 1) throw new PackException("not_animated", "El sticker " + num + " no está animado y el pack es de stickers animados");
            if (info.minFrameMs < PackRules.FRAME_MIN_MS) throw new PackException("bad_frames", "El sticker " + num + " tiene cuadros demasiado rápidos");
            if (info.totalMs > PackRules.ANIMATION_MAX_MS) {
                throw new PackException("too_long", "El sticker " + num + " dura " + (info.totalMs / 1000.0) + " s y el máximo es 10 s");
            }
        } else if (info.frames > 1) {
            throw new PackException("animated", "El sticker " + num + " está animado y el pack es de stickers fijos");
        }
    }

    private static void checkTray(byte[] bytes) throws PackException {
        if (bytes.length > PackRules.TRAY_MAX_BYTES) {
            throw new PackException("too_big", "El icono del pack pesa " + kb(bytes.length) + " KB y el máximo es " + (PackRules.TRAY_MAX_BYTES / 1024) + " KB");
        }
        int[] wh;
        try {
            wh = ImageInfo.pngSize(bytes);
        } catch (PackException e) {
            throw new PackException("bad_image", "El icono del pack: " + e.getMessage());
        }
        for (int side : wh) {
            if (side < PackRules.TRAY_MIN_PX || side > PackRules.TRAY_MAX_PX) {
                throw new PackException("bad_size", "El icono del pack mide " + wh[0] + "×" + wh[1] + " px; debe estar entre 24 y 512 (lo ideal es 96×96)");
            }
        }
    }

    private static List<String> emojisOf(JSONArray a, int num) throws PackException {
        int n = a == null ? 0 : a.length();
        if (n < PackRules.EMOJIS_MIN || n > PackRules.EMOJIS_MAX) {
            throw new PackException("bad_emojis", "El sticker " + num + " necesita entre 1 y 3 emojis");
        }
        List<String> out = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            String e = a.optString(i, "").trim();
            if (e.isEmpty() || e.length() > 20 || e.indexOf(',') >= 0) throw new PackException("bad_emojis", "Emoji no válido en el sticker " + num);
            out.add(e);
        }
        return out;
    }

    private static String limited(String text, String what) throws PackException {
        if (text.isEmpty()) throw new PackException("bad_meta", what + " no puede estar vacío");
        if (text.length() > PackRules.TEXT_MAX) throw new PackException("bad_meta", what + " no puede pasar de " + PackRules.TEXT_MAX + " caracteres");
        return text;
    }

    /* ---------- Disco ---------- */

    private Pack parse(File dir) {
        try {
            JSONObject m = new JSONObject(new String(Files.readAllBytes(new File(dir, META).toPath()), StandardCharsets.UTF_8));
            List<Sticker> list = new ArrayList<>();
            JSONArray arr = m.getJSONArray("stickers");
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                List<String> emojis = new ArrayList<>();
                JSONArray ea = o.getJSONArray("emojis");
                for (int j = 0; j < ea.length(); j++) emojis.add(ea.getString(j));
                list.add(new Sticker(o.getString("file"), emojis, o.optString("alt", "")));
            }
            return new Pack(m.getString("identifier"), m.getString("name"), m.getString("publisher"), m.optString("website", ""),
                    m.getString("tray"), m.getString("version"), m.optBoolean("animated", false), m.optLong("createdAt", 0), list, dir);
        } catch (IOException | JSONException e) {
            return null;
        }
    }

    private void publish(String id, File stage) throws PackException {
        File dest = new File(root, id);
        File old = null;
        if (dest.exists()) {
            old = new File(staging, ".old-" + id + "-" + System.nanoTime());
            if (!dest.renameTo(old)) throw new PackException("io", "No se pudo reemplazar el pack anterior");
        }
        if (!stage.renameTo(dest)) {
            if (old != null) old.renameTo(dest);
            throw new PackException("io", "No se pudo guardar el pack");
        }
        if (old != null) deleteTree(old);
    }

    private void evictOld() {
        List<Pack> all = list();
        for (int i = 0; i < all.size() - MAX_PACKS; i++) deleteTree(all.get(i).dir);
    }

    private static void requireId(String id) throws PackException {
        if (!validId(id)) throw new PackException("bad_id", "Identificador de pack no válido");
    }

    private static byte[] read(File f, String missing) throws PackException {
        try {
            return Files.readAllBytes(f.toPath());
        } catch (IOException e) {
            throw new PackException("missing_file", missing);
        }
    }

    private static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        f.delete();
    }

    private static MessageDigest digest() throws PackException {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException e) {
            throw new PackException("io", "Este teléfono no puede calcular la versión del pack");
        }
    }

    private static void update(MessageDigest d, String s) {
        d.update(s.getBytes(StandardCharsets.UTF_8));
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format(Locale.ROOT, "%02x", x));
        return sb.toString();
    }

    private static long kb(int bytes) {
        return Math.round(bytes / 1024.0);
    }
}
