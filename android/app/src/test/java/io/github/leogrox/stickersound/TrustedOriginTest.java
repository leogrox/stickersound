package io.github.leogrox.stickersound;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

public class TrustedOriginTest {
    private final TrustedOrigin o = new TrustedOrigin("https://leogrox.github.io/stickersound/");

    @Test
    public void ourPagesAreTrusted() {
        assertTrue(o.isTrusted("https://leogrox.github.io/stickersound/"));
        assertTrue(o.isTrusted("https://leogrox.github.io/stickersound"));
        assertTrue(o.isTrusted("https://leogrox.github.io/stickersound/#entrega/SS123"));
        assertTrue(o.isTrusted("https://leogrox.github.io/stickersound/index.html?x=1#studio"));
        assertTrue(o.isTrusted("https://LEOGROX.github.io/stickersound/css/styles.css"));
        assertTrue(o.isTrusted("https://leogrox.github.io:443/stickersound/"));
    }

    @Test
    public void otherSitesAndFoldersAreNot() {
        assertFalse(o.isTrusted(null));
        assertFalse(o.isTrusted(""));
        assertFalse(o.isTrusted("about:blank"));
        assertFalse(o.isTrusted("http://leogrox.github.io/stickersound/"));
        assertFalse(o.isTrusted("https://leogrox.github.io/"));
        assertFalse(o.isTrusted("https://leogrox.github.io/otro/"));
        assertFalse(o.isTrusted("https://leogrox.github.io/stickersound-malo/"));
        assertFalse(o.isTrusted("https://evil.example/stickersound/"));
        assertFalse(o.isTrusted("https://leogrox.github.io.evil.example/stickersound/"));
        assertFalse(o.isTrusted("https://leogrox.github.io:8443/stickersound/"));
        assertFalse(o.isTrusted("data:text/html,<h1>hola</h1>"));
        assertFalse(o.isTrusted("javascript:alert(1)"));
        assertFalse(o.isTrusted("file:///android_asset/index.html"));
    }

    @Test
    public void trickyAddressesAreNot() {
        assertFalse(o.isTrusted("https://leogrox.github.io@evil.example/stickersound/"));
        assertFalse(o.isTrusted("https://evil.example@leogrox.github.io/stickersound/"));
        assertFalse(o.isTrusted("https://leogrox.github.io/stickersound/../otro/"));
        assertFalse(o.isTrusted("https://leogrox.github.io/stickersound/%2e%2e/otro/x"));
        assertFalse(o.isTrusted("https://leogrox.github.io/stickersound/ con espacios"));
    }

    @Test
    public void startAddressMustBeHttps() {
        try {
            new TrustedOrigin("http://leogrox.github.io/stickersound/");
            fail();
        } catch (IllegalArgumentException expected) {
            // correcto
        }
    }

    @Test
    public void aRootStartAddressTrustsTheWholeSite() {
        TrustedOrigin root = new TrustedOrigin("https://stickersound.example/");
        assertTrue(root.isTrusted("https://stickersound.example/anything/here"));
        assertFalse(root.isTrusted("https://other.example/"));
    }

    @Test
    public void onlySafeSchemesOpenOutsideTheApp() {
        for (String ok : new String[] {"https://wa.me/573001234567?text=hola", "http://example.com", "mailto:a@b.co", "tel:123", "whatsapp://send?text=x"}) {
            assertTrue(ok, TrustedOrigin.canOpenExternally(ok));
        }
        for (String no : new String[] {"intent://scan/#Intent;scheme=zxing;end", "javascript:alert(1)", "file:///etc/passwd", "content://x/y", "data:text/html,x", "market://details?id=x", "", null, "no es una url"}) {
            assertFalse(String.valueOf(no), TrustedOrigin.canOpenExternally(no));
        }
        assertEquals(true, TrustedOrigin.canOpenExternally("HTTPS://EXAMPLE.COM"));
    }
}
