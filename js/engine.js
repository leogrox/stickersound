/* MOTOR (sin cambios): sonidos, dibujo, grabación, clip→WebP/MP4 y empaquetador de WebP animado. */
/* ---------- Sonidos sintetizados (sin derechos de autor) ---------- */
const SOUNDS = {
  boing: { label: "Boing", dur: 0.7, fn: (t) => Math.sin(2 * Math.PI * (180 * t + 500 * t * t)) * Math.exp(-4 * t) },
  ding: { label: "Ding", dur: 1.2, fn: (t) => (Math.sin(2 * Math.PI * 880 * t) + 0.5 * Math.sin(2 * Math.PI * 1320 * t)) * Math.exp(-3 * t) * 0.7 },
  risa: { label: "Risita", dur: 1.4, fn: (t) => { const k = Math.floor(t / 0.18), p = t - k * 0.18; return p < 0.12 ? Math.sin(2 * Math.PI * (520 - k * 30) * p * (1 + p * 4)) * Math.exp(-14 * p) : 0; } },
  tambor: { label: "Tambor", dur: 0.9, fn: (t) => (Math.sin(2 * Math.PI * 70 * t) * 0.8 + (Math.random() * 2 - 1) * Math.exp(-30 * t) * 0.6) * Math.exp(-5 * t) },
  error: { label: "Error", dur: 0.8, fn: (t) => Math.sign(Math.sin(2 * Math.PI * (t < 0.35 ? 300 : 200) * t)) * 0.35 * (t % 0.4 < 0.32 ? 1 : 0) },
  fanfarria: { label: "Fanfarria", dur: 1.6, fn: (t) => { const n = [523, 659, 784, 1047][Math.min(3, Math.floor(t / 0.3))]; const p = t % 0.3; return (2 * Math.abs(2 * ((n * t) % 1) - 1) - 1) * 0.5 * Math.min(1, p * 40) * (t > 1.2 ? Math.exp(-6 * (t - 1.2)) : 1); } },
  aplausos: { label: "Aplausos", dur: 1.5, fn: (t) => (Math.random() * 2 - 1) * (((t * 13) % 1) < 0.25 ? 0.7 : 0.08) * Math.min(1, (1.5 - t) * 3) },
  suspenso: { label: "Suspenso", dur: 2, fn: (t) => Math.sin(2 * Math.PI * (110 + 8 * Math.sin(2 * Math.PI * 6 * t)) * t) * 0.6 * Math.min(1, t * 3) * Math.min(1, (2 - t) * 2) },
  sube: { label: "Subida", dur: 0.8, fn: (t) => Math.sin(2 * Math.PI * (300 * t + 700 * t * t)) * 0.6 * Math.min(1, (0.8 - t) * 8) },
  baja: { label: "Bajada", dur: 0.9, fn: (t) => Math.sin(2 * Math.PI * (900 * t - 400 * t * t)) * 0.6 * Math.min(1, (0.9 - t) * 8) },
};
const synthCache = new Map();
function synth(key) {
  if (!synthCache.has(key)) {
    const s = SOUNDS[key]; const out = new Float32Array(Math.floor(s.dur * SR));
    for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, s.fn(i / SR)));
    synthCache.set(key, out);
  }
  return synthCache.get(key);
}
function wavBlob(samples, sr = SR) {
  const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data");
  v.setUint32(40, samples.length * 2, true);
  samples.forEach((x, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 0x7fff, true));
  return new Blob([buf], { type: "audio/wav" });
}
let audioCtx = null;
const ctxAudio = () => (audioCtx ||= new (window.AudioContext || window.webkitAudioContext)());
function playSamples(samples, sr = SR) {
  try {
    const ac = ctxAudio(); ac.resume();
    const b = ac.createBuffer(1, samples.length, sr); b.copyToChannel(samples, 0);
    const src = ac.createBufferSource(); src.buffer = b; src.connect(ac.destination); src.start();
  } catch (e) { toast("No se pudo reproducir el audio"); }
}

/* ---------- Dibujo de stickers ---------- */
function drawSticker(g, st, t = 0) {
  g.clearRect(0, 0, 512, 512);
  const s = 1 + 0.08 * Math.sin(t * 14) * Math.exp(-2.5 * t);
  g.save(); g.translate(256, 240); g.scale(s, s); g.rotate(0.05 * Math.sin(t * 9) * Math.exp(-2 * t));
  if (st.img) {
    const k = Math.min(440 / st.img.width, 400 / st.img.height), w = st.img.width * k, h = st.img.height * k;
    g.drawImage(st.img, -w / 2, -h / 2 - (st.text ? 10 : -16), w, h);
  } else {
    g.font = "300px 'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(st.emoji, 0, 0);
  }
  g.restore();
  drawCaption(g, st.text, st.color);
}
function drawCaption(g, text, color) {
  if (!text) return;
  g.font = "900 64px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
  g.lineWidth = 16; g.strokeStyle = "#fff"; g.strokeText(text, 256, 450, 480);
  g.fillStyle = color || "#111"; g.fillText(text, 256, 450, 480);
}
function stickerCanvas(st, t = 0) {
  const c = document.createElement("canvas"); c.width = c.height = 512; drawSticker(c.getContext("2d"), st, t); return c;
}
const toBlob = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));
async function stickerWebp(st) {
  // WhatsApp exige 512×512 y < 100 KB en stickers estáticos.
  const c = stickerCanvas(st);
  for (const q of [0.9, 0.75, 0.6, 0.45]) { const b = await toBlob(c, "image/webp", q); if (b && b.size < 100 * 1024) return b; }
  return toBlob(c, "image/webp", 0.3);
}
const thumbCache = new Map();
function thumb(st) {
  const k = st.id || st;
  if (!thumbCache.has(k)) thumbCache.set(k, stickerCanvas(st).toDataURL("image/png"));
  return thumbCache.get(k);
}

