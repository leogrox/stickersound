/* Router y eventos globales. */

const ROUTES = {
  inicio: viewInicio, explorar: viewExplorar, pack: viewPack, creador: viewCreador, creadores: viewCreadores,
  studio: viewStudio, carrito: viewCarrito, pago: viewPago, entrega: viewEntrega, android: viewAndroid,
};
const ALIAS = { tienda: "explorar", crear: "studio", "": "inicio" };

function route() {
  const [raw, arg] = location.hash.slice(1).split("/");
  const view = ROUTES[ALIAS[raw] || raw] ? ALIAS[raw] || raw : "inicio";
  if (view !== "studio" && studioCleanup) studioCleanup();
  document.body.dataset.view = view;
  setActiveNav(view);
  ROUTES[view](arg);
  window.scrollTo(0, 0);
}
const bounce = (el) => { el.classList.remove("bounce"); void el.offsetWidth; el.classList.add("bounce"); };

document.addEventListener("click", async (e) => {
  const t = e.target.closest("[data-hcat],[data-cat],[data-play],[data-add],[data-del],[data-webp],[data-allwebp],[data-vid],[data-wav],[data-wapack]");
  if (!t) return;
  const d = t.dataset;
  if (d.hcat) { market.homeCat = d.hcat; viewInicio(); }
  else if (d.cat) { market.cat = d.cat; viewExplorar(); }
  else if (d.play) { const s = stickerById(d.play); bounce(t); playSamples(synth(s.sound)); }
  else if (d.add) { addToCart(d.add); viewPack(d.add); }
  else if (d.del) { cart = cart.filter((x) => x !== d.del); saveCart(); viewCarrito(); }
  else if (d.wapack) runAddPack(t, d.wapack);
  else if (d.webp) { const s = stickerById(d.webp); shareFiles([new File([await stickerWebp(s)], s.id + ".webp", { type: "image/webp" })]); }
  else if (d.wav) { const s = stickerById(d.wav); shareFiles([new File([wavBlob(synth(s.sound))], s.id + ".wav", { type: "audio/wav" })]); }
  else if (d.allwebp) {
    const p = packById(d.allwebp);
    shareFiles(await Promise.all(p.stickers.map(async (s) => new File([await stickerWebp(s)], s.id + ".webp", { type: "image/webp" }))), p.name);
  } else if (d.vid) {
    const s = stickerById(d.vid), label = t.textContent; t.disabled = true; t.textContent = "Creando…";
    try { await shareFiles([await stickerVideo(s, synth(s.sound), SR, s.id)]); }
    catch (err) { toast("No se pudo crear el video: " + err.message); }
    finally { t.disabled = false; t.textContent = label; }
  }
});
document.addEventListener("change", (e) => { if (e.target.id === "sort") { market.sort = e.target.value; viewExplorar(); } });

document.addEventListener("submit", (e) => {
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
