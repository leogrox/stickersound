/* Vistas del marketplace: inicio, explorar, ficha de pack, creadores, carrito y entrega. */

const app = $("#app");
const market = { q: "", cat: "Todos", sort: "destacados", homeCat: "Todos" };
const HOME_CATS = ["Todos", "Reacciones", "Drama", "Ánimo", "Nuevos"];
const EXPLORE_CATS = ["Todos", ...PACK_CATS, "Nuevos"];

/* ---------- Carrito (demo local) ---------- */
let cart = store.get("cart", []);
const saveCart = () => {
  store.set("cart", cart);
  $("#cartCount").textContent = cart.length; $("#cartCount").hidden = !cart.length;
  const d = $("#cartDot"); if (d) d.hidden = !cart.length;
};
function addToCart(id) { if (!cart.includes(id)) cart.push(id); saveCart(); toast("Añadido al carrito"); }

/* ---------- Inicio ---------- */
const HERO_TAGS = ["risa", "wow", "miedo", "viernes", "fiesta", "dale"];
/* Muro de stickers: tres filas que se deslizan en sentidos opuestos. Cada fila va duplicada para el bucle;
   la copia es decorativa (aria-hidden, sin foco). */
function wallRows() {
  const all = allStickers(), rows = [[], [], []];
  all.forEach((s, i) => rows[(i * 7) % 3].push(s));
  const item = (s, ghost) => `<button type="button" class="wall-st" data-play="${s.id}" ${ghost ? 'tabindex="-1" aria-hidden="true"' : `aria-label="Escuchar ${esc(s.text)}"`}>` +
    `<img alt="" decoding="async" src="${clipUrl(s, "webp")}"><span>${esc(s.text)}</span></button>`;
  return rows.map((r, n) => `<div class="wall-row" style="--dur:${58 + n * 9}s" ${n % 2 ? 'data-rev=""' : ""}><div class="wall-track">${r.map((s) => item(s)).join("")}${r.map((s) => item(s, true)).join("")}</div></div>`).join("");
}
function viewInicio() {
  const feat = searchPacks({ cat: market.homeCat }).slice(0, 4);
  app.innerHTML = `
  <section class="hero hero-bank band" aria-labelledby="heroTitle">
    <div class="nebula" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div><div class="stars" aria-hidden="true"></div>
    <div class="hb-center">
      <span class="pill-tag">${icon("audio", 16)}El banco de stickers con sonido</span>
      <h1 id="heroTitle">Encuentra el sticker perfecto. <em>Con sonido.</em></h1>
      <form class="hb-search" id="heroSearch" role="search">${icon("search", 22)}
        <input id="hq" type="search" placeholder="Busca «risa», «drama», «viernes»…" aria-label="Buscar stickers con sonido" autocomplete="off">
        <button class="btn" type="submit">Buscar</button></form>
      <div class="hb-tags" aria-label="Búsquedas sugeridas">${HERO_TAGS.map((t) => `<button type="button" data-q="${t}">${t}</button>`).join("")}</div>
      <div class="cta">
        <a class="btn xl" href="#studio">${icon("sparkle", 22)}Crear sticker</a>
        <a class="btn xl sec" href="#explorar">${icon("store", 22)}Explorar packs</a>
      </div>
      <dl class="hb-stats">
        <div><dt>stickers</dt><dd data-count="${allStickers().length}">${allStickers().length}</dd></div>
        <div><dt>packs</dt><dd data-count="${PACKS.length}">${PACKS.length}</dd></div>
        <div><dt>creadores</dt><dd data-count="${CREATORS.length}">${CREATORS.length}</dd></div>
      </dl>
    </div>
    <div class="wall" role="group" aria-label="Muro de stickers: toca uno para oír su sonido">${wallRows()}</div>
  </section>

  <section class="sec create" aria-labelledby="createTitle">
    <div class="create-l">
      <span class="kicker">Sticker Studio</span>
      <h2 id="createTitle">Crea el tuyo en segundos</h2>
      <p class="lead2">Sube un video, elige el momento y el sonido, y mándalo a WhatsApp. Todo pasa en tu navegador: tu video no se sube a ningún servidor.</p>
      <ul class="perks">
        <li>${icon("bolt", 26)}<div><strong>Editor profesional</strong><span>Video → Sticker</span></div></li>
        <li>${icon("layers", 26)}<div><strong>Packs listos</strong><span>Compra y recibe</span></div></li>
        <li>${icon("lock", 26)}<div><strong>Privado</strong><span>En tu navegador</span></div></li>
      </ul>
    </div>
    <a class="hero-r" href="#studio"><span class="sr">Abrir el Sticker Studio</span>
      <div class="mock" aria-hidden="true"><div class="mock-top">${logoMark(22)}<strong>Editor de Sticker</strong><span class="mock-gen">Generar sticker</span></div>
        <div class="mock-body">
          <div class="mock-tools">${["video", "image", "crop", "text", "audio"].map((i, n) => `<span class="${n ? "" : "on"}">${icon(i, 18)}</span>`).join("")}</div>
          <div class="mock-mid"><div class="mock-pane"><video id="hcA" src="media/clips/reacciones-1.mp4" muted autoplay loop playsinline preload="metadata" aria-hidden="true"></video></div><div class="mock-pane"><img id="hcB" src="media/clips/reacciones-1.webp" alt=""></div></div>
          <div class="mock-opts"><b>Opciones</b><span>Formato</span><i>Sticker animado (WebP)</i><span>Calidad</span><i>512 × 512 px</i></div>
        </div>
        <div class="mock-tl"><canvas id="hcS" height="40"></canvas><canvas id="hcW" height="36"></canvas></div>
      </div>
    </a>
  </section>

  <section class="sec" aria-labelledby="stepsTitle">
    <div class="sec-head"><h2 id="stepsTitle">Cómo funciona</h2></div>
    <div class="steps">
      <div class="step"><span class="step-n" aria-hidden="true">01</span><div><strong>Sube tu video</strong><span>Clip corto (MP4, MOV, WebM)</span></div></div>
      <div class="step"><span class="step-n" aria-hidden="true">02</span><div><strong>Edita y ajusta</strong><span>Recorta, añade texto y elige el tramo con su audio</span></div></div>
      <div class="step"><span class="step-n" aria-hidden="true">03</span><div><strong>Envíalo a WhatsApp</strong><span>Animación y audio, cada uno en su archivo</span></div></div>
      <a class="step creators" href="#creadores">${icon("users", 30)}<div><strong>Para creadores</strong><span>Crea packs con el Studio</span></div></a>
    </div>
  </section>

  <section class="sec" aria-labelledby="featTitle">
    <div class="sec-head"><h2 id="featTitle">Packs destacados</h2><a class="more-link" href="#explorar">Ver todo el catálogo${icon("arrow", 16)}</a></div>
    ${chips(HOME_CATS, market.homeCat, "hcat")}
    <div class="pack-grid">${feat.length ? feat.map(packCard).join("") : `<p class="empty">No hay packs en esta categoría todavía.</p>`}</div>
  </section>`;
  paintHero();
}
function paintHero() {
  const s = $("#hcS"), w = $("#hcW"); if (!s) return;
  const W = s.clientWidth || 360, dpr = 2;
  s.width = W * dpr; s.height = 40 * dpr; w.width = W * dpr; w.height = 36 * dpr;
  const frame = new Image(); frame.src = mini(packById("reacciones").stickers[1]);
  frame.decode().then(() => { const gs = s.getContext("2d"), n = Math.ceil(W / 40), cw = (W * dpr) / n; for (let i = 0; i < n; i++) gs.drawImage(frame, i * cw, 0, cw, 40 * dpr); }).catch(() => {});
  const pk = peaksOf([synth("fanfarria")], 140), gw = w.getContext("2d"); gw.fillStyle = "#be95ff";
  const bw = (W * dpr) / pk.length;
  pk.forEach((p, i) => { const h = Math.max(3, p * 34 * dpr); gw.fillRect(i * bw, (36 * dpr - h) / 2, bw * 0.6, h); });
}