/* Graba un canvas animado + audio en un video (MP4 si el navegador lo permite, si no WebM). */
function videoMime() {
  if (!window.MediaRecorder) return null;
  return ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m)) || null;
}
async function recordCanvas({ draw, samples, sr = SR, dur, name, onStart }) {
  const mime = videoMime(); if (!mime) throw new Error("Este navegador no puede grabar video");
  const c = document.createElement("canvas"); c.width = c.height = 512; const g = c.getContext("2d");
  const ac = ctxAudio(); await ac.resume();
  const stream = c.captureStream(30);
  let src = null;
  if (samples && samples.length) {
    const buf = ac.createBuffer(1, samples.length, sr); buf.copyToChannel(samples, 0);
    src = ac.createBufferSource(); src.buffer = buf; const dest = ac.createMediaStreamDestination(); src.connect(dest);
    dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
  }
  const rec = new MediaRecorder(stream, { mimeType: mime }); const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((r) => (rec.onstop = r));
  const frame = (t) => { g.fillStyle = "#fff"; g.fillRect(0, 0, 512, 512); draw(g, t); };
  frame(0);
  if (onStart) await onStart();
  rec.start(); if (src) src.start();
  const t0 = performance.now();
  await new Promise((resolve) => {
    const tick = () => { const t = (performance.now() - t0) / 1000; frame(t); t < dur ? requestAnimationFrame(tick) : resolve(); };
    requestAnimationFrame(tick);
  });
  rec.stop(); await done;
  const ext = mime.startsWith("video/mp4") ? "mp4" : "webm";
  return new File(chunks, `${name}.${ext}`, { type: mime.split(";")[0] });
}
function stickerVideo(st, samples, sr = SR, name = "sticker") {
  const tmp = document.createElement("canvas"); tmp.width = tmp.height = 512; const tg = tmp.getContext("2d");
  return recordCanvas({ samples, sr, name, dur: Math.max(1, samples.length / sr) + 0.2,
    draw: (g, t) => { drawSticker(tg, st, t); g.drawImage(tmp, 0, 0); } });
}

/* ---------- Motor: clip/video → sticker con sonido ---------- */
const MAX_CLIP_S = 10; // límite de WhatsApp para audio y animación
const ANIM_MAX_BYTES = 480 * 1024; // WhatsApp admite 500 KB; margen de seguridad
const ANIM_SRC_FPS = 15;

// Mezcla a mono un tramo de un AudioBuffer.
function sliceAudio(ab, start, dur) {
  const sr = ab.sampleRate, a = Math.max(0, Math.floor(start * sr)), n = Math.max(0, Math.min(ab.length - a, Math.floor(dur * sr)));
  const out = new Float32Array(n);
  for (let ch = 0; ch < ab.numberOfChannels; ch++) {
    const d = ab.getChannelData(ch);
    for (let i = 0; i < n; i++) out[i] += d[a + i] / ab.numberOfChannels;
  }
  return { s: out, sr };
}
async function decodeAudioFile(file) {
  try { return await ctxAudio().decodeAudioData(await file.arrayBuffer()); } catch (e) { return null; } // clip sin pista de audio
}
function loadVideo(file) {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = URL.createObjectURL(file);
    v.onloadeddata = () => resolve(v);
    v.onerror = () => reject(new Error("No se pudo abrir ese video"));
  });
}
function seek(v, t) {
  return new Promise((r) => {
    if (Math.abs(v.currentTime - t) < 0.001) return r();
    v.addEventListener("seeked", r, { once: true }); v.currentTime = t;
  });
}
// Encuadre cuadrado con zoom y desplazamiento, esquinas redondeadas opcionales y texto.
function drawClipFrame(g, v, o, opaque) {
  g.clearRect(0, 0, 512, 512);
  if (opaque) { g.fillStyle = "#fff"; g.fillRect(0, 0, 512, 512); }
  const side = Math.min(v.videoWidth, v.videoHeight) / o.zoom;
  const sx = (v.videoWidth - side) / 2 * (1 + o.panX), sy = (v.videoHeight - side) / 2 * (1 + o.panY);
  g.save();
  if (o.round) { g.beginPath(); g.roundRect(8, 8, 496, 496, 70); g.clip(); }
  g.drawImage(v, sx, sy, side, side, 0, 0, 512, 512);
  g.restore();
  drawCaption(g, o.text, o.color);
}
async function extractFrames(v, o, onProgress) {
  const c = document.createElement("canvas"); c.width = c.height = 512; const g = c.getContext("2d");
  const n = Math.max(1, Math.round(o.dur * ANIM_SRC_FPS)), frames = [];
  for (let i = 0; i < n; i++) {
    await seek(v, Math.min(v.duration - 0.01, o.start + i / ANIM_SRC_FPS));
    drawClipFrame(g, v, o, false);
    frames.push(await createImageBitmap(c));
    onProgress && onProgress(`Leyendo fotogramas ${i + 1}/${n}`);
  }
  return frames;
}

