package io.github.leogrox.stickersound;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.content.Intent;
import android.net.Uri;
import android.view.ViewGroup;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.util.Map;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowWebView;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class MainActivityTest {
    private MainActivity activity;
    private WebView web;
    private ShadowWebView shadow;
    private WebViewClient client;

    @Before
    public void setUp() {
        ActivityController<MainActivity> c = Robolectric.buildActivity(MainActivity.class).create().start().resume();
        activity = c.get();
        web = (WebView) ((ViewGroup) activity.findViewById(android.R.id.content)).getChildAt(0);
        shadow = shadowOf(web);
        client = shadow.getWebViewClient();
    }

    private static WebResourceRequest request(String url, boolean mainFrame) {
        return new WebResourceRequest() {
            @Override public Uri getUrl() { return Uri.parse(url); }
            @Override public boolean isForMainFrame() { return mainFrame; }
            @Override public boolean isRedirect() { return false; }
            @Override public boolean hasGesture() { return true; }
            @Override public String getMethod() { return "GET"; }
            @Override public Map<String, String> getRequestHeaders() { return java.util.Collections.emptyMap(); }
        };
    }

    @Test
    public void opensTheSiteOnStart() {
        assertEquals(BuildConfig.START_URL, shadow.getLastLoadedUrl());
    }

    @Test
    public void exposesTheBridgeUnderTheNameTheWebUses() {
        assertTrue(shadow.getJavascriptInterface("StickerSoundNative") instanceof NativeBridge);
    }

    @Test
    public void webViewSettingsAreRestrictive() {
        WebSettings s = web.getSettings();
        assertTrue(s.getJavaScriptEnabled());
        assertTrue(s.getDomStorageEnabled());
        assertFalse(s.getAllowFileAccess());
        assertFalse(s.getAllowContentAccess());
        assertEquals(WebSettings.MIXED_CONTENT_NEVER_ALLOW, s.getMixedContentMode());
        assertFalse(s.supportMultipleWindows());
        assertTrue(s.getUserAgentString().contains("StickerSoundApp/" + BuildConfig.VERSION_NAME));
    }

    @Test
    public void ourPagesStayInsideTheApp() {
        assertFalse(client.shouldOverrideUrlLoading(web, request(BuildConfig.START_URL + "#studio", true)));
        assertNull(shadowOf(activity).getNextStartedActivity());
    }

    @Test
    public void otherLinksOpenOutsideTheApp() {
        assertTrue(client.shouldOverrideUrlLoading(web, request("https://wa.me/573001234567?text=hola", true)));
        Intent i = shadowOf(activity).getNextStartedActivity();
        assertNotNull(i);
        assertEquals(Intent.ACTION_VIEW, i.getAction());
        assertEquals("https://wa.me/573001234567?text=hola", i.getDataString());
        assertTrue(i.hasCategory(Intent.CATEGORY_BROWSABLE));
    }

    @Test
    public void dangerousSchemesAreSwallowedNotOpened() {
        for (String url : new String[] {"intent://x#Intent;scheme=a;end", "javascript:alert(1)", "file:///data/data/x", "content://x/y", "market://details?id=x"}) {
            assertTrue(url, client.shouldOverrideUrlLoading(web, request(url, true)));
            assertNull(url, shadowOf(activity).getNextStartedActivity());
        }
    }

    @Test
    public void lookalikeSitesAreNotTreatedAsOurs() {
        assertTrue(client.shouldOverrideUrlLoading(web, request("https://leogrox.github.io.evil.example/stickersound/", true)));
        assertNotNull(shadowOf(activity).getNextStartedActivity());
    }

    @Test
    public void bridgeOnlyTrustsThePageThatIsOpenNow() {
        assertFalse("antes de cargar nada", activity.trusted());
        client.onPageStarted(web, BuildConfig.START_URL, null);
        assertTrue(activity.trusted());
        client.onPageStarted(web, "https://evil.example/", null);
        assertFalse(activity.trusted());
        client.doUpdateVisitedHistory(web, BuildConfig.START_URL + "#entrega/SS1", false);
        assertTrue(activity.trusted());
        client.onPageStarted(web, "about:blank", null);
        assertFalse(activity.trusted());
    }

    @Test
    public void resultsAreDeliveredToThePageAsEscapedJavascript() {
        activity.callback("r1", "{\"ok\":true,\"x\":\"a\\\"b\"}");
        assertEquals("window.__ssNativeResult&&window.__ssNativeResult(\"r1\",\"{\\\"ok\\\":true,\\\"x\\\":\\\"a\\\\\\\"b\\\"}\")", shadow.getLastEvaluatedJavascript());
    }

    @Test
    public void quotingNeverLeavesTheStringLiteral() {
        String q = MainActivity.quote("\"); alert(1); (\"\n</script>  \\");
        assertTrue(q.startsWith("\"") && q.endsWith("\""));
        assertFalse(q.contains("\n"));
        assertFalse(q.contains(" "));
        assertFalse(q.contains(" "));
        assertFalse(q.contains("</script>"));
        assertTrue(q.contains("\\\""));
    }

    @Test
    public void aSharedLinkReachesTheBridgeAndThePageIsNotified() throws Exception {
        client.onPageStarted(web, BuildConfig.START_URL, null);
        Intent i = new Intent(Intent.ACTION_SEND);
        i.setType("text/plain");
        i.putExtra(Intent.EXTRA_TEXT, "https://vm.tiktok.com/ZMabc123/");
        activity.receive(i);
        NativeBridge bridge = (NativeBridge) shadow.getJavascriptInterface("StickerSoundNative");
        String kind = "loading";
        for (int n = 0; n < 200 && kind.equals("loading"); n++) {
            Thread.sleep(10);
            org.robolectric.shadows.ShadowLooper.idleMainLooper();
            kind = new org.json.JSONObject(bridge.sharedInfo()).getString("kind");
        }
        assertEquals("link", kind);
        assertEquals("window.__ssShared&&window.__ssShared()", shadow.getLastEvaluatedJavascript());
    }

    @Test
    public void otherIntentsAreIgnored() throws Exception {
        client.onPageStarted(web, BuildConfig.START_URL, null);
        activity.receive(new Intent(Intent.ACTION_VIEW, Uri.parse("https://x.example/")));
        NativeBridge bridge = (NativeBridge) shadow.getJavascriptInterface("StickerSoundNative");
        assertEquals("none", new org.json.JSONObject(bridge.sharedInfo()).getString("kind"));
    }
}
