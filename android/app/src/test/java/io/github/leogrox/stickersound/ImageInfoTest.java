package io.github.leogrox.stickersound;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.util.Arrays;
import org.junit.Test;

public class ImageInfoTest {
    @Test
    public void staticWebpFromTheWebEngineIs512x512() throws Exception {
        // VP8X + ICCP + ALPH + VP8: lo que produce canvas.toBlob("image/webp") en Chrome.
        ImageInfo i = ImageInfo.webp(Fixtures.read("static-512.webp"));
        assertEquals(512, i.width);
        assertEquals(512, i.height);
        assertEquals(1, i.frames);
        assertFalse(i.animated());
    }

    @Test
    public void lossyWebpWithoutAlphaIsRead() throws Exception {
        ImageInfo i = ImageInfo.webp(Fixtures.read("static-512-vp8.webp"));
        assertEquals(512, i.width);
        assertEquals(512, i.height);
        assertEquals(1, i.frames);
    }

    @Test
    public void losslessWebpIsRead() throws Exception {
        ImageInfo i = ImageInfo.webp(Fixtures.read("static-512-vp8l.webp"));
        assertEquals(512, i.width);
        assertEquals(512, i.height);
    }

    @Test
    public void otherSizesAreReportedAsTheyAre() throws Exception {
        ImageInfo i = ImageInfo.webp(Fixtures.read("static-256.webp"));
        assertEquals(256, i.width);
        assertEquals(256, i.height);
    }

    @Test
    public void animatedWebpFromTheWebEngineHasFramesAndDurations() throws Exception {
        ImageInfo i = ImageInfo.webp(Fixtures.read("animated-512.webp"));
        assertEquals(512, i.width);
        assertEquals(512, i.height);
        assertEquals(6, i.frames);
        assertTrue(i.animated());
        assertEquals(83, i.minFrameMs);
        assertEquals(6 * 83, i.totalMs);
    }

    @Test
    public void animationTimingsAreExposedForTheRules() throws Exception {
        assertEquals(4, ImageInfo.webp(Fixtures.read("animated-fast.webp")).minFrameMs);
        assertEquals(6 * 2100, ImageInfo.webp(Fixtures.read("animated-long.webp")).totalMs);
    }

    @Test
    public void extraChunksDoNotChangeTheResult() throws Exception {
        ImageInfo i = ImageInfo.webp(Fixtures.padWebp(Fixtures.read("static-512.webp"), 101));
        assertEquals(512, i.width);
        assertEquals(1, i.frames);
    }

    @Test
    public void rejectsFilesThatAreNotWebp() {
        assertBad(new byte[0]);
        assertBad("esto no es una imagen, solo texto de relleno".getBytes());
        assertBad(Fixtures.read("tray-96.png"));
    }

    @Test
    public void rejectsTruncatedWebp() {
        byte[] full = Fixtures.read("static-512.webp");
        assertBad(Arrays.copyOf(full, full.length / 2));
        assertBad(Arrays.copyOf(Fixtures.read("animated-512.webp"), 200));
    }

    @Test
    public void rejectsChunkSizesThatPointOutsideTheFile() {
        byte[] d = Fixtures.read("static-512-vp8.webp");
        d[16] = (byte) 0xff;
        d[17] = (byte) 0xff;
        d[18] = (byte) 0xff;
        d[19] = 0x7f;
        assertBad(d);
    }

    @Test
    public void readsPngSizeFromItsHeader() throws Exception {
        assertEquals("[96, 96]", Arrays.toString(ImageInfo.pngSize(Fixtures.read("tray-96.png"))));
        assertEquals("[16, 16]", Arrays.toString(ImageInfo.pngSize(Fixtures.read("tray-16.png"))));
        assertEquals("[600, 600]", Arrays.toString(ImageInfo.pngSize(Fixtures.read("tray-600.png"))));
    }

    @Test
    public void rejectsFilesThatAreNotPng() {
        try {
            ImageInfo.pngSize(Fixtures.read("static-512.webp"));
            fail("debía rechazar un WebP como icono");
        } catch (PackException e) {
            assertEquals("bad_image", e.code);
        }
    }

    private static void assertBad(byte[] d) {
        try {
            ImageInfo.webp(d);
            fail("debía rechazar el archivo");
        } catch (PackException e) {
            assertEquals("bad_image", e.code);
        }
    }
}
