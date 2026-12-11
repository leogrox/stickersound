package io.github.leogrox.stickersound;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;

import org.json.JSONObject;

/**
 * Cáscara de la app: muestra la web de StickerSound en un WebView y le presta a esa web (y solo a ella)
 * las dos cosas que un navegador no puede hacer: añadir packs a WhatsApp con la API oficial de apps de
 * stickers y compartir/guardar archivos.
 */
public class MainActivity extends Activity implements NativeBridge.Host {
    static final int REQ_FILE = 201;

    private WebView web;
    private TrustedOrigin origin;
    private NativeBridge bridge;
    private volatile String pageUrl = "";
    private ValueCallback<Uri[]> fileCallback;
    private SharedInbox inbox;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        origin = new TrustedOrigin(BuildConfig.START_URL);
        web = new WebView(this);
        setContentView(web);
        configure(web);
        inbox = new SharedInbox(new File(getCacheDir(), "inbox"), getPackageName());
        bridge = new NativeBridge(this, new PackStore(getFilesDir()), Downloads::save, inbox);
        web.addJavascriptInterface(bridge, "StickerSoundNative");
        if (state == null || web.restoreState(state) == null) web.loadUrl(BuildConfig.START_URL);
        // Al recrear la pantalla (girar, volver del historial) el Intent ya se había recibido.
        boolean fromHistory = (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (state == null && !fromHistory) receive(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        receive(intent);
    }

    /**
     * Algo compartido desde otra app (un video guardado de TikTok, de la galería…, o un enlace). El video se
     * copia en otro hilo; al terminar se avisa a la página, que lo abre en el editor.
     */
    void receive(Intent intent) {
        if (!SharedInbox.isShare(intent)) return;
        int ticket = inbox.begin();
        notifyShared();
        Intent copy = new Intent(intent);
        new Thread(() -> {
            if (inbox.accept(ticket, getContentResolver(), copy)) runOnUiThread(this::notifyShared);
        }, "shared-inbox").start();
    }

    private void notifyShared() {
        if (trusted()) web.evaluateJavascript("window.__ssShared&&window.__ssShared()", null);
    }

    private void configure(WebView v) {
        WebSettings s = v.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        s.setUserAgentString(s.getUserAgentString() + " StickerSoundApp/" + BuildConfig.VERSION_NAME);

        v.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (origin.isTrusted(url)) return false;
                openOutside(url);
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                pageUrl = url;
            }

            @Override
            public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
                pageUrl = url;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showOffline(view);
            }
        });

        v.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), REQ_FILE);
                } catch (ActivityNotFoundException e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });
    }

    private void showOffline(WebView v) {
        pageUrl = "";
        String html = "<meta name=viewport content='width=device-width,initial-scale=1'>"
                + "<body style='font-family:sans-serif;text-align:center;padding:12vh 24px;color:#111'>"
                + "<h2>" + getString(R.string.offline_title) + "</h2>"
                + "<p>StickerSound necesita internet para cargar. Revisa tu conexión.</p>"
                + "<p><a href='" + BuildConfig.START_URL + "' style='display:inline-block;padding:12px 22px;border-radius:12px;"
                + "background:#16a34a;color:#fff;text-decoration:none;font-weight:700'>Reintentar</a></p>";
        v.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    private void openOutside(String url) {
        if (!TrustedOrigin.canOpenExternally(url)) return;
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addCategory(Intent.CATEGORY_BROWSABLE);
            startActivity(i);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "No hay ninguna app para abrir este enlace", Toast.LENGTH_SHORT).show();
        }
    }

    /* ---------- NativeBridge.Host ---------- */

    @Override
    public Context context() {
        return this;
    }

    @Override
    public boolean trusted() {
        return origin.isTrusted(pageUrl);
    }

    @Override
    public void startForResult(Intent intent, int requestCode, Runnable onNotFound) {
        runOnUiThread(() -> {
            try {
                startActivityForResult(intent, requestCode);
            } catch (ActivityNotFoundException e) {
                onNotFound.run();
            }
        });
    }

    @Override
    public void start(Intent intent, Runnable onNotFound) {
        runOnUiThread(() -> {
            try {
                startActivity(intent);
            } catch (ActivityNotFoundException e) {
                onNotFound.run();
            }
        });
    }

    @Override
    public void callback(String requestId, String json) {
        String script = "window.__ssNativeResult&&window.__ssNativeResult(" + quote(requestId) + "," + quote(json) + ")";
        runOnUiThread(() -> web.evaluateJavascript(script, null));
    }

    /** Texto como literal de JavaScript (sin dejar pasar comillas ni separadores de línea). */
    static String quote(String s) {
        return JSONObject.quote(s).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }

    /* ---------- Ciclo de vida ---------- */

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE) {
            if (fileCallback != null) {
                fileCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
                fileCallback = null;
            }
        } else if (requestCode == NativeBridge.REQ_ADD_PACK) {
            bridge.onAddPackResult(resultCode, data);
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        web.removeJavascriptInterface("StickerSoundNative");
        web.destroy();
        super.onDestroy();
    }
}
