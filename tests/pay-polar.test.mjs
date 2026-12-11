/* Adaptador de Polar: firma (Standard Webhooks), traducción de eventos, petición de pago y recorrido completo sobre SQL real.
   Polar se simula SOLO aquí (una función fetch falsa); los avisos se firman con un HMAC escrito aparte del código bajo prueba.
   Las pruebas «contra la librería oficial» usan el paquete npm `standardwebhooks` (instalado fuera del proyecto, en NODE_PATH)
   y se saltan, avisando, si no está.
   Uso:  NODE_PATH=<carpeta con @electric-sql/pglite y standardwebhooks> node --test tests/pay-polar.test.mjs */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { before, beforeEach, test } from "node:test";
import { createApp } from "../supabase/functions/_shared/app.mjs";
import { ProviderError, SignatureError } from "../supabase/functions/_shared/core.mjs";
import { mapPolarEvent, polarProvider, verifyStandardWebhook } from "../supabase/functions/_shared/polar.mjs";
import { bootDb, pgliteDb, requireOptional, resetOrders } from "./pay-harness.mjs";

const SITE = "https://leogrox.github.io/stickersound/";
const SUPA = "https://abc.supabase.co";
const NOW = 1_800_000_000; // segundos
const PRODUCT = "6f1c2d3e-0000-4000-8000-000000000001";
const TOKEN = "polar_oat_test_token";
const SECRET = "whsec_" + Buffer.from("secreto-de-prueba-polar-0123456789").toString("base64");
const CHECKOUT_URL = "https://sandbox.polar.sh/checkout/polar_c_abc";

const Lib = requireOptional("standardwebhooks");
const needLib = Lib ? {} : { skip: "falta el paquete npm standardwebhooks en NODE_PATH" };

// Firma escrita aparte, siguiendo la especificación: base64(HMAC-SHA256(clave, `${id}.${ts}.${cuerpo}`)).
const keyOf = (secret) => Buffer.from(secret.slice(6), "base64");
const sign = (id, ts, body, key = keyOf(SECRET)) => "v1," + createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");
const verify = (over = {}) => {
  const payload = over.payload ?? '{"type":"order.paid"}';
  return verifyStandardWebhook({
    payload, id: "msg_1", timestamp: String(NOW), signature: sign("msg_1", NOW, payload), secret: SECRET, nowSec: NOW, ...over,
  });
};

/* ---------- firma ---------- */
test("firma: acepta la correcta y rechaza cualquier variación", async () => {
  assert.equal(await verify(), true);
  assert.equal(await verify({ payload: '{"type":"order.paid"} ', signature: sign("msg_1", NOW, '{"type":"order.paid"}') }), false, "un espacio de más en el cuerpo");
  assert.equal(await verify({ id: "msg_2" }), false, "otro webhook-id con la firma del primero");
  assert.equal(await verify({ timestamp: String(NOW + 1) }), false, "otra marca de tiempo con la firma de la primera");
  assert.equal(await verify({ secret: "whsec_" + Buffer.from("otro-secreto").toString("base64") }), false);
  assert.equal(await verify({ nowSec: NOW + 301 }), false, "más de 5 minutos tarde");
  assert.equal(await verify({ nowSec: NOW + 300 }), true, "justo en el límite");
  assert.equal(await verify({ nowSec: NOW - 301 }), false, "más de 5 minutos en el futuro");
  assert.equal(await verify({ secret: "" }), false, "sin secreto configurado nunca se acepta");
  assert.equal(await verify({ secret: undefined }), false);
  for (const signature of [null, "", "v1,", "v1", "v2,abc", "abc", "v1,!!!!", sign("msg_1", NOW, "otro")]) {
    assert.equal(await verify({ signature }), false, String(signature));
  }
  for (const timestamp of [null, "", "abc", "1e9", "-5", "1800000000.5"]) assert.equal(await verify({ timestamp }), false, String(timestamp));
  assert.equal(await verify({ id: null }), false);
});

