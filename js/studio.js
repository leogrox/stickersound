/* Sticker Studio: interfaz del editor. Llama al motor de engine.js tal cual; aquí solo hay estado, paneles y línea de tiempo. */

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const round05 = (x) => Math.round(x * 20) / 20;

/* ---------- Utilidades de visualización (no tocan el motor) ---------- */
function peaksOf(chans, bins = 480) {
  const out = new Float32Array(bins);
  chans.forEach((d) => {
    const step = Math.max(1, Math.floor(d.length / bins)), hop = Math.max(1, (step / 48) | 0);
    for (let b = 0; b < bins; b++) {
      let m = 0; const e = Math.min(d.length, (b + 1) * step);
      for (let i = b * step; i < e; i += hop) { const x = Math.abs(d[i]); if (x > m) m = x; }
      if (m > out[b]) out[b] = m;
    }
  });
  const mx = Math.max(...out) || 1;
  return out.map((x) => x / mx);
}
const bufPeaks = (ab) => peaksOf(Array.from({ length: ab.numberOfChannels }, (_, i) => ab.getChannelData(i)));

function drawWave(c, peaks, { color = "#be95ff", from = 0, to = 1, empty = "" } = {}) {
  const dpr = Math.min(2, window.devicePixelRatio || 1), w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return;
  c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
  const g = c.getContext("2d"); g.scale(dpr, dpr); g.clearRect(0, 0, w, h);
  if (!peaks) {
    g.fillStyle = "#8d8d8d"; g.font = "13px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    if (empty) g.fillText(empty, w / 2, h / 2); return;
  }
  g.fillStyle = color;
  const bar = 3, gap = 1.5, n = Math.floor(w / (bar + gap)), i0 = from * peaks.length, span = (to - from) * peaks.length;
  for (let i = 0; i < n; i++) {
    const p = peaks[Math.min(peaks.length - 1, Math.floor(i0 + (i / n) * span))], bh = Math.max(2, p * (h - 6));
    g.fillRect(i * (bar + gap), (h - bh) / 2, bar, bh);
  }
}
async function makeStrip(v, n = 14) {
  const cell = 80, c = document.createElement("canvas"); c.width = n * cell; c.height = cell;
  const g = c.getContext("2d"), side = Math.min(v.videoWidth, v.videoHeight), sx = (v.videoWidth - side) / 2, sy = (v.videoHeight - side) / 2;
  for (let i = 0; i < n; i++) {
    await seek(v, Math.min(v.duration - 0.05, ((i + 0.5) * v.duration) / n));
    g.drawImage(v, sx, sy, side, side, i * cell, 0, cell, cell);
  }
  return c;
}

/* ---------- Video desde un enlace directo (sin servidor: el navegador solo puede leerlo si su servidor lo permite) ---------- */
const MAX_URL_BYTES = 80 * 1024 * 1024;
const VIDEO_PAGE_HOSTS = /(^|\.)(youtube\.com|youtu\.be|tiktok\.com|instagram\.com|facebook\.com|fb\.watch|twitter\.com|x\.com|vimeo\.com)$/i;
async function fetchVideoFile(raw, onProgress) {
  let u; try { u = new URL(raw.trim()); } catch (e) { throw new Error("Eso no parece un enlace válido."); }
  if (!/^https?:$/.test(u.protocol)) throw new Error("Usa un enlace que empiece por https://");
  if (VIDEO_PAGE_HOSTS.test(u.hostname)) throw new Error("Ese enlace es una página, no un archivo de video. Para YouTube usa la herramienta Capturar; en otros sitios descarga el video y súbelo con “Elegir clip o video”.");
  if (location.protocol === "https:" && u.protocol === "http:") throw new Error("Esta página es segura (https) y ese enlace no: usa un enlace https://");
  let res;
  try { res = await fetch(u, { mode: "cors", credentials: "omit" }); }
  catch (e) { throw new Error("No se pudo leer ese enlace: lo más probable es que su servidor no permita que otras páginas lo usen (CORS). Descarga el video y súbelo."); }
  if (!res.ok) throw new Error(`El servidor respondió con error ${res.status}.`);
  if ((+res.headers.get("content-length") || 0) > MAX_URL_BYTES) throw new Error("El video pesa más de 80 MB. Usa un clip más corto.");
  const parts = []; let got = 0;
  if (res.body) {
    const rd = res.body.getReader();
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      got += value.length; if (got > MAX_URL_BYTES) { rd.cancel(); throw new Error("El video pesa más de 80 MB. Usa un clip más corto."); }
      parts.push(value); onProgress(`Descargando ${(got / 1048576).toFixed(1)} MB…`);
    }
  } else parts.push(new Uint8Array(await res.arrayBuffer()));
  const type = (res.headers.get("content-type") || "").split(";")[0].trim();
  if (!type.startsWith("video/") && !/\.(mp4|webm|mov|m4v|ogv)$/i.test(u.pathname)) throw new Error("Ese enlace no es un archivo de video.");
  const name = decodeURIComponent(u.pathname.split("/").pop() || "") || "clip.mp4";
  return new File(parts, name, { type: type.startsWith("video/") ? type : "video/mp4" });
}

