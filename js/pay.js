"use strict";
/* Pasarela de pago. Habla con las funciones create-checkout y order-status (supabase/functions). El cobro lo hace
   el proveedor de pagos (Polar o Stripe) en su propia página: aquí nunca se ve ni se guarda una tarjeta. Si
   CONFIG.payApi está vacío, nada de esto se usa y la tienda sigue siendo de demostración. */

const payOn = () => !!CONFIG.payApi;
const payBy = () => (CONFIG.payName ? ` con ${esc(CONFIG.payName)}` : ""); // «Pago seguro con Polar»
const payAt = () => (CONFIG.payName ? ` de ${esc(CONFIG.payName)}` : ""); // «la página de pago de Polar»
const PAY_POLL_MS = 2500, PAY_POLL_MAX = 36; // ~90 s esperando el aviso del proveedor
const PAY_PENDING_MS = 24 * 3600e3; // un pago en curso se ofrece para comprobar durante un día

const PAY_ERRORS = {
  invalid_email: "Revisa tu correo.",
  invalid_items: "Tu carrito tiene algo que no podemos cobrar. Quita los packs y vuelve a añadirlos.",
  unknown_pack: "Un pack de tu carrito ya no está a la venta. Quítalo e inténtalo otra vez.",
  too_many_pending: "Tienes varios pagos sin terminar. Termina alguno o espera unos minutos.",
  provider_error: "No pudimos abrir la página de pago. Inténtalo de nuevo en un momento.",
  not_configured: "El pago todavía no está activado en esta web.",
  network: "No hay conexión con el servidor de pagos. Revisa tu internet e inténtalo de nuevo.",
};
const payMsg = (e) => PAY_ERRORS[e.code] || `No pudimos iniciar el pago${e.status ? ` (error ${e.status})` : ""}. Inténtalo de nuevo.`;

