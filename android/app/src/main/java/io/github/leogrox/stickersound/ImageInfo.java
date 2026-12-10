package io.github.leogrox.stickersound;

/**
 * Lectura mínima de cabeceras WebP y PNG, sin decodificar píxeles: basta para aplicar las mismas
 * comprobaciones de tamaño y animación que hace el validador oficial de WhatsApp.
 */
final class ImageInfo {
    final int width;
    final int height;
    /** 1 en imágenes fijas; número de cuadros en animaciones. */
    final int frames;
    final int totalMs;
    final int minFrameMs;

    private ImageInfo(int width, int height, int frames, int totalMs, int minFrameMs) {
        this.width = width;
        this.height = height;
        this.frames = frames;
        this.totalMs = totalMs;
        this.minFrameMs = minFrameMs;
    }

    boolean animated() {
        return frames > 1;
    }

    static ImageInfo webp(byte[] d) throws PackException {
        if (d.length < 20 || !tag(d, 0, "RIFF") || !tag(d, 8, "WEBP")) throw bad("no es un archivo WebP");
        long riff = u32(d, 4);
        if (riff + 8 > d.length) throw bad("el WebP está cortado");
        int end = (int) Math.min(d.length, riff + 8);
        int w = 0, h = 0, still = 0, anmf = 0, total = 0, min = Integer.MAX_VALUE;
        boolean canvas = false;
        int pos = 12;
        while (pos + 8 <= end) {
            long size = u32(d, pos + 4);
            int body = pos + 8;
            if (body + size > end) throw bad("el WebP está dañado");
            if (tag(d, pos, "VP8X")) {
                if (size < 10) throw bad("el WebP está dañado");
                w = 1 + u24(d, body + 4);
                h = 1 + u24(d, body + 7);
                canvas = true;
            } else if (tag(d, pos, "VP8 ")) {
                if (size < 10 || (d[body + 3] & 0xff) != 0x9d || (d[body + 4] & 0xff) != 0x01 || (d[body + 5] & 0xff) != 0x2a) {
                    throw bad("el WebP está dañado");
                }
                if (!canvas) {
                    w = u16(d, body + 6) & 0x3fff;
                    h = u16(d, body + 8) & 0x3fff;
                }
                still++;
            } else if (tag(d, pos, "VP8L")) {
                if (size < 5 || (d[body] & 0xff) != 0x2f) throw bad("el WebP está dañado");
                if (!canvas) {
                    long bits = u32(d, body + 1);
                    w = (int) (bits & 0x3fff) + 1;
                    h = (int) ((bits >> 14) & 0x3fff) + 1;
                }
                still++;
            } else if (tag(d, pos, "ANMF")) {
                if (size < 16) throw bad("el WebP está dañado");
                int ms = u24(d, body + 12);
                anmf++;
                total += ms;
                min = Math.min(min, ms);
            }
            pos = body + (int) size + (int) (size & 1);
        }
        if (anmf > 0) {
            if (!canvas) throw bad("el WebP animado no tiene lienzo");
            return new ImageInfo(w, h, anmf, total, min);
        }
        if (still == 0 || w <= 0 || h <= 0) throw bad("el WebP no tiene imagen");
        return new ImageInfo(w, h, 1, 0, 0);
    }

    /** Ancho y alto de un PNG leídos de su cabecera IHDR. */
    static int[] pngSize(byte[] d) throws PackException {
        final int[] sig = {0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'};
        if (d.length < 33) throw bad("no es un archivo PNG");
        for (int i = 0; i < sig.length; i++) if ((d[i] & 0xff) != sig[i]) throw bad("no es un archivo PNG");
        if (!tag(d, 12, "IHDR")) throw bad("el PNG está dañado");
        return new int[] {be32(d, 16), be32(d, 20)};
    }

    private static PackException bad(String msg) {
        return new PackException("bad_image", msg);
    }

    private static boolean tag(byte[] d, int at, String t) {
        for (int i = 0; i < 4; i++) if (d[at + i] != (byte) t.charAt(i)) return false;
        return true;
    }

    private static int u16(byte[] d, int at) {
        return (d[at] & 0xff) | (d[at + 1] & 0xff) << 8;
    }

    private static int u24(byte[] d, int at) {
        return u16(d, at) | (d[at + 2] & 0xff) << 16;
    }

    private static long u32(byte[] d, int at) {
        return (u24(d, at) | (long) (d[at + 3] & 0xff) << 24) & 0xffffffffL;
    }

    private static int be32(byte[] d, int at) {
        return (d[at] & 0xff) << 24 | (d[at + 1] & 0xff) << 16 | (d[at + 2] & 0xff) << 8 | (d[at + 3] & 0xff);
    }
}