/* ---------- Línea de tiempo: miniaturas + onda + ventana recortable (ratón y táctil) ---------- */
function Timeline(box, onChange) {
  box.innerHTML = `
    <div class="tl-row strip"><canvas></canvas></div>
    <div class="tl-row wave"><canvas></canvas></div>
    <div class="tl-dim l"></div><div class="tl-dim r"></div>
    <div class="tl-win"><span class="tl-h l" data-h="l" tabindex="0" role="slider" aria-label="Inicio del recorte"></span><span class="tl-h r" data-h="r" tabindex="0" role="slider" aria-label="Fin del recorte"></span></div>
    <div class="tl-head" hidden></div>`;
  const [cs, cw] = box.querySelectorAll("canvas"), win = $(".tl-win", box), dl = $(".tl-dim.l", box), dr = $(".tl-dim.r", box), head = $(".tl-head", box);
  let M = { empty: true, duration: 1, start: 0, dur: 1, maxDur: MAX_CLIP_S, minDur: 0.5, strip: null, peaks: null, trimmable: false, emptyMsg: "" };
  let drag = null;

  function layout() {
    const d = M.duration || 1, a = (M.start / d) * 100, b = ((M.start + M.dur) / d) * 100;
    win.style.left = a + "%"; win.style.width = b - a + "%"; dl.style.width = a + "%"; dr.style.width = 100 - b + "%";
    box.classList.toggle("fixed", !M.trimmable); box.classList.toggle("is-empty", M.empty); box.classList.toggle("no-strip", !M.strip && !M.empty);
    const hl = $('[data-h="l"]', box), hr = $('[data-h="r"]', box);
    hl.setAttribute("aria-valuenow", M.start.toFixed(2)); hr.setAttribute("aria-valuenow", (M.start + M.dur).toFixed(2));
    [hl, hr].forEach((h) => { h.setAttribute("aria-valuemin", "0"); h.setAttribute("aria-valuemax", M.duration.toFixed(2)); });
  }
  function draw() {
    if (M.empty) { drawWave(cw, null, { empty: M.emptyMsg }); cs.getContext("2d").clearRect(0, 0, cs.width, cs.height); return; }
    const dpr = Math.min(2, window.devicePixelRatio || 1), w = cs.clientWidth, h = cs.clientHeight;
    cs.width = Math.round(w * dpr); cs.height = Math.round(h * dpr);
    if (M.strip && cs.width) cs.getContext("2d").drawImage(M.strip, 0, 0, cs.width, cs.height);
    drawWave(cw, M.peaks, { empty: "Sin audio: el sticker saldrá mudo" });
  }
  const t2x = (t) => (t / M.duration) * box.clientWidth;
  function emit(start, dur) {
    dur = round05(clamp(dur, M.minDur, Math.min(M.maxDur, M.duration)));
    start = round05(clamp(start, 0, Math.max(0, M.duration - dur)));
    if (start !== M.start || dur !== M.dur) { M.start = start; M.dur = dur; layout(); onChange(start, dur); }
  }
  box.addEventListener("pointerdown", (e) => {
    if (M.empty || !M.trimmable) return;
    const h = e.target.closest("[data-h]"), r = box.getBoundingClientRect();
    let mode = h ? h.dataset.h : "m", start = M.start;
    if (!h && !e.target.closest(".tl-win")) { start = clamp(((e.clientX - r.left) / r.width) * M.duration - M.dur / 2, 0, M.duration - M.dur); emit(start, M.dur); start = M.start; }
    drag = { mode, x0: e.clientX, start, end: start + M.dur, dur: M.dur, w: r.width };
    box.setPointerCapture(e.pointerId); e.preventDefault();
  });
  box.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dt = ((e.clientX - drag.x0) / drag.w) * M.duration, { start, end, dur } = drag;
    if (drag.mode === "m") emit(start + dt, dur);
    else if (drag.mode === "l") { const s = clamp(start + dt, Math.max(0, end - M.maxDur), end - M.minDur); emit(s, end - s); }
    else { const f = clamp(end + dt, start + M.minDur, Math.min(M.duration, start + M.maxDur)); emit(start, f - start); }
  });
  const stop = () => (drag = null);
  box.addEventListener("pointerup", stop); box.addEventListener("pointercancel", stop);
  box.addEventListener("keydown", (e) => {
    const h = e.target.closest("[data-h]"); if (!h || !M.trimmable || !/Arrow(Left|Right)/.test(e.key)) return;
    const k = (e.key === "ArrowLeft" ? -0.1 : 0.1) * (e.shiftKey ? 5 : 1);
    if (h.dataset.h === "l") emit(M.start + k, M.dur - k); else emit(M.start, M.dur + k);
    e.preventDefault();
  });
  new ResizeObserver(() => draw()).observe(box);
  return {
    set(m) { M = { ...M, ...m }; layout(); draw(); },
    head(t) { head.hidden = t == null; if (t != null) head.style.left = (t / M.duration) * 100 + "%"; },
  };
}

