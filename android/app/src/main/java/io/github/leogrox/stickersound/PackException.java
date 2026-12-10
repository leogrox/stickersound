package io.github.leogrox.stickersound;

/** Error con un código estable (para la web) y un mensaje en español (para la persona). */
final class PackException extends Exception {
    final String code;

    PackException(String code, String message) {
        super(message);
        this.code = code;
    }
}