/* ---------- Explorar ---------- */
function viewExplorar() {
  const list = searchPacks(market);
  app.innerHTML = `
    <section class="page-head band"><h1>Explorar packs</h1>
      <p>Packs de stickers con sonido. Toca un sticker dentro del pack para escucharlo antes de comprar.</p></section>
    <section class="sec">
      ${chips(EXPLORE_CATS, market.cat, "cat")}
      <div class="toolbar"><span class="mut" id="resCount">${list.length} ${list.length === 1 ? "pack" : "packs"}${market.q ? ` para “${esc(market.q)}”` : ""}</span>
        <label class="sortl" for="sort">Ordenar<select id="sort"><option value="destacados">Destacados</option><option value="nuevos">Nuevos primero</option><option value="precio_asc">Precio: menor a mayor</option><option value="precio_desc">Precio: mayor a menor</option></select></label></div>
      <div class="pack-grid" id="packGrid">${list.map(packCard).join("") || `<p class="empty">No encontramos packs${market.q ? ` para “${esc(market.q)}”` : ""}. Prueba con otra palabra o categoría.</p>`}</div>
    </section>`;
  $("#sort").value = market.sort;
}

/* ---------- Ficha de pack ---------- */
function viewPack(id) {
  const p = packById(id); if (!p) return (location.hash = "#explorar");
  const c = creatorById(p.creator), inCart = cart.includes(p.id);
  const more = PACKS.filter((x) => x.id !== p.id && (x.cat === p.cat || x.creator === p.creator)).slice(0, 4);
  app.innerHTML = `
    <nav class="crumbs"><a href="#explorar">${icon("back", 16)}Explorar packs</a></nav>
    <section class="pack-page">
      <div class="pp-main">
        <div class="pp-stickers" style="--bgc:${p.bg};view-transition-name:pk-${p.id}"><div class="stickers">${p.stickers.map((s) => stickerTile(s)).join("")}</div>
          <p class="tap-hint">${icon("audio", 16)}Toca un sticker para oír su sonido de muestra</p></div>
        <div class="pp-desc"><h2>Qué incluye</h2><p>${esc(p.desc)}</p>
          <ul class="incl">
            <li>${icon("check", 18)}${p.stickers.length} stickers animados en WebP de 512 × 512 px</li>
            <li>${icon("check", 18)}Una versión en video con el sonido incluido, por sticker</li>
            <li>${icon("check", 18)}El audio de cada sticker en un archivo aparte (M4A)</li>
          </ul>
          <p class="mut small">Clips y sonidos de muestra de Mixkit (licencia gratuita), mientras la tienda está en construcción. WhatsApp aún no tiene compatibilidad comprobada con sonido dentro del sticker, por eso animación y audio se entregan por separado.</p></div>
      </div>
      <aside class="pp-buy">
        <span class="chip-s">${esc(p.cat)}</span>${p.nuevo ? `<span class="tag-new inline">Nuevo</span>` : ""}
        <h1>${esc(p.name)}</h1>
        <a class="by" href="#creador/${c.id}"><span class="av" style="background:${c.color}">${c.emoji}</span>${esc(c.name)}</a>
        <div class="price big">${money(p.price)}</div><div class="mut">${p.stickers.length} stickers · pago único</div>
        <button class="btn xl block" data-add="${p.id}" ${inCart ? "disabled" : ""}>${icon("cart", 20)}${inCart ? "En el carrito" : "Añadir al carrito"}</button>
        ${inCart ? `<a class="btn xl sec block" href="#carrito">Ir al carrito</a>` : ""}
        <p class="mut small">${payOn() ? `${icon("lock", 14)} Pago con tarjeta en la página segura${payAt()}.` : `${icon("info", 14)} Pago de demostración: aún no se cobra.`}</p>
      </aside>
    </section>
    ${more.length ? `<section class="sec"><h2>Más como este</h2><div class="pack-grid">${more.map(packCard).join("")}</div></section>` : ""}`;
}

