package io.github.leogrox.stickersound;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.InputStream;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class SharedInboxTest {
    private Context ctx;
    private ContentResolver cr;
    private File dir;
    private SharedInbox inbox;

    @Before
    public void setUp() {
        ctx = RuntimeEnvironment.getApplication();
        cr = ctx.getContentResolver();
        dir = new File(ctx.getCacheDir(), "inbox-test");
        inbox = new SharedInbox(dir, ctx.getPackageName());
    }

    private static Intent send(String type, Uri stream, String text) {
        Intent i = new Intent(Intent.ACTION_SEND);
        i.setType(type);
        if (stream != null) i.putExtra(Intent.EXTRA_STREAM, stream);
        if (text != null) i.putExtra(Intent.EXTRA_TEXT, text);
        return i;
    }

    private Uri video(String uri, byte[] data) {
        Uri u = Uri.parse(uri);
        shadowOf(cr).registerInputStream(u, new ByteArrayInputStream(data));
        return u;
    }

    private JSONObject accept(Intent i) throws Exception {
        assertTrue(inbox.accept(inbox.begin(), cr, i));
        return inbox.info();
    }

    @Test
    public void recognisesOnlyVideoAndTextShares() {
        assertTrue(SharedInbox.isShare(send("video/mp4", null, null)));
        assertTrue(SharedInbox.isShare(send("text/plain", null, null)));
        assertFalse(SharedInbox.isShare(send("image/png", null, null)));
        assertFalse(SharedInbox.isShare(new Intent(Intent.ACTION_VIEW)));
        assertFalse(SharedInbox.isShare(null));
    }

    @Test
    public void aSavedTikTokVideoIsCopiedWhole() throws Exception {
        byte[] data = "....ftypmp42 contenido del video".getBytes("UTF-8");
        JSONObject o = accept(send("video/mp4", video("content://media/external/video/media/42", data), "Mira este video"));
        assertEquals("video", o.getString("kind"));
        assertEquals(data.length, o.getLong("size"));
        assertEquals("video/mp4", o.getString("mime"));
        assertEquals("video-compartido.mp4", o.getString("name"));
        assertTrue(java.util.Arrays.equals(data, inbox.read(0, 1000)));
    }

    @Test
    public void aTikTokLinkIsRecognisedButNotDownloaded() throws Exception {
        JSONObject o = accept(send("text/plain", null, "Mira este video de @alguien en TikTok: https://vm.tiktok.com/ZMabc123/. ¡Descarga TikTok!"));
        assertEquals("link", o.getString("kind"));
        assertEquals("https://vm.tiktok.com/ZMabc123/", o.getString("url"));
        assertTrue(o.getBoolean("tiktok"));
        File[] files = dir.listFiles();
        assertTrue("no se descarga nada", files == null || files.length == 0);
    }

    @Test
    public void otherLinksAreNotTikTok() throws Exception {
        JSONObject o = accept(send("text/plain", null, "https://tiktok.com.evil.example/v/1"));
        assertFalse(o.getBoolean("tiktok"));
        assertTrue(SharedInbox.isTikTok("https://www.tiktok.com/@a/video/1"));
        assertFalse(SharedInbox.isTikTok("https://nottiktok.com/x"));
        assertEquals("", SharedInbox.firstUrl("sin enlaces"));
        assertEquals("https://a.b/c", SharedInbox.firstUrl("(ver https://a.b/c)."));
    }

    @Test
    public void textWithoutALinkIsAnError() throws Exception {
        JSONObject o = accept(send("text/plain", null, "hola"));
        assertEquals("error", o.getString("kind"));
        assertEquals("no_link", o.getString("code"));
    }

    @Test
    public void fileUrisAndOurOwnProvidersAreRefused() throws Exception {
        assertEquals("no_video", accept(send("video/mp4", Uri.parse("file:///data/data/" + ctx.getPackageName() + "/files/packs/x"), null)).getString("code"));
        Uri own = video("content://" + BuildConfig.STICKER_AUTHORITY + "/stickers_asset/x/s01.webp", new byte[10]);
        assertEquals("no_video", accept(send("video/mp4", own, null)).getString("code"));
        assertEquals("no_video", accept(send("video/mp4", null, null)).getString("code"));
    }

    @Test
    public void tooBigVideosAreRejectedWithoutKeepingAnything() throws Exception {
        Uri u = Uri.parse("content://media/external/video/media/7");
        shadowOf(cr).registerInputStreamSupplier(u, () -> new InputStream() {
            long left = SharedInbox.MAX_BYTES + 1;
            @Override public int read() { return left-- > 0 ? 0 : -1; }
            @Override public int read(byte[] b, int off, int len) {
                if (left <= 0) return -1;
                int n = (int) Math.min(len, left);
                left -= n;
                return n;
            }
        });
        JSONObject o = accept(send("video/mp4", u, null));
        assertEquals("too_big", o.getString("code"));
        File[] files = dir.listFiles();
        assertTrue(files == null || files.length == 0);
    }

    @Test
    public void aNewerShareWinsOverOneStillCopying() throws Exception {
        Uri a = video("content://media/external/video/media/1", new byte[] {1, 2, 3});
        int first = inbox.begin();
        int second = inbox.begin();
        assertFalse("la primera copia se descarta", inbox.accept(first, cr, send("video/mp4", a, null)));
        assertEquals("loading", inbox.info().getString("kind"));
        Uri b = video("content://media/external/video/media/2", new byte[] {9, 9});
        assertTrue(inbox.accept(second, cr, send("video/mp4", b, null)));
        assertEquals(2, inbox.info().getLong("size"));
    }

    @Test
    public void clearingDeletesTheCopy() throws Exception {
        accept(send("video/mp4", video("content://media/external/video/media/3", new byte[50]), null));
        inbox.clear();
        assertEquals("none", inbox.info().getString("kind"));
        File[] files = dir.listFiles();
        assertTrue(files == null || files.length == 0);
    }
}
