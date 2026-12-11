/* Router y eventos globales. */

const ROUTES = {
  inicio: viewInicio, explorar: viewExplorar, pack: viewPack, creador: viewCreador, creadores: viewCreadores,
  studio: viewStudio, carrito: viewCarrito, pago: viewPago, entrega: viewEntrega, android: viewAndroid, traer: viewTraer,
};
const ALIAS = { tienda: "explorar", crear: "studio", tiktok: "traer", "": "inicio" };

let lastTap = -1e9;
document.addEventListener("click", (e) => { if (e.target.closest?.('a[href^="#"], [data-q]')) lastTap = performance.now(); }, true);
const heroSubmit = () => (lastTap = performance.now());
function route() {
  const [raw, arg] = location.hash.slice(1).split("/");
  const view = ROUTES[ALIAS[raw] || raw] ? ALIAS[raw] || raw : "inicio";
  const go = () => {
    if (view !== "studio" && studioCleanup) studioCleanup();
    document.body.dataset.view = view;
    setActiveNav(view);
    ROUTES[view](arg);
    window.scrollTo({ top: 0, behavior: "instant" }); // sin desplazamiento suave: la transición captura la página ya arriba
  };
  // Transición «morph» entre páginas (View Transitions): la portada de un pack se transforma en su ficha.
  // Solo cuando el cambio viene de un toque en un enlace; redirecciones, atrás/adelante, primera carga, editor
  // o movimiento reducido cambian al instante.
  const prev = document.body.dataset.view, byTap = performance.now() - lastTap < 600;
  lastTap = -1e9;
  if (!byTap || !document.startViewTransition || !prev || prev === "studio" || view === "studio" || matchMedia("(prefers-reduced-motion: reduce)").matches) return go();
  const t = document.startViewTransition(go);
  t.ready.catch(() => {}); t.finished.catch(() => {});
}
const heroSearch = (q) => { market.q = q.trim(); market.cat = "Todos"; $("#q").value = market.q; location.hash = "#explorar"; };
const bounce = (el) => { el.classList.remove("bounce"); void el.offsetWidth; el.classList.add("bounce"); };

document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-hcat],[data-cat],[data-q],[data-play],[data-add],[data-del],[data-webp],[data-allwebp],[data-vid],[data-wav],[data-wapack]");
  if (!t) return;
  const d = t.dataset;
  if (d.hcat) { market.homeCat = d.hcat; viewInicio(); }
  else if (d.cat) { market.cat = d.cat; viewExplorar(); }
  else if (d.q) heroSearch(d.q);
  else if (d.play) { const s = stickerById(d.play); bounce(t); playClip(s); }
  else if (d.add) { addToCart(d.add); viewPack(d.add); }
  else if (d.del) { cart = cart.filter((x) => x !== d.del); saveCart(); viewCarrito(); }
  else if (d.wapack) runAddPack(t, d.wapack);
  else if (d.webp) shareFiles([await clipFile(stickerById(d.webp), "webp")]);
  else if (d.wav) shareFiles([await clipFile(stickerById(d.wav), "m4a")]);
  else if (d.allwebp) {
    const p = packById(d.allwebp);
    shareFiles(await Promise.all(p.stickers.map((s) => clipFile(s, "webp"))), p.name);
  } else if (d.vid) {
    const s = stickerById(d.vid), label = t.textContent; t.disabled = true; t.textContent = "Preparando…";
    try { await shareFiles([await clipFile(s, "mp4")]); }
    catch (err) { toast("No se pudo crear el video: " + err.message); }
    finally { t.disabled = false; t.textContent = label; }
  }
});
document.addEventListener("change", (e) => { if (e.target.id === "sort") { market.sort = e.target.value; viewExplorar(); } });

document.addEventListener("submit", (e) => {
  if (e.target.id === "heroSearch") { e.preventDefault(); heroSubmit(); heroSearch($("#hq").value); return; }
  if (e.target.id === "searchForm") { e.preventDefault(); market.q = $("#q").value.trim(); market.cat = "Todos"; location.hash === "#explorar" ? viewExplorar() : (location.hash = "#explorar"); return; }
  if (e.target.id !== "checkout") return;
  e.preventDefault();
  if (payOn()) return startCheckout(e.target);
  const fd = new FormData(e.target), email = fd.get("email"), phone = String(fd.get("phone")).replace(/\D/g, "");
  if (phone.length < 8) return toast("Revisa tu número de WhatsApp");
  store.set("buyer", { email, phone });
  const id = "SS" + Date.now().toString(36).toUpperCase();
  const orders = store.get("orders", {}); orders[id] = { packs: [...cart], email, phone, at: new Date().toISOString() }; store.set("orders", orders);
  cart = []; saveCart(); location.hash = "#entrega/" + id;
});
// Búsqueda en vivo mientras se escribe.
let qTimer;
document.addEventListener("input", (e) => {
  if (e.target.id !== "q") return;
  clearTimeout(qTimer); qTimer = setTimeout(() => { market.q = e.target.value.trim(); market.cat = "Todos"; if (location.hash === "#explorar") viewExplorar(); }, 180);
});
window.addEventListener("hashchange", route);

// El proveedor de pagos vuelve a la web con ?pago=<pedido>.<token> (o ?pago=cancelado): se pasa a la ruta #pago
// y se quita el token de la dirección.
{ const back = new URLSearchParams(location.search).get("pago");
  if (back && /^[A-Za-z0-9_.-]{1,120}$/.test(back)) history.replaceState(null, "", `${location.pathname}#pago/${back}`); }

renderChrome();
saveCart();
route();
checkShared(); // la app pudo abrirse desde «Compartir» de otra app