async function payCall(fn, body) {
  let res;
  try {
    res = await fetch(`${CONFIG.payApi.replace(/\/+$/, "")}/${fn}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (e) { throw Object.assign(new Error("red"), { code: "network" }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `http_${res.status}`), { code: data.error, status: res.status });
  return data;
}

/* Lo que viene en la dirección (#pago/…, #entrega/…) no es de fiar: solo se usa si tiene la forma exacta de un pedido y su llave. */
const ORDER_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, KEY_RE = /^[A-Za-z0-9_-]{43}$/;
function orderArg(arg, saved) {
  const [id = "", urlToken = ""] = String(arg).split(".");
  const token = urlToken || (saved && saved.token) || "";
  return ORDER_RE.test(id) && KEY_RE.test(token) ? { id, token, fromUrl: !!urlToken } : null;
}

/* Pedidos de este navegador: { id: { packs, email, phone, at, real?, token?, paid? } }. El token es la llave del pedido. */
const getOrders = () => store.get("orders", {});
function saveOrder(id, patch) { const all = getOrders(); all[id] = { ...all[id], ...patch }; store.set("orders", all); return all[id]; }
const entregaHref = (id, token) => `#entrega/${id}.${token}`;
const pendingPayments = () => Object.entries(getOrders())
  .filter(([id, o]) => ORDER_RE.test(id) && o.real && KEY_RE.test(o.token) && !o.paid && Date.now() - Date.parse(o.at) < PAY_PENDING_MS)
  .map(([id]) => id);

/* Carrito → página de pago del proveedor. */
async function startCheckout(form) {
  const fd = new FormData(form), email = String(fd.get("email")).trim(), phone = String(fd.get("phone") || "").replace(/\D/g, "");
  const btn = form.querySelector("button.xl"), msg = $("#payMsg"), label = btn.textContent;
  btn.disabled = true; btn.textContent = "Abriendo la página de pago…"; msg.hidden = true;
  store.set("buyer", { email, phone });
  try {
    const r = await payCall("create-checkout", { email, packs: [...cart] });
    saveOrder(r.order_id, { real: true, token: r.token, packs: [...cart], email, phone, at: new Date().toISOString() });
    location.assign(r.checkout_url);
  } catch (e) {
    msg.textContent = payMsg(e); msg.hidden = false;
    btn.disabled = false; btn.textContent = label;
  }
}
// Si se vuelve con «Atrás» desde la página de pago, el botón no debe quedar bloqueado.
window.addEventListener("pageshow", (e) => { if (e.persisted && location.hash === "#carrito") viewCarrito(); });

/* ---------- #pago/<pedido>.<token>: espera la confirmación del proveedor ---------- */
let payRun = 0;
function viewPago(arg = "") {
  if (arg === "cancelado") { toast("Pago cancelado: tu carrito sigue como estaba"); location.replace("#carrito"); return; }
  const [rawId] = arg.split("."), o = payOn() && orderArg(arg, Object.hasOwn(getOrders(), rawId) ? getOrders()[rawId] : null);
  if (!o) return payCard("not_found");
  const { id: orderId, token } = o;
  if (o.fromUrl) saveOrder(orderId, { real: true, token, at: (getOrders()[orderId] || {}).at || new Date().toISOString() }); // volver en otro navegador
  payCard("pending");
  pollOrder(orderId, token, ++payRun);
}
async function pollOrder(orderId, token, run, tries = 0) {
  if (run !== payRun || !$("#payState")) return; // se salió de esta pantalla
  try {
    const r = await payCall("order-status", { order_id: orderId, token });
    if (run !== payRun || !$("#payState")) return;
    if (r.status === "paid") {
      saveOrder(orderId, { real: true, token, packs: r.packs, paid: true });
      cart = cart.filter((id) => !r.packs.includes(id)); saveCart();
      return location.replace(entregaHref(orderId, token));
    }
    if (r.status !== "pending") return payCard(r.status, orderId);
  } catch (e) {
    if (e.status === 404) return payCard("not_found");
    // sin conexión o error del servidor: se sigue intentando
  }
  if (tries + 1 >= PAY_POLL_MAX) return payCard("slow", orderId, token);
  setTimeout(() => pollOrder(orderId, token, run, tries + 1), PAY_POLL_MS);
}

const PAY_CARDS = {
  pending: ["Confirmando tu pago", "Esperando la confirmación del pago. No cierres esta página ni pagues otra vez.", true],
  slow: ["Todavía no llega la confirmación", "Si ya pagaste, no vuelvas a pagar: a veces la confirmación tarda unos minutos. Pulsa «Comprobar de nuevo».", false],
  failed: ["El pago no se completó", "Puedes volver al carrito e intentarlo otra vez.", false],
  expired: ["La página de pago caducó", "No se completó ningún pago. Puedes volver al carrito e intentarlo otra vez.", false],
  refunded: ["Pedido reembolsado", "Este pedido fue reembolsado y ya no da acceso a los packs.", false],
  review: ["Tu pago necesita una revisión", "Recibimos el pago pero hay que revisarlo a mano antes de entregar los packs.", false],
  not_found: ["No encontramos este pedido", "El enlace está incompleto o el pedido no existe.", false],
};
function payCard(state, orderId, token) {
  const [title, text, busy] = PAY_CARDS[state] || PAY_CARDS.not_found;
  const contact = state === "review" && CONFIG.supportEmail ? ` Escríbenos a <a href="mailto:${esc(CONFIG.supportEmail)}">${esc(CONFIG.supportEmail)}</a>.` : "";
  const code = orderId && state !== "pending" ? `<p class="mut small">Número de pedido: <code>${esc(orderId)}</code></p>` : "";
  const retry = state === "slow" ? `<button type="button" class="btn" id="payRetry">Comprobar de nuevo</button>` : "";
  const back = state === "pending" || state === "slow" ? "" : `<a class="btn" href="#${state === "review" || state === "refunded" ? "explorar" : "carrito"}">${state === "review" || state === "refunded" ? "Volver al catálogo" : "Volver al carrito"}</a>`;
  app.innerHTML = `
    <section class="page-head band"><h1>${title}</h1></section>
    <section class="card" id="payState" role="status" aria-live="polite">
      <p>${text}${contact}</p>
      ${busy ? `<div class="bar-ind" aria-hidden="true"><i></i></div>` : ""}${code}${retry}${back}
    </section>`;
  if (state === "slow") $("#payRetry").addEventListener("click", () => { payCard("pending"); pollOrder(orderId, token, ++payRun); });
  document.title = `${title} · StickerSound`;
}