test("firma: basta con que una de las firmas de la cabecera sea válida (rotación de secretos)", async () => {
  const payload = "{}";
  const bad = sign("msg_1", NOW, payload, Buffer.from("clave-vieja"));
  assert.equal(await verify({ payload, signature: `${bad} ${sign("msg_1", NOW, payload)}` }), true);
  assert.equal(await verify({ payload, signature: `v2,AAAA ${sign("msg_1", NOW, payload)}` }), true, "una versión desconocida se salta");
  assert.equal(await verify({ payload, signature: `${bad} v1,AAAA` }), false);
});

test("firma: también se acepta la clave de los secretos antiguos de Polar (los bytes UTF-8 del texto completo)", async () => {
  const legacy = "whsec_secreto_antiguo_de_polar"; // no es base64 válido: la clave estándar no existe
  const payload = '{"type":"order.paid"}';
  const sig = sign("msg_1", NOW, payload, Buffer.from(legacy, "utf-8"));
  assert.equal(await verify({ payload, secret: legacy, signature: sig }), true);
  assert.equal(await verify({ payload, secret: legacy, signature: sign("msg_1", NOW, payload) }), false, "la firma de otro secreto no pasa");
});

test("firma: coincide con la librería oficial Standard Webhooks, en ambos secretos", needLib, async () => {
  const payload = JSON.stringify({ type: "order.paid", data: { id: "po_1" } });
  const when = new Date(NOW * 1000);

  // Secreto nuevo: la librería recibe el secreto tal cual.
  const lib = new Lib.Webhook(SECRET);
  assert.equal(await verify({ payload, signature: lib.sign("msg_lib", when, payload), id: "msg_lib" }), true, "firma de la librería → la acepta nuestro verificador");

  // Secreto antiguo: Polar indica pasar a la librería el texto completo codificado en base64.
  const legacy = "whsec_secreto_antiguo_de_polar";
  const libOld = new Lib.Webhook(Buffer.from(legacy, "utf-8").toString("base64"));
  assert.equal(await verify({ payload, secret: legacy, signature: libOld.sign("msg_lib", when, payload), id: "msg_lib" }), true);

  // Al revés: lo que firmamos nosotros lo acepta la librería (con la hora real, que es la que ella comprueba).
  const ts = Math.floor(Date.now() / 1000);
  const headers = { "webhook-id": "msg_x", "webhook-timestamp": String(ts), "webhook-signature": sign("msg_x", ts, payload) };
  assert.deepEqual(lib.verify(payload, headers), JSON.parse(payload));
  assert.throws(() => lib.verify(payload + " ", headers));
});

/* ---------- eventos ---------- */
const order = (over = {}) => ({
  id: "po_1", status: "paid", paid: true, subtotal_amount: 348, discount_amount: 0, net_amount: 348, tax_amount: 52, total_amount: 400,
  currency: "usd", checkout_id: "chk_1", metadata: { order_id: "ord-1", packs: "reacciones,animo" }, billing_reason: "purchase",
  customer: { email: "ana@correo.com" }, ...over,
});
const ev = (type, data, extra = {}) => ({ type, timestamp: "2026-12-11T12:00:00Z", api_version: "2026-10", data, ...extra });

test("eventos: order.paid → paid con el importe ANTES de impuestos, la moneda, el checkout y el pedido de Polar", () => {
  assert.deepEqual(mapPolarEvent({ webhookId: "msg_1", event: ev("order.paid", order()) }), {
    eventId: "msg_1", eventType: "order.paid", action: "paid",
    orderId: "ord-1", sessionId: "chk_1", paymentId: "po_1", amountCents: 348, currency: "usd",
  });
});

test("eventos: el importe sin impuestos manda; un descuento lo hace distinto del precio del pedido", () => {
  const e = mapPolarEvent({ webhookId: "m", event: ev("order.paid", order({ subtotal_amount: 348, discount_amount: 100, net_amount: 248, total_amount: 248, tax_amount: 0 })) });
  assert.equal(e.amountCents, 248);
});

