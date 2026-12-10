package io.github.leogrox.stickersound;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.net.Uri;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.InputStream;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

/**
 * Lee el proveedor igual que lo hace WhatsApp (por ContentResolver y por las rutas del contrato oficial):
 * columnas, valores, archivos y rechazos.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class StickerContentProviderTest {
    private static final String AUTH = BuildConfig.STICKER_AUTHORITY;
    private Context ctx;
    private ContentResolver resolver;
    private StickerContentProvider provider;
    private final byte[] sticker = Fixtures.read("static-512.webp");
    private final byte[] tray = Fixtures.read("tray-96.png");

    @Before
    public void setUp() throws Exception {
        ctx = RuntimeEnvironment.getApplication();
        resolver = ctx.getContentResolver();
        provider = Robolectric.buildContentProvider(StickerContentProvider.class).create(AUTH).get();
    }

    private void publish(String id, String name, int n) throws Exception {
        PackStore store = new PackStore(ctx.getFilesDir());
        store.begin(id);
        JSONArray st = new JSONArray();
        for (int i = 1; i <= n; i++) {
            String f = String.format("s%02d.webp", i);
            store.putFile(id, f, sticker);
            st.put(new JSONObject().put("file", f).put("emojis", new JSONArray().put("😂").put("😎")).put("alt", "Texto " + i));
        }
        store.putFile(id, "tray.png", tray);
        store.commit(id, new JSONObject().put("name", name).put("publisher", "Estudio").put("tray", "tray.png").put("website", "https://leogrox.github.io/stickersound/")
                .put("animated", false).put("stickers", st).toString());
    }

    private static Uri uri(String... path) {
        Uri.Builder b = new Uri.Builder().scheme("content").authority(AUTH);
        for (String p : path) b.appendPath(p);
        return b.build();
    }

    private static byte[] readAll(InputStream in) throws Exception {
        java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
        return out.toByteArray();
    }

    @Test
    public void authorityStartsWithThePackageName() {
        assertTrue(AUTH.startsWith(ctx.getPackageName()));
    }

    @Test
    public void metadataHasTheOfficialColumnsInOrder() throws Exception {
        publish("ss-uno", "Pack uno", 3);
        try (Cursor c = resolver.query(uri("metadata"), null, null, null, null)) {
            assertEquals("[sticker_pack_identifier, sticker_pack_name, sticker_pack_publisher, sticker_pack_icon, android_play_store_link, "
                    + "ios_app_download_link, sticker_pack_publisher_email, sticker_pack_publisher_website, sticker_pack_privacy_policy_website, "
                    + "sticker_pack_license_agreement_website, image_data_version, whatsapp_will_not_cache_stickers, animated_sticker_pack]",
                    Arrays.toString(c.getColumnNames()));
            assertEquals(1, c.getCount());
        }
    }

    @Test
    public void metadataValuesDescribeThePack() throws Exception {
        publish("ss-uno", "Pack uno", 3);
        try (Cursor c = resolver.query(uri("metadata"), null, null, null, null)) {
            assertTrue(c.moveToFirst());
            assertEquals("ss-uno", c.getString(c.getColumnIndexOrThrow("sticker_pack_identifier")));
            assertEquals("Pack uno", c.getString(c.getColumnIndexOrThrow("sticker_pack_name")));
            assertEquals("Estudio", c.getString(c.getColumnIndexOrThrow("sticker_pack_publisher")));
            assertEquals("tray.png", c.getString(c.getColumnIndexOrThrow("sticker_pack_icon")));
            assertEquals("", c.getString(c.getColumnIndexOrThrow("android_play_store_link")));
            assertEquals("", c.getString(c.getColumnIndexOrThrow("ios_app_download_link")));
            assertEquals("", c.getString(c.getColumnIndexOrThrow("sticker_pack_publisher_email")));
            assertEquals("https://leogrox.github.io/stickersound/", c.getString(c.getColumnIndexOrThrow("sticker_pack_publisher_website")));
            assertEquals(16, c.getString(c.getColumnIndexOrThrow("image_data_version")).length());
            assertEquals(0, c.getInt(c.getColumnIndexOrThrow("whatsapp_will_not_cache_stickers")));
            assertEquals(0, c.getInt(c.getColumnIndexOrThrow("animated_sticker_pack")));
        }
    }

    @Test
    public void singlePackMetadataAndUnknownPack() throws Exception {
        publish("ss-uno", "Pack uno", 3);
        publish("ss-dos", "Pack dos", 3);
        try (Cursor all = resolver.query(uri("metadata"), null, null, null, null)) {
            assertEquals(2, all.getCount());
        }
        try (Cursor one = resolver.query(uri("metadata", "ss-dos"), null, null, null, null)) {
            assertEquals(1, one.getCount());
            one.moveToFirst();
            assertEquals("Pack dos", one.getString(one.getColumnIndexOrThrow("sticker_pack_name")));
        }
        try (Cursor none = resolver.query(uri("metadata", "ss-no-existe"), null, null, null, null)) {
            assertEquals(0, none.getCount());
        }
    }

    @Test
    public void noPacksGivesAnEmptyCursor() {
        try (Cursor c = resolver.query(uri("metadata"), null, null, null, null)) {
            assertEquals(0, c.getCount());
        }
    }

    @Test
    public void stickersListFileEmojisAndAccessibilityText() throws Exception {
        publish("ss-uno", "Pack uno", 4);
        try (Cursor c = resolver.query(uri("stickers", "ss-uno"), null, null, null, null)) {
            assertEquals("[sticker_file_name, sticker_emoji, sticker_accessibility_text]", Arrays.toString(c.getColumnNames()));
            assertEquals(4, c.getCount());
            c.moveToFirst();
            assertEquals("s01.webp", c.getString(0));
            assertEquals("😂,😎", c.getString(1));
            assertEquals("Texto 1", c.getString(2));
        }
        try (Cursor c = resolver.query(uri("stickers", "ss-no-existe"), null, null, null, null)) {
            assertEquals(0, c.getCount());
        }
    }

    @Test
    public void whatsAppCanReadEveryStickerAndTheTrayIcon() throws Exception {
        publish("ss-uno", "Pack uno", 3);
        for (String name : new String[] {"s01.webp", "s02.webp", "s03.webp"}) {
            try (AssetFileDescriptor fd = resolver.openAssetFileDescriptor(uri("stickers_asset", "ss-uno", name), "r");
                 InputStream in = new FileInputStream(fd.getFileDescriptor())) {
                assertArrayEquals(name, sticker, readAll(in));
                assertEquals(sticker.length, fd.getLength());
            }
        }
        try (AssetFileDescriptor fd = resolver.openAssetFileDescriptor(uri("stickers_asset", "ss-uno", "tray.png"), "r");
             InputStream in = new FileInputStream(fd.getFileDescriptor())) {
            assertArrayEquals(tray, readAll(in));
        }
    }

    @Test
    public void typesAreTheOnesWhatsAppExpects() throws Exception {
        publish("ss-uno", "Pack uno", 3);
        assertEquals("vnd.android.cursor.dir/vnd." + AUTH + ".metadata", provider.getType(uri("metadata")));
        assertEquals("vnd.android.cursor.item/vnd." + AUTH + ".metadata", provider.getType(uri("metadata", "ss-uno")));
        assertEquals("vnd.android.cursor.dir/vnd." + AUTH + ".stickers", provider.getType(uri("stickers", "ss-uno")));
        assertEquals("image/webp", provider.getType(uri("stickers_asset", "ss-uno", "s01.webp")));
        assertEquals("image/png", provider.getType(uri("stickers_asset", "ss-uno", "tray.png")));
    }

    @Test
    public void refusesFilesThatAreNotStickersOfThePack() throws Exception {
        publish("ss-uno", "Pack uno", 3);
        for (String[] p : new String[][] {{"ss-uno", "pack.json"}, {"ss-uno", "s09.webp"}, {"ss-uno", ".."}, {"ss-no-existe", "s01.webp"}, {"..", "s01.webp"}}) {
            try {
                resolver.openAssetFileDescriptor(uri("stickers_asset", p[0], p[1]), "r");
                fail("abrió " + Arrays.toString(p));
            } catch (FileNotFoundException expected) {
                // correcto
            }
        }
    }

    @Test
    public void refusesToWriteOrToOpenOtherPaths() throws Exception {
        publish("ss-uno", "Pack uno", 3);
        try {
            resolver.openAssetFileDescriptor(uri("stickers_asset", "ss-uno", "s01.webp"), "w");
            fail("dejó escribir");
        } catch (FileNotFoundException expected) {
            // correcto
        }
        try {
            resolver.openAssetFileDescriptor(uri("stickers_asset", "ss-uno"), "r");
            fail();
        } catch (FileNotFoundException expected) {
            // correcto
        }
        try {
            provider.query(uri("otra-cosa"), null, null, null, null);
            fail();
        } catch (IllegalArgumentException expected) {
            // correcto
        }
    }

    @Test
    public void providerIsReadOnly() {
        try {
            provider.insert(uri("metadata"), new android.content.ContentValues());
            fail();
        } catch (UnsupportedOperationException expected) {
            // correcto
        }
        try {
            provider.delete(uri("metadata"), null, null);
            fail();
        } catch (UnsupportedOperationException expected) {
            // correcto
        }
        try {
            provider.update(uri("metadata"), new android.content.ContentValues(), null, null);
            fail();
        } catch (UnsupportedOperationException expected) {
            // correcto
        }
    }

    @Test
    public void manifestExposesTheProviderTheWayWhatsAppNeeds() throws Exception {
        PackageManager pm = ctx.getPackageManager();
        ProviderInfo info = pm.getProviderInfo(new ComponentName(ctx.getPackageName(), StickerContentProvider.class.getName()), 0);
        assertEquals(AUTH, info.authority);
        assertTrue("exported", info.exported);
        assertEquals("com.whatsapp.sticker.READ", info.readPermission);
        assertNotNull(info);
    }

    @Test
    public void sharedFilesProviderIsNotExportedAndGrantsPerUri() throws Exception {
        ProviderInfo info = ctx.getPackageManager().getProviderInfo(new ComponentName(ctx.getPackageName(), SharedFilesProvider.class.getName()), 0);
        assertEquals(BuildConfig.SHARED_AUTHORITY, info.authority);
        assertFalse(info.exported);
        assertTrue(info.grantUriPermissions);
    }
}
