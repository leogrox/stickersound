package io.github.leogrox.stickersound;

/**
 * Límites que WhatsApp exige a los packs de terceros. Valores tomados del validador oficial
 * (repositorio WhatsApp/stickers, StickerPackValidator.java).
 */
final class PackRules {
    private PackRules() {}

    static final int STICKERS_MIN = 3;
    static final int STICKERS_MAX = 30;
    static final int EMOJIS_MIN = 1;
    static final int EMOJIS_MAX = 3;
    /** Nombre, editor e identificador del pack: máximo de caracteres. */
    static final int TEXT_MAX = 128;
    static final int STATIC_MAX_BYTES = 100 * 1024;
    static final int ANIMATED_MAX_BYTES = 500 * 1024;
    static final int TRAY_MAX_BYTES = 50 * 1024;
    static final int STICKER_PX = 512;
    static final int TRAY_MIN_PX = 24;
    static final int TRAY_MAX_PX = 512;
    /** Duración mínima de cada cuadro y total máxima de una animación, en milisegundos. */
    static final int FRAME_MIN_MS = 8;
    static final int ANIMATION_MAX_MS = 10_000;
    static final int ALT_STATIC_MAX = 125;
    static final int ALT_ANIMATED_MAX = 255;
}
