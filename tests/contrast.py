#!/usr/bin/env python3
"""Comprueba el contraste de color (WCAG 2.1 AA) de los pares texto/fondo que usa la interfaz.

Lee los tokens de `:root` en css/styles.css, así que si alguien cambia un color y rompe el contraste, falla.
Uso:  python3 tests/contrast.py
Texto normal: 4.5:1 · texto grande (≥24 px, o ≥19 px en negrita): 3:1 · componentes gráficos y bordes de campos: 3:1.
"""
import pathlib
import re
import sys

CSS = pathlib.Path(__file__).resolve().parent.parent / "css" / "styles.css"


def load_tokens(text):
    root = re.search(r":root\s*\{(.*?)\n\}", text, re.S).group(1)
    raw = dict(re.findall(r"--([\w-]+)\s*:\s*([^;]+);", root))

    def resolve(v):
        v = v.strip()
        m = re.fullmatch(r"var\(--([\w-]+)\)", v)
        return resolve(raw[m.group(1)]) if m else v

    return {k: resolve(v) for k, v in raw.items()}


def rgb(c):
    c = c.strip().lower()
    if re.fullmatch(r"#[0-9a-f]{6}", c):
        return tuple(int(c[i:i + 2], 16) for i in (1, 3, 5))
    if re.fullmatch(r"#[0-9a-f]{3}", c):
        return tuple(int(ch * 2, 16) for ch in c[1:])
    raise ValueError(f"color no admitido: {c!r}")


def blend(fg, bg, a):
    return tuple(round(f * a + b * (1 - a)) for f, b, a in zip(fg, bg, (a, a, a)))


def lum(c):
    def ch(v):
        v /= 255
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = (ch(v) for v in c)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def ratio(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def main():
    tok = load_tokens(CSS.read_text(encoding="utf-8"))
    T = lambda name: rgb(tok[name])  # noqa: E731
    white = (255, 255, 255)
    # Fondo del campo de búsqueda de la cabecera: blanco al 8 % sobre el morado oscuro
    search_bg = blend(white, T("dk"), 0.08)
    # (descripción, primer plano, fondo, mínimo)
    pairs = [
        # Tema espacial oscuro
        ("texto sobre fondo", T("text"), T("bg"), 4.5),
        ("texto sobre capa", T("text"), T("layer"), 4.5),
        ("texto secundario sobre fondo", T("text-2"), T("bg"), 4.5),
        ("texto secundario sobre capa", T("text-2"), T("layer"), 4.5),
        ("texto terciario sobre fondo", T("text-3"), T("bg"), 4.5),
        ("texto terciario sobre capa", T("text-3"), T("layer"), 4.5),
        ("marcador de campo (placeholder) sobre capa", T("text-3"), T("layer"), 4.5),
        ("enlace sobre fondo", T("link"), T("bg"), 4.5),
        ("enlace sobre capa", T("link"), T("layer"), 4.5),
        ("enlace sobre capa al pasar el cursor", T("link"), T("layer-hover"), 4.5),
        ("botón primario (blanco sobre acento)", white, T("accent"), 4.5),
        ("botón primario al pasar el cursor", white, T("accent-hover"), 4.5),
        ("botón primario pulsado", white, T("accent-active"), 4.5),
        ("error sobre fondo", T("err"), T("bg"), 4.5),
        ("error sobre aviso de error", T("err"), T("err-bg"), 4.5),
        ("correcto sobre fondo", T("ok"), T("bg"), 4.5),
        ("aviso de advertencia (texto)", T("text"), T("warn-bg"), 4.5),
        ("icono de advertencia", T("warn"), T("warn-bg"), 3.0),
        ("aviso informativo (texto)", T("text"), T("info-bg"), 4.5),
        ("etiqueta «correcto»", T("ok"), T("ok-bg"), 4.5),
        ("etiqueta «fallo»", T("err"), T("err-bg"), 4.5),
        ("etiqueta gris", T("text"), T("layer-hover"), 4.5),
        ("enlace sobre cabecera de tabla", T("link"), T("layer-hover"), 4.5),
        ("acento claro (números de pasos) sobre fondo", T("p40"), T("bg"), 3.0),
        ("borde del botón secundario sobre fondo", T("p50"), T("bg"), 3.0),
        ("botón desactivado", T("g50"), T("g80"), 3.0),
        ("borde de campo sobre capa", T("line-strong"), T("layer"), 3.0),
        ("borde de campo sobre fondo", T("line-strong"), T("bg"), 3.0),
        ("anillo de enfoque sobre fondo", T("focus"), T("bg"), 3.0),
        ("acento (línea de pestaña) sobre fondo", T("accent"), T("bg"), 3.0),
        # Superficies moradas oscuras (cabecera, portada y pie)
        ("texto en superficie oscura", T("dk-text"), T("dk"), 4.5),
        ("texto secundario en superficie oscura", T("dk-text-2"), T("dk"), 4.5),
        ("nota del pie", rgb("#a8a8a8"), T("dk"), 4.5),
        ("etiqueta de la portada (morado 30)", T("p30"), T("dk"), 4.5),
        ("palabra destacada y números (morado 40)", T("p40"), T("dk"), 4.5),
        ("blanco sobre acento (contador del carrito)", white, T("accent"), 4.5),
        ("texto del buscador sobre la cabecera", white, search_bg, 4.5),
        ("marcador del buscador sobre la cabecera", rgb("#a8a8a8"), search_bg, 4.5),
        ("anillo de enfoque sobre superficie oscura", white, T("dk"), 3.0),
        ("acento claro (indicador) sobre superficie oscura", T("p40"), T("dk"), 3.0),
        # Editor (gris neutro)
        ("texto del editor sobre panel", T("dk-text"), T("s1"), 4.5),
        ("texto del editor sobre barra", T("dk-text"), T("s0"), 4.5),
        ("texto atenuado sobre panel", T("g40"), T("s1"), 4.5),
        ("texto atenuado sobre barra", T("g40"), T("s0"), 4.5),
        ("texto atenuado sobre campo", T("g40"), T("s2"), 4.5),
        ("marcador de campo del editor", T("g40"), T("s2"), 4.5),
        ("blanco sobre herramienta activa", white, T("accent"), 4.5),
        ("borde de campo del editor", T("g50"), T("s2"), 3.0),
        ("error del editor", rgb("#ff8389"), T("s1"), 4.5),
        ("correcto del editor", rgb("#42be65"), T("s1"), 4.5),
        ("advertencia del editor", rgb("#f1c21b"), T("s1"), 4.5),
        ("forma de onda (morado 40) sobre su fondo", T("p40"), rgb("#111111"), 3.0),
        ("asa de recorte (morado 50) sobre el panel", T("p50"), T("s1"), 3.0),
        # Aviso emergente
        ("aviso emergente", white, T("g90"), 4.5),
    ]
    fails = 0
    for name, fg, bg, need in pairs:
        r = ratio(fg, bg)
        good = r >= need
        fails += not good
        print(f"  {'✓' if good else '✗ FALLA'} {name}: {r:.2f}:1 (mínimo {need}:1)")
    print(f"\n{len(pairs) - fails}/{len(pairs)} pares cumplen")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
