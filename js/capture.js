/* Captura de un video reproducido en el navegador (YouTube incrustado u otra pestaña).
   Solo usa APIs del navegador: reproductor oficial de YouTube (IFrame API), getDisplayMedia y MediaRecorder.
   No toca el motor: entrega un archivo de video que el Studio abre como cualquier otro clip. */

const CAP_MAX_S = 60;                 // tramo máximo por captura
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/* ---------- Utilidades puras ---------- */
function parseClock(raw) {            // "1:23", "1:02:03", "83", "83s", "1m23s" → segundos (NaN si no vale)
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s) return NaN;
  if (s.includes(":")) {
    const p = s.split(":");
    if (p.length > 3 || p.some((x) => !/^\d+(\.\d+)?$/.test(x)) || p.slice(1).some((x) => parseFloat(x) >= 60)) return NaN;
    return p.reduce((a, x) => a * 60 + parseFloat(x), 0);
  }
  const m = s.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/);
  if (!m || !(m[1] || m[2] || m[3])) return NaN;
  return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
}
function clockStr(t) {
  t = Math.max(0, Math.round(t));
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function parseYouTube(raw) {          // enlace de YouTube → { id, start } o null
  let s = String(raw || "").trim();
  if (!s || /\s/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = "https://" + s;
  let u; try { u = new URL(s); } catch (e) { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase().replace(/^(www\.|m\.|music\.)/, "");
  const seg = u.pathname.split("/").filter(Boolean);
  let id = null;
  if (host === "youtu.be") id = seg[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (seg[0] === "watch") id = u.searchParams.get("v");
    else if (["shorts", "embed", "live", "v"].includes(seg[0])) id = seg[1];
  } else return null;
  if (!id || !YT_ID.test(id)) return null;
  const t = u.searchParams.get("t") ?? u.searchParams.get("start");
  const start = t ? parseClock(t) : 0;
  return { id, start: Number.isFinite(start) ? start : 0 };
}

/* ---------- Reproductor de YouTube ---------- */
let ytLoading = null;
function loadYT() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (ytLoading) return ytLoading;
  const fail = (reject, s) => { ytLoading = null; if (s) s.remove(); reject(new Error("No se pudo cargar el reproductor de YouTube. Revisa tu conexión o desactiva el bloqueador de anuncios en esta página.")); };
  ytLoading = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady, s = document.createElement("script");
    window.onYouTubeIframeAPIReady = () => { if (prev) prev(); resolve(window.YT); };
    s.src = "https://www.youtube.com/iframe_api"; s.async = true; s.onerror = () => fail(reject, s);
    document.head.appendChild(s);
    setTimeout(() => { if (!(window.YT && window.YT.Player)) fail(reject, s); }, 15000);
  });
  return ytLoading;
}
const YT_ERRORS = {
  2: "El enlace de YouTube no es válido.",
  5: "El reproductor de YouTube tuvo un error. Inténtalo otra vez.",
  100: "Ese video no existe o es privado.",
  101: "El dueño de ese video no permite reproducirlo fuera de YouTube. Prueba con otro.",
  150: "El dueño de ese video no permite reproducirlo fuera de YouTube. Prueba con otro.",
};

/* ---------- Grabación de pantalla / pestaña ---------- */
// Para grabar la pantalla se prefiere WebM (el más probado con captura de pestaña); MP4 queda de respaldo. La exportación del motor no cambia.
const CAP_MIMES = ["video/webm;codecs=vp8,opus", "video/webm;codecs=vp9,opus", "video/webm", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4"];
const captureMime = () => (window.MediaRecorder && CAP_MIMES.find((m) => MediaRecorder.isTypeSupported(m))) || null;
// Dentro de la app de Android no se usa: un WebView no captura pantalla y el script/marco de YouTube (terceros) quedarían
// en una página con acceso al puente nativo.
const canCapture = () => !nativeApp() && !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia && captureMime());

