package io.github.leogrox.stickersound;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.nio.file.Files;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class PackStoreTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private PackStore store;
    private final byte[] sticker = Fixtures.read("static-512.webp");
    private final byte[] tray = Fixtures.read("tray-96.png");

    @Before
    public void setUp() {
        store = new PackStore(tmp.getRoot());
    }

    /* ---- utilidades ---- */

    private static String meta(int n, boolean animated) throws Exception {
        JSONObject m = new JSONObject().put("name", "Pack de prueba").put("publisher", "Editor").put("tray", "tray.png").put("animated", animated);
        JSONArray st = new JSONArray();
        for (int i = 1; i <= n; i++) {
            st.put(new JSONObject().put("file", String.format("s%02d.webp", i)).put("emojis", new JSONArray().put("😂")).put("alt", "Sticker " + i));
        }
        return m.put("stickers", st).toString();
    }

    private void upload(String id, int n, byte[] webp, byte[] png) throws Exception {
        store.begin(id);
        for (int i = 1; i <= n; i++) store.putFile(id, String.format("s%02d.webp", i), webp);
        store.putFile(id, "tray.png", png);
    }

    private PackException commitFails(String id, String meta) {
        try {
            store.commit(id, meta);
        } catch (PackException e) {
            return e;
        }
        fail("debía rechazar el pack");
        return null;
    }

    private PackException failsWith(String code, String id, String meta) {
        PackException e = commitFails(id, meta);
        assertEquals(e.getMessage(), code, e.code);
        return e;
    }

    /* ---- caso feliz ---- */

    @Test
    public void commitsAValidStaticPack() throws Exception {
        upload("ss-demo", 6, sticker, tray);
        PackStore.Pack p = store.commit("ss-demo", meta(6, false));
        assertEquals("ss-demo", p.id);
        assertEquals("Pack de prueba", p.name);
        assertEquals("Editor", p.publisher);
        assertEquals("tray.png", p.tray);
        assertFalse(p.animated);
        assertEquals(6, p.stickers.size());
        assertEquals("😂", p.stickers.get(0).emojis.get(0));
        assertEquals("Sticker 1", p.stickers.get(0).alt);
        assertEquals(16, p.version.length());
        assertEquals(1, store.list().size());
        assertEquals(p.version, store.get("ss-demo").version);
    }

    @Test
    public void commitsAValidAnimatedPack() throws Exception {
        upload("ss-anim", 3, Fixtures.read("animated-512.webp"), tray);
        PackStore.Pack p = store.commit("ss-anim", meta(3, true));
        assertTrue(p.animated);
    }

    @Test
    public void acceptsThreeAndThirtyStickersButNotTwoOrThirtyOne() throws Exception {
        upload("ss-tres", 3, sticker, tray);
        store.commit("ss-tres", meta(3, false));
        upload("ss-treinta", 30, sticker, tray);
        store.commit("ss-treinta", meta(30, false));
        upload("ss-dos", 2, sticker, tray);
        failsWith("bad_count", "ss-dos", meta(2, false));
        upload("ss-31", 31, sticker, tray);
        failsWith("bad_count", "ss-31", meta(31, false));
    }

    @Test
    public void acceptsWebpVariantsLossyLosslessAndWithAlpha() throws Exception {
        for (String f : new String[] {"static-512.webp", "static-512-vp8.webp", "static-512-vp8l.webp"}) {
            String id = "ss-" + f.replace(".webp", "").replace("static-512", "v");
            upload(id, 3, Fixtures.read(f), tray);
            store.commit(id, meta(3, false));
        }
        assertEquals(3, store.list().size());
    }

    @Test
    public void sameContentGivesSameVersionAndNewContentGivesANewOne() throws Exception {
        upload("ss-v", 3, sticker, tray);
        String v1 = store.commit("ss-v", meta(3, false)).version;
        upload("ss-v", 3, sticker, tray);
        assertEquals(v1, store.commit("ss-v", meta(3, false)).version);
        upload("ss-v", 3, Fixtures.read("static-512-vp8.webp"), tray);
        String v3 = store.commit("ss-v", meta(3, false)).version;
        assertNotEquals(v1, v3);
        assertEquals(1, store.list().size());
    }

    @Test
    public void republishingReplacesTheOldFiles() throws Exception {
        upload("ss-r", 4, sticker, tray);
        store.commit("ss-r", meta(4, false));
        upload("ss-r", 3, sticker, tray);
        store.commit("ss-r", meta(3, false));
        assertEquals(3, store.get("ss-r").stickers.size());
        assertNull(store.fileFor("ss-r", "s04.webp"));
        assertNotNull(store.fileFor("ss-r", "s03.webp"));
    }

    @Test
    public void filesNotUsedByThePackAreDropped() throws Exception {
        upload("ss-x", 3, sticker, tray);
        store.putFile("ss-x", "sobra.webp", sticker);
        PackStore.Pack p = store.commit("ss-x", meta(3, false));
        assertFalse(new File(p.dir, "sobra.webp").exists());
        assertTrue(new File(p.dir, "pack.json").isFile());
    }

    /* ---- reglas de WhatsApp ---- */

    @Test
    public void rejectsWrongStickerSize() throws Exception {
        upload("ss-a", 3, Fixtures.read("static-256.webp"), tray);
        PackException e = failsWith("bad_size", "ss-a", meta(3, false));
        assertTrue(e.getMessage(), e.getMessage().contains("256×256"));
    }

    @Test
    public void staticStickerLimitIsExactly100KB() throws Exception {
        byte[] heavy = Fixtures.padWebp(sticker, 100 * 1024);
        upload("ss-p", 3, heavy, tray);
        failsWith("too_big", "ss-p", meta(3, false));
        byte[] almost = Fixtures.padWebp(sticker, PackRules.STATIC_MAX_BYTES - sticker.length - 8);
        assertEquals(PackRules.STATIC_MAX_BYTES, almost.length);
        upload("ss-p2", 3, almost, tray);
        store.commit("ss-p2", meta(3, false));
    }

    @Test
    public void rejectsAnimatedStickerOver500KB() throws Exception {
        byte[] heavy = Fixtures.padWebp(Fixtures.read("animated-512.webp"), 500 * 1024);
        upload("ss-q", 3, heavy, tray);
        failsWith("too_big", "ss-q", meta(3, true));
    }

    @Test
    public void staticPackRejectsAnimatedStickersAndViceVersa() throws Exception {
        upload("ss-s", 3, Fixtures.read("animated-512.webp"), tray);
        failsWith("animated", "ss-s", meta(3, false));
        upload("ss-t", 3, sticker, tray);
        failsWith("not_animated", "ss-t", meta(3, true));
    }

    @Test
    public void rejectsAnimationsThatAreTooFastOrTooLong() throws Exception {
        upload("ss-f", 3, Fixtures.read("animated-fast.webp"), tray);
        failsWith("bad_frames", "ss-f", meta(3, true));
        upload("ss-l", 3, Fixtures.read("animated-long.webp"), tray);
        failsWith("too_long", "ss-l", meta(3, true));
    }

    @Test
    public void rejectsBadTrayIcons() throws Exception {
        upload("ss-t1", 3, sticker, Fixtures.read("tray-16.png"));
        failsWith("bad_size", "ss-t1", meta(3, false));
        upload("ss-t2", 3, sticker, Fixtures.read("tray-600.png"));
        failsWith("bad_size", "ss-t2", meta(3, false));
        upload("ss-t3", 3, sticker, sticker);
        failsWith("bad_image", "ss-t3", meta(3, false));
        upload("ss-t4", 3, sticker, Fixtures.padPng(tray, PackRules.TRAY_MAX_BYTES));
        failsWith("too_big", "ss-t4", meta(3, false));
    }

    @Test
    public void rejectsFilesThatAreNotImages() throws Exception {
        upload("ss-n", 3, "no soy una imagen".getBytes(), tray);
        failsWith("bad_image", "ss-n", meta(3, false));
    }

    @Test
    public void emojiRules() throws Exception {
        upload("ss-e", 3, sticker, tray);
        JSONObject m = new JSONObject(meta(3, false));
        m.getJSONArray("stickers").getJSONObject(1).put("emojis", new JSONArray());
        failsWith("bad_emojis", "ss-e", m.toString());
        m.getJSONArray("stickers").getJSONObject(1).put("emojis", new JSONArray().put("😂").put("😱").put("🤯").put("👏"));
        failsWith("bad_emojis", "ss-e", m.toString());
        m.getJSONArray("stickers").getJSONObject(1).put("emojis", new JSONArray().put("a,b"));
        failsWith("bad_emojis", "ss-e", m.toString());
        m.getJSONArray("stickers").getJSONObject(1).put("emojis", new JSONArray().put("😂").put("😱").put("🤯"));
        store.commit("ss-e", m.toString());
    }

    @Test
    public void nameAndPublisherLimits() throws Exception {
        upload("ss-m", 3, sticker, tray);
        JSONObject m = new JSONObject(meta(3, false));
        failsWith("bad_meta", "ss-m", new JSONObject(m.toString()).put("name", "  ").toString());
        failsWith("bad_meta", "ss-m", new JSONObject(m.toString()).put("name", "x".repeat(129)).toString());
        failsWith("bad_meta", "ss-m", new JSONObject(m.toString()).put("publisher", "").toString());
        failsWith("bad_meta", "ss-m", new JSONObject(m.toString()).put("publisher", "y".repeat(129)).toString());
        failsWith("bad_meta", "ss-m", new JSONObject(m.toString()).put("website", "http://inseguro.example").toString());
        store.commit("ss-m", new JSONObject(m.toString()).put("name", "x".repeat(128)).put("website", "https://leogrox.github.io/stickersound/").toString());
    }

    @Test
    public void longAccessibilityTextIsCut() throws Exception {
        upload("ss-alt", 3, sticker, tray);
        JSONObject m = new JSONObject(meta(3, false));
        m.getJSONArray("stickers").getJSONObject(0).put("alt", "z".repeat(300));
        assertEquals(PackRules.ALT_STATIC_MAX, store.commit("ss-alt", m.toString()).stickers.get(0).alt.length());
    }

    /* ---- entradas peligrosas o incompletas ---- */

    @Test
    public void rejectsBadPackIds() {
        for (String id : new String[] {null, "", ".oculto", "../x", "a/b", "a b", "a\\b", "ñandú", "x".repeat(65)}) {
            try {
                store.begin(id);
                fail("aceptó el identificador " + id);
            } catch (PackException e) {
                assertEquals("bad_id", e.code);
            }
            assertNull(store.get(id));
            assertNull(store.fileFor(id, "tray.png"));
            assertFalse(store.delete(id));
        }
    }

    @Test
    public void rejectsBadFileNamesAndOrderErrors() throws Exception {
        try {
            store.putFile("ss-z", "s01.webp", sticker);
            fail();
        } catch (PackException e) {
            assertEquals("no_begin", e.code);
        }
        store.begin("ss-z");
        for (String name : new String[] {null, "", "../s01.webp", "a/b.webp", "s01.exe", "s01.webp.exe", ".webp", "s 01.webp", "pack.json", "x".repeat(41) + ".webp"}) {
            try {
                store.putFile("ss-z", name, sticker);
                fail("aceptó el nombre " + name);
            } catch (PackException e) {
                assertEquals("bad_name", e.code);
            }
        }
        try {
            store.commit("ss-otro", meta(3, false));
            fail();
        } catch (PackException e) {
            assertEquals("no_begin", e.code);
        }
    }

    @Test
    public void rejectsBrokenMetadata() throws Exception {
        upload("ss-b", 3, sticker, tray);
        failsWith("bad_meta", "ss-b", "esto no es json");
        failsWith("bad_meta", "ss-b", "");
        JSONObject dup = new JSONObject(meta(3, false));
        dup.getJSONArray("stickers").getJSONObject(2).put("file", "s01.webp");
        failsWith("bad_name", "ss-b", dup.toString());
        JSONObject evil = new JSONObject(meta(3, false));
        evil.getJSONArray("stickers").getJSONObject(2).put("file", "../../etc/passwd.webp");
        failsWith("bad_name", "ss-b", evil.toString());
        JSONObject wrongTray = new JSONObject(meta(3, false)).put("tray", "s01.webp");
        failsWith("bad_name", "ss-b", wrongTray.toString());
        JSONObject missing = new JSONObject(meta(3, false));
        missing.getJSONArray("stickers").getJSONObject(2).put("file", "falta.webp");
        failsWith("missing_file", "ss-b", missing.toString());
        failsWith("bad_meta", "ss-b", "{\"name\":\"x\",\"publisher\":\"y\",\"stickers\":[1,2,3]}");
    }

    @Test
    public void failedCommitKeepsThePreviousVersion() throws Exception {
        upload("ss-k", 4, sticker, tray);
        String before = store.commit("ss-k", meta(4, false)).version;
        upload("ss-k", 3, Fixtures.read("static-256.webp"), tray);
        failsWith("bad_size", "ss-k", meta(3, false));
        PackStore.Pack p = store.get("ss-k");
        assertEquals(before, p.version);
        assertEquals(4, p.stickers.size());
        assertNotNull(store.fileFor("ss-k", "s04.webp"));
    }

    @Test
    public void stagingHasASizeLimit() throws Exception {
        store.begin("ss-big");
        byte[] mb = new byte[1024 * 1024];
        try {
            for (int i = 0; i < 30; i++) store.putFile("ss-big", "f" + i + ".webp", mb);
            fail("aceptó más de lo permitido");
        } catch (PackException e) {
            assertEquals("too_big", e.code);
        }
    }

    /* ---- lectura segura ---- */

    @Test
    public void fileForOnlyServesFilesOfThePack() throws Exception {
        upload("ss-f1", 3, sticker, tray);
        store.commit("ss-f1", meta(3, false));
        assertNotNull(store.fileFor("ss-f1", "s01.webp"));
        assertNotNull(store.fileFor("ss-f1", "tray.png"));
        for (String name : new String[] {"pack.json", "s04.webp", "../ss-f1/s01.webp", "..", ".", "", null, "S01.WEBP"}) {
            assertNull(String.valueOf(name), store.fileFor("ss-f1", name));
        }
        assertNull(store.fileFor("ss-no-existe", "s01.webp"));
    }

    @Test
    public void listIgnoresDamagedPacks() throws Exception {
        upload("ss-ok", 3, sticker, tray);
        store.commit("ss-ok", meta(3, false));
        upload("ss-roto", 3, sticker, tray);
        PackStore.Pack broken = store.commit("ss-roto", meta(3, false));
        Files.write(new File(broken.dir, "pack.json").toPath(), "{no es json".getBytes());
        List<PackStore.Pack> all = store.list();
        assertEquals(1, all.size());
        assertEquals("ss-ok", all.get(0).id);
        assertNull(store.get("ss-roto"));
    }

    @Test
    public void deleteRemovesThePackAndItsStagingFiles() throws Exception {
        upload("ss-d", 3, sticker, tray);
        store.commit("ss-d", meta(3, false));
        upload("ss-d", 3, sticker, tray);
        assertTrue(store.delete("ss-d"));
        assertNull(store.get("ss-d"));
        assertFalse(store.delete("ss-d"));
        try {
            store.commit("ss-d", meta(3, false));
            fail();
        } catch (PackException e) {
            assertEquals("no_begin", e.code);
        }
    }

    @Test
    public void keepsOnlyTheNewestPacks() throws Exception {
        for (int i = 0; i < PackStore.MAX_PACKS + 2; i++) {
            String id = "ss-p" + i;
            upload(id, 3, sticker, tray);
            store.commit(id, meta(3, false));
            // createdAt usa el reloj: se separa un poco para que el orden sea estable
            Thread.sleep(2);
        }
        List<PackStore.Pack> all = store.list();
        assertEquals(PackStore.MAX_PACKS, all.size());
        assertNull(store.get("ss-p0"));
        assertNull(store.get("ss-p1"));
        assertNotNull(store.get("ss-p" + (PackStore.MAX_PACKS + 1)));
    }
}