test("eventos: datos que faltan o con otra forma no inventan nada", () => {
  const map = (data, webhookId = "m") => mapPolarEvent({ webhookId, event: ev("order.paid", data) });
  const e = map(order({ metadata: {}, checkout_id: null, id: undefined, net_amount: "348", currency: 5 }));
  assert.deepEqual([e.orderId, e.sessionId, e.paymentId, e.amountCents, e.currency], [null, null, null, null, null]);
  assert.equal(map(order({ metadata: { order_id: 7 } })).orderId, null);
  assert.deepEqual(map(order({ status: "pending" })), { ignored: "pago_pendiente" });
  assert.deepEqual(map(order({ status: "void" })), { ignored: "pago_pendiente" });
  assert.deepEqual(map(order(), ""), { ignored: "evento_incompleto" }, "sin webhook-id no hay forma de repetirse sin efecto");
  assert.deepEqual(mapPolarEvent({ webhookId: "m", event: { type: "order.paid" } }), { ignored: "evento_incompleto" });
  assert.deepEqual(mapPolarEvent({ webhookId: "m", event: { data: {} } }), { ignored: "evento_incompleto" });
  assert.deepEqual(mapPolarEvent({ webhookId: "m", event: null }), { ignored: "evento_incompleto" });
});

test("eventos: solo un reembolso total retira el acceso; el parcial y los demás eventos se ignoran", () => {
  const refunded = mapPolarEvent({ webhookId: "m", event: ev("order.refunded", order({ status: "refunded" })) });
  assert.deepEqual(refunded, { eventId: "m", eventType: "order.refunded", action: "refunded", orderId: null, sessionId: null, paymentId: "po_1", amountCents: null, currency: null });
  assert.deepEqual(mapPolarEvent({ webhookId: "m", event: ev("order.refunded", order({ status: "partially_refunded" })) }), { ignored: "reembolso_parcial" });
  for (const type of ["order.created", "order.updated", "refund.created", "checkout.updated", "customer.created", "subscription.active"]) {
    assert.deepEqual(mapPolarEvent({ webhookId: "m", event: ev(type, order()) }), { ignored: "evento_no_usado" }, type);
  }
});

/* ---------- crear la sesión de pago ---------- */
const args = (over = {}) => ({
  order: { id: "11111111-1111-4111-8111-111111111111", amount_cents: 348, currency: "usd", items: [{ id: "reacciones" }, { id: "animo" }] },
  email: "ana@correo.com", successUrl: `${SITE}?pago=x.y`, cancelUrl: `${SITE}?pago=cancelado`, ...over,
});
const provider = (fetchImpl, over = {}) => polarProvider({ accessToken: TOKEN, webhookSecret: SECRET, productId: PRODUCT, server: "sandbox", fetchImpl, now: () => NOW * 1000, ...over });
const created = () => Response.json({ id: "chk_1", url: CHECKOUT_URL, status: "open" }, { status: 201 });

test("createCheckout: un solo producto con precio fijo de esta sesión, pedido en metadata, sin descuentos y en el servidor de pruebas", async () => {
  const calls = [];
  const out = await provider(async (url, init) => { calls.push({ url, init }); return created(); }).createCheckout(args());
  assert.deepEqual(out, { id: "chk_1", url: CHECKOUT_URL });
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, "https://sandbox-api.polar.sh/v1/checkouts/");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(init.headers["content-type"], "application/json");
  assert.equal(init.headers["polar-version"], "2026-10");
  assert.deepEqual(JSON.parse(init.body), {
    products: [PRODUCT],
    prices: { [PRODUCT]: [{ amount_type: "fixed", price_amount: 348, price_currency: "usd" }] },
    customer_email: "ana@correo.com",
    success_url: `${SITE}?pago=x.y`,
    allow_discount_codes: false,
    metadata: { order_id: "11111111-1111-4111-8111-111111111111", packs: "reacciones,animo" },
  });
});

test("createCheckout: producción solo si se pide expresamente; sin servidor válido no se llama a nadie", async () => {
  const urls = [];
  const spy = async (url) => { urls.push(url); return created(); };
  await provider(spy, { server: "production" }).createCheckout(args());
  assert.equal(urls[0], "https://api.polar.sh/v1/checkouts/");
  for (const server of [undefined, "", "prod", "Production", "https://evil.example"]) {
    await assert.rejects(provider(spy, { server }).createCheckout(args()), { message: "polar_servidor_invalido" });
  }
  assert.equal(urls.length, 1);
});