// Pide al usuario qué compartir y graba. `cropEl` (opcional) recorta la grabación a ese elemento (Region Capture).
async function recordDisplay({ cropEl = null, maxSec = CAP_MAX_S, currentTab = false } = {}) {
  const mime = captureMime(); if (!mime) throw new Error("Este navegador no puede grabar video");
  const gdm = (c) => navigator.mediaDevices.getDisplayMedia(c);
  const want = { video: { frameRate: 30, cursor: "never" }, audio: true };
  if (currentTab) Object.assign(want, { preferCurrentTab: true, selfBrowserSurface: "include" });
  let stream;
  try { stream = await gdm(want); }
  catch (e) { if (e && (e.name === "TypeError" || e.name === "OverconstrainedError")) stream = await gdm({ video: true, audio: true }); else throw e; }
  const vt = stream.getVideoTracks()[0];
  let cropped = false;
  if (cropEl) { try { await vt.cropTo(await CropTarget.fromElement(cropEl)); cropped = true; } catch (e) { cropped = false; } }
  const hasAudio = stream.getAudioTracks().length > 0;
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5e6, audioBitsPerSecond: 128000 });
  const chunks = []; let t0 = 0, limit = 0, finished = false;
  const stop = () => { if (rec.state !== "inactive") rec.stop(); };
  const done = new Promise((resolve, reject) => {
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onerror = (e) => { finished = true; clearTimeout(limit); stream.getTracks().forEach((t) => t.stop()); reject((e && e.error) || new Error("La grabación falló")); };
    rec.onstop = () => {
      finished = true; clearTimeout(limit); stream.getTracks().forEach((t) => t.stop());
      if (!chunks.length) return reject(new Error("La captura salió vacía."));
      const type = mime.split(";")[0];
      resolve({ file: new File(chunks, "captura." + (type === "video/mp4" ? "mp4" : "webm"), { type }), seconds: (performance.now() - t0) / 1000, hasAudio, cropped });
    };
  });
  vt.addEventListener("ended", stop);
  limit = setTimeout(stop, maxSec * 1000);
  rec.start(250); t0 = performance.now();
  return { hasAudio, cropped, elapsed: () => (performance.now() - t0) / 1000, stop, done, get finished() { return finished; } };
}

// Los WebM grabados por el navegador no traen duración (Infinity): se obtiene saltando al final y volviendo.
async function finiteDuration(v) {
  if (Number.isFinite(v.duration)) return;
  const once = (ev, act) => new Promise((res) => { const to = setTimeout(res, 4000); v.addEventListener(ev, () => { clearTimeout(to); res(); }, { once: true }); act(); });
  await once("timeupdate", () => { v.currentTime = 1e9; });
  await once("seeked", () => { v.currentTime = 0; });
  if (!Number.isFinite(v.duration)) throw new Error("No se pudo leer la duración de la captura");
}

// Si el navegador no abre la captura: pregunta al propio <video> por qué, para mostrarlo en pantalla.
const MEDIA_ERR = { 1: "cancelado", 2: "red", 3: "decodificación", 4: "formato no compatible" };
function probeVideo(file) {
  return new Promise((resolve) => {
    const v = document.createElement("video"), url = URL.createObjectURL(file);
    const done = (info) => { clearTimeout(to); URL.revokeObjectURL(url); resolve(info); };
    const to = setTimeout(() => done({ timeout: true }), 5000);
    v.muted = true; v.preload = "metadata";
    v.onloadedmetadata = () => done({ w: v.videoWidth, h: v.videoHeight, dur: v.duration });
    v.onerror = () => done({ code: v.error && v.error.code, msg: v.error && v.error.message });
    v.src = url;
  });
}

/* ---------- Herramienta «Capturar» del Studio ---------- */
function captureMsgFromError(e) {
  const n = e && e.name;
  if (n === "NotAllowedError" || n === "AbortError") return "No se concedió la captura. Si cerraste el aviso, vuelve a intentarlo y elige «Esta pestaña».";
  if (n === "NotFoundError") return "No hay nada que capturar.";
  if (n === "NotReadableError") return "El navegador no pudo iniciar la captura (otra aplicación la usa o falta un permiso del sistema).";
  return (e && e.message) || "No se pudo capturar.";
}

