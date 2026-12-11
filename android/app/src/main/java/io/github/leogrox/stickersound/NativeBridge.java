package io.github.leogrox.stickersound;

import android.app.Activity;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.util.Base64;
import android.util.Log;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.regex.Pattern;

/**
 * Lo único que la página web puede pedirle a la app (objeto {@code window.StickerSoundNative}).
 * Las firmas están en android/bridge-api.json, que también usan las pruebas de la web.
 * Cada método devuelve un JSON {"ok":true,...} o {"ok":false,"code":"...","error":"..."} y nunca lanza
 * excepciones hacia la página. Solo responde si la página actual es la web de StickerSound.
 */
final class NativeBridge {
    static final int API = 2;
    static final int REQ_ADD_PACK = 200;
    /** Tope de texto base64 por llamada (~18 MB de archivo). */
    static final int MAX_BASE64 = 24 * 1024 * 1024;
    static final int MAX_SHARE_FILES = 30;
    private static final long PENDING_STALE_MS = 10 * 60 * 1000;
    private static final Pattern REQUEST_ID = Pattern.compile("^[A-Za-z0-9_-]{1,40}$");
    private static final Pattern MIME = Pattern.compile("^[a-z]+/[a-z0-9.+-]{1,60}$");
    private static final String TAG = "StickerSound";

    /** Lo que el puente necesita de la pantalla que lo contiene. */
    interface Host {
        Context context();

        /** ¿La página que está abierta ahora es la web de StickerSound? */
        boolean trusted();

        /** Lanza una pantalla esperando resultado (en el hilo de la interfaz). Si no existe, llama a onNotFound. */
        void startForResult(Intent intent, int requestCode, Runnable onNotFound);

        void start(Intent intent, Runnable onNotFound);

        /** Entrega a la página la respuesta de una operación asíncrona. */
        void callback(String requestId, String json);
    }

    interface Saver {
        String save(Context c, String name, String mime, byte[] data) throws IOException;
    }

    private interface Call {
        String run() throws Exception;
    }

    private final Host host;
    private final PackStore store;
    private final Saver saver;
    private final SharedInbox inbox;
    private String pendingId;
    private long pendingAt;

    NativeBridge(Host host, PackStore store, Saver saver, SharedInbox inbox) {
        this.host = host;
        this.store = store;
        this.saver = saver;
        this.inbox = inbox;
    }

    /* ---------- Estado ---------- */

    @JavascriptInterface
    public String info() {
        return guard(() -> {
            PackageManager pm = host.context().getPackageManager();
            JSONObject w = new JSONObject();
            put(w, "consumer", WhatsApp.installed(pm, WhatsApp.CONSUMER));
            put(w, "business", WhatsApp.installed(pm, WhatsApp.BUSINESS));
            JSONObject o = ok();
            put(o, "app", "stickersound-android");
            put(o, "api", API);
            put(o, "version", BuildConfig.VERSION_NAME);
            put(o, "sdk", Build.VERSION.SDK_INT);
            put(o, "whatsapp", w);
            return o.toString();
        });
    }

    /* ---------- Packs de stickers ---------- */

    @JavascriptInterface
    public String packBegin(String packId) {
        return guard(() -> {
            store.begin(packId);
            return ok().toString();
        });
    }

    @JavascriptInterface
    public String packFile(String packId, String fileName, String base64) {
        return guard(() -> {
            store.putFile(packId, fileName, decode(base64));
            return ok().toString();
        });
    }

    @JavascriptInterface
    public String packCommit(String packId, String metaJson) {
        return guard(() -> {
            PackStore.Pack p = store.commit(packId, metaJson == null ? "" : metaJson);
            JSONObject o = ok();
            put(o, "version", p.version);
            put(o, "stickers", p.stickers.size());
            return o.toString();
        });
    }

    @JavascriptInterface
    public String packStatus(String packId) {
        return guard(() -> {
            PackStore.Pack p = store.get(packId);
            JSONObject o = ok();
            put(o, "exists", p != null);
            if (p != null) {
                put(o, "animated", p.animated);
                put(o, "stickers", p.stickers.size());
                put(o, "version", p.version);
                Context c = host.context();
                PackageManager pm = c.getPackageManager();
                JSONObject w = new JSONObject();
                for (String[] app : new String[][] {{"consumer", WhatsApp.CONSUMER}, {"business", WhatsApp.BUSINESS}}) {
                    JSONObject one = new JSONObject();
                    put(one, "installed", WhatsApp.installed(pm, app[1]));
                    put(one, "added", WhatsApp.hasPack(c, app[1], BuildConfig.STICKER_AUTHORITY, p.id));
                    put(w, app[0], one);
                }
                put(o, "whatsapp", w);
            }
            return o.toString();
        });
    }