/* ---------- Creadores ---------- */
function creatorStats(c) { const ps = PACKS.filter((p) => p.creator === c.id); return { ps, st: ps.reduce((a, p) => a + p.stickers.length, 0) }; }
function viewCreador(id) {
  const c = creatorById(id); if (!c) return (location.hash = "#creadores");
  const { ps, st } = creatorStats(c);
  app.innerHTML = `
    <nav class="crumbs"><a href="#creadores">${icon("back", 16)}Para creadores</a></nav>
    <section class="profile">
      <span class="av xl" style="background:${c.color}">${c.emoji}</span>
      <div><h1>${esc(c.name)} <span class="chip-s">Perfil de ejemplo</span></h1><div class="mut">${esc(c.handle)}</div><p>${esc(c.bio)}</p>
        <div class="stats"><div><strong>${ps.length}</strong><span>packs</span></div><div><strong>${st}</strong><span>stickers</span></div></div></div>
    </section>
    <section class="sec"><h2>Packs de ${esc(c.name)}</h2><div class="pack-grid">${ps.map(packCard).join("")}</div></section>`;
}
function viewCreadores() {
  app.innerHTML = `
    <section class="page-head band"><h1>Para creadores</h1>
      <p class="lead2">Crea stickers con sonido a partir de tus videos y llévalos a WhatsApp. Todo funciona en tu navegador.</p>
      <div class="cta"><a class="btn xl" href="#studio">${icon("sparkle", 22)}Abrir el Sticker Studio</a></div></section>
    <section class="sec cols3">
      <div class="info-card">${icon("video", 28)}<h2>Hoy puedes</h2><ul><li>Convertir un clip en sticker animado (WebP) o en video con sonido</li><li>Recortar el tramo, encuadrar y añadir texto</li><li>Exportar el audio por separado (WAV)</li></ul></div>
      <div class="info-card">${icon("lock", 28)}<h2>Privado por diseño</h2><ul><li>Tus clips no salen de tu dispositivo</li><li>Sin cuenta ni subida a servidores</li></ul></div>
      <div class="info-card soon">${icon("coin", 28)}<h2>Todavía no disponible</h2><ul><li>Publicar y vender tus packs en el marketplace</li><li>Cuentas, cobros y estadísticas de ventas</li></ul><span class="mut small">Requiere servidor y pasarela de pago; no está construido.</span></div>
    </section>
    <section class="sec"><div class="sec-head"><h2>Perfiles de ejemplo</h2><span class="mut">Así se verá el catálogo de cada creador</span></div>
      <div class="creator-grid">${CREATORS.map((c) => { const { ps, st } = creatorStats(c); return `
        <a class="creator-card" href="#creador/${c.id}"><span class="av xl" style="background:${c.color}">${c.emoji}</span>
          <div><strong>${esc(c.name)}</strong><span class="mut">${esc(c.handle)} · ${ps.length} packs · ${st} stickers</span><p>${esc(c.bio)}</p></div></a>`; }).join("")}</div></section>`;
}

