/* Adaptador de Stripe: firma, traducción de eventos y petición de pago.
   Las pruebas «contra la librería oficial» comparan con el paquete npm `stripe` (instalado fuera del proyecto,
   en NODE_PATH) y se saltan, avisando, si no está.
   Uso:  NODE_PATH=<carpeta con stripe> node --test tests/pay-stripe.test.mjs */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import http from "node:http";
import { test } from "node:test";
import { SignatureError } from "../supabase/functions/_shared/core.mjs";
import { ProviderError, mapStripeEvent, stripeProvider, verifyStripeSignature } from "../supabase/functions/_shared/stripe.mjs";
import { requireOptional } from "./pay-harness.mjs";

const SECRET = "whsec_unit_test";
const NOW = 1_800_000_000; // segundos
const sign = (payload, t = NOW, secret = SECRET) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${payload}`).digest("hex")}`;
const StripeLib = requireOptional("stripe");
const needLib = StripeLib ? {} : { skip: "falta el paquete npm stripe en NODE_PATH" };

/* ---------- firma ---------- */
test("firma: acepta la correcta y rechaza cualquier variación", async () => {
  const body = '{"id":"evt_1"}';
  const v = (header, payload = body, secret = SECRET, nowSec = NOW) => verifyStripeSignature({ payload, header, secret, nowSec });
  assert.equal(await v(sign(body)), true);
  assert.equal(await v(sign(body), body + " "), false, "un espacio de más en el cuerpo");
  assert.equal(await v(sign(body), body, "whsec_otro"), false);
  assert.equal(await v(sign(body), body, SECRET, NOW + 301), false, "más de 5 minutos");
  assert.equal(await v(sign(body), body, SECRET, NOW + 300), true, "justo en el límite");
  assert.equal(await v(sign(body), body, SECRET, NOW - 301), false);
  for (const header of [null, "", "v1=abc", `t=${NOW}`, `t=${NOW},v1=`, `t=${NOW},v1=xyz`, `t=${NOW},v0=${"0".repeat(64)}`, `t=1e9,v1=${"0".repeat(64)}`]) {
    assert.equal(await v(header), false, String(header));
  }
  assert.equal(await v(sign(body), body, ""), false, "sin secreto configurado nunca se acepta");
  const good = sign(body).split(",")[1];
  assert.equal(await v(`t=${NOW},v1=${"0".repeat(64)},${good}`), true, "basta con que una de las firmas v1 sea válida");
});

/* ---------- eventos ---------- */
const session = (over = {}) => ({
  id: "cs_1", object: "checkout.session", mode: "payment", payment_status: "paid", client_reference_id: "ord-1",
  amount_total: 348, currency: "usd", payment_intent: "pi_1", metadata: { order_id: "ord-meta" }, ...over,
});
const ev = (type, object, id = "evt_1") => ({ id, type, data: { object } });

test("eventos: cobro completado → paid con importe, moneda, sesión y pago", () => {
  assert.deepEqual(mapStripeEvent(ev("checkout.session.completed", session())), {
    eventId: "evt_1", eventType: "checkout.session.completed", action: "paid",
    orderId: "ord-1", sessionId: "cs_1", paymentId: "pi_1", amountCents: 348, currency: "usd",
  });
  assert.equal(mapStripeEvent(ev("checkout.session.async_payment_succeeded", session())).action, "paid");
});

test("eventos: el id del pedido sale de client_reference_id y, si falta, de metadata; payment_intent puede venir expandido", () => {
  assert.equal(mapStripeEvent(ev("checkout.session.completed", session({ client_reference_id: null }))).orderId, "ord-meta");
  assert.equal(mapStripeEvent(ev("checkout.session.completed", session({ client_reference_id: null, metadata: null }))).orderId, null);
  assert.equal(mapStripeEvent(ev("checkout.session.completed", session({ payment_intent: { id: "pi_obj" } }))).paymentId, "pi_obj");
  assert.equal(mapStripeEvent(ev("checkout.session.completed", session({ payment_intent: null }))).paymentId, null);
});