    /** Pide a WhatsApp que añada el pack. La respuesta definitiva llega después por {@link Host#callback}. */
    @JavascriptInterface
    public String packAdd(String requestId, String packId) {
        return guard(() -> {
            if (requestId == null || !REQUEST_ID.matcher(requestId).matches()) return fail("bad_request", "Petición no válida");
            PackStore.Pack p = store.get(packId);
            if (p == null) return fail("no_pack", "Ese pack todavía no está preparado en la app");
            Context c = host.context();
            PackageManager pm = c.getPackageManager();
            boolean consumer = WhatsApp.installed(pm, WhatsApp.CONSUMER);
            boolean business = WhatsApp.installed(pm, WhatsApp.BUSINESS);
            if (!consumer && !business) return fail("no_whatsapp", "No encontramos WhatsApp en este teléfono.");
            String authority = BuildConfig.STICKER_AUTHORITY;
            boolean needConsumer = consumer && !WhatsApp.hasPack(c, WhatsApp.CONSUMER, authority, p.id);
            boolean needBusiness = business && !WhatsApp.hasPack(c, WhatsApp.BUSINESS, authority, p.id);
            if (!needConsumer && !needBusiness) return fail("already_added", "Este pack ya está en tu WhatsApp.");

            Intent intent = WhatsApp.enableIntent(authority, p.id, p.name);
            Intent launch = intent;
            if (needConsumer && needBusiness) {
                launch = Intent.createChooser(intent, c.getString(R.string.chooser_add_pack));
            } else {
                intent.setPackage(needConsumer ? WhatsApp.CONSUMER : WhatsApp.BUSINESS);
            }
            if (!markPending(requestId)) return fail("busy", "Ya hay un pack añadiéndose; termina ese primero");
            host.startForResult(launch, REQ_ADD_PACK, () -> {
                if (takePending(requestId) != null) {
                    host.callback(requestId, fail("no_whatsapp", "No se pudo abrir WhatsApp. Actualízalo e inténtalo otra vez."));
                }
            });
            JSONObject o = ok();
            put(o, "pending", true);
            return o.toString();
        });
    }

    /** La pantalla llama aquí cuando WhatsApp responde (aceptó, canceló o rechazó el pack). */
    void onAddPackResult(int resultCode, Intent data) {
        String id = takePending(null);
        if (id == null) return;
        if (resultCode == Activity.RESULT_OK) {
            JSONObject o = ok();
            put(o, "added", true);
            host.callback(id, o.toString());
            return;
        }
        String detail = data == null ? null : data.getStringExtra(WhatsApp.EXTRA_VALIDATION_ERROR);
        if (detail != null) {
            Log.w(TAG, "WhatsApp rechazó el pack: " + detail);
            host.callback(id, fail("validation", "WhatsApp rechazó el pack: " + detail));
        } else {
            host.callback(id, fail("cancelled", "No se añadió el pack. Si no lo cancelaste tú, actualiza WhatsApp e inténtalo de nuevo."));
        }
    }

    @JavascriptInterface
    public String packDelete(String packId) {
        return guard(() -> {
            JSONObject o = ok();
            put(o, "deleted", store.delete(packId));
            return o.toString();
        });
    }

    /* ---------- Compartir y guardar archivos ---------- */

    /** Deja un archivo listo para compartirlo; devuelve el identificador que se pasa a shareStaged. */
    @JavascriptInterface
    public String stageFile(String name, String mime, String base64) {
        return guard(() -> {
            byte[] data = decode(base64);
            String token = SharedFilesProvider.stage(host.context(), name, data);
            JSONObject o = ok();
            put(o, "token", token);
            put(o, "mime", mimeFor(mime, token));
            return o.toString();
        });
    }

    @JavascriptInterface
    public String shareStaged(String tokensJson, String text) {
        return guard(() -> {
            JSONArray tokens = new JSONArray(tokensJson == null ? "[]" : tokensJson);
            if (tokens.length() < 1 || tokens.length() > MAX_SHARE_FILES) return fail("bad_request", "Número de archivos no válido");
            Context c = host.context();
            ArrayList<Uri> uris = new ArrayList<>();
            String type = null;
            for (int i = 0; i < tokens.length(); i++) {
                String token = tokens.optString(i, "");
                Uri u = SharedFilesProvider.uriFor(c, token);
                if (u == null) return fail("bad_token", "Un archivo ya no está disponible; vuelve a intentarlo");
                String mime = SharedFilesProvider.mimeOf(token);
                type = type == null ? mime : sameFamily(type, mime);
                uris.add(u);
            }
            Intent send = new Intent(uris.size() == 1 ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE);
            send.setType(type);
            if (uris.size() == 1) send.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            else send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            if (text != null && !text.trim().isEmpty()) send.putExtra(Intent.EXTRA_TEXT, text.trim());
            ClipData clip = ClipData.newRawUri("", uris.get(0));
            for (int i = 1; i < uris.size(); i++) clip.addItem(new ClipData.Item(uris.get(i)));
            send.setClipData(clip);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            host.start(Intent.createChooser(send, c.getString(R.string.chooser_share)), () -> { });
            return ok().toString();
        });
    }