/* ---------- Carrito y entrega ---------- */
function viewCarrito() {
  const items = cart.map(packById).filter(Boolean), total = items.reduce((a, p) => a + p.price, 0), saved = store.get("buyer", {});
  const real = payOn(), waiting = real ? pendingPayments() : [];
  app.innerHTML = `
    <section class="page-head band"><h1>Carrito</h1></section>
    ${waiting.length ? `<div class="notice">${icon("info", 16)}<span><strong>Tienes un pago en curso.</strong> Si ya pagaste, <a href="#pago/${waiting[waiting.length - 1]}">comprueba tu pago</a> para recibir tus packs.</span></div>` : ""}
    ${items.length ? `<section class="cart-grid">
      <div class="dt-wrap"><table class="dt"><caption class="sr">Packs en tu carrito</caption>
        <thead><tr><th scope="col">Pack</th><th scope="col" class="num">Precio</th><th scope="col"><span class="sr">Quitar</span></th></tr></thead>
        <tbody>${items.map((p) => `
          <tr><td><div class="dt-pack"><span class="mini-cover" style="--bgc:${p.bg}"><img alt="" src="${mini(p.stickers[0])}"></span>
            <div><strong>${esc(p.name)}</strong><div class="mut small">${p.stickers.length} stickers</div></div></div></td>
            <td class="num price">${money(p.price)}</td>
            <td class="act"><button type="button" class="btn ghost sm" data-del="${p.id}" aria-label="Quitar ${esc(p.name)}">${icon("trash", 16)}</button></td></tr>`).join("")}</tbody>
        <tfoot><tr><th scope="row">Total</th><td class="num price">${money(total)}</td><td></td></tr></tfoot></table></div>
      <form class="card" id="checkout"><h2>Tus datos</h2>
        <label class="lbl" for="ckEmail">${real ? "Correo del pedido" : "Correo (para el recibo)"}</label><input id="ckEmail" name="email" type="email" required autocomplete="email" placeholder="tu@correo.com" value="${esc(saved.email || "")}">
        <label class="lbl" for="ckPhone">${real ? "Tu número de WhatsApp (opcional; se queda en tu dispositivo)" : "Tu número de WhatsApp con código de país"}</label><input id="ckPhone" name="phone" inputmode="tel" ${real ? "" : "required"} autocomplete="tel" placeholder="+57 300 123 4567" value="${esc(saved.phone || "")}">
        ${real
          ? `<div class="notice">${icon("lock", 16)}<span><strong>Pago seguro${payBy()}.</strong> Al pagar te llevamos a la página de pago${payAt()}: StickerSound no ve ni guarda los datos de tu tarjeta. Al volver, tus packs aparecen aquí.</span></div>
        <p class="notice err" id="payMsg" role="alert" hidden></p>
        <button class="btn xl block">Pagar · ${money(total)}</button>`
          : `<div class="notice warn">${icon("info", 16)}<span><strong>Pago de demostración.</strong> No se cobra nada y el pedido se guarda solo en este navegador. Para cobrar de verdad hace falta una pasarela de pago y un servidor.</span></div>
        <button class="btn xl block">Confirmar pedido de prueba · ${money(total)}</button>`}</form>
    </section>` : `<div class="card empty">Tu carrito está vacío. <a href="#explorar">Explorar packs</a></div>`}`;
}
/* Dentro de la app: cómo añadir el pack. En el navegador: qué falta y dónde conseguirlo (sin simular nada). */
function waIntro() {
  if (nativeApp()) {
    const w = nativeCall("info").whatsapp || {};
    return `<section class="card"><h2>Añadir el pack a tu WhatsApp</h2>
      <p>${w.consumer || w.business ? "Toca «Añadir pack a WhatsApp» en cada pack: WhatsApp te preguntará y el pack quedará en tu teclado de stickers." : "No encontramos WhatsApp en este teléfono. Instálalo para poder añadir los packs."}</p>
      <p class="mut small">Los stickers de un pack añadido así son imágenes, sin sonido. El audio de cada sticker se envía o se guarda aparte con «Video con sonido» o «Audio».</p></section>`;
  }
  return `<section class="card"><h2>¿Quieres el pack completo en tu WhatsApp?</h2>
    <p>Con la app de StickerSound para Android, el pack se añade a WhatsApp con un botón, como en las apps de stickers. Desde el navegador solo se pueden enviar los stickers sueltos.</p>
    <a class="btn" href="#android">${icon("download", 18)}Ver la app para Android</a></section>`;
}
function viewEntrega(arg = "") {
  const [rawId] = arg.split("."), known = Object.hasOwn(getOrders(), rawId) ? getOrders()[rawId] : null;
  if (known && !known.real) return renderEntrega(rawId, known, false); // pedido de demostración, solo en este navegador
  const o = payOn() && orderArg(arg, known);
  if (!o) { app.innerHTML = `<div class="card empty">Pedido no encontrado. <a href="#explorar">Volver al catálogo</a></div>`; return; }
  const { id: orderId, token } = o;
  // Pedido real: el servidor confirma el pago y dice qué packs entregar.
  app.innerHTML = `<section class="page-head band"><h1>Comprobando tu pedido</h1></section><section class="card" role="status" id="payState"><p>Un momento…</p></section>`;
  payCall("order-status", { order_id: orderId, token }).then((r) => {
    if (!$("#payState")) return; // se salió de esta pantalla
    if (r.status === "pending") return (location.hash = `#pago/${orderId}.${token}`);
    if (r.status !== "paid") return payCard(r.status, orderId);
    renderEntrega(orderId, saveOrder(orderId, { real: true, token, packs: r.packs, paid: true }), true);
  }).catch((e) => {
    if (!$("#payState")) return;
    if (e.status === 404) return payCard("not_found");
    app.innerHTML = `<div class="card empty">No pudimos comprobar tu pedido. Revisa tu conexión y <a href="${entregaHref(orderId, token)}">vuelve a intentarlo</a>.</div>`;
  });
}
function renderEntrega(orderId, order, real) {
  const packs = order.packs.map(packById).filter(Boolean);
  const pageLink = real ? `${location.origin}${location.pathname}${entregaHref(orderId, order.token)}` : location.href;
  app.innerHTML = `
    <section class="page-head band"><h1>¡Gracias!</h1><p>Pedido <strong>${esc(orderId)}</strong>${order.email ? ` · ${esc(order.email)}` : ""} · ${real ? "pago confirmado" : "pedido de demostración"}</p></section>
    <section class="card"><h2>Guarda esta página en tu WhatsApp</h2>
      <a class="btn xl block" href="${waLink(order.phone, `Mis stickers StickerSound (pedido ${orderId}): ${pageLink}`)}" target="_blank" rel="noopener">Enviar el enlace a mi chat de WhatsApp</a>
      <p class="mut small">${real ? "Este enlace es tu llave: con él recuperas tus packs desde cualquier dispositivo. No lo compartas." : "Abre tu chat contigo mismo con el enlace de esta página, para volver cuando quieras desde el móvil."}</p></section>
    ${waIntro()}
    ${packs.map((p) => `
    <section class="card"><div class="line nb"><div class="grow"><h2>${esc(p.name)}</h2><span class="mut">${p.stickers.length} stickers</span></div>
      <button class="btn ${nativeApp() ? "sec" : ""}" data-allwebp="${p.id}">${icon("share", 18)}Enviar todo el pack</button></div>
      ${nativeApp() ? `<div class="wa-row"><button class="btn" data-wapack="${p.id}">${icon("check", 18)}Añadir pack a WhatsApp</button><p class="wa-msg" id="wa-${p.id}" role="status"></p></div>` : ""}
      <div class="stickers deliver">${p.stickers.map((s) => stickerTile(s, `
        <div class="actions"><button class="btn sm" data-vid="${s.id}">Video con sonido</button><button class="btn sec sm" data-webp="${s.id}">Sticker</button><button class="btn sec sm" data-wav="${s.id}">Audio</button></div>`)).join("")}</div></section>`).join("")}
    <div class="notice">${icon("info", 16)}<span>Cada sticker se genera en tu navegador. El sonido va en el video o en el audio, nunca dentro del WebP: WhatsApp aún no tiene compatibilidad comprobada con sonido dentro del sticker.</span></div>`;
}

