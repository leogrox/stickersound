package io.github.leogrox.stickersound;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import android.content.ContentResolver;
import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.database.Cursor;
import android.net.Uri;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

/**
 * Pasa por la app los packs reales que arma la web con el motor: los mismos bytes y el mismo JSON que recibe el puente
 * (tests/e2e.js los deja en una carpeta con PACK_OUT=<carpeta>). Se activa con -Dpack.dir=<carpeta>; sin ella no hace nada.
 * Cada pack debe aceptarlo PackStore (reglas del validador oficial) y el proveedor debe servirlo como lo lee WhatsApp.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class WebPackCrossCheckTest {
    private static final String AUTH = BuildConfig.STICKER_AUTHORITY;

    private static Uri uri(String... path) {
        Uri.Builder b = new Uri.Builder().scheme("content").authority(AUTH);
        for (String p : path) b.appendPath(p);
        return b.build();
    }

    private static byte[] readAll(InputStream in) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
        return out.toByteArray();
    }

    @Test
    public void packsBuiltByTheWebAreAcceptedAndServedTheWayWhatsAppReadsThem() throws Exception {
        String dir = System.getProperty("pack.dir");
        assumeTrue("sin -Dpack.dir no hay packs reales que revisar", dir != null && !dir.isEmpty());
        File[] packs = new File(dir).listFiles(File::isDirectory);
        assertNotNull("no existe la carpeta " + dir, packs);
        assertTrue("la carpeta no tiene packs", packs.length > 0);

        Context ctx = RuntimeEnvironment.getApplication();
        Robolectric.buildContentProvider(StickerContentProvider.class).create(AUTH);
        ContentResolver resolver = ctx.getContentResolver();
        PackStore store = new PackStore(ctx.getFilesDir());

        for (File pack : packs) {
            JSONObject meta = new JSONObject(new String(Files.readAllBytes(new File(pack, "meta.json").toPath()), StandardCharsets.UTF_8));
            String id = meta.getString("identifier");
            meta.remove("identifier"); // el puente recibe el identificador aparte, no dentro del JSON

            store.begin(id);
            File[] files = pack.listFiles((d, name) -> !name.equals("meta.json"));
            assertNotNull(files);
            for (File f : files) store.putFile(id, f.getName(), Files.readAllBytes(f.toPath()));
            store.commit(id, meta.toString());

            JSONArray stickers = meta.getJSONArray("stickers");
            try (Cursor c = resolver.query(uri("metadata", id), null, null, null, null)) {
                assertEquals(id, 1, c.getCount());
                c.moveToFirst();
                assertEquals(id, c.getString(c.getColumnIndexOrThrow("sticker_pack_identifier")));
                assertEquals(meta.getString("name"), c.getString(c.getColumnIndexOrThrow("sticker_pack_name")));
                assertEquals(meta.getString("publisher"), c.getString(c.getColumnIndexOrThrow("sticker_pack_publisher")));
                assertEquals(meta.getString("tray"), c.getString(c.getColumnIndexOrThrow("sticker_pack_icon")));
                assertEquals(16, c.getString(c.getColumnIndexOrThrow("image_data_version")).length());
                assertEquals(0, c.getInt(c.getColumnIndexOrThrow("animated_sticker_pack")));
            }
            try (Cursor c = resolver.query(uri("stickers", id), null, null, null, null)) {
                assertEquals(id, stickers.length(), c.getCount());
                for (int i = 0; c.moveToNext(); i++) {
                    JSONObject s = stickers.getJSONObject(i);
                    assertEquals(s.getString("file"), c.getString(0));
                    StringBuilder emojis = new StringBuilder();
                    for (int e = 0; e < s.getJSONArray("emojis").length(); e++) emojis.append(e > 0 ? "," : "").append(s.getJSONArray("emojis").getString(e));
                    assertEquals(emojis.toString(), c.getString(1));
                    assertEquals(s.getString("alt"), c.getString(2));
                }
            }
            // WhatsApp descarga cada archivo por su ruta oficial: tienen que ser, byte a byte, los que mandó la web.
            for (File f : files) {
                try (AssetFileDescriptor fd = resolver.openAssetFileDescriptor(uri("stickers_asset", id, f.getName()), "r")) {
                    assertNotNull(id + "/" + f.getName(), fd);
                    try (InputStream in = fd.createInputStream()) {
                        assertArrayEquals(id + "/" + f.getName(), Files.readAllBytes(f.toPath()), readAll(in));
                    }
                }
            }
        }
    }
}