    @JavascriptInterface
    public String saveFile(String name, String mime, String base64) {
        return guard(() -> {
            byte[] data = decode(base64);
            String safe = SharedFilesProvider.safeName(name, "archivo");
            String where = saver.save(host.context(), safe, mimeFor(mime, safe), data);
            JSONObject o = ok();
            put(o, "location", where);
            return o.toString();
        });
    }

    /* ---------- Lo que otra app comparte con StickerSound ---------- */

    /** Qué llegó por "Compartir": {kind: none|loading|video|link|error, ...}. */
    @JavascriptInterface
    public String sharedInfo() {
        return guard(() -> inbox.info().toString());
    }

    /** Un trozo del video compartido en base64 (la web lo pide por partes para no pasar el límite del puente). */
    @JavascriptInterface
    public String sharedRead(String offset, String length) {
        return guard(() -> {
            long off;
            int len;
            try {
                off = Long.parseLong(offset);
                len = Integer.parseInt(length);
            } catch (NumberFormatException e) {
                return fail("bad_request", "Trozo no válido");
            }
            byte[] data = inbox.read(off, len);
            JSONObject o = ok();
            put(o, "base64", Base64.encodeToString(data, Base64.NO_WRAP));
            put(o, "bytes", data.length);
            return o.toString();
        });
    }

    @JavascriptInterface
    public String sharedClear() {
        return guard(() -> {
            inbox.clear();
            return ok().toString();
        });
    }

    /* ---------- Utilidades ---------- */

    private synchronized boolean markPending(String id) {
        long now = System.currentTimeMillis();
        if (pendingId != null && now - pendingAt < PENDING_STALE_MS) return false;
        pendingId = id;
        pendingAt = now;
        return true;
    }

    /** Quita y devuelve la petición pendiente (si {@code expect} no es null, solo si es esa); null si no hay. */
    private synchronized String takePending(String expect) {
        if (pendingId == null || (expect != null && !pendingId.equals(expect))) return null;
        String id = pendingId;
        pendingId = null;
        return id;
    }

    private String guard(Call call) {
        if (!host.trusted()) return fail("untrusted", "Esta página no puede usar la app");
        try {
            return call.run();
        } catch (PackException e) {
            return fail(e.code, e.getMessage());
        } catch (JSONException e) {
            return fail("bad_request", "Datos no válidos");
        } catch (OutOfMemoryError e) {
            return fail("too_big", "El archivo es demasiado grande para este teléfono");
        } catch (Exception e) {
            Log.w(TAG, "Fallo en el puente", e);
            return fail("error", "No se pudo completar la acción");
        }
    }

    private static byte[] decode(String base64) throws PackException {
        if (base64 == null || base64.isEmpty()) throw new PackException("bad_data", "El archivo llegó vacío");
        if (base64.length() > MAX_BASE64) throw new PackException("too_big", "El archivo es demasiado grande");
        // Base64.decode de Android ignora en silencio los caracteres que no son del alfabeto: se comprueba antes.
        if (!isBase64(base64)) throw new PackException("bad_data", "El archivo llegó dañado");
        try {
            return Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            throw new PackException("bad_data", "El archivo llegó dañado");
        }
    }

    /** Base64 estándar con relleno, como lo entrega FileReader.readAsDataURL. */
    static boolean isBase64(String s) {
        int n = s.length();
        if (n % 4 != 0) return false;
        int pad = 0;
        if (n >= 1 && s.charAt(n - 1) == '=') pad = n >= 2 && s.charAt(n - 2) == '=' ? 2 : 1;
        for (int i = 0; i < n - pad; i++) {
            char c = s.charAt(i);
            boolean ok = c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '+' || c == '/';
            if (!ok) return false;
        }
        return true;
    }

    private static String mimeFor(String mime, String fileName) {
        return mime != null && MIME.matcher(mime).matches() ? mime : SharedFilesProvider.mimeOf(fileName);
    }

    private static String sameFamily(String a, String b) {
        if (a.equals(b)) return a;
        String fa = a.substring(0, a.indexOf('/')), fb = b.substring(0, b.indexOf('/'));
        return fa.equals(fb) ? fa + "/*" : "*/*";
    }

    private static JSONObject ok() {
        JSONObject o = new JSONObject();
        put(o, "ok", true);
        return o;
    }

    static String fail(String code, String message) {
        JSONObject o = new JSONObject();
        put(o, "ok", false);
        put(o, "code", code);
        put(o, "error", message);
        return o.toString();
    }

    private static void put(JSONObject o, String k, Object v) {
        try {
            o.put(k, v);
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }
}
