#!/usr/bin/env python3
"""Genera los stickers de demostración del catálogo a partir de clips y sonidos gratuitos de Mixkit.

Uso: python3 tools/build_clips.py [carpeta_de_trabajo]
Lee tools/clips_plan.tsv (pack, id del video, centro horizontal del recorte, texto, emoji, id del sonido),
descarga lo que falte en la carpeta de trabajo y escribe en media/clips/, por sticker:
  <pack>-<n>.webp  sticker animado 512×512, 12 fps, 3 s, ≤ 450 KB (límite de WhatsApp: 500 KB)
  <pack>-<n>.jpg   miniatura 256×256
  <pack>-<n>.m4a   efecto de sonido (3 s, volumen normalizado)
  <pack>-<n>.mp4   video cuadrado con el sonido
Necesita ffmpeg con libwebp y libx264.
"""
import json
import pathlib
import subprocess
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
PLAN = ROOT / "tools" / "clips_plan.tsv"
OUT = ROOT / "media" / "clips"
WORK = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/stickersound-clips")
D = 3.0  # duración de cada sticker, en segundos


def run(*args):
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def duration(f):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(f)],
                         capture_output=True, text=True, check=True).stdout
    return float(out)


def fetch(url, dest):
    if not dest.exists() or dest.stat().st_size == 0:
        dest.parent.mkdir(parents=True, exist_ok=True)
        urllib.request.urlretrieve(url, dest)
    return dest


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    count = {}
    for line in PLAN.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        pack, vid, cx, text, emoji, sfx = line.split("\t")
        n = count.get(pack, 0)
        count[pack] = n + 1
        sid = f"{pack}-{n}"
        src = fetch(f"https://assets.mixkit.co/videos/{vid}/{vid}-720.mp4", WORK / "src" / f"{vid}.mp4")
        snd = fetch(f"https://assets.mixkit.co/active_storage/sfx/{sfx}/{sfx}-preview.mp3", WORK / "sfx" / f"{sfx}.mp3")
        d = duration(src)
        ss = max(0.0, min(d * 0.3, d - D))
        crop = f"crop=720:720:'min(max({float(cx)}*iw-360,0),iw-720)':0,scale=512:512:flags=lanczos"
        webp = OUT / f"{sid}.webp"
        q = 60
        while True:
            run("ffmpeg", "-y", "-ss", f"{ss}", "-t", f"{D}", "-i", str(src), "-vf", f"{crop},fps=12", "-an",
                "-c:v", "libwebp_anim", "-lossless", "0", "-q:v", str(q), "-compression_level", "6", "-loop", "0", str(webp))
            if webp.stat().st_size <= 450_000 or q <= 20:
                break
            q -= 10
        run("ffmpeg", "-y", "-ss", f"{ss + 1.2}", "-i", str(src), "-frames:v", "1", "-vf", f"{crop},scale=256:256",
            "-q:v", "4", str(OUT / f"{sid}.jpg"))
        audio = OUT / f"{sid}.m4a"
        run("ffmpeg", "-y", "-i", str(snd), "-t", f"{D}", "-af", f"afade=t=out:st={D - 0.4}:d=0.4,loudnorm=I=-16:TP=-1.5",
            "-ar", "44100", "-c:a", "aac", "-b:a", "96k", str(audio))
        run("ffmpeg", "-y", "-ss", f"{ss}", "-t", f"{D}", "-i", str(src), "-i", str(audio), "-map", "0:v", "-map", "1:a",
            "-vf", f"{crop},fps=24", "-c:v", "libx264", "-preset", "slow", "-crf", "28", "-pix_fmt", "yuv420p",
            "-c:a", "copy", "-shortest", "-movflags", "+faststart", str(OUT / f"{sid}.mp4"))
        print(json.dumps({"sticker": sid, "video": vid, "sound": sfx, "text": text, "webp_kb": webp.stat().st_size // 1024},
                         ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
