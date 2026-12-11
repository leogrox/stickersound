/* Componentes de interfaz compartidos: iconos, logo, cabecera, navegación móvil, tarjetas. */

const ICONS = {
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 9.5V20h14V9.5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  cart: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.5 12.5h11L21 7H6"/>',
  video: '<rect x="3" y="5" width="18" height="14"/><path d="M10.5 9.5l4.5 2.5-4.5 2.5z"/>',
  image: '<rect x="3" y="4" width="18" height="16"/><circle cx="9" cy="10" r="1.7"/><path d="M4 18l5-5 4 4 3-3 4 4"/>',
  crop: '<path d="M6 2v14a2 2 0 002 2h14"/><path d="M2 6h14a2 2 0 012 2v14"/>',
  wand: '<path d="M4 20L15 9"/><path d="M15 3.5l.9 1.9 1.9.9-1.9.9-.9 1.9-.9-1.9-1.9-.9 1.9-.9z"/><path d="M19 12l.6 1.2 1.2.6-1.2.6-.6 1.2-.6-1.2-1.2-.6 1.2-.6z"/>',
  text: '<path d="M5 7V4.5h14V7"/><path d="M12 4.5v15"/><path d="M9 19.5h6"/>',
  audio: '<path d="M4 10v4M8 6v12M12 3v18M16 8v8M20 11v2"/>',
  play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor"/>',
  pause: '<path d="M7 5v14M17 5v14" stroke-width="3"/>',
  download: '<path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M4 20h16"/>',
  share: '<path d="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7"/><path d="M12 16V3"/><path d="M7 8l5-5 5 5"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  store: '<path d="M4 9l1.5-5h13L20 9"/><path d="M4 9a3 3 0 006 0 3 3 0 006 0 3 3 0 004 0"/><path d="M5 12v8h14v-8"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M14.5 9.2c-.5-.8-1.4-1.2-2.5-1.2-1.5 0-2.5.8-2.5 1.8s1 1.5 2.5 1.8 2.5.8 2.5 1.8-1 1.8-2.5 1.8c-1.1 0-2-.4-2.5-1.2M12 6.5V8M12 16v1.5"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14c2.5 0 4.5 1.8 4.5 5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.6v.2"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  lock: '<rect x="4" y="10" width="16" height="10"/><path d="M8 10V7a4 4 0 018 0v3"/>',
  film: '<rect x="3" y="4" width="18" height="16"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  record: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.6" fill="currentColor"/>',
  upload: '<path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 20h16"/>',
};
const icon = (n, s = 20) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">${ICONS[n] || ""}</svg>`;

const logoMark = (s = 40) => `<svg width="${s}" height="${s}" viewBox="0 0 40 40" aria-hidden="true"><path fill="#8a3ffc" d="M0 0h40v26L26 40H0z"/><path fill="#491d8b" d="M40 26L26 40V26z"/><path fill="#fff" d="M7 16h3v8H7zM13 12h3v16h-3zM19 8h3v24h-3zM25 13h3v12h-3zM31 17h3v6h-3z"/></svg>`;

const NAV = [
  { id: "inicio", label: "Inicio", icon: "home", href: "#inicio", match: ["inicio"], iconOnly: true },
  { id: "explorar", label: "Explorar packs", short: "Packs", icon: "store", href: "#explorar", match: ["explorar", "pack"] },
  { id: "studio", label: "Crear stickers", short: "Crear", icon: "sparkle", href: "#studio", match: ["studio", "traer"] },
  { id: "creadores", label: "Para creadores", short: "Creadores", icon: "users", href: "#creadores", match: ["creadores", "creador"] },
];

