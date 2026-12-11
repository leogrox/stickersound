package io.github.leogrox.stickersound;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.ProviderInfo;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class NativeBridgeTest {
    /** Pantalla simulada: guarda lo que el puente le pide en lugar de abrir pantallas reales. */
    static final class FakeHost implements NativeBridge.Host {
        final Context ctx;
        boolean trusted = true;
        boolean notFound = false;
        Intent launched;
        int launchedCode;
        Runnable onNotFound;
        final List<Intent> started = new ArrayList<>();
        final List<String[]> callbacks = new ArrayList<>();

        FakeHost(Context c) {
            ctx = c;
        }

        @Override public Context context() { return ctx; }
        @Override public boolean trusted() { return trusted; }

        @Override
        public void startForResult(Intent intent, int requestCode, Runnable nf) {
            launched = intent;
            launchedCode = requestCode;
            onNotFound = nf;
            if (notFound) nf.run();
        }

        @Override
        public void start(Intent intent, Runnable nf) {
            started.add(intent);
        }

        @Override
        public void callback(String requestId, String json) {
            callbacks.add(new String[] {requestId, json});
        }
    }

    /** WhatsApp finge que guarda los packs ya añadidos (proveedor de comprobación del contrato oficial). */
    public static class FakeWhitelist extends ContentProvider {
        static int result = 0;
        @Override public boolean onCreate() { return true; }
        @Override public Cursor query(Uri u, String[] p, String s, String[] a, String o) {
            MatrixCursor c = new MatrixCursor(new String[] {"result"});
            c.addRow(new Object[] {result});
            return c;
        }
        @Override public String getType(Uri u) { return null; }
        @Override public Uri insert(Uri u, ContentValues v) { return null; }
        @Override public int delete(Uri u, String s, String[] a) { return 0; }
        @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
    }

    private Context ctx;
    private FakeHost host;
    private NativeBridge bridge;
    private final List<Object[]> saved = new ArrayList<>();
    private boolean saverFails = false;
    private SharedInbox inbox;
    private final byte[] sticker = Fixtures.read("static-512.webp");
    private final byte[] tray = Fixtures.read("tray-96.png");

    @Before
    public void setUp() {
        ctx = RuntimeEnvironment.getApplication();
        host = new FakeHost(ctx);
        FakeWhitelist.result = 0;
        bridge = new NativeBridge(host, new PackStore(ctx.getFilesDir()), (c, name, mime, data) -> {
            if (saverFails) throw new IOException("sin espacio");
            saved.add(new Object[] {name, mime, data});
            return "Descargas/StickerSound/" + name;
        }, inbox = new SharedInbox(new java.io.File(ctx.getCacheDir(), "inbox"), ctx.getPackageName()));
    }

    /* ---- utilidades ---- */

    private static JSONObject json(String s) throws Exception {
        return new JSONObject(s);
    }

    private static void assertOk(String s) throws Exception {
        assertTrue(s, json(s).getBoolean("ok"));
    }

    private static void assertFail(String code, String s) throws Exception {
        JSONObject o = json(s);
        assertFalse(s, o.getBoolean("ok"));
        assertEquals(s, code, o.getString("code"));
        assertFalse(o.getString("error").isEmpty());
    }

    private void installWhatsApp(String pkg, boolean withWhitelistProvider) {
        PackageInfo info = new PackageInfo();
        info.packageName = pkg;
        info.applicationInfo = new ApplicationInfo();
        info.applicationInfo.packageName = pkg;
        info.applicationInfo.enabled = true;
        if (withWhitelistProvider) {
            ProviderInfo pi = new ProviderInfo();
            pi.packageName = pkg;
            pi.name = "WhitelistCheck";
            pi.authority = pkg + ".provider.sticker_whitelist_check";
            pi.applicationInfo = info.applicationInfo;
            info.providers = new ProviderInfo[] {pi};
            Robolectric.buildContentProvider(FakeWhitelist.class).create(pi.authority);
        }
        shadowOf(ctx.getPackageManager()).installPackage(info);
    }

    private void uploadPack(String id) throws Exception {
        assertOk(bridge.packBegin(id));
        JSONArray st = new JSONArray();
        for (int i = 1; i <= 3; i++) {
            String f = String.format("s%02d.webp", i);
            assertOk(bridge.packFile(id, f, Fixtures.b64(sticker)));
            st.put(new JSONObject().put("file", f).put("emojis", new JSONArray().put("😂")).put("alt", "x"));
        }
        assertOk(bridge.packFile(id, "tray.png", Fixtures.b64(tray)));
        assertOk(bridge.packCommit(id, new JSONObject().put("name", "Mi pack").put("publisher", "Yo").put("tray", "tray.png").put("animated", false).put("stickers", st).toString()));
    }

    /* ---- seguridad de la página ---- */

    @Test
    public void everyMethodRefusesPagesThatAreNotOurs() throws Exception {
        host.trusted = false;
        assertFail("untrusted", bridge.info());
        assertFail("untrusted", bridge.packBegin("ss-a"));
        assertFail("untrusted", bridge.packFile("ss-a", "s01.webp", "AAAA"));
        assertFail("untrusted", bridge.packCommit("ss-a", "{}"));
        assertFail("untrusted", bridge.packStatus("ss-a"));
        assertFail("untrusted", bridge.packAdd("r1", "ss-a"));
        assertFail("untrusted", bridge.packDelete("ss-a"));
        assertFail("untrusted", bridge.stageFile("a.wav", "audio/wav", "AAAA"));
        assertFail("untrusted", bridge.shareStaged("[]", ""));
        assertFail("untrusted", bridge.saveFile("a.wav", "audio/wav", "AAAA"));
        assertNull(host.launched);
        assertTrue(saved.isEmpty());
    }

    @Test
    public void infoReportsTheAppAndWhichWhatsAppsAreInstalled() throws Exception {
        JSONObject o = json(bridge.info());
        assertTrue(o.getBoolean("ok"));
        assertEquals("stickersound-android", o.getString("app"));
        assertEquals(NativeBridge.API, o.getInt("api"));
        assertFalse(o.getJSONObject("whatsapp").getBoolean("consumer"));
        installWhatsApp("com.whatsapp", false);
        o = json(bridge.info());
        assertTrue(o.getJSONObject("whatsapp").getBoolean("consumer"));
        assertFalse(o.getJSONObject("whatsapp").getBoolean("business"));
    }

    /* ---- preparar packs ---- */

    @Test
    public void packFlowStoresThePackAndReportsItsStatus() throws Exception {
        uploadPack("ss-flujo");
        JSONObject st = json(bridge.packStatus("ss-flujo"));
        assertTrue(st.getBoolean("exists"));
        assertEquals(3, st.getInt("stickers"));
        assertFalse(st.getBoolean("animated"));
        assertFalse(st.getJSONObject("whatsapp").getJSONObject("consumer").getBoolean("installed"));
        assertFalse(json(bridge.packStatus("ss-otro")).getBoolean("exists"));
        assertTrue(json(bridge.packDelete("ss-flujo")).getBoolean("deleted"));
        assertFalse(json(bridge.packStatus("ss-flujo")).getBoolean("exists"));
    }

    @Test
    public void commitReturnsThePackVersion() throws Exception {
        assertOk(bridge.packBegin("ss-v"));
        JSONArray st = new JSONArray();
        for (int i = 1; i <= 3; i++) {
            assertOk(bridge.packFile("ss-v", "s0" + i + ".webp", Fixtures.b64(sticker)));
            st.put(new JSONObject().put("file", "s0" + i + ".webp").put("emojis", new JSONArray().put("😂")));
        }
        assertOk(bridge.packFile("ss-v", "tray.png", Fixtures.b64(tray)));
        JSONObject r = json(bridge.packCommit("ss-v", new JSONObject().put("name", "N").put("publisher", "P").put("stickers", st).toString()));
        assertTrue(r.getBoolean("ok"));
        assertEquals(16, r.getString("version").length());
        assertEquals(3, r.getInt("stickers"));
    }

    @Test
    public void rulesViolationsComeBackWithCodeAndSpanishMessage() throws Exception {
        assertOk(bridge.packBegin("ss-mal"));
        assertOk(bridge.packFile("ss-mal", "s01.webp", Fixtures.b64(Fixtures.read("static-256.webp"))));
        assertOk(bridge.packFile("ss-mal", "s02.webp", Fixtures.b64(sticker)));
        assertOk(bridge.packFile("ss-mal", "s03.webp", Fixtures.b64(sticker)));
        assertOk(bridge.packFile("ss-mal", "tray.png", Fixtures.b64(tray)));
        JSONArray st = new JSONArray();
        for (int i = 1; i <= 3; i++) st.put(new JSONObject().put("file", "s0" + i + ".webp").put("emojis", new JSONArray().put("😂")));
        String r = bridge.packCommit("ss-mal", new JSONObject().put("name", "N").put("publisher", "P").put("stickers", st).toString());
        assertFail("bad_size", r);
        assertTrue(r, json(r).getString("error").contains("256×256"));
        assertFalse(json(bridge.packStatus("ss-mal")).getBoolean("exists"));
    }

    @Test
    public void badBase64AndOversizedFilesAreRefused() throws Exception {
        assertOk(bridge.packBegin("ss-b"));
        assertFail("bad_data", bridge.packFile("ss-b", "s01.webp", "***no es base64***"));
        assertFail("bad_data", bridge.packFile("ss-b", "s01.webp", ""));
        assertFail("bad_data", bridge.packFile("ss-b", "s01.webp", null));
        assertFail("too_big", bridge.packFile("ss-b", "s01.webp", "A".repeat(NativeBridge.MAX_BASE64 + 1)));
        assertFail("bad_name", bridge.packFile("ss-b", "../s01.webp", "AAAA"));
        assertFail("bad_id", bridge.packBegin("../x"));
        assertFail("bad_id", bridge.packBegin(null));
        assertFail("bad_meta", bridge.packCommit("ss-b", null));
    }

    /* ---- añadir a WhatsApp ---- */

    @Test
    public void addWithoutWhatsAppSaysSo() throws Exception {
        uploadPack("ss-add");
        assertFail("no_whatsapp", bridge.packAdd("r1", "ss-add"));
        assertNull(host.launched);
    }

    @Test
    public void addValidatesTheRequest() throws Exception {
        installWhatsApp("com.whatsapp", false);
        assertFail("no_pack", bridge.packAdd("r1", "ss-no-existe"));
        uploadPack("ss-add");
        assertFail("bad_request", bridge.packAdd("", "ss-add"));
        assertFail("bad_request", bridge.packAdd("con espacios", "ss-add"));
        assertFail("bad_request", bridge.packAdd(null, "ss-add"));
        assertNull(host.launched);
    }

    @Test
    public void addLaunchesWhatsAppWithTheOfficialIntent() throws Exception {
        installWhatsApp("com.whatsapp", false);
        uploadPack("ss-add");
        JSONObject r = json(bridge.packAdd("r1", "ss-add"));
        assertTrue(r.getBoolean("ok"));
        assertTrue(r.getBoolean("pending"));
        Intent i = host.launched;
        assertEquals(NativeBridge.REQ_ADD_PACK, host.launchedCode);
        assertEquals("com.whatsapp.intent.action.ENABLE_STICKER_PACK", i.getAction());
        assertEquals("com.whatsapp", i.getPackage());
        assertEquals("ss-add", i.getStringExtra("sticker_pack_id"));
        assertEquals(BuildConfig.STICKER_AUTHORITY, i.getStringExtra("sticker_pack_authority"));
        assertEquals("Mi pack", i.getStringExtra("sticker_pack_name"));
    }

    @Test
    public void addToWhatsAppBusinessWhenItIsTheOnlyOne() throws Exception {
        installWhatsApp("com.whatsapp.w4b", false);
        uploadPack("ss-add");
        assertOk(bridge.packAdd("r1", "ss-add"));
        assertEquals("com.whatsapp.w4b", host.launched.getPackage());
    }

    @Test
    public void withBothWhatsAppsTheUserChooses() throws Exception {
        installWhatsApp("com.whatsapp", false);
        installWhatsApp("com.whatsapp.w4b", false);
        uploadPack("ss-add");
        assertOk(bridge.packAdd("r1", "ss-add"));
        assertEquals(Intent.ACTION_CHOOSER, host.launched.getAction());
        Intent inner = host.launched.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
        assertEquals("com.whatsapp.intent.action.ENABLE_STICKER_PACK", inner.getAction());
        assertNull(inner.getPackage());
        assertEquals("ss-add", inner.getStringExtra("sticker_pack_id"));
    }

    @Test
    public void alreadyAddedPacksAreNotAddedAgain() throws Exception {
        installWhatsApp("com.whatsapp", true);
        uploadPack("ss-add");
        FakeWhitelist.result = 1;
        assertFail("already_added", bridge.packAdd("r1", "ss-add"));
        assertNull(host.launched);
        assertTrue(json(bridge.packStatus("ss-add")).getJSONObject("whatsapp").getJSONObject("consumer").getBoolean("added"));
        FakeWhitelist.result = 0;
        assertOk(bridge.packAdd("r2", "ss-add"));
        assertFalse(json(bridge.packStatus("ss-add")).getJSONObject("whatsapp").getJSONObject("consumer").getBoolean("added"));
    }

    @Test
    public void onlyTheWhatsAppMissingThePackIsOffered() throws Exception {
        installWhatsApp("com.whatsapp", true);
        installWhatsApp("com.whatsapp.w4b", false);
        uploadPack("ss-add");
        FakeWhitelist.result = 1; // el normal ya lo tiene; el Business no sabe de packs de terceros
        assertOk(bridge.packAdd("r1", "ss-add"));
        assertEquals("com.whatsapp.w4b", host.launched.getPackage());
    }

    @Test
    public void resultsOfWhatsAppReachThePage() throws Exception {
        installWhatsApp("com.whatsapp", false);
        uploadPack("ss-add");

        assertOk(bridge.packAdd("r1", "ss-add"));
        bridge.onAddPackResult(Activity.RESULT_OK, null);
        assertEquals("r1", host.callbacks.get(0)[0]);
        assertTrue(json(host.callbacks.get(0)[1]).getBoolean("added"));

        assertOk(bridge.packAdd("r2", "ss-add"));
        bridge.onAddPackResult(Activity.RESULT_CANCELED, null);
        assertEquals("r2", host.callbacks.get(1)[0]);
        assertFail("cancelled", host.callbacks.get(1)[1]);

        assertOk(bridge.packAdd("r3", "ss-add"));
        bridge.onAddPackResult(Activity.RESULT_CANCELED, new Intent().putExtra("validation_error", "sticker 2 pesa demasiado"));
        assertFail("validation", host.callbacks.get(2)[1]);
        assertTrue(json(host.callbacks.get(2)[1]).getString("error").contains("sticker 2 pesa demasiado"));
    }

    @Test
    public void onlyOneAddAtATimeAndStrayResultsAreIgnored() throws Exception {
        installWhatsApp("com.whatsapp", false);
        uploadPack("ss-add");
        bridge.onAddPackResult(Activity.RESULT_OK, null);
        assertTrue("un resultado sin petición no debe llegar a la página", host.callbacks.isEmpty());
        assertOk(bridge.packAdd("r1", "ss-add"));
        assertFail("busy", bridge.packAdd("r2", "ss-add"));
        bridge.onAddPackResult(Activity.RESULT_OK, null);
        bridge.onAddPackResult(Activity.RESULT_OK, null);
        assertEquals(1, host.callbacks.size());
        assertOk(bridge.packAdd("r3", "ss-add"));
    }

    @Test
    public void ifWhatsAppCannotBeOpenedThePageIsToldAndTheBridgeIsFreed() throws Exception {
        installWhatsApp("com.whatsapp", false);
        uploadPack("ss-add");
        host.notFound = true;
        assertOk(bridge.packAdd("r1", "ss-add"));
        assertEquals(1, host.callbacks.size());
        assertFail("no_whatsapp", host.callbacks.get(0)[1]);
        host.notFound = false;
        assertOk(bridge.packAdd("r2", "ss-add"));
    }

    /* ---- compartir y guardar ---- */

    @Test
    public void shareStagedBuildsAChooserWithGrantedUris() throws Exception {
        String t = json(bridge.stageFile("reacciones-0.webp", "image/webp", Fixtures.b64(sticker))).getString("token");
        assertOk(bridge.shareStaged(new JSONArray().put(t).toString(), "Hola"));
        Intent chooser = host.started.get(0);
        assertEquals(Intent.ACTION_CHOOSER, chooser.getAction());
        Intent send = chooser.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
        assertEquals(Intent.ACTION_SEND, send.getAction());
        assertEquals("image/webp", send.getType());
        assertEquals("Hola", send.getStringExtra(Intent.EXTRA_TEXT));
        Uri u = send.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        assertEquals("content", u.getScheme());
        assertEquals(BuildConfig.SHARED_AUTHORITY, u.getAuthority());
        assertTrue(u.getLastPathSegment().equals("reacciones-0.webp"));
        assertTrue((send.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION) != 0);
        ClipData clip = send.getClipData();
        assertNotNull(clip);
        assertEquals(u, clip.getItemAt(0).getUri());
    }

    @Test
    public void shareSeveralFilesUsesSendMultipleAndTheCommonType() throws Exception {
        JSONArray tokens = new JSONArray();
        for (int i = 0; i < 3; i++) tokens.put(json(bridge.stageFile("s" + i + ".webp", "image/webp", Fixtures.b64(sticker))).getString("token"));
        assertOk(bridge.shareStaged(tokens.toString(), ""));
        Intent send = host.started.get(0).getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
        assertEquals(Intent.ACTION_SEND_MULTIPLE, send.getAction());
        assertEquals("image/webp", send.getType());
        assertEquals(3, send.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class).size());
        assertEquals(3, send.getClipData().getItemCount());
        assertNull(send.getStringExtra(Intent.EXTRA_TEXT));

        tokens.put(json(bridge.stageFile("a.wav", "audio/wav", Fixtures.b64(new byte[] {1, 2}))).getString("token"));
        assertOk(bridge.shareStaged(tokens.toString(), ""));
        assertEquals("*/*", host.started.get(1).<Intent>getParcelableExtra(Intent.EXTRA_INTENT, Intent.class).getType());
    }

    @Test
    public void shareRefusesUnknownTokensAndBadCounts() throws Exception {
        assertFail("bad_token", bridge.shareStaged("[\"0123456789abcdef/a.wav\"]", ""));
        assertFail("bad_token", bridge.shareStaged("[\"../../etc/passwd\"]", ""));
        assertFail("bad_request", bridge.shareStaged("[]", ""));
        assertFail("bad_request", bridge.shareStaged("no es json", ""));
        JSONArray many = new JSONArray();
        for (int i = 0; i <= NativeBridge.MAX_SHARE_FILES; i++) many.put("x");
        assertFail("bad_request", bridge.shareStaged(many.toString(), ""));
        assertTrue(host.started.isEmpty());
    }

    @Test
    public void stageFileValidatesTheMimeType() throws Exception {
        assertEquals("audio/wav", json(bridge.stageFile("a.wav", "audio/wav", "AAAA")).getString("mime"));
        assertEquals("audio/wav", json(bridge.stageFile("a.wav", "x/../../y", "AAAA")).getString("mime"));
        assertEquals("audio/wav", json(bridge.stageFile("a.wav", "", "AAAA")).getString("mime"));
        assertEquals("audio/wav", json(bridge.stageFile("a.wav", null, "AAAA")).getString("mime"));
    }

    @Test
    public void base64CheckIsStrict() {
        assertTrue(NativeBridge.isBase64("AAAA"));
        assertTrue(NativeBridge.isBase64("QQ=="));
        assertTrue(NativeBridge.isBase64("QUI="));
        assertTrue(NativeBridge.isBase64(Fixtures.b64(sticker)));
        assertFalse(NativeBridge.isBase64("AAA"));
        assertFalse(NativeBridge.isBase64("AA=A"));
        assertFalse(NativeBridge.isBase64("===="));
        assertFalse(NativeBridge.isBase64("AAA*"));
        assertFalse(NativeBridge.isBase64("AAAA\n"));
        assertFalse(NativeBridge.isBase64("AA AA"));
        assertFalse(NativeBridge.isBase64("QUI=QUI="));
    }

    @Test
    public void saveFileSanitizesTheNameAndUsesTheMimeType() throws Exception {
        String r = bridge.saveFile("../../etc/passwd.wav", "audio/wav", Fixtures.b64(new byte[] {7, 8, 9}));
        assertOk(r);
        assertEquals("Descargas/StickerSound/etc_passwd.wav", json(r).getString("location"));
        assertEquals("etc_passwd.wav", saved.get(0)[0]);
        assertEquals("audio/wav", saved.get(0)[1]);
        assertEquals(3, ((byte[]) saved.get(0)[2]).length);
    }

    @Test
    public void saveFileReportsFailuresInsteadOfCrashing() throws Exception {
        saverFails = true;
        assertFail("error", bridge.saveFile("a.wav", "audio/wav", "AAAA"));
        saverFails = false;
        assertFail("bad_data", bridge.saveFile("a.wav", "audio/wav", ""));
    }

    /* ---- lo que otra app comparte ---- */

    private Intent sendVideo(Uri u) {
        Intent i = new Intent(Intent.ACTION_SEND);
        i.setType("video/mp4");
        i.putExtra(Intent.EXTRA_STREAM, u);
        return i;
    }

    @Test
    public void sharedVideoIsReadInChunksAndThenCleared() throws Exception {
        byte[] video = new byte[5 * 1024 * 1024 + 123];
        for (int i = 0; i < video.length; i++) video[i] = (byte) (i * 31 + 7);
        Uri u = Uri.parse("content://com.zhiliaoapp.musically.files/video/1");
        shadowOf(ctx.getContentResolver()).registerInputStream(u, new java.io.ByteArrayInputStream(video));
        assertEquals("none", json(bridge.sharedInfo()).getString("kind"));
        int t = inbox.begin();
        assertEquals("loading", json(bridge.sharedInfo()).getString("kind"));
        assertTrue(inbox.accept(t, ctx.getContentResolver(), sendVideo(u)));
        JSONObject info = json(bridge.sharedInfo());
        assertEquals("video", info.getString("kind"));
        assertEquals("video/mp4", info.getString("mime"));
        assertEquals(video.length, info.getLong("size"));
        java.io.ByteArrayOutputStream got = new java.io.ByteArrayOutputStream();
        int calls = 0;
        while (got.size() < video.length) {
            JSONObject r = json(bridge.sharedRead(String.valueOf(got.size()), String.valueOf(64 * 1024 * 1024)));
            assertTrue(r.toString(), r.getBoolean("ok"));
            assertTrue("cada trozo respeta el tope", r.getInt("bytes") <= SharedInbox.MAX_CHUNK && r.getInt("bytes") > 0);
            got.write(android.util.Base64.decode(r.getString("base64"), android.util.Base64.DEFAULT));
            calls++;
        }
        assertEquals(3, calls);
        assertTrue(java.util.Arrays.equals(video, got.toByteArray()));
        assertEquals(0, json(bridge.sharedRead(String.valueOf(video.length), "10")).getInt("bytes"));
        assertOk(bridge.sharedClear());
        assertEquals("none", json(bridge.sharedInfo()).getString("kind"));
        assertFail("no_shared", bridge.sharedRead("0", "10"));
    }

    @Test
    public void sharedReadRejectsBadRanges() throws Exception {
        Uri u = Uri.parse("content://com.android.providers.media.documents/document/video%3A9");
        shadowOf(ctx.getContentResolver()).registerInputStream(u, new java.io.ByteArrayInputStream(new byte[100]));
        assertTrue(inbox.accept(inbox.begin(), ctx.getContentResolver(), sendVideo(u)));
        assertFail("bad_request", bridge.sharedRead("-1", "10"));
        assertFail("bad_request", bridge.sharedRead("101", "10"));
        assertFail("bad_request", bridge.sharedRead("0", "0"));
        assertFail("bad_request", bridge.sharedRead("x", "10"));
    }

    @Test
    public void sharedMethodsRefuseUntrustedPages() throws Exception {
        host.trusted = false;
        assertFail("untrusted", bridge.sharedInfo());
        assertFail("untrusted", bridge.sharedRead("0", "10"));
        assertFail("untrusted", bridge.sharedClear());
    }
}