/* ---------- Vista del Studio ---------- */
const TOOLS = [
  { id: "video", label: "Video", icon: "video" },
  { id: "biblioteca", label: "Biblioteca", icon: "film" },
  { id: "captura", label: "Capturar", icon: "record" },
  { id: "imagen", label: "Imagen", icon: "image" },
  { id: "recortar", label: "Recortar", icon: "crop" },
  { id: "fondo", label: "Quitar fondo", icon: "wand", soon: true },
  { id: "texto", label: "Texto", icon: "text" },
  { id: "audio", label: "Audio", icon: "audio" },
];
const canEncodeWebp = (() => { try { return document.createElement("canvas").toDataURL("image/webp").startsWith("data:image/webp"); } catch (e) { return false; } })();
let studioCleanup = null;
let studioTakeShared = null; // abre en el editor el video que otra app compartió con la app de Android

function viewStudio() {
  if (studioCleanup) studioCleanup();
  app.innerHTML = `
  <div class="studio-wrap">
    <div class="studio" id="studio">
      <div class="st-top">
        <div class="st-ttl">${logoMark(30)}<h1>Editor de Sticker</h1></div>
        <span class="st-priv">${icon("lock", 14)} Se procesa en tu navegador</span>
        <button class="btn gen" type="button">${icon("sparkle", 18)}Generar sticker</button>
      </div>
      <nav class="st-tools" id="tools" aria-label="Herramientas">${TOOLS.map((t) => `
        <button type="button" class="tool" data-tool="${t.id}" ${t.soon ? 'aria-disabled="true"' : ""}>${icon(t.icon, 22)}<span>${t.label}</span>${t.soon ? "<em>Pronto</em>" : ""}</button>`).join("")}</nav>
      <div class="st-panes">
        <section class="st-pane" id="paneOrig"><header><span id="origTitle">Video original</span><span id="origTime"></span></header>
          <div class="st-media" id="orig"></div></section>
        <section class="st-pane"><header><span>Vista del sticker (previsualización)</span></header>
          <div class="st-media checker"><canvas id="pv" width="512" height="512" aria-label="Vista previa del sticker"></canvas><p class="hint" id="pvHint">La vista previa aparece aquí</p></div></section>
      </div>
      <aside class="st-opts"><div id="toolPanel"></div><div class="opts-sep"></div><div id="expOpts"></div></aside>
      <div class="st-tl">
        <button type="button" class="tl-play" id="tlPlay" aria-label="Reproducir selección">${icon("play", 22)}</button>
        <div class="tl" id="tl"></div>
        <div class="tl-time"><strong id="tlRange">0:00.0 – 0:00.0</strong><span id="tlTotal"></span></div>
      </div>
    </div>
    <div class="gen-bar"><button class="btn block gen" type="button">${icon("sparkle", 18)}Generar sticker</button></div>
    <section class="results" id="results"><div class="res-head"><h2>Exportaciones</h2><p class="mut">Cada archivo se genera en tu navegador. Envíalo a tu WhatsApp o descárgalo.</p></div><div class="res-grid" id="resGrid"></div></section>
  </div>`;
  document.body.classList.add("route-studio");

  const root = $("#studio"), pv = $("#pv"), pg = pv.getContext("2d");
  const S = {
    mode: "video", tool: "video", v: null, file: null, audio: null, strip: null, peaks: null, fmt: "webp",
    o: { start: 0, dur: 3, zoom: 1, panX: 0, panY: 0, round: true, text: "", color: "#111111" },
    cur: { img: null, imgUrl: null, emoji: "😎", text: "", color: "#111111", sound: "boing", custom: null, customPeaks: null, a0: 0, aLen: 3 },
    playing: false, busy: false, capturing: false, source: null, results: [],
  };
  const tl = Timeline($("#tl"), (start, dur) => setWindow(start, dur));
  const locked = () => S.capturing && (toast("Hay una captura en curso: detenla primero."), true);
  const cap = CaptureTool({
    onLock(on) { S.capturing = on; $("#studio").classList.toggle("is-capturing", on); },
    onClip: (file, m) => onCapture(file, m),
  });
  S.cap = cap; // para pruebas
  const lib = LibraryTool({ onPick: (item) => useLibraryClip(item) });
  S.lib = lib;

  /* --- Lectura del estado según el modo --- */
  const synthPeaks = {};
  function media() {
    if (S.mode === "video") {
      if (!S.v) return { empty: true, emptyMsg: "Sube un video para ver la línea de tiempo", trimmable: false };
      return { empty: false, duration: S.v.duration, start: S.o.start, dur: S.o.dur, maxDur: MAX_CLIP_S, strip: S.strip, peaks: S.peaks, trimmable: true };
    }
    const c = S.cur;
    if (c.sound === "file") {
      if (!c.custom) return { empty: true, emptyMsg: "Elige un audio en la herramienta Audio", trimmable: false };
      return { empty: false, duration: c.custom.duration, start: c.a0, dur: c.aLen, maxDur: MAX_AUDIO_S, strip: null, peaks: c.customPeaks, trimmable: true };
    }
    const d = SOUNDS[c.sound].dur; synthPeaks[c.sound] ||= peaksOf([synth(c.sound)]);
    return { empty: false, duration: d, start: 0, dur: d, maxDur: d, strip: null, peaks: synthPeaks[c.sound], trimmable: false };
  }
  const hasAudioNow = () => (S.mode === "video" ? !!S.audio : S.cur.sound !== "file" || !!S.cur.custom);
  function imgSamples() {
    const c = S.cur;
    if (c.sound !== "file") return { s: synth(c.sound), sr: SR };
    return c.custom ? sliceAudio(c.custom, c.a0, c.aLen) : null;
  }
  function currentAudio() { // muestras que se oirán / exportarán como audio
    if (S.mode === "video") return S.audio ? sliceAudio(S.audio, S.o.start, S.o.dur) : null;
    return imgSamples();
  }

  /* --- Sincronización de la interfaz --- */
  function sync() {
    const m = media(); tl.set(m);
    $("#tlRange").textContent = m.empty ? "0:00.0 – 0:00.0" : `${fmtTime(m.start)} – ${fmtTime(m.start + m.dur)}`;
    $("#tlTotal").textContent = m.empty ? "" : `de ${fmtTime(m.duration)}`;
    $("#origTime").textContent = m.empty ? "" : fmtTime(m.duration);
    const hasSrc = S.mode === "video" ? !!S.v : true;
    $("#pvHint").hidden = hasSrc;
    const mini = $("#miniWave"); if (mini) drawWave(mini, m.empty ? null : m.peaks, { from: m.empty ? 0 : m.start / m.duration, to: m.empty ? 1 : (m.start + m.dur) / m.duration, empty: "Sin audio" });
    const mt = $("#miniTime"); if (mt) mt.textContent = !m.empty && hasAudioNow() ? `0:00 / ${fmtTime(m.dur).replace(/\.\d$/, "")}` : "—";
    const si = $("#numStart"), di = $("#numDur");
    if (si && !m.empty) { si.value = m.start.toFixed(2).replace(/0$/, ""); di.value = m.dur.toFixed(2).replace(/0$/, ""); di.max = Math.min(m.maxDur, m.duration); si.max = Math.max(0, m.duration - m.dur); si.disabled = di.disabled = !m.trimmable; }
  }
  let rBusy = false, rPending = false;
  async function redraw() {
    if (S.playing || S.busy) return;
    if (S.mode === "image") { drawSticker(pg, { ...S.cur }); return; }
    if (!S.v) { pg.clearRect(0, 0, 512, 512); return; }
    if (rBusy) { rPending = true; return; }
    rBusy = true;
    try { do { rPending = false; await seek(S.v, S.o.start); drawClipFrame(pg, S.v, S.o, false); } while (rPending); } finally { rBusy = false; }
  }
  function setWindow(start, dur) {
    const m = media(); if (m.empty || !m.trimmable) return;
    dur = round05(clamp(dur, 0.5, Math.min(m.maxDur, m.duration))); start = round05(clamp(start, 0, Math.max(0, m.duration - dur)));
    if (S.mode === "video") { S.o.start = start; S.o.dur = dur; } else { S.cur.a0 = start; S.cur.aLen = dur; }
    sync(); redraw();
  }

  /* --- Panel izquierdo (herramientas) y panel derecho (opciones) --- */
  function renderTools() {
    document.querySelectorAll(".tool").forEach((b) => b.classList.toggle("on", b.dataset.tool === S.tool));
    root.classList.toggle("cap-wide", S.tool === "captura");
  }
  function renderOrig() {
    const box = $("#orig"); if (S.tool !== "captura") cap.leave();
    box.replaceChildren(); $("#origTitle").textContent = S.tool === "captura" ? "Reproductor" : S.mode === "video" ? "Video original" : "Imagen original";
    if (S.tool === "captura") cap.mountOrig(box);
    else if (S.mode === "video") {
      if (S.v) { S.v.className = "orig-video"; box.appendChild(S.v); }
      else box.innerHTML = `<label class="drop" for="fileVideo">${icon("upload", 28)}<strong>Arrastra un video aquí</strong><span>o toca para elegir un archivo</span><small>MP4, MOV, WebM · hasta ${MAX_CLIP_S} s de recorte</small></label>`;
    } else if (S.cur.img) { const im = document.createElement("img"); im.src = S.cur.imgUrl; im.alt = "Imagen original"; box.appendChild(im); }
    else box.innerHTML = `<div class="orig-emoji">${esc(S.cur.emoji)}</div>`;
  }
  function renderPanel() {
    const p = $("#toolPanel"), t = S.tool, c = S.cur, o = S.o;
    const head = (h, sub) => `<h2>${h}</h2>${sub ? `<p class="sub">${sub}</p>` : ""}`;
    let html = "";
    if (t === "captura") { p.innerHTML = cap.panel(); cap.afterPanel(); return; }
    if (t === "biblioteca") html = lib.panel();
    else if (t === "video") {
      html = head("Video", "Convierte un clip en sticker. El sonido del clip se conserva.") +
        `<label class="btn block" for="fileVideo">${icon("upload", 18)}${S.v ? "Cambiar video" : "Elegir clip o video"}</label>
         <label class="lbl" for="urlIn">O pega el enlace directo a un video (.mp4, .webm…)</label>
         <div class="urlrow"><input id="urlIn" type="url" inputmode="url" placeholder="https://…/clip.mp4" autocomplete="off"><button type="button" class="btn" id="urlGo">Cargar</button></div>
         <p class="info warn" id="urlMsg" role="status">Solo funciona con enlaces al archivo y de servidores que lo permitan. YouTube, TikTok o Instagram no sirven aquí (para YouTube usa Capturar). Usa solo videos que tengas derecho a usar.</p>
         <a class="tt-hint" href="#traer">${icon("video", 18)}<span><strong>¿Un video de TikTok?</strong> Guárdalo con el botón de TikTok y ábrelo aquí. Te explicamos cómo.</span></a>
         <p class="info" id="vInfo">${S.v ? `${S.v.videoWidth}×${S.v.videoHeight} · ${S.v.duration.toFixed(1)} s · ${S.audio ? "con audio" : "sin audio (saldrá mudo)"}` : "Aún no has elegido un video."}</p>
         ${S.v && S.source ? `<p class="info src" id="vSource">${attribHtml(S.source)}</p>` : ""}`;
    } else if (t === "imagen") {
      html = head("Imagen o emoji", "Crea un sticker con una imagen y un sonido.") +
        `<label class="btn block" for="fileImg">${icon("image", 18)}${c.img ? "Cambiar imagen" : "Elegir imagen"}</label>
         <label class="lbl" for="optEmoji">O usa un emoji</label><input id="optEmoji" data-k="emoji" value="${esc(c.emoji)}" maxlength="8">
         <p class="info">${S.mode === "image" ? "Modo imagen activo." : "Al elegir una imagen cambias al modo imagen."}</p>`;
    } else if (t === "recortar") {
      html = head("Recortar", "Encuadre cuadrado de 512 × 512 px.") + (S.mode === "video" ?
        `<label class="lbl" for="optZoom">Zoom <b id="zoomV">${o.zoom.toFixed(2)}×</b></label><input id="optZoom" type="range" data-k="zoom" min="1" max="3" step="0.05" value="${o.zoom}">
         <div class="two"><div><label class="lbl" for="optPanX">Mover ↔</label><input id="optPanX" type="range" data-k="panX" min="-1" max="1" step="0.05" value="${o.panX}"></div>
         <div><label class="lbl" for="optPanY">Mover ↕</label><input id="optPanY" type="range" data-k="panY" min="-1" max="1" step="0.05" value="${o.panY}"></div></div>
         <label class="chk"><input type="checkbox" data-k="round" ${o.round ? "checked" : ""}> Esquinas redondeadas</label>` :
        `<p class="info">El encuadre manual está disponible para video. Las imágenes se ajustan solas al cuadrado.</p>`);
    } else if (t === "texto") {
      html = head("Texto", "Aparece en la parte inferior del sticker.") +
        `<label class="lbl" for="optText">Texto</label><input id="optText" data-k="text" maxlength="24" placeholder="¡NOOO!" value="${esc(S.mode === "video" ? o.text : c.text)}">
         <label class="lbl" for="optColor">Color</label><input id="optColor" type="color" data-k="color" value="${S.mode === "video" ? o.color : c.color}" class="colorin">`;
    } else if (t === "audio") {
      if (S.mode === "video") {
        html = head("Audio", "Se usa el sonido del tramo seleccionado.") +
          `<p class="info">${S.v ? (S.audio ? "El clip tiene audio." : "Este clip no tiene audio: el sticker saldrá mudo.") : "Elige primero un video."}</p>` + trimInputs();
      } else {
        html = head("Audio", "Elige el sonido del sticker.") +
          `<label class="lbl" for="optSound">Sonido</label><select id="optSound" data-k="sound">${Object.entries(SOUNDS).map(([k, s]) => `<option value="${k}" ${c.sound === k ? "selected" : ""}>${s.label}</option>`).join("")}<option value="file" ${c.sound === "file" ? "selected" : ""}>Audio de un archivo o clip…</option></select>` +
          (c.sound === "file" ? `<label class="btn sec block" for="fileAudio">${icon("upload", 18)}${c.custom ? "Cambiar audio" : "Elegir audio"}</label>` + (c.custom ? trimInputs() : "") : "");
      }
    }
    p.innerHTML = html + `<input id="fileVideo" type="file" accept="video/*" hidden><input id="fileImg" type="file" accept="image/*" hidden><input id="fileAudio" type="file" accept="audio/*,video/*" hidden>`;
    if (t === "biblioteca") lib.afterPanel();
  }
  const trimInputs = () => `<div class="two"><div><label class="lbl" for="numStart">Inicio (s)</label><input id="numStart" type="number" step="0.05" min="0" data-k="start"></div>
      <div><label class="lbl" for="numDur">Duración (s)</label><input id="numDur" type="number" step="0.05" min="0.5" data-k="dur"></div></div>`;

  function renderOpts() {
    const mp4 = videoMime(), ext = mp4 ? (mp4.startsWith("video/mp4") ? "MP4" : "WebM") : "";
    const hasA = hasAudioNow();
    const opts = [
      ["webp", S.mode === "video" ? "Sticker animado (WebP)" : "Sticker estático (WebP)", canEncodeWebp, "Este navegador no puede crear WebP (usa Chrome o Android)"],
      ["mp4", `Video con sonido (${ext || "—"})`, !!mp4, "Este navegador no puede grabar video"],
      ["wav", "Solo audio (WAV)", hasA, "No hay audio en la selección"],
    ];
    if (!opts.find((x) => x[0] === S.fmt)[2]) S.fmt = (opts.find((x) => x[2]) || opts[0])[0];
    $("#expOpts").innerHTML = `
      <h2>Opciones</h2>
      <label class="lbl">Formato</label>
      <select data-k="fmt" aria-label="Formato de exportación">${opts.map(([v, l, ok]) => `<option value="${v}" ${S.fmt === v ? "selected" : ""} ${ok ? "" : "disabled"}>${l}${ok ? "" : " — no disponible"}</option>`).join("")}</select>
      <label class="lbl">Audio (vista previa)</label>
      <div class="miniplay"><button type="button" id="miniPlay" aria-label="Escuchar audio">${icon("play", 16)}</button><canvas id="miniWave"></canvas><span id="miniTime">—</span></div>
      <dl class="facts">
        <div><dt>Bucle</dt><dd>Continuo (fijo en WebP)</dd></div>
        <div><dt>Calidad</dt><dd>Automática · 512 × 512 px</dd></div>
        <div><dt>Límites WhatsApp</dt><dd>≤ ${MAX_CLIP_S} s · ≤ 500 KB animado</dd></div>
      </dl>
      <p class="note">${icon("info", 14)} WhatsApp aún no tiene compatibilidad comprobada con sonido dentro del sticker: animación y audio se exportan por separado.</p>`;
    sync();
  }
  function setTool(id) {
    const tool = TOOLS.find((t) => t.id === id);
    if (tool.soon) return toast(`${tool.label} aún no está disponible`);
    if (locked() || id === S.tool) return;
    S.tool = id;
    if (id === "video" || id === "captura" || id === "biblioteca") S.mode = "video";
    if (id === "imagen") S.mode = "image";
    renderTools(); renderPanel(); renderOrig(); renderOpts(); redraw();
  }

  /* --- Carga de archivos --- */
  async function loadVideoSrc(file, source = null) {
    if (locked()) return false;
    toast("Abriendo video…");
    try {
      const v = await loadVideo(file); await finiteDuration(v);
      if (!v.videoWidth) throw new Error("Ese archivo no trae imagen de video");
      const audio = await decodeAudioFile(file);
      if (S.v) URL.revokeObjectURL(S.v.src);
      Object.assign(S, { v, audio, file, source, mode: "video", peaks: audio ? bufPeaks(audio) : null, strip: null });
      S.o.start = 0; S.o.dur = Math.min(3, v.duration);
      S.strip = await makeStrip(v);
      S.tool = "video"; renderTools(); renderPanel(); renderOrig(); renderOpts(); redraw();
      return true;
    } catch (err) { toast(err.message); return false; }
  }
  async function useLibraryClip(item) {
    if (locked() || lib.busy) return;
    lib.setBusy(true, `Descargando «${item.title}»…`);
    try {
      const f = await fetchVideoFile(item.src.url, (m) => lib.say(m));
      if (!(await loadVideoSrc(f, item.attrib))) lib.say("No se pudo abrir ese clip. Prueba con otro.", "err");
    } catch (err) { lib.say(err.message, "err"); }
    finally { lib.setBusy(false); }
  }
  async function onCapture(file, m) {
    if (!(await loadVideoSrc(file))) return cap.fail(file, m);
    setWindow(m.offset, Math.min(MAX_CLIP_S, m.want, S.v.duration - m.offset));
    if (!S.audio) toast("La captura salió sin audio. Al elegir la pestaña, marca «Compartir audio de la pestaña».");
    else if (m.cropFailed) toast("No se pudo recortar al reproductor: se grabó la pestaña completa. Usa Recortar para encuadrar.");
  }
  async function loadImageSrc(file) {
    if (locked()) return;
    try {
      const url = URL.createObjectURL(file), img = new Image(); img.src = url; await img.decode();
      if (S.cur.imgUrl) URL.revokeObjectURL(S.cur.imgUrl);
      Object.assign(S.cur, { img, imgUrl: url }); S.mode = "image"; S.tool = "imagen";
      renderTools(); renderPanel(); renderOrig(); renderOpts(); redraw();
    } catch (err) { toast("No se pudo abrir esa imagen"); }
  }
  async function loadAudioSrc(file) {
    if (locked()) return;
    const ab = await decodeAudioFile(file);
    if (!ab) return toast("Ese archivo no tiene audio legible");
    Object.assign(S.cur, { custom: ab, customPeaks: bufPeaks(ab), a0: 0, aLen: Math.min(MAX_AUDIO_S, ab.duration) });
    renderPanel(); renderOpts(); redraw();
  }

  /* --- Entradas --- */
  const onInput = (e) => {
    const t = e.target, k = t.dataset.k; if (!k) return;
    const o = S.o, c = S.cur;
    if (k === "zoom") { o.zoom = +t.value; const z = $("#zoomV"); if (z) z.textContent = o.zoom.toFixed(2) + "×"; redraw(); }
    else if (k === "panX" || k === "panY") { o[k] = +t.value; redraw(); }
    else if (k === "round") { o.round = t.checked; redraw(); }
    else if (k === "text") { o.text = c.text = t.value.toUpperCase(); redraw(); }
    else if (k === "color") { o.color = c.color = t.value; redraw(); }
    else if (k === "emoji") { c.emoji = t.value || "😎"; c.img = null; renderOrig(); redraw(); }
    else if (k === "start") setWindow(+t.value, media().dur || 0.5);
    else if (k === "dur") setWindow(media().start || 0, +t.value);
  };
  root.addEventListener("input", onInput);
  $("#toolPanel").addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "fileVideo" && t.files[0]) loadVideoSrc(t.files[0]);
    else if (t.id === "fileImg" && t.files[0]) loadImageSrc(t.files[0]);
    else if (t.id === "fileAudio" && t.files[0]) loadAudioSrc(t.files[0]);
    else if (t.dataset.k === "sound") { S.cur.sound = t.value; renderPanel(); renderOpts(); redraw(); if (t.value === "file" && !S.cur.custom) $("#fileAudio").click(); }
  });
  $("#expOpts").addEventListener("change", (e) => { if (e.target.dataset.k === "fmt") S.fmt = e.target.value; });
  $("#tools").addEventListener("click", (e) => { const b = e.target.closest("[data-tool]"); if (b) setTool(b.dataset.tool); });

  async function loadFromUrl() {
    const inp = $("#urlIn"), btn = $("#urlGo"), msg = $("#urlMsg"); if (!inp || btn.disabled || locked()) return;
    btn.disabled = true; msg.classList.remove("err"); msg.textContent = "Conectando…";
    try { const f = await fetchVideoFile(inp.value, (m) => (msg.textContent = m)); await loadVideoSrc(f); }
    catch (err) { const m2 = $("#urlMsg"); if (m2) { m2.textContent = err.message; m2.classList.add("err"); } }
    finally { const b2 = $("#urlGo"); if (b2) b2.disabled = false; }
  }
  $("#toolPanel").addEventListener("click", (e) => { if (e.target.closest("#urlGo")) loadFromUrl(); else { cap.click(e); lib.click(e); } });
  $("#toolPanel").addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.id === "urlIn") { e.preventDefault(); loadFromUrl(); } else { cap.keydown(e); lib.keydown(e); } });
  $("#toolPanel").addEventListener("input", (e) => { cap.input(e); lib.input(e); });

  // Arrastrar y soltar un video o imagen sobre el panel original.
  const pane = $("#paneOrig");
  pane.addEventListener("dragover", (e) => { e.preventDefault(); pane.classList.add("over"); });
  pane.addEventListener("dragleave", () => pane.classList.remove("over"));
  pane.addEventListener("drop", (e) => {
    e.preventDefault(); pane.classList.remove("over"); const f = e.dataTransfer.files[0]; if (!f) return;
    if (locked()) return;
    if (f.type.startsWith("video/")) loadVideoSrc(f); else if (f.type.startsWith("image/")) loadImageSrc(f); else toast("Suelta un video o una imagen");
  });

  /* --- Reproducción --- */
  const setPlayIcon = (on) => { $("#tlPlay").innerHTML = icon(on ? "pause" : "play", 22); };
  async function playPreview() {
    if (S.playing || S.busy || locked()) return;
    if (S.mode === "video" && !S.v) return toast("Primero elige un video");
    const a = currentAudio();
    if (S.mode === "image" && !a) return toast("Elige un audio");
    S.playing = true; setPlayIcon(true);
    try {
      if (a) playSamples(a.s, a.sr);
      if (S.mode === "video") {
        const o = S.o; await seek(S.v, o.start); await S.v.play(); const t0 = performance.now();
        await new Promise((res) => { const tick = () => { const t = (performance.now() - t0) / 1000; drawClipFrame(pg, S.v, o, false); tl.head(o.start + t); t < o.dur ? requestAnimationFrame(tick) : res(); }; requestAnimationFrame(tick); });
        S.v.pause();
      } else {
        const m = media(), dur = a.s.length / a.sr, t0 = performance.now();
        await new Promise((res) => { const tick = () => { const t = (performance.now() - t0) / 1000; drawSticker(pg, { ...S.cur }, t); tl.head(m.start + Math.min(t, dur)); t < dur ? requestAnimationFrame(tick) : res(); }; requestAnimationFrame(tick); });
      }
    } catch (err) { toast("No se pudo reproducir la vista previa"); }
    finally { S.playing = false; setPlayIcon(false); tl.head(null); redraw(); }
  }
  $("#tlPlay").addEventListener("click", playPreview);
  $("#expOpts").addEventListener("click", (e) => { if (e.target.closest("#miniPlay")) { const a = currentAudio(); a ? playSamples(a.s, a.sr) : toast("No hay audio en la selección"); } });

  /* --- Exportación (llama al motor y deja cada formato como archivo independiente) --- */
  const baseName = () => (S.o.text || S.cur.text || (S.file && S.file.name.replace(/\.[^.]+$/, "")) || "sticker").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "sticker";
  function setBusy(on, msg = "") {
    S.busy = on;
    document.querySelectorAll(".gen").forEach((b) => { b.disabled = on; b.innerHTML = on ? `<span class="spin"></span>${esc(msg || "Generando…")}` : `${icon("sparkle", 18)}Generar sticker`; });
    $("#studio").classList.toggle("is-busy", on);
  }
  async function generate() {
    if (S.busy || S.playing || locked()) return;
    if (S.mode === "video" && !S.v) return toast("Primero elige un video");
    const name = baseName(), fmt = S.fmt, a = currentAudio();
    if ((fmt === "wav" || (fmt === "mp4" && S.mode === "image")) && !a) return toast("Elige un audio");
    setBusy(true, "Generando…");
    const progress = (m) => document.querySelectorAll(".gen").forEach((b) => (b.innerHTML = `<span class="spin"></span>${esc(m)}`));
    try {
      let file, kind, note;
      if (fmt === "webp") {
        if (S.mode === "video") { const b = await clipToAnimatedWebp(S.v, S.o, progress); file = new File([b], name + ".webp", { type: "image/webp" }); note = "Sticker animado · 512×512 · en bucle"; }
        else { file = new File([await stickerWebp({ ...S.cur })], name + ".webp", { type: "image/webp" }); note = "Sticker estático · 512×512"; }
        kind = "webp";
      } else if (fmt === "mp4") {
        progress("Grabando…");
        file = S.mode === "video" ? await clipToVideo(S.v, S.o, S.audio, name) : await stickerVideo({ ...S.cur }, a.s, a.sr, name);
        kind = "video"; note = S.audio || S.mode === "image" ? "Video con el sonido incluido" : "Video sin audio (el clip no tiene sonido)";
      } else { file = new File([wavBlob(a.s, a.sr)], name + ".wav", { type: "audio/wav" }); kind = "audio"; note = "Audio independiente del sticker"; }
      S.results.unshift({ file, kind, note, url: URL.createObjectURL(file), animated: S.mode === "video", attrib: S.mode === "video" ? S.source : null });
      if (S.results.length > 8) URL.revokeObjectURL(S.results.pop().url);
      renderResults(); $("#results").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (err) { toast("No se pudo generar: " + err.message); }
    finally { setBusy(false); redraw(); }
  }
  document.querySelectorAll(".gen").forEach((b) => b.addEventListener("click", generate));

  function renderResults() {
    const g = $("#resGrid");
    g.innerHTML = S.results.map((r, i) => {
      const kb = Math.round(r.file.size / 1024);
      const media = r.kind === "webp" ? `<img src="${r.url}" alt="Sticker generado">` : r.kind === "video" ? `<video src="${r.url}" controls playsinline loop></video>` : `<audio src="${r.url}" controls></audio>`;
      const ok = r.kind === "webp" ? (r.animated ? kb <= 500 : kb <= 100) : null;
      return `<article class="res-card"><div class="res-media checker">${media}</div><div class="res-info">
        <strong>${esc(r.file.name)}</strong><span class="mut">${kb} KB · ${esc(r.note)}</span>
        ${r.attrib ? `<span class="mut src">Clip: ${attribHtml(r.attrib)}</span>` : ""}
        ${ok === null ? "" : `<span class="badge-ok ${ok ? "" : "bad"}">${ok ? "Dentro del límite de WhatsApp" : "Supera el límite de WhatsApp"}</span>`}
        <div class="res-actions"><button class="btn" data-share="${i}">${icon("share", 18)}Enviar a WhatsApp</button><button class="btn sec" data-dl="${i}">${icon("download", 18)}Descargar</button></div></div></article>`;
    }).join("");
    $("#results").classList.toggle("has", S.results.length > 0);
  }
  $("#resGrid").addEventListener("click", (e) => {
    const s = e.target.closest("[data-share]"), d = e.target.closest("[data-dl]");
    if (s) shareFiles([S.results[+s.dataset.share].file]); else if (d) downloadFile(S.results[+d.dataset.dl].file);
  });

  studioCleanup = () => {
    document.body.classList.remove("route-studio");
    cap.destroy(); lib.destroy();
    if (S.v) { S.v.pause(); URL.revokeObjectURL(S.v.src); }
    if (S.cur.imgUrl) URL.revokeObjectURL(S.cur.imgUrl);
    S.results.forEach((r) => URL.revokeObjectURL(r.url));
    studioCleanup = studioTakeShared = null;
  };
  studioTakeShared = async () => {
    const info = sharedIn; if (!info || info.kind !== "video" || locked()) return;
    try {
      const file = await nativeSharedFile(info, (f) => toast(`Recibiendo el video… ${Math.round(f * 100)} %`));
      if (sharedIn !== info) return; // llegó otro mientras se leía
      if (await loadVideoSrc(file)) toast("Video listo: elige los segundos del sticker");
    } catch (err) { toast(err.message); }
    finally { if (sharedIn === info) sharedDone(); }
  };
  window.__studio = S; // para pruebas
  renderTools(); renderPanel(); renderOrig(); renderOpts(); redraw();
  if (sharedIn && sharedIn.kind === "video") studioTakeShared();
}