function renderChrome() {
  $("#siteHeader").innerHTML = `
    <div class="bar">
      <a class="logo" href="#inicio" aria-label="StickerSound, inicio">${logoMark(28)}<span>StickerSound</span></a>
      <nav class="nav" aria-label="Principal">${NAV.filter((n) => !n.iconOnly).map((n) => `<a href="${n.href}" data-nav="${n.id}">${n.label}</a>`).join("")}</nav>
      <form class="search" id="searchForm" role="search">${icon("search", 16)}<input id="q" type="search" placeholder="Buscar packs, stickers o creadores…" aria-label="Buscar en el catálogo" autocomplete="off"></form>
      <a class="cart-btn" href="#carrito">${icon("cart", 20)}<span class="cart-txt">Carrito</span><span class="badge" id="cartCount">0</span></a>
    </div>`;
  $("#bottomNav").innerHTML = NAV.map((n) => `<a href="${n.href}" data-nav="${n.id}">${icon(n.icon, 22)}<span>${n.short || n.label}</span></a>`).join("") +
    `<a href="#carrito" data-nav="carrito">${icon("cart", 22)}<span>Carrito</span><i class="dot" id="cartDot" hidden></i></a>`;
  $("#siteFooter").innerHTML = `
    <div class="foot">
      <div class="foot-cols">
        <div><div class="foot-brand">${logoMark(28)}<span>StickerSound</span></div>
          <p>Stickers con sonido para WhatsApp. Todo el procesamiento de video y audio ocurre en tu navegador: tus clips no se suben a ningún servidor.</p></div>
        <div><h2>Tienda</h2><ul><li><a href="#explorar">Explorar packs</a></li><li><a href="#carrito">Carrito</a></li></ul></div>
        <div><h2>Crear</h2><ul><li><a href="#studio">Sticker Studio</a></li><li><a href="#creadores">Para creadores</a></li></ul></div>
        <div><h2>Descargas</h2><ul><li><a href="#android">${icon("download", 16)}App para Android</a></li></ul></div>
      </div>
      <p class="foot-note">${payOn() ? `Catálogo y perfiles de demostración: todavía no hay cuentas ni publicación de packs. Los pagos se cobran en la página segura${payAt()}; el Studio y las exportaciones son reales.` : "Catálogo, perfiles y pagos de demostración: todavía no hay cuentas, cobros ni publicación de packs. El Studio y las exportaciones sí son reales."}</p>
    </div>`;
}

function setActiveNav(view) {
  document.querySelectorAll("[data-nav]").forEach((a) => {
    const n = NAV.find((x) => x.id === a.dataset.nav);
    const on = n ? n.match.includes(view) : a.dataset.nav === view;
    a.classList.toggle("on", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  });
}

/* ---------- Tarjetas del marketplace ---------- */
function packCover(p, n = 4) {
  return `<span class="cover" style="--bgc:${p.bg}">${p.stickers.slice(0, n).map((s) => `<img alt="" loading="lazy" src="${mini(s)}">`).join("")}</span>`;
}
function packCard(p) {
  const c = creatorById(p.creator);
  return `<article class="pack-card">
    <a class="pc-cover" href="#pack/${p.id}" tabindex="-1" aria-hidden="true" style="view-transition-name:pk-${p.id}">${packCover(p)}${p.nuevo ? `<span class="tag-new">Nuevo</span>` : ""}</a>
    <div class="pc-info">
      <a class="pc-name" href="#pack/${p.id}">${esc(p.name)}</a>
      <div class="pc-meta">${p.stickers.length} stickers · ${esc(p.cat)}</div>
      <a class="pc-by" href="#creador/${c.id}">${esc(c.name)}</a>
      <div class="pc-row"><span class="price">${money(p.price)}</span><a class="btn sm" href="#pack/${p.id}" aria-label="Ver pack ${esc(p.name)}">${icon("arrow", 16)}Ver pack</a></div>
    </div></article>`;
}
function stickerTile(s, extra = "") {
  return `<div class="st-tile"><button type="button" class="st-img" data-play="${s.id}" aria-label="Escuchar ${esc(s.text)}"><img alt="${esc(s.text)}" loading="lazy" src="${clipUrl(s, "webp")}"><span class="snd">${icon("audio", 14)}</span></button>${extra}</div>`;
}
function chips(list, active, attr) {
  return `<div class="chips" role="group" aria-label="Categorías">${list.map((c) => `<button type="button" class="chip ${c === active ? "on" : ""}" data-${attr}="${esc(c)}" aria-pressed="${c === active}">${esc(c)}</button>`).join("")}</div>`;
}
const fmtTime = (t) => { t = Math.max(0, t); const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`; };