test("eventos: sin dinero todavía, otro modo, fallos y caducidad", () => {
  assert.deepEqual(mapStripeEvent(ev("checkout.session.completed", session({ payment_status: "unpaid" }))), { ignored: "pago_pendiente" });
  assert.deepEqual(mapStripeEvent(ev("checkout.session.completed", session({ payment_status: "no_payment_required" }))), { ignored: "pago_pendiente" });
  assert.deepEqual(mapStripeEvent(ev("checkout.session.completed", session({ mode: "subscription" }))), { ignored: "no_es_pago_unico" });
  const failed = mapStripeEvent(ev("checkout.session.async_payment_failed", session({ payment_status: "unpaid" })));
  assert.deepEqual([failed.action, failed.amountCents, failed.currency], ["failed", null, null]);
  assert.equal(mapStripeEvent(ev("checkout.session.expired", session({ payment_status: "unpaid" }))).action, "expired");
});

test("eventos: reembolsos (solo el total quita el acceso) y eventos ajenos", () => {
  const charge = (o) => ev("charge.refunded", { object: "charge", amount: 348, payment_intent: "pi_1", ...o });
  assert.deepEqual(mapStripeEvent(charge({ refunded: true, amount_refunded: 348 })), {
    eventId: "evt_1", eventType: "charge.refunded", action: "refunded", orderId: null, sessionId: null, paymentId: "pi_1", amountCents: null, currency: null,
  });
  assert.equal(mapStripeEvent(charge({ refunded: false, amount_refunded: 348 })).action, "refunded");
  assert.equal(mapStripeEvent(charge({ refunded: false, amount_refunded: 100 })).ignored, "reembolso_parcial");
  assert.equal(mapStripeEvent(charge({ refunded: false, amount_refunded: 0 })).ignored, "reembolso_parcial");
  assert.equal(mapStripeEvent(ev("customer.created", { id: "cus_1" })).ignored, "evento_no_usado");
  for (const bad of [null, {}, { id: "e", type: "charge.refunded" }, { type: "charge.refunded", data: { object: {} } }]) {
    assert.equal(mapStripeEvent(bad).ignored, "evento_incompleto", JSON.stringify(bad));
  }
});

/* ---------- proveedor ---------- */
const order = { id: "ord-1", currency: "usd", items: [{ id: "animo", name: "Dale, tú puedes", price_cents: 149 }] };
const args = { order, email: "a@b.co", successUrl: "https://s/?pago=1", cancelUrl: "https://s/?pago=cancelado" };
const provider = (fetchImpl) => stripeProvider({ secretKey: "sk_test_1", webhookSecret: SECRET, fetchImpl, now: () => NOW * 1000 });

test("createCheckout: errores de Stripe y de red se convierten en ProviderError sin datos sensibles", async () => {
  const outcomes = [
    [() => Response.json({ error: { type: "authentication_error", message: "Invalid API Key provided: sk_test_1" } }, { status: 401 }), /^stripe_401:authentication_error$/],
    [() => new Response("<html>", { status: 502 }), /^stripe_502:unknown$/],
    [() => { throw new TypeError("fetch failed"); }, /^stripe_unreachable:TypeError$/],
    [() => Response.json({ id: "cs_1" }), /^stripe_respuesta_invalida$/],
    [() => Response.json({ id: "cs_1", url: "https://evil.example.com/pay" }), /^stripe_respuesta_invalida$/],
    [() => Response.json({ id: "cs_1", url: "https://notstripe.com/pay" }), /^stripe_respuesta_invalida$/],
    [() => Response.json({ id: "cs_1", url: "no es una url" }), /^stripe_respuesta_invalida$/],
  ];
  for (const [answer, message] of outcomes) {
    await assert.rejects(provider(async () => answer()).createCheckout(args), (e) => e instanceof ProviderError && message.test(e.message) && !e.message.includes("sk_test"));
  }
  const ok = await provider(async () => Response.json({ id: "cs_9", url: "https://checkout.stripe.com/c/pay/cs_9" })).createCheckout(args);
  assert.deepEqual(ok, { id: "cs_9", url: "https://checkout.stripe.com/c/pay/cs_9" });
});

test("createCheckout: la petición lleva un tiempo máximo de espera", async () => {
  let signal;
  await provider(async (_url, init) => { signal = init.signal; return Response.json({ id: "cs_1", url: "https://checkout.stripe.com/x" }); }).createCheckout(args);
  assert.ok(signal instanceof AbortSignal);
});