test("createCheckout: la lista de packs de metadata respeta el máximo de 500 caracteres de Polar", async () => {
  let body;
  const items = Array.from({ length: 20 }, (_, i) => ({ id: `pack-${i}-${"x".repeat(30)}` }));
  await provider(async (url, init) => { body = JSON.parse(init.body); return created(); }).createCheckout(args({ order: { ...args().order, items } }));
  assert.ok(body.metadata.packs.length <= 500);
  assert.ok(body.metadata.packs.startsWith("pack-0-"));
});

test("createCheckout: errores de Polar y de red se convierten en ProviderError sin datos sensibles", async () => {
  const cases = [
    [() => Response.json({ error: "Unauthorized", detail: "Token inválido" }, { status: 401 }), /^polar_401:Unauthorized$/, 401],
    [() => Response.json({ detail: [{ loc: ["body", "products", 0], msg: "Input should be a valid UUID", type: "uuid_parsing", input: TOKEN }] }, { status: 422 }), /^polar_422:validation$/, 422],
    [() => new Response("<html>", { status: 502 }), /^polar_502:unknown$/, 502],
    [() => Response.json({ id: "chk_1" }), /^polar_respuesta_invalida$/],
    [() => Response.json({ id: "chk_1", url: "https://evil.example/pagar" }), /^polar_respuesta_invalida$/],
    [() => Response.json({ id: "chk_1", url: "https://notpolar.sh/x" }), /^polar_respuesta_invalida$/],
    [() => Response.json({ id: "chk_1", url: "no es una url" }), /^polar_respuesta_invalida$/],
    [() => Response.json({ id: "", url: CHECKOUT_URL }), /^polar_respuesta_invalida$/],
    [() => Response.json(null), /^polar_respuesta_invalida$/],
  ];
  for (const [answer, message, status] of cases) {
    await assert.rejects(provider(async () => answer()).createCheckout(args()), (e) => {
      assert.ok(e instanceof ProviderError);
      assert.match(e.message, message);
      assert.equal(e.status, status);
      assert.ok(!JSON.stringify([e.message, e.type, e.code]).includes(TOKEN), "ni el token ni valores enviados aparecen en el error");
      return true;
    });
  }
  await assert.rejects(provider(async () => { throw new TypeError("fetch failed"); }).createCheckout(args()), { message: "polar_unreachable:TypeError" });
});

test("createCheckout: un 422 indica QUÉ campo falla (loc), no su valor", async () => {
  const detail = [{ loc: ["body", "products", 0], msg: "Input should be a valid UUID", type: "uuid_parsing", input: "secreto" }, { loc: ["body", "prices"], msg: "x", type: "y" }];
  await assert.rejects(provider(async () => Response.json({ detail }, { status: 422 })).createCheckout(args()), (e) => {
    assert.equal(e.code, "body.products.0,body.prices");
    assert.equal(e.type, "validation");
    return true;
  });
});

test("createCheckout: si Polar tarda más de 10 s se corta con AbortSignal", async () => {
  let signal;
  await provider(async (url, init) => { signal = init.signal; return created(); }).createCheckout(args());
  assert.ok(signal instanceof AbortSignal);
});

/* ---------- parseWebhook ---------- */
const hdr = (id, ts, body, over = {}) => new Headers({ "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": sign(id, ts, body), ...over });

test("parseWebhook: firma válida → evento traducido con el webhook-id como id; firma mala → SignatureError", async () => {
  const body = JSON.stringify(ev("order.paid", order()));
  const p = provider(async () => created());
  const out = await p.parseWebhook({ rawBody: body, headers: hdr("msg_77", NOW, body) });
  assert.equal(out.eventId, "msg_77");
  assert.equal(out.action, "paid");

  for (const headers of [
    hdr("msg_77", NOW, body, { "webhook-signature": sign("msg_77", NOW, "otro cuerpo") }),
    hdr("msg_77", NOW - 301, body, { "webhook-timestamp": String(NOW - 301) }),
    new Headers(),
  ]) {
    await assert.rejects(p.parseWebhook({ rawBody: body, headers }), SignatureError);
  }
  const notJson = "no es json";
  await assert.rejects(p.parseWebhook({ rawBody: notJson, headers: hdr("m", NOW, notJson) }), (e) => e instanceof SignatureError && e.message === "invalid_json");
});

