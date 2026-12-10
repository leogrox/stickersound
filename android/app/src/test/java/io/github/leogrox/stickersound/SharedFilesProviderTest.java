package io.github.leogrox.stickersound;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.ContentResolver;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class SharedFilesProviderTest {
    private Context ctx;
    private ContentResolver resolver;

    @Before
    public void setUp() {
        ctx = RuntimeEnvironment.getApplication();
        resolver = ctx.getContentResolver();
        Robolectric.buildContentProvider(SharedFilesProvider.class).create(BuildConfig.SHARED_AUTHORITY);
    }

    @Test
    public void safeNamesKeepOnlyHarmlessCharacters() {
        assertEquals("reacciones-0.webp", SharedFilesProvider.safeName("reacciones-0.webp", "x"));
        assertEquals("etc_passwd.wav", SharedFilesProvider.safeName("../../etc/passwd.wav", "x"));
        assertEquals("a_b_c.mp4", SharedFilesProvider.safeName("a b\\c.mp4", "x"));
        assertEquals("archivo", SharedFilesProvider.safeName("", "archivo"));
        assertEquals("archivo", SharedFilesProvider.safeName(null, "archivo"));
        assertEquals("archivo", SharedFilesProvider.safeName("...", "archivo"));
        assertEquals("a_o.webp", SharedFilesProvider.safeName(".año.webp", "x"));
        String longName = SharedFilesProvider.safeName("x".repeat(200) + ".webm", "x");
        assertTrue(longName.length() <= 80 && longName.endsWith(".webm"));
    }

    @Test
    public void stagedFileIsServedThroughItsContentUri() throws Exception {
        byte[] data = Fixtures.read("static-512.webp");
        String token = SharedFilesProvider.stage(ctx, "mi sticker.webp", data);
        Uri uri = SharedFilesProvider.uriFor(ctx, token);
        assertNotNull(uri);
        assertEquals(BuildConfig.SHARED_AUTHORITY, uri.getAuthority());
        try (ParcelFileDescriptor fd = resolver.openFileDescriptor(uri, "r");
             FileInputStream in = new FileInputStream(fd.getFileDescriptor())) {
            byte[] got = new byte[data.length];
            assertEquals(data.length, in.read(got));
            assertArrayEquals(data, got);
        }
        assertEquals("image/webp", resolver.getType(uri));
        try (Cursor c = resolver.query(uri, null, null, null, null)) {
            assertTrue(c.moveToFirst());
            assertEquals("mi_sticker.webp", c.getString(c.getColumnIndexOrThrow("_display_name")));
            assertEquals(data.length, c.getLong(c.getColumnIndexOrThrow("_size")));
        }
    }

    @Test
    public void refusesWritingAndUnknownFiles() throws Exception {
        String token = SharedFilesProvider.stage(ctx, "a.wav", new byte[] {1, 2, 3});
        Uri uri = SharedFilesProvider.uriFor(ctx, token);
        try {
            resolver.openFileDescriptor(uri, "w");
            fail("dejó escribir");
        } catch (FileNotFoundException expected) {
            // correcto
        }
        String dir = token.split("/")[0];
        for (String path : new String[] {dir + "/otro.wav", "0000000000000000/a.wav", dir + "/../a.wav"}) {
            Uri bad = new Uri.Builder().scheme("content").authority(BuildConfig.SHARED_AUTHORITY).encodedPath("/" + path).build();
            try {
                resolver.openFileDescriptor(bad, "r");
                fail("abrió " + path);
            } catch (FileNotFoundException expected) {
                // correcto
            }
        }
    }

    @Test
    public void invalidTokensGiveNoUri() throws Exception {
        String token = SharedFilesProvider.stage(ctx, "a.wav", new byte[] {1});
        assertNotNull(SharedFilesProvider.uriFor(ctx, token));
        for (String bad : new String[] {null, "", "a", "a/b/c", "../a.wav", "zzzzzzzzzzzzzzzz/a.wav", token + "x", token.replace("/", "/../"), token.split("/")[0] + "/..", token.split("/")[0] + "/a.wav/"}) {
            assertNull(String.valueOf(bad), SharedFilesProvider.uriFor(ctx, bad));
        }
    }

    @Test
    public void mimeTypesFollowTheExtension() {
        assertEquals("image/webp", SharedFilesProvider.mimeOf("a.webp"));
        assertEquals("audio/wav", SharedFilesProvider.mimeOf("a.wav"));
        assertEquals("video/mp4", SharedFilesProvider.mimeOf("a.mp4"));
        assertEquals("video/webm", SharedFilesProvider.mimeOf("a.webm"));
        assertEquals("application/octet-stream", SharedFilesProvider.mimeOf("a.zzz"));
        assertEquals("application/octet-stream", SharedFilesProvider.mimeOf("sin_extension"));
    }

    @Test
    public void oldFilesAreRemovedWhenStagingNewOnes() throws Exception {
        String old = SharedFilesProvider.stage(ctx, "viejo.wav", new byte[] {1});
        File dir = new File(SharedFilesProvider.root(ctx), old.split("/")[0]);
        assertTrue(dir.setLastModified(System.currentTimeMillis() - 25L * 3600 * 1000));
        String fresh = SharedFilesProvider.stage(ctx, "nuevo.wav", new byte[] {2});
        assertFalse(dir.exists());
        assertNotNull(SharedFilesProvider.resolve(ctx, fresh));
    }
}