function CaptureTool({ onClip, onLock }) {
  const st = { url: "", id: "", start: "", end: "", msg: "", kind: "", gen: 0, ready: false, busy: false, mode: "tab", dead: false, player: null, frame: null, box: null, ro: null, rec: null, timer: 0, lastFile: null };
  const q = (s) => document.querySelector(s);
  const PS = () => (window.YT && window.YT.PlayerState) || { ENDED: 0, PLAYING: 1 };

  function setMsg(text, kind = "") {
    st.msg = text; st.kind = kind;
    const m = q("#ytMsg"); if (m) { m.textContent = text; m.classList.toggle("err", kind === "err"); m.classList.toggle("ok", kind === "ok"); }
  }
  function paint() {                  // estado de botones y campos según st
    const set = (id, fn) => { const el = q(id); if (el) fn(el); };
    set("#ytGo", (b) => (b.disabled = st.busy));
    set("#ytRec", (b) => { b.disabled = st.busy ? st.mode !== "tab" : !st.ready; b.textContent = st.busy ? "■ Detener captura" : "● Capturar tramo"; b.classList.toggle("stop", st.busy); });
    set("#ytDl", (b) => (b.hidden = !st.lastFile));
    set("#ytTab", (b) => { b.textContent = st.busy && st.mode === "other" ? "■ Detener captura" : "Grabar otra pestaña o ventana…"; b.disabled = st.busy && st.mode !== "other"; });
    set(".yt-more", (d) => { if (st.busy && st.mode === "other") d.open = true; });
    ["#ytIn", "#ytStart", "#ytEnd", "#ytStartNow", "#ytEndNow"].forEach((id) => set(id, (el) => (el.disabled = st.busy)));
    const t = q("#origTime"); if (t && !st.busy && t.classList.contains("rec")) { t.classList.remove("rec"); t.textContent = ""; }
  }
  function setBusy(on) { st.busy = on; onLock(on); paint(); }
  function tick(text) { const t = q("#origTime"); if (t) { t.textContent = text; t.classList.add("rec"); } }

  function fit() {
    if (!st.frame || !st.box) return;
    const bw = st.box.clientWidth, bh = st.box.clientHeight; if (!bw || !bh) return;
    const w = Math.max(32, Math.floor(Math.min(bw, (bh * 16) / 9) / 32) * 32);   // múltiplo de 32: ancho y alto siempre pares
    st.frame.style.width = w + "px"; st.frame.style.height = Math.round((w * 9) / 16) + "px";
  }
  function destroyPlayer() {
    try { if (st.player && st.player.destroy) st.player.destroy(); } catch (e) { /* el iframe ya no existe */ }
    st.player = null; st.ready = false; if (st.frame) st.frame.remove(); st.frame = null;
  }
  async function openPlayer() {
    const gen = ++st.gen, box = st.box; if (!box) return;
    destroyPlayer();
    const frame = (st.frame = document.createElement("div")); frame.className = "yt-frame";
    const slot = document.createElement("div"); frame.appendChild(slot);
    box.replaceChildren(frame); fit(); paint();
    setMsg("Cargando el reproductor de YouTube…");
    let YT;
    try { YT = await loadYT(); } catch (e) { if (gen === st.gen) { setMsg(e.message, "err"); frame.innerHTML = `<div class="yt-fail">${esc(e.message)}</div>`; } return; }
    if (gen !== st.gen) return;
    const vars = { playsinline: 1, rel: 0, modestbranding: 1, start: Math.floor(Math.max(0, parseClock(st.start) || 0)) };
    if (/^https?:$/.test(location.protocol)) vars.origin = location.origin;
    st.player = new YT.Player(slot, {
      host: "https://www.youtube-nocookie.com", videoId: st.id, width: "100%", height: "100%", playerVars: vars,
      events: {
        onReady: () => { if (gen !== st.gen) return; st.ready = true; paint(); setMsg("Listo. Reproduce el video, elige el tramo y pulsa «Capturar tramo».", "ok"); },
        onError: (e) => { if (gen !== st.gen) return; st.ready = false; paint(); setMsg(YT_ERRORS[e.data] || `El reproductor de YouTube informó del error ${e.data}.`, "err"); },
      },
    });
  }
  function openUrl() {
    if (st.busy) return;
    const r = parseYouTube(st.url);
    if (!r) return setMsg("Eso no parece un enlace de YouTube. Ejemplo: https://youtu.be/… o https://www.youtube.com/watch?v=…", "err");
    st.id = r.id; st.end = ""; st.start = r.start ? clockStr(r.start) : "";
    const set = (id, v) => { const el = q(id); if (el) el.value = v; };
    set("#ytStart", st.start); set("#ytEnd", st.end);
    const ctl = q("#ytCtl"); if (ctl) ctl.hidden = false;
    st.box = st.box || q("#orig");
    if (!st.ro && st.box) { st.ro = new ResizeObserver(fit); st.ro.observe(st.box); }
    openPlayer();
  }
  function useNow(which) {
    if (!st.ready || !st.player) return setMsg("Espera a que cargue el reproductor.", "err");
    const t = st.player.getCurrentTime(); if (!Number.isFinite(t)) return;
    st[which] = clockStr(t); const el = q(which === "start" ? "#ytStart" : "#ytEnd"); if (el) el.value = st[which];
  }

  /* Cierra una captura: devuelve el archivo al Studio. */
  async function finish(rec, { offset, want, expectCrop = false }) {
    let out;
    try { out = await rec.done; } catch (e) { if (st.dead) return; setBusy(false); return setMsg(captureMsgFromError(e), "err"); }
    if (st.dead) return;
    setBusy(false); st.rec = null; st.lastFile = null; paint();
    setMsg(`Captura lista (${clockStr(out.seconds)}). Ajusta el recorte en la línea de tiempo.`, "ok");
    onClip(out.file, { offset, want, hasAudio: out.hasAudio, cropped: out.cropped, cropFailed: expectCrop && !out.cropped, id: st.id });
  }

  /* Graba el tramo del reproductor incrustado. */
  async function captureTab() {
    if (st.busy) { if (st.rec) st.rec.stop(); return; }
    const p = st.player;
    if (!st.ready || !p) return setMsg("Abre primero un video de YouTube y espera a que cargue.", "err");
    const a = st.start.trim() === "" ? 0 : parseClock(st.start);
    const b = st.end.trim() === "" ? a + 10 : parseClock(st.end);
    if (!Number.isFinite(a)) return setMsg("El inicio no es válido. Usa el formato m:ss (por ejemplo 1:23).", "err");
    if (!Number.isFinite(b)) return setMsg("El fin no es válido. Usa el formato m:ss (por ejemplo 1:33).", "err");
    if (b <= a) return setMsg("El fin debe ser mayor que el inicio.", "err");
    if (b - a > CAP_MAX_S) return setMsg(`Captura como máximo ${CAP_MAX_S} s cada vez.`, "err");
    const total = p.getDuration ? p.getDuration() : 0;
    if (total > 0 && a >= total - 0.5) return setMsg(`El inicio está pasado el final del video (dura ${clockStr(total)}).`, "err");
    const end = total > 0 ? Math.min(b, total) : b;

    st.mode = "tab"; setBusy(true);
    setMsg("Elige «Esta pestaña» en el aviso del navegador y marca «Compartir audio de la pestaña».");
    try { p.pauseVideo(); p.seekTo(a, true); } catch (e) { /* el reproductor ya estaba detenido */ }
    let rec;
    st.frame.scrollIntoView({ block: "center" });   // el recuadro debe verse entero mientras se graba
    try { rec = await recordDisplay({ cropEl: st.frame, maxSec: end - a + 25, currentTab: true }); }
    catch (e) { if (st.dead) return; setBusy(false); return setMsg(captureMsgFromError(e), "err"); }
    if (st.dead) { rec.stop(); return; }
    st.rec = rec; paint();
    if (st.frame) st.frame.scrollIntoView({ block: "nearest" });   // el aviso de «compartiendo» puede haber movido la página

    let playingAt = -1, endAt = -1, n = 0;
    const stopReason = await new Promise((resolve) => {
      st.timer = setInterval(() => {
        if (st.dead) return resolve("dead");
        if (rec.finished) return resolve("stopped");
        const el = rec.elapsed(); let s, ct;
        try { s = p.getPlayerState(); ct = p.getCurrentTime(); } catch (e) { return resolve("player"); }
        if (playingAt < 0) {
          if (s === PS().PLAYING && Math.abs(ct - a) < 2.5) playingAt = el;
          else if (el > 12) return resolve("noplay");
          else if (++n % 20 === 0) try { p.playVideo(); } catch (e) { /* se reintenta */ }
        } else {
          if (endAt < 0 && (ct >= end || s === PS().ENDED)) endAt = el + 0.3;
          if (endAt >= 0 && el >= endAt) return resolve("end");
          if (el - playingAt > end - a + 20) return resolve("timeout");
        }
        tick(playingAt < 0 ? "● Iniciando…" : `● Grabando ${clockStr(el)}`);
        setMsg(playingAt < 0 ? "Iniciando el video…" : `Grabando… ${clockStr(Math.min(ct, end))} de ${clockStr(end)}. Puedes detenerla con el botón.`);
      }, 100);
      try { p.playVideo(); } catch (e) { /* lo reintenta el intervalo */ }
    });
    clearInterval(st.timer);
    try { p.pauseVideo(); } catch (e) { /* ignorar */ }
    if (stopReason === "dead") { rec.stop(); return; }
    if (stopReason === "noplay" || stopReason === "player") {
      rec.stop(); try { await rec.done; } catch (e) { /* se descarta */ }
      setBusy(false); st.rec = null; paint();
      return setMsg("El video no empezó a reproducirse. Pulsa ▶ en el reproductor e inténtalo otra vez.", "err");
    }
    rec.stop();
    await finish(rec, { offset: Math.max(0, playingAt), want: end - a, expectCrop: true });
  }

  /* Graba cualquier otra pestaña o ventana (TikTok, Instagram, etc.). El usuario termina con «Dejar de compartir». */
  async function captureOther() {
    if (st.busy) { if (st.mode === "other" && st.rec) st.rec.stop(); return; }
    st.mode = "other"; setBusy(true);
    setMsg("Elige la pestaña o ventana con el video y marca «Compartir audio».");
    let rec;
    try { rec = await recordDisplay({ maxSec: CAP_MAX_S }); }
    catch (e) { if (st.dead) return; setBusy(false); return setMsg(captureMsgFromError(e), "err"); }
    if (st.dead) { rec.stop(); return; }
    st.rec = rec; paint();
    setMsg(`Grabando (máx. ${CAP_MAX_S} s). Reproduce el video y, al terminar, pulsa «Dejar de compartir» en la barra del navegador o el botón de abajo.`);
    st.timer = setInterval(() => { if (rec.finished || st.dead) return clearInterval(st.timer); tick(`● Grabando ${clockStr(rec.elapsed())}`); }, 250);
    await finish(rec, { offset: 0, want: MAX_CLIP_S });
    clearInterval(st.timer);
  }

  return {
    get supported() { return canCapture(); },
    get busy() { return st.busy; },
    get state() { return st; },       // para pruebas
    panel() {
      const head = `<h3>Capturar</h3><p class="sub">Reproduce un video aquí y StickerSound graba el tramo que elijas.</p>`;
      if (!canCapture()) return head + `<p class="info warn" role="status">${icon("info", 14)} ${nativeApp() ? "La app de Android no puede capturar pantalla." : "Este navegador o dispositivo no puede capturar pantalla (iPhone, iPad y la mayoría de móviles Android no pueden)."} Usa Chrome o Edge en un ordenador. Mientras tanto puedes subir el archivo o pegar un enlace directo en la herramienta Video.</p>`;
      const noCrop = window.CropTarget ? "" : `<p class="info warn">Este navegador no puede recortar la captura al reproductor: se grabaría toda la pestaña. Usa Chrome o Edge.</p>`;
      return head + `
        <label class="lbl" for="ytIn">Enlace de YouTube</label>
        <div class="urlrow"><input id="ytIn" data-c="url" type="url" inputmode="url" placeholder="https://youtu.be/…" autocomplete="off" value="${esc(st.url)}"><button type="button" class="btn lime" id="ytGo">Abrir</button></div>
        <div id="ytCtl" ${st.id ? "" : "hidden"}>
          <div class="two">
            <div><label class="lbl" for="ytStart">Inicio</label><input id="ytStart" data-c="start" placeholder="0:00" value="${esc(st.start)}" autocomplete="off"><button type="button" class="btn sec-d sm" id="ytStartNow">Usar el tiempo actual</button></div>
            <div><label class="lbl" for="ytEnd">Fin</label><input id="ytEnd" data-c="end" placeholder="+10 s" value="${esc(st.end)}" autocomplete="off"><button type="button" class="btn sec-d sm" id="ytEndNow">Usar el tiempo actual</button></div>
          </div>
          <button type="button" class="btn lime block rec-btn" id="ytRec" disabled>● Capturar tramo</button>
        </div>
        <p class="info ${st.kind}" id="ytMsg" role="status">${esc(st.msg || "Pega un enlace de YouTube y pulsa Abrir.")}</p>
        <button type="button" class="btn sec-d block" id="ytDl" hidden>Descargar la captura para revisarla</button>
        ${noCrop}
        <details class="yt-more"><summary>¿Otro sitio (TikTok, Instagram…)?</summary>
          <p class="info">Abre el video en otra pestaña, pulsa el botón, elige esa pestaña y marca «Compartir audio». Dale play y termina con «Dejar de compartir».</p>
          <button type="button" class="btn sec-d block" id="ytTab">Grabar otra pestaña o ventana…</button></details>
        <p class="info warn">Se graba en tiempo real y en tu navegador (solo escritorio). Usa solo videos que tengas derecho a usar: vender fragmentos de videos ajenos puede infringir derechos de autor. Si el video trae anuncios, también se graban: recórtalos en la línea de tiempo.</p>`;
    },
    afterPanel() { paint(); },
    mountOrig(box) {
      st.box = box;
      if (!canCapture()) { box.innerHTML = `<div class="drop static">${icon("record", 28)}<strong>Captura no disponible</strong><span>Este dispositivo no puede grabar la pantalla</span></div>`; return; }
      if (!st.id) { box.innerHTML = `<div class="drop static">${icon("record", 28)}<strong>Captura desde YouTube</strong><span>Pega un enlace en el panel</span><small>Chrome o Edge de escritorio</small></div>`; return; }
      if (!st.ro) { st.ro = new ResizeObserver(fit); st.ro.observe(box); }
      openPlayer();
    },
    leave() {                         // al salir de la herramienta se cierra el reproductor
      if (st.busy) return;
      st.gen++; destroyPlayer(); if (st.ro) { st.ro.disconnect(); st.ro = null; } st.box = null;
    },
    destroy() {
      st.dead = true; st.gen++; clearInterval(st.timer);
      if (st.rec) st.rec.stop();
      destroyPlayer(); if (st.ro) { st.ro.disconnect(); st.ro = null; }
    },
    async fail(file, m) {             // el Studio no pudo abrir la captura: se explica y se ofrece descargarla
      st.lastFile = file;
      const pr = await probeVideo(file);
      if (st.dead) return;
      const det = pr.timeout ? "el navegador no respondió" : pr.code ? `el navegador dice: error ${pr.code} (${MEDIA_ERR[pr.code] || "desconocido"})${pr.msg ? " · " + pr.msg : ""}` : pr.w === 0 ? "el archivo no trae imagen, solo audio" : `se lee como ${pr.w}×${pr.h}, ${pr.dur} s`;
      paint();
      setMsg(`La captura se grabó pero no se pudo abrir. Detalle técnico: ${file.type || "tipo desconocido"}, ${Math.round(file.size / 1024)} KB, ${m.hasAudio ? "con" : "sin"} audio, ${m.cropped ? "recortada al reproductor" : "sin recortar"}; ${det}.`, "err");
    },
    input(e) { const k = e.target.dataset && e.target.dataset.c; if (k) st[k] = e.target.value; },
    click(e) {
      const id = e.target.closest("button") && e.target.closest("button").id;
      if (id === "ytGo") openUrl();
      else if (id === "ytStartNow") useNow("start");
      else if (id === "ytEndNow") useNow("end");
      else if (id === "ytRec") captureTab();
      else if (id === "ytTab") captureOther();
      else if (id === "ytDl" && st.lastFile) downloadFile(st.lastFile);
    },
    keydown(e) { if (e.key === "Enter" && e.target.id === "ytIn") { e.preventDefault(); openUrl(); } },
  };
}