/* ---------- App para Android ---------- */
const APK_DIR = "downloads/";
/* Traer un video de TikTok (u otra app): con su botón oficial «Guardar video» y luego compartirlo con StickerSound.
   No se descargan videos desde enlaces: TikTok no lo permite y haría falta un servidor. */
function viewTraer() {
  const inApp = nativeApp(), got = sharedIn && sharedIn.kind !== "video" ? sharedIn : null;
  if (got) sharedDone();
  let host = ""; try { host = got && got.url ? new URL(got.url).hostname : ""; } catch (e) { /* enlace raro: sin dominio */ }
  const recv = !got ? "" : got.kind === "error" ? `<div class="notice err" id="sharedMsg">${icon("info", 16)}<span>${esc(got.error)}</span></div>`
    : got.tiktok ? `<div class="notice" id="sharedMsg">${icon("info", 16)}<span>Recibimos un <strong>enlace</strong> de TikTok. StickerSound no descarga videos desde enlaces (TikTok no lo permite), pero se hace en dos toques: ábrelo, toca <strong>Compartir → Guardar video</strong> y comparte ese video con StickerSound.</span></div>
       <a class="btn xl" id="openTikTok" href="${esc(got.url)}" target="_blank" rel="noopener noreferrer">${icon("video", 22)}Abrir en TikTok</a>`
    : `<div class="notice warn" id="sharedMsg">${icon("info", 16)}<span>Recibimos un enlace de ${esc(host || "otra web")}. No descargamos videos desde enlaces: guarda el video en tu teléfono y compártelo con StickerSound, o elígelo en el editor.</span></div>`;
  const step = (n, t, d) => `<div class="step"><span class="step-n" aria-hidden="true">0${n}</span><div><strong>${t}</strong><span>${d}</span></div></div>`;
  app.innerHTML = `
    <section class="page-head band"><h1>Convierte un TikTok en sticker</h1>
      <p class="lead2">Usa el botón oficial de TikTok para guardar el video y ábrelo en StickerSound: elige los 3 segundos, añade texto y listo, con su sonido.</p></section>
    <section class="sec traer">${recv}
      <h2>${inApp ? "Con la app (Android)" : "Con la app de Android"}</h2>
      <div class="steps steps3">
        ${step(1, "Guarda el video en TikTok", "Toca <b>Compartir</b> (la flecha) y luego <b>Guardar video</b>.")}
        ${step(2, "Compártelo con StickerSound", "En la notificación de descarga o en tu Galería toca <b>Compartir → Hacer sticker</b>.")}
        ${step(3, "Se abre en el editor", "Elige el tramo, añade texto y envíalo a WhatsApp.")}
      </div>
      ${inApp ? "" : `<p class="mut">¿No tienes la app? <a href="#android">Descárgala para Android</a>.</p>`}
      <h2>Sin la app (iPhone o computadora)</h2>
      <div class="steps steps3">
        ${step(1, "Guarda el video en TikTok", "<b>Compartir → Guardar video</b>. Queda en tus Fotos o Descargas.")}
        ${step(2, "Abre el editor", "Toca <b>Crear sticker → Elegir clip o video</b> y elige el video guardado.")}
        ${step(3, "Genera el sticker", "Todo se procesa en tu teléfono: el video no se sube a ningún servidor.")}
      </div>
      <a class="btn xl" href="#studio">${icon("sparkle", 22)}Abrir el editor</a>
      <ul class="mut small traer-notes">
        <li>Si TikTok no muestra «Guardar video», su autor desactivó las descargas: ese video no se puede usar.</li>
        <li>El video guardado lleva la marca de agua de TikTok; con <b>Recortar</b> puedes dejarla fuera del cuadro.</li>
        <li>Usa solo videos que tengas derecho a usar. Los stickers hechos con videos de otras personas son para tu uso personal, no para vender.</li>
      </ul>
    </section>`;
}
function viewAndroid() {
  const inApp = nativeApp();
  app.innerHTML = `
    <section class="page-head band"><h1>App para Android</h1>
      <p class="lead2">Añade los packs a WhatsApp con un botón, igual que las apps de stickers: quedan en tu teclado de stickers.</p></section>
    ${inApp ? `<div class="notice">${icon("check", 16)}<span>Ya estás usando la app de StickerSound.</span></div>` : `
    <section class="card apk"><h2>Descargar</h2>
      <p class="mut" id="apkMeta">Buscando la última versión…</p>
      <code class="apk-hash" id="apkHash" hidden></code>
      <a class="btn xl" id="apkBtn" href="${APK_DIR}stickersound.apk" download hidden>${icon("download", 22)}Descargar la app (APK)</a>
      <p class="mut small">Es un archivo APK: se instala fuera de Google Play. Android pedirá permiso para instalar desde este navegador.</p></section>`}
    <section class="sec cols3">
      <div class="info-card">${icon("download", 28)}<h2>Cómo se instala</h2><ol>
        <li>Descarga el APK desde esta página en tu teléfono Android.</li>
        <li>Ábrelo. Si Android lo pide, permite «instalar apps desconocidas» a tu navegador.</li>
        <li>Abre StickerSound, haz un pedido de prueba y, en la entrega, toca «Añadir pack a WhatsApp».</li></ol></div>
      <div class="info-card">${icon("share", 28)}<h2>Qué hace</h2><ul>
        <li>Muestra esta misma web dentro de la app.</li>
        <li>Añade los packs a WhatsApp o WhatsApp Business con la API oficial de apps de stickers.</li>
        <li>Comparte y guarda los archivos desde la app (se guardan en Descargas/StickerSound).</li>
        <li>Aparece en «Compartir» como <b>Hacer sticker</b>: un video que guardaste de TikTok o de tu galería se abre directo en el editor. <a href="#traer">Cómo traer un TikTok</a>.</li>
        <li>Todo se procesa en el teléfono: tus clips no se suben a ningún servidor.</li></ul></div>
      <div class="info-card soon">${icon("info", 28)}<h2>Límites de esta versión</h2><ul>
        <li>Versión de prueba: aún sin validar en teléfonos reales con WhatsApp.</li>
        <li>Solo Android. En iPhone haría falta una app de iOS (se compila con un Mac y una cuenta de desarrollador de Apple) y no existe todavía.</li>
        <li>Los packs añadidos así son imágenes sin sonido: la interfaz oficial de WhatsApp para apps de stickers no incluye audio. El sonido se entrega aparte.</li></ul></div>
    </section>`;
  if (!inApp) paintApkInfo();
}
async function paintApkInfo() {
  try {
    const r = await fetch(APK_DIR + "latest.json", { cache: "no-store" });
    if (!r.ok) throw new Error("sin publicar");
    const j = await r.json(), meta = $("#apkMeta"), hash = $("#apkHash"), btn = $("#apkBtn");
    if (!meta) return; // se salió de la página mientras cargaba
    meta.textContent = `Versión ${j.version} · ${j.bytes < 1048576 ? Math.round(j.bytes / 1024) + " KB" : (j.bytes / 1048576).toFixed(1) + " MB"}`;
    hash.textContent = "SHA-256 " + j.sha256; hash.hidden = false; btn.hidden = false;
  } catch (e) {
    const meta = $("#apkMeta"); if (meta) meta.textContent = "El archivo de la app todavía no está publicado en esta web.";
  }
}