/* Empaquetador de WebP animado (RIFF: VP8X + ANIM + ANMF), a partir de WebP estáticos del navegador. */
function riffChunks(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), out = [];
  for (let p = 12; p + 8 <= u8.length;) {
    const id = String.fromCharCode(...u8.subarray(p, p + 4)), size = dv.getUint32(p + 4, true);
    out.push({ id, bytes: u8.subarray(p, p + 8 + size + (size & 1)) });
    p += 8 + size + (size & 1);
  }
  return out;
}
const u24 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
function chunk(id, payload) {
  const pad = payload.length & 1, out = new Uint8Array(8 + payload.length + pad);
  out.set([...id].map((c) => c.charCodeAt(0)), 0);
  new DataView(out.buffer).setUint32(4, payload.length, true);
  out.set(payload, 8); return out;
}
const concat = (parts) => { const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; parts.forEach((p) => { out.set(p, o); o += p.length; }); return out; };
function muxAnimatedWebp(frameBuffers, durMs, w = 512, h = 512) {
  let alpha = false;
  const anmf = frameBuffers.map((buf) => {
    const img = riffChunks(new Uint8Array(buf)).filter((c) => ["ALPH", "VP8 ", "VP8L"].includes(c.id));
    if (img.some((c) => c.id === "ALPH" || c.id === "VP8L")) alpha = true;
    const head = new Uint8Array([...u24(0), ...u24(0), ...u24(w - 1), ...u24(h - 1), ...u24(durMs), 0b10]); // sin mezcla
    return chunk("ANMF", concat([head, ...img.map((c) => c.bytes)]));
  });
  const vp8x = chunk("VP8X", new Uint8Array([(alpha ? 0x10 : 0) | 0x02, 0, 0, 0, ...u24(w - 1), ...u24(h - 1)]));
  const anim = chunk("ANIM", new Uint8Array([0, 0, 0, 0, 0, 0])); // fondo transparente, bucle infinito
  const body = concat([new Uint8Array([87, 69, 66, 80]), vp8x, anim, ...anmf]); // "WEBP"
  const riff = new Uint8Array(8 + body.length);
  riff.set([82, 73, 70, 70], 0); new DataView(riff.buffer).setUint32(4, body.length, true); riff.set(body, 8);
  return new Blob([riff], { type: "image/webp" });
}
async function encodeAnimated(frames, fps, quality) {
  const c = document.createElement("canvas"); c.width = c.height = 512; const g = c.getContext("2d");
  const step = ANIM_SRC_FPS / fps, bufs = [];
  for (let i = 0; i < frames.length; i += step) {
    g.clearRect(0, 0, 512, 512); g.drawImage(frames[Math.floor(i)], 0, 0);
    const b = await toBlob(c, "image/webp", quality);
    if (!b || b.type !== "image/webp") throw new Error("Este navegador no crea WebP (usa Chrome o Android)");
    bufs.push(await b.arrayBuffer());
  }
  return muxAnimatedWebp(bufs, Math.round(1000 / fps));
}
// Busca la mejor calidad que quepa en el límite de 500 KB de WhatsApp.
async function clipToAnimatedWebp(v, o, onProgress) {
  const frames = await extractFrames(v, o, onProgress);
  const tries = [[15, 0.8], [15, 0.6], [12, 0.5], [10, 0.45], [10, 0.3], [8, 0.25], [6, 0.2]];
  let best = null;
  try {
    for (const [fps, q] of tries) {
      onProgress && onProgress(`Comprimiendo (${fps} fps, calidad ${Math.round(q * 100)}%)…`);
      best = await encodeAnimated(frames, fps, q);
      if (best.size <= ANIM_MAX_BYTES) return best;
    }
  } finally { frames.forEach((f) => f.close()); }
  throw new Error(`Pesa ${Math.round(best.size / 1024)} KB, más de 500 KB: acorta el clip`);
}
async function clipToVideo(v, o, audio, name) {
  const a = audio ? sliceAudio(audio, o.start, o.dur) : null;
  await seek(v, o.start);
  try {
    return await recordCanvas({
      name, dur: o.dur, samples: a && a.s, sr: a ? a.sr : SR,
      draw: (g) => drawClipFrame(g, v, o, true),
      onStart: () => { v.muted = true; return v.play(); },
    });
  } finally { v.pause(); }
}
