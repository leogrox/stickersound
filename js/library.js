/* Biblioteca de clips con licencia libre (Wikimedia Commons).
   La búsqueda y la descarga las hace el navegador del usuario directamente contra Wikimedia (sin servidor propio ni claves);
   el clip elegido se procesa como cualquier otro archivo del Studio. No toca el motor. */

const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
const LIB_MAX_BYTES = 78 * 1048576;   // algo por debajo del límite de descarga del Studio (80 MB)
const LIB_CHIPS = [["Gatos", "cat"], ["Perros", "dog"], ["Risa", "laughing"], ["Baile", "dance"], ["Aplausos", "applause"], ["Fútbol", "football goal"], ["Mar", "ocean waves"], ["Fuego", "fire"]];

/* ---------- Utilidades puras ---------- */
const plainText = (html) => (html ? new DOMParser().parseFromString(String(html), "text/html").body.textContent.replace(/\s+/g, " ").trim() : "");
const safeUrl = (u) => (/^https:\/\//i.test(u || "") ? u : "");
const niceTitle = (t) => String(t || "").replace(/^File:/i, "").replace(/\.[a-z0-9]{2,5}$/i, "").replace(/_/g, " ").trim();

// Elige qué archivo descargar: la mayor calidad de hasta 480 p que quepa en el límite y que este navegador sepa reproducir.
function pickSource(info, canPlay = (t) => !!document.createElement("video").canPlayType(t)) {
  const dur = +info.duration || 0;
  const cands = (info.derivatives || [])
    .filter((d) => d && safeUrl(d.src) && /^video\//.test(d.type || "") && canPlay(d.type))
    .map((d) => ({ url: d.src, type: d.type, h: +d.height || 0, bytes: d.bandwidth && dur ? (+d.bandwidth * dur) / 8 : 0 }))
    .sort((a, b) => b.h - a.h);
  const fits = (c) => !c.bytes || c.bytes <= LIB_MAX_BYTES;
  const best = cands.find((c) => c.h <= 480 && fits(c)) || [...cands].reverse().find(fits);
  if (best) return best;
  if (safeUrl(info.url) && +info.size && +info.size <= LIB_MAX_BYTES && canPlay(info.mime || "")) return { url: info.url, type: info.mime, h: +info.height || 0, bytes: +info.size };
  return null;                        // todo pesa demasiado o no es reproducible aquí
}
function commonsItem(p, canPlay) {
  const info = ((p.videoinfo || p.imageinfo) || [])[0]; if (!info) return null;
  const em = info.extmetadata || {}, val = (k) => plainText((em[k] || {}).value);
  const license = val("LicenseShortName") || val("UsageTerms") || "Licencia no indicada";
  const free = /^(public domain|pd\b|cc0|cc zero)/i.test(license) || String((em.AttributionRequired || {}).value).toLowerCase() === "false";
  const title = niceTitle(p.title) || "Sin título";
  return {
    id: p.pageid, index: p.index ?? 0, title, thumb: safeUrl(info.thumburl), duration: +info.duration || 0,
    src: pickSource(info, canPlay), free,
    attrib: { source: "Wikimedia Commons", title, author: (val("Artist") || val("Credit")).slice(0, 90), license, licenseUrl: safeUrl(val("LicenseUrl")), page: safeUrl(info.descriptionurl) },
  };
}
const link = (href, text) => (href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : esc(text));
// Línea de fuente y licencia (se muestra junto al clip y en la exportación)
function attribHtml(a) {
  if (!a) return "";
  return `${esc(a.source)}: ${link(a.page, `«${a.title}»`)}${a.author ? ` · ${esc(a.author)}` : ""} · ${link(a.licenseUrl, a.license)}`;
}

/* ---------- Herramienta «Biblioteca» del Studio ---------- */
function LibraryTool({ onPick }) {
  const st = { q: "", items: [], free: false, loading: false, busy: false, cont: null, gen: 0, searched: false, msg: "", kind: "" };
  const q = (s) => document.querySelector(s);
  const shown = () => (st.free ? st.items.filter((i) => i.free) : st.items);

  function say(text, kind = "") {
    st.msg = text; st.kind = kind;
    const m = q("#libMsg"); if (m) { m.textContent = text; m.classList.toggle("err", kind === "err"); m.classList.toggle("ok", kind === "ok"); }
  }
  function paint() {
    const set = (id, fn) => { const el = q(id); if (el) fn(el); };
    set("#libGo", (b) => (b.disabled = st.loading || st.busy));
    set("#libMore", (b) => { b.hidden = !st.cont; b.disabled = st.loading || st.busy; });
    document.querySelectorAll("[data-lib]").forEach((b) => { if (!b.dataset.heavy) b.disabled = st.busy; });
  }
  const paintGrid = () => { const g = q("#libGrid"); if (g) g.innerHTML = shown().map(card).join(""); paint(); };
  const mmss = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
  function card(it, n) {
    const i = st.items.indexOf(it), meta = it.src ? `${it.src.h ? it.src.h + " p" : ""}${it.src.bytes ? ` · ~${Math.max(0.1, it.src.bytes / 1048576).toFixed(it.src.bytes < 1e7 ? 1 : 0)} MB` : ""}` : "";
    return `<article class="lib-card">
      <div class="lib-th">${it.thumb ? `<img src="${esc(it.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}${it.duration ? `<span class="lib-dur">${mmss(it.duration)}</span>` : ""}</div>
      <div class="lib-info"><strong title="${esc(it.title)}">${esc(it.title)}</strong>
        <span class="lib-lic ${it.free ? "free" : ""}">${esc(it.attrib.license)}</span>${meta ? `<span class="lib-meta">${esc(meta)}</span>` : ""}
        <button type="button" class="btn sm lime" data-lib="${i}" ${it.src ? "" : 'data-heavy="1" disabled'}>${it.src ? "Usar este clip" : "Demasiado pesado"}</button></div></article>`;
  }
  function summary() {
    const n = shown().length;
    if (!st.searched) return;
    if (!n) return say(st.items.length ? "Ningún resultado es de dominio público. Quita el filtro o pulsa «Ver más»." : "Sin resultados. Prueba otra palabra (en inglés suele haber más).");
    say(`${n} clip${n === 1 ? "" : "s"}${st.cont ? " (hay más)" : ""}. Elige uno para abrirlo en el Studio.`, "ok");
  }

  async function search(more = false) {
    const text = st.q.trim();
    if (!text) return say("Escribe qué quieres buscar.", "err");
    if (st.loading || st.busy) return;
    const gen = ++st.gen;
    if (!more) { st.items = []; st.cont = null; }
    st.loading = true; st.searched = true; paintGrid(); say("Buscando en Wikimedia Commons…");
    const params = new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*", generator: "search", gsrsearch: `${text} filetype:video`, gsrnamespace: "6", gsrlimit: "30", prop: "videoinfo", viprop: "url|size|mime|derivatives|extmetadata", viurlwidth: "320" });
    if (more && st.cont) params.set("gsroffset", st.cont);
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 15000);
    try {
      const res = await fetch(`${COMMONS_API}?${params}`, { signal: ctl.signal, credentials: "omit" });
      if (res.status === 429) throw Object.assign(new Error("Wikimedia limita las búsquedas seguidas. Espera un momento y vuelve a intentarlo."), { shown: true });
      if (!res.ok) throw Object.assign(new Error(`Wikimedia respondió con error ${res.status}.`), { shown: true });
      const data = await res.json();
      if (gen !== st.gen) return;
      if (data.error) throw Object.assign(new Error(`Wikimedia devolvió un error: ${data.error.info || data.error.code}`), { shown: true });
      const pages = ((data.query && data.query.pages) || []).slice().sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
      st.items = st.items.concat(pages.map((p) => commonsItem(p)).filter(Boolean));
      st.cont = (data.continue && data.continue.gsroffset) || null;
      st.loading = false; paintGrid(); summary();
    } catch (e) {
      if (gen !== st.gen) return;
      st.loading = false; paint();
      say(e.shown ? e.message : e.name === "AbortError" ? "Wikimedia tardó demasiado en responder. Inténtalo otra vez." : "No se pudo conectar con Wikimedia Commons. Revisa tu conexión.", "err");
    } finally { clearTimeout(to); }
  }

  return {
    get busy() { return st.busy; },
    get state() { return st; },       // para pruebas
    say,
    setBusy(on, text) { st.busy = on; paint(); if (text) say(text); },
    panel() {
      return `<h3>Biblioteca de clips</h3><p class="sub">Clips con licencia libre de Wikimedia Commons. Se descargan y se procesan en tu navegador.</p>
        <label class="lbl" for="libQ">Buscar un clip</label>
        <div class="urlrow"><input id="libQ" data-l="q" type="search" placeholder="gato, baile, mar…" autocomplete="off" value="${esc(st.q)}"><button type="button" class="btn lime" id="libGo">Buscar</button></div>
        <div class="lib-chips">${LIB_CHIPS.map(([l, v]) => `<button type="button" class="lib-chip" data-chip="${esc(v)}">${esc(l)}</button>`).join("")}</div>
        <label class="chk"><input type="checkbox" id="libFree" data-l="free" ${st.free ? "checked" : ""}> Solo dominio público / CC0 (sin citar al autor)</label>
        <p class="info ${st.kind}" id="libMsg" role="status">${esc(st.msg || "Al buscar, tu navegador consulta Wikimedia Commons (en inglés hay más resultados).")}</p>
        <div class="lib-grid" id="libGrid"></div>
        <button type="button" class="btn sec-d block" id="libMore" hidden>Ver más</button>
        <p class="info warn">Todos los clips de Commons permiten uso comercial, pero muchos exigen citar al autor (CC BY) o compartir igual (CC BY-SA). StickerSound te muestra la fuente y la licencia: revísalas antes de vender. Pueden aparecer personas o marcas que tengan otros derechos.</p>`;
    },
    afterPanel() { paintGrid(); },
    input(e) {
      const k = e.target.dataset && e.target.dataset.l; if (!k) return;
      if (k === "q") st.q = e.target.value;
      else if (k === "free") { st.free = e.target.checked; paintGrid(); summary(); }
    },
    click(e) {
      const chip = e.target.closest("[data-chip]"), btn = e.target.closest("button");
      if (chip) { st.q = chip.dataset.chip; const i = q("#libQ"); if (i) i.value = st.q; search(); }
      else if (btn && btn.id === "libGo") search();
      else if (btn && btn.id === "libMore") search(true);
      else if (btn && btn.dataset.lib !== undefined && !st.busy) { const it = st.items[+btn.dataset.lib]; if (it && it.src) onPick(it); }
    },
    keydown(e) { if (e.key === "Enter" && e.target.id === "libQ") { e.preventDefault(); search(); } },
    destroy() { st.gen++; },
  };
}