test("parseWebhook: firma mala → SignatureError; JSON roto con firma buena → SignatureError; bueno → evento traducido", async () => {
  const p = provider(async () => { throw new Error("no debe llamar a la red"); });
  const headers = (h) => new Headers(h ? { "stripe-signature": h } : {});
  const body = JSON.stringify(ev("checkout.session.completed", session()));
  await assert.rejects(p.parseWebhook({ rawBody: body, headers: headers(null) }), SignatureError);
  await assert.rejects(p.parseWebhook({ rawBody: body, headers: headers(sign(body, NOW, "otro")) }), SignatureError);
  await assert.rejects(p.parseWebhook({ rawBody: "{roto", headers: headers(sign("{roto")) }), SignatureError);
  assert.equal((await p.parseWebhook({ rawBody: body, headers: headers(sign(body)) })).action, "paid");
});

/* ---------- contra la librería oficial ---------- */
test("librería oficial: acepta nuestras firmas y nosotros aceptamos las suyas", needLib, async () => {
  const stripe = new StripeLib("sk_test_x");
  const payload = JSON.stringify(ev("checkout.session.completed", session()));
  const theirs = stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET, timestamp: NOW });
  assert.equal(await verifyStripeSignature({ payload, header: theirs, secret: SECRET, nowSec: NOW }), true);
  assert.equal(await verifyStripeSignature({ payload: payload + " ", header: theirs, secret: SECRET, nowSec: NOW }), false);

  const parsed = stripe.webhooks.constructEvent(payload, sign(payload, Math.floor(Date.now() / 1000)), SECRET);
  assert.equal(parsed.type, "checkout.session.completed");
  assert.throws(() => stripe.webhooks.constructEvent(payload + " ", sign(payload, Math.floor(Date.now() / 1000)), SECRET));
  const old = Math.floor(Date.now() / 1000) - 1000;
  assert.throws(() => stripe.webhooks.constructEvent(payload, sign(payload, old), SECRET), "la librería rechaza firmas de hace más de 5 minutos");
  assert.equal(await verifyStripeSignature({ payload, header: sign(payload, old), secret: SECRET, nowSec: old + 1000 }), false, "nosotros también");
  // La librería oficial no rechaza fechas futuras; nosotros sí (más estricto a propósito).
  const future = Math.floor(Date.now() / 1000) + 1000;
  assert.equal(await verifyStripeSignature({ payload, header: sign(payload, future), secret: SECRET, nowSec: future - 1000 }), false);
});

test("librería oficial: la petición de pago se codifica igual que la que enviaría la librería", needLib, async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { seen.push({ body, headers: req.headers, url: req.url }); res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ id: "cs_1", url: "https://checkout.stripe.com/x" })); });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const multi = { id: "ord-2", currency: "usd", items: [
      { id: "reacciones", name: "Reacciones épicas", price_cents: 199 }, { id: "animo", name: "Dale, tú puedes & más", price_cents: 149 },
    ] };
    const stripe = new StripeLib("sk_test_1", { host: "127.0.0.1", port: server.address().port, protocol: "http", maxNetworkRetries: 0 });
    await stripe.checkout.sessions.create({
      mode: "payment", client_reference_id: multi.id, customer_email: "a@b.co", success_url: args.successUrl, cancel_url: args.cancelUrl,
      expires_at: NOW + 3600, metadata: { order_id: multi.id }, payment_intent_data: { metadata: { order_id: multi.id } },
      line_items: multi.items.map((it) => ({ quantity: 1, price_data: { currency: "usd", unit_amount: it.price_cents, product_data: { name: it.name, metadata: { pack_id: it.id } } } })),
    }, { idempotencyKey: `checkout-${multi.id}` });

    let ours;
    await provider(async (_url, init) => { ours = init; return Response.json({ id: "cs_1", url: "https://checkout.stripe.com/x" }); }).createCheckout({ ...args, order: multi });

    const pairs = (body) => [...new URLSearchParams(body)].sort(([a], [b]) => a.localeCompare(b));
    assert.deepEqual(pairs(String(ours.body)), pairs(seen[0].body));
    assert.equal(seen[0].url, "/v1/checkout/sessions");
    assert.equal(seen[0].headers["idempotency-key"], ours.headers["idempotency-key"]);
    assert.match(seen[0].headers["content-type"], /application\/x-www-form-urlencoded/);
  } finally { server.close(); }
});