test("parseWebhook: sin secreto configurado se rechaza todo", async () => {
  const body = "{}";
  await assert.rejects(provider(async () => created(), { webhookSecret: undefined }).parseWebhook({ rawBody: body, headers: hdr("m", NOW, body) }), SignatureError);
});

/* ---------- de punta a punta: app → manejadores → SQL real, con Polar simulado ---------- */
const ORIGIN = "https://leogrox.github.io";
let pg, real, app, polarCalls, polarAnswer, logs, seq = 0;
const quiet = { error: (...a) => logs.push(a) };

// «Supabase» y «Polar» detrás de una sola función fetch: el REST de la base va al SQL real, igual que PostgREST.
async function router(url, init) {
  const rpc = `${SUPA}/rest/v1/rpc/`;
  if (url.startsWith(rpc)) {
    try { return Response.json(await real.rpc(url.slice(rpc.length), JSON.parse(init.body))); }
    catch (e) { return Response.json({ code: "P0001", message: e.message }, { status: 400 }); }
  }
  if (url === "https://sandbox-api.polar.sh/v1/checkouts/") { polarCalls.push({ init, body: JSON.parse(init.body) }); return polarAnswer(); }
  throw new Error(`petición inesperada: ${url}`);
}
const ENV = {
  SITE_URL: SITE, SUPABASE_URL: SUPA, SUPABASE_SECRET_KEYS: '{"default":"sb_secret_test"}',
  PAYMENT_PROVIDER: "polar", POLAR_ACCESS_TOKEN: TOKEN, POLAR_PRODUCT_ID: PRODUCT, POLAR_SERVER: "sandbox", POLAR_WEBHOOK_SECRET: SECRET,
};
const makeApp = (env = ENV) => createApp(env, { fetchImpl: router, now: () => NOW * 1000, log: quiet });

before(async () => { pg = await bootDb(); real = pgliteDb(pg); });
beforeEach(async () => {
  await resetOrders(pg);
  app = makeApp(); polarCalls = []; logs = [];
  polarAnswer = () => Response.json({ id: `chk_${++seq}`, url: CHECKOUT_URL, status: "open" }, { status: 201 });
});

