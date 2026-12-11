#!/usr/bin/env python3
"""Comprueba un pack para WhatsApp (carpeta con meta.json + archivos) contra las reglas del validador oficial
(repositorio WhatsApp/stickers, StickerPackValidator.java). Uso: verify_wa_pack.py <carpeta>
meta.json: {identifier, name, publisher, tray, animated, stickers:[{file, emojis, alt}]}. Sale con 1 si algo falla."""
import json, os, re, sys
from PIL import Image

def check(d):
    errs = []
    meta = json.load(open(os.path.join(d, "meta.json"), encoding="utf-8"))
    ident, name, pub = meta.get("identifier", ""), meta.get("name", ""), meta.get("publisher", "")
    animated = bool(meta.get("animated"))
    if not ident or len(ident) > 128 or not re.fullmatch(r"[\w\-.,'\s]+", ident) or ".." in ident: errs.append("identificador no válido: %r" % ident)
    if not name or len(name) > 128: errs.append("nombre no válido")
    if not pub or len(pub) > 128: errs.append("editor no válido")
    st = meta.get("stickers", [])
    if not 3 <= len(st) <= 30: errs.append("debe tener entre 3 y 30 stickers (tiene %d)" % len(st))
    tray = meta.get("tray", "")
    tp = os.path.join(d, tray)
    if not tray.endswith(".png") or not os.path.isfile(tp): errs.append("falta el icono PNG")
    else:
        if os.path.getsize(tp) > 50 * 1024: errs.append("el icono pesa más de 50 KB")
        im = Image.open(tp)
        if im.format != "PNG": errs.append("el icono no es PNG")
        if not (24 <= im.width <= 512 and 24 <= im.height <= 512): errs.append("el icono mide %dx%d (debe estar entre 24 y 512)" % im.size)
    seen = set()
    for i, s in enumerate(st, 1):
        f = s.get("file", ""); p = os.path.join(d, f)
        if f in seen: errs.append("archivo repetido " + f)
        seen.add(f)
        if not os.path.isfile(p): errs.append("falta " + f); continue
        e = s.get("emojis", [])
        if not 1 <= len(e) <= 3 or not all(isinstance(x, str) and x for x in e): errs.append("sticker %d: debe tener de 1 a 3 emojis" % i)
        size = os.path.getsize(p); limit = (500 if animated else 100) * 1024
        if size > limit: errs.append("sticker %d pesa %d KB (máx. %d)" % (i, size // 1024, limit // 1024))
        with open(p, "rb") as fh: head = fh.read(12)
        if head[:4] != b"RIFF" or head[8:12] != b"WEBP": errs.append("sticker %d no es WebP" % i); continue
        im = Image.open(p)
        if im.format != "WEBP": errs.append("sticker %d no es WebP" % i); continue
        if im.size != (512, 512): errs.append("sticker %d mide %dx%d (debe ser 512x512)" % ((i,) + im.size))
        n = getattr(im, "n_frames", 1)
        if animated:
            if n <= 1: errs.append("sticker %d no está animado" % i)
            else:
                total = 0
                for k in range(n):
                    im.seek(k); im.load(); dur = im.info.get("duration", 0); total += dur
                    if dur < 8: errs.append("sticker %d: cuadro %d dura %d ms (mín. 8)" % (i, k, dur)); break
                if total > 10000: errs.append("sticker %d dura %d ms (máx. 10000)" % (i, total))
        elif n > 1: errs.append("sticker %d está animado y el pack es fijo" % i)
    extra = set(os.listdir(d)) - seen - {tray, "meta.json"}
    if extra: errs.append("archivos de más: " + ", ".join(sorted(extra)))
    return errs

if __name__ == "__main__":
    problems = check(sys.argv[1])
    print("OK" if not problems else "\n".join(problems))
    sys.exit(1 if problems else 0)
