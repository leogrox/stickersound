package io.github.leogrox.stickersound;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;

/** Archivos de prueba reales (generados con el motor de la web y con Pillow) y utilidades para alterarlos. */
final class Fixtures {
    private Fixtures() {}

    static byte[] read(String name) {
        try (InputStream in = Fixtures.class.getResourceAsStream("/fixtures/" + name)) {
            if (in == null) throw new IllegalStateException("Falta el archivo de prueba " + name);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            return out.toByteArray();
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Añade un chunk "JUNK" al final de un WebP (sigue siendo un WebP válido, pero pesa más). */
    static byte[] padWebp(byte[] webp, int extra) {
        byte[] out = Arrays.copyOf(webp, webp.length + 8 + extra);
        out[webp.length] = 'J';
        out[webp.length + 1] = 'U';
        out[webp.length + 2] = 'N';
        out[webp.length + 3] = 'K';
        le32(out, webp.length + 4, extra);
        le32(out, 4, out.length - 8);
        return out;
    }

    /** Añade bytes al final de un PNG (los lectores lo ignoran; sirve para pasarse del peso máximo). */
    static byte[] padPng(byte[] png, int extra) {
        return Arrays.copyOf(png, png.length + extra);
    }

    private static void le32(byte[] b, int at, int v) {
        b[at] = (byte) v;
        b[at + 1] = (byte) (v >> 8);
        b[at + 2] = (byte) (v >> 16);
        b[at + 3] = (byte) (v >> 24);
    }

    static String b64(byte[] data) {
        return android.util.Base64.encodeToString(data, android.util.Base64.NO_WRAP);
    }
}
