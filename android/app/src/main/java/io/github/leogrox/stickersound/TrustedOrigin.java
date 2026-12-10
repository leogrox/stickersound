package io.github.leogrox.stickersound;

import java.net.URI;
import java.util.Locale;

/**
 * Decide qué páginas son "nuestras": mismo esquema (https), mismo servidor y puerto, y la misma carpeta
 * que la dirección de inicio. Solo esas páginas pueden usar el puente nativo y navegar dentro de la app;
 * cualquier otro enlace se abre fuera (navegador, WhatsApp…).
 */
final class TrustedOrigin {
    private final String host;
    private final int port;
    private final String pathPrefix;

    TrustedOrigin(String startUrl) {
        URI u = URI.create(startUrl);
        if (!"https".equals(u.getScheme()) || u.getHost() == null) throw new IllegalArgumentException("La dirección de inicio debe ser https");
        host = u.getHost().toLowerCase(Locale.ROOT);
        port = u.getPort() < 0 ? 443 : u.getPort();
        String p = u.normalize().getPath();
        pathPrefix = p == null || p.isEmpty() ? "/" : (p.endsWith("/") ? p : p + "/");
    }

    /** ¿Esta dirección es una página de la web de StickerSound? */
    boolean isTrusted(String url) {
        if (url == null) return false;
        try {
            URI u = URI.create(url).normalize();
            if (!"https".equalsIgnoreCase(u.getScheme()) || u.getHost() == null || u.getRawUserInfo() != null) return false;
            if (!host.equals(u.getHost().toLowerCase(Locale.ROOT))) return false;
            if ((u.getPort() < 0 ? 443 : u.getPort()) != port) return false;
            String path = u.getPath() == null || u.getPath().isEmpty() ? "/" : u.getPath();
            // Un "%2e%2e" decodifica a ".." y el navegador lo trataría como subir de carpeta.
            for (String segment : path.split("/")) if (segment.equals("..") || segment.equals(".")) return false;
            return (path + (path.endsWith("/") ? "" : "/")).startsWith(pathPrefix);
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    /** Esquemas que se pueden abrir fuera de la app cuando el enlace no es nuestro. */
    static boolean canOpenExternally(String url) {
        if (url == null) return false;
        try {
            String s = URI.create(url).getScheme();
            if (s == null) return false;
            s = s.toLowerCase(Locale.ROOT);
            return s.equals("https") || s.equals("http") || s.equals("mailto") || s.equals("tel") || s.equals("whatsapp");
        } catch (IllegalArgumentException e) {
            return false;
        }
    }
}