const post = (body, path = "create-checkout") => new Request(`${SUPA}/functions/v1/${path}`, {
  method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(body),
});
const buy = async (packs = ["reacciones"]) => {
  const res = await app.createCheckout(post({ email: "ana@correo.com", packs }));
  return { res, body: await res.json() };
};
const row = async (id) => (await pg.query("select * from public.orders where id = $1", [id])).rows[0];
const status = async (o) => (await (await app.orderStatus(post({ order_id: o.order_id, token: o.token }, "order-status"))).json());
const paidEvent = (o, over = {}) => ev("order.paid", order({ id: `po_${++seq}`, checkout_id: o.sessionId, metadata: { order_id: o.order_id }, net_amount: o.amount, subtotal_amount: o.amount, total_amount: o.amount, ...over }));
const hook = (event, { id = `msg_${++seq}`, ts = NOW, signature } = {}) => {
  const body = typeof event === "string" ? event : JSON.stringify(event);
  return app.webhook(new Request(`${SUPA}/functions/v1/payment-webhook`, {
    method: "POST", headers: { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": signature ?? sign(id, ts, body) }, body,
  }));
};
async function bought(packs) {
  const { body } = await buy(packs);
  const r = await row(body.order_id);
  return { ...body, sessionId: r.provider_session_id, amount: r.amount_cents };
}

test("recorrido completo: crear pago → Polar → aviso order.paid firmado → el comprador ve sus packs", async () => {
  const { res, body } = await buy(["drama", "fiesta"]);
  assert.equal(res.status, 200);
  assert.equal(body.checkout_url, CHECKOUT_URL);
  assert.match(body.token, /^[A-Za-z0-9_-]{43}$/);

  // Polar recibió el total que calculó el servidor, no uno del navegador, y el pedido quedó enlazado a la sesión.
  assert.equal(polarCalls.length, 1);
  assert.deepEqual(polarCalls[0].body.prices[PRODUCT], [{ amount_type: "fixed", price_amount: 199 + 99, price_currency: "usd" }]);
  assert.equal(polarCalls[0].body.success_url, `${SITE}?pago=${body.order_id}.${body.token}`);
  const r = await row(body.order_id);
  assert.deepEqual([r.status, r.provider, r.provider_session_id, r.amount_cents], ["pending", "polar", `chk_${seq}`, 298]);
  assert.deepEqual(await status(body), { status: "pending", amount_cents: 298, currency: "usd" });

  const o = { ...body, sessionId: r.provider_session_id, amount: 298 };
  const done = await hook(paidEvent(o, { tax_amount: 45, total_amount: 343 }));
  assert.deepEqual([done.status, (await done.json()).outcome], [200, "paid"]);
  assert.deepEqual(await status(body), { status: "paid", amount_cents: 298, currency: "usd", packs: ["drama", "fiesta"] });
  assert.equal((await row(body.order_id)).provider_payment_id.startsWith("po_"), true);
});

test("aviso: mismo webhook-id repetido no cambia nada; otro aviso del mismo pedido es already_paid", async () => {
  const o = await bought(["animo"]);
  const e = paidEvent(o);
  const first = await (await hook(e, { id: "msg_fijo" })).json();
  const again = await (await hook(e, { id: "msg_fijo" })).json();
  const other = await (await hook(e, { id: "msg_otro" })).json();
  assert.deepEqual([first.outcome, again.outcome, other.outcome], ["paid", "duplicate", "already_paid"]);
  assert.equal((await pg.query("select count(*)::int as n from public.payment_events")).rows[0].n, 2);
});

test("aviso: cobro distinto al pedido (descuento, importe o moneda) NO entrega y deja el pedido en revisión", async () => {
  for (const over of [{ net_amount: 100 }, { net_amount: 1 }, { currency: "eur" }, { net_amount: null }]) {
    await resetOrders(pg);
    const o = await bought(["reacciones"]);
    const res = await (await hook(paidEvent(o, over))).json();
    assert.equal(res.outcome, "amount_mismatch", JSON.stringify(over));
    assert.equal((await row(o.order_id)).status, "review");
    assert.deepEqual(await status(o), { status: "review", amount_cents: 199, currency: "usd" }, "sin packs");
  }
  assert.ok(logs.some(([m]) => m === "payment_event_needs_attention"));
});

test("aviso: el impuesto que cobra Polar por encima del precio NO cuenta como diferencia de importe", async () => {
  const o = await bought(["reacciones"]);
  const res = await (await hook(paidEvent(o, { tax_amount: 40, total_amount: 239 }))).json();
  assert.equal(res.outcome, "paid");
});

test("aviso: firma falsa, vieja o sin cabeceras → 400 y la base no cambia", async () => {
  const o = await bought();
  const e = paidEvent(o);
  const body = JSON.stringify(e);
  assert.equal((await hook(e, { signature: sign("msg_x", NOW, "otro") })).status, 400);
  assert.equal((await hook(e, { ts: NOW - 400 })).status, 400);
  assert.equal((await hook(e, { signature: "v1,AAAA" })).status, 400);
  const bare = await app.webhook(new Request(`${SUPA}/functions/v1/payment-webhook`, { method: "POST", body }));
  assert.equal(bare.status, 400);
  assert.equal((await row(o.order_id)).status, "pending");
  assert.equal((await pg.query("select count(*)::int as n from public.payment_events")).rows[0].n, 0);
});

test("aviso: reembolso total retira el acceso; parcial no; y un pago de otro origen queda como unknown_order", async () => {
  const o = await bought(["reacciones"]);
  const paid = paidEvent(o);
  await hook(paid);
  const partial = await (await hook(ev("order.refunded", { ...paid.data, status: "partially_refunded" }))).json();
  assert.equal(partial.ignored, "reembolso_parcial");
  assert.equal((await status(o)).status, "paid");

  const full = await (await hook(ev("order.refunded", { ...paid.data, status: "refunded" }))).json();
  assert.equal(full.outcome, "refunded");
  assert.deepEqual(await status(o), { status: "refunded", amount_cents: 199, currency: "usd" });

  const stranger = await (await hook(ev("order.paid", order({ id: "po_ajeno", checkout_id: "chk_ajeno", metadata: {} })))).json();
  assert.equal(stranger.outcome, "unknown_order");
});

test("aviso: si la sesión no llegó a guardarse, el pedido se enlaza con el id que Polar devuelve en metadata", async () => {
  const o = await bought(["animo"]);
  await pg.query("update public.orders set provider_session_id = null where id = $1", [o.order_id]);
  const res = await (await hook(paidEvent(o))).json();
  assert.equal(res.outcome, "paid");
  assert.equal((await row(o.order_id)).provider_session_id, o.sessionId);
});

test("si Polar rechaza la creación del pago: 502 provider_error, el pedido queda fallido y no se filtra el detalle", async () => {
  polarAnswer = () => Response.json({ detail: [{ loc: ["body", "products", 0], msg: "x", type: "y", input: TOKEN }] }, { status: 422 });
  const { res, body } = await buy();
  assert.deepEqual([res.status, body], [502, { error: "provider_error" }]);
  const failed = (await pg.query("select status from public.orders")).rows;
  assert.deepEqual(failed, [{ status: "failed" }]);
  const logged = JSON.stringify(logs);
  assert.ok(logged.includes("body.products.0"), "el registro dice qué campo falla");
  assert.ok(!logged.includes(TOKEN), "pero nunca el token");
});

/* ---------- configuración ---------- */
test("configuración: cada función dice 503 not_configured si falta algo de Polar, y order-status no necesita proveedor", async () => {
  const noProvider = (env) => makeApp(env);
  const without = (...keys) => Object.fromEntries(Object.entries(ENV).filter(([k]) => !keys.includes(k)));
  const hit = async (a, fn) => (await a[fn](fn === "orderStatus" ? post({ order_id: "00000000-0000-4000-8000-000000000000", token: "x".repeat(43) }, "order-status") : fn === "webhook" ? new Request(`${SUPA}/w`, { method: "POST", body: "{}" }) : post({ email: "a@b.co", packs: ["animo"] }))).status;

  for (const key of ["POLAR_ACCESS_TOKEN", "POLAR_PRODUCT_ID", "POLAR_SERVER"]) {
    const a = noProvider(without(key));
    assert.equal(await hit(a, "createCheckout"), 503, key);
    assert.equal(await hit(a, "webhook"), 400, `${key}: el aviso solo necesita su secreto (firma inválida → 400)`);
  }
  const noSecret = noProvider(without("POLAR_WEBHOOK_SECRET"));
  assert.equal(await hit(noSecret, "webhook"), 503);
  assert.notEqual(await hit(noSecret, "createCheckout"), 503, "crear el pago no necesita el secreto del aviso");

  for (const bad of [{ POLAR_SERVER: "prod" }, { PAYMENT_PROVIDER: "mercadopago" }, { PAYMENT_PROVIDER: "" }]) {
    const a = noProvider({ ...ENV, ...bad });
    assert.equal(await hit(a, "createCheckout"), 503, JSON.stringify(bad));
    assert.equal(await hit(a, "webhook"), 503, JSON.stringify(bad));
  }
  const readOnly = noProvider(without("PAYMENT_PROVIDER", "POLAR_ACCESS_TOKEN", "POLAR_WEBHOOK_SECRET", "POLAR_PRODUCT_ID", "POLAR_SERVER"));
  assert.equal(await hit(readOnly, "orderStatus"), 404, "order-status solo lee la base de datos");
  assert.equal(await hit(makeApp({ ...ENV, PAYMENT_PROVIDER: "POLAR" }), "createCheckout"), 200, "el nombre del proveedor no distingue mayúsculas");
});
