/* Manejadores HTTP de la pasarela, de punta a punta: petición → manejador → SQL real (PGlite) → proveedor simulado.
   El proveedor (Stripe) se simula SOLO aquí, con una función fetch falsa; los webhooks se firman con un HMAC
   escrito aparte del código bajo prueba.
   Uso:  NODE_PATH=<carpeta con @electric-sql/pglite> node --test tests/pay-api.test.mjs */
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { before, beforeEach, test } from "node:test";
import { createApp, serviceKey } from "../supabase/functions/_shared/app.mjs";
import { restDb } from "../supabase/functions/_shared/db.mjs";
import { createHandlers } from "../supabase/functions/_shared/handlers.mjs";
import { stripeProvider } from "../supabase/functions/_shared/stripe.mjs";
import { bootDb, pgliteDb, resetOrders } from "./pay-harness.mjs";

const SITE = "https://leogrox.github.io/stickersound/";
const ORIGIN = "https://leogrox.github.io";
const SK = "sk_test_123456", WHSEC = "whsec_test_abcdef";
const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);
const SESSION_URL = "https://checkout.stripe.com/c/pay/cs_test_1";

let pg, real, handlers, stripeCalls, stripeAnswer, logs, seq = 0;
const quiet = { error: (...a) => logs.push(a) };

const fakeStripe = async (url, init) => {
  stripeCalls.push({ url, init, form: Object.fromEntries(new URLSearchParams(init.body)) });
  return stripeAnswer();
};
const checkoutOk = () => Response.json({ id: `cs_test_${++seq}`, url: SESSION_URL });

function build(db = real) {
  return createHandlers({
    db, siteUrl: SITE, log: quiet,
    provider: stripeProvider({ secretKey: SK, webhookSecret: WHSEC, fetchImpl: fakeStripe, now: () => NOW }),
  });
}
before(async () => { pg = await bootDb(); real = pgliteDb(pg); });
beforeEach(async () => {
  await resetOrders(pg);
  handlers = build(); stripeCalls = []; logs = []; stripeAnswer = checkoutOk;
});

const post = (body, { path = "create-checkout", origin = ORIGIN, headers = {}, raw } = {}) =>
  new Request(`https://abc.supabase.co/functions/v1/${path}`, {
    method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}), ...headers }, body: raw ?? JSON.stringify(body),
  });
const buy = async (packs = ["reacciones"], email = "ana@correo.com") => {
  const res = await handlers.createCheckout(post({ email, packs }));
  return { res, body: await res.json() };
};
const sign = (body, t = Math.floor(NOW / 1000), secret = WHSEC) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
const hook = (event, header) => {
  const body = typeof event === "string" ? event : JSON.stringify(event);
  return handlers.webhook(new Request("https://abc.supabase.co/functions/v1/payment-webhook", {
    method: "POST", headers: { "stripe-signature": header ?? sign(body) }, body,
  }));
};
const completed = (o, over = {}, type = "checkout.session.completed") => ({
  id: `evt_${++seq}`, type, data: { object: {
    id: o.sessionId, object: "checkout.session", mode: "payment", payment_status: "paid", client_reference_id: o.order_id,
    amount_total: o.amount, currency: "usd", payment_intent: "pi_test_1", metadata: { order_id: o.order_id }, ...over } },
});
// Compra completa hasta la sesión de Stripe; devuelve lo que necesitan los eventos.
async function bought(packs, amount) {
  const { body } = await buy(packs);
  const row = (await pg.query("select provider_session_id as s, amount_cents as a from public.orders where id = $1", [body.order_id])).rows[0];
  return { ...body, sessionId: row.s, amount: amount ?? row.a };
}
const status = async (o, token = o.token) => {
  const res = await handlers.orderStatus(post({ order_id: o.order_id, token }, { path: "order-status" }));
  return { res, body: await res.json() };
};
const dbRow = async (id) => (await pg.query("select * from public.orders where id = $1", [id])).rows[0];

/* ---------- crear el pago ---------- */
test("crear pago: devuelve pedido, token y la URL de Stripe; el servidor pone precios, línea por línea", async () => {
  const { res, body } = await buy(["reacciones", "animo"]);
  assert.equal(res.status, 200);
  assert.match(body.order_id, /^[0-9a-f-]{36}$/);
  assert.match(body.token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(body.checkout_url, SESSION_URL);

  assert.equal(stripeCalls.length, 1);
  const { url, init, form } = stripeCalls[0];
  assert.equal(url, "https://api.stripe.com/v1/checkout/sessions");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.authorization, `Bearer ${SK}`);
  assert.equal(init.headers["idempotency-key"], `checkout-${body.order_id}`);
  assert.equal(init.headers["content-type"], "application/x-www-form-urlencoded");
  assert.deepEqual(form, {
    mode: "payment", client_reference_id: body.order_id, customer_email: "ana@correo.com",
    success_url: `${SITE}?pago=${body.order_id}.${body.token}`, cancel_url: `${SITE}?pago=cancelado`,
    expires_at: String(Math.floor(NOW / 1000) + 3600),
    "metadata[order_id]": body.order_id, "payment_intent_data[metadata][order_id]": body.order_id,
    "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": "usd", "line_items[0][price_data][unit_amount]": "199",
    "line_items[0][price_data][product_data][name]": "Reacciones épicas", "line_items[0][price_data][product_data][metadata][pack_id]": "reacciones",
    "line_items[1][quantity]": "1", "line_items[1][price_data][currency]": "usd", "line_items[1][price_data][unit_amount]": "149",
    "line_items[1][price_data][product_data][name]": "Dale, tú puedes", "line_items[1][price_data][product_data][metadata][pack_id]": "animo",
  });

  const row = await dbRow(body.order_id);
  assert.equal(row.status, "pending");
  assert.equal(row.amount_cents, 348);
  assert.equal(row.provider_session_id, "cs_test_" + seq);
});

test("crear pago: de la cabecera se ignoran los precios que mande el navegador", async () => {
  const res = await handlers.createCheckout(post({ email: "ana@correo.com", packs: ["reacciones"], amount_cents: 1, price: 0.01, prices: { reacciones: 1 }, currency: "eur" }));
  assert.equal(res.status, 200);
  assert.equal(stripeCalls[0].form["line_items[0][price_data][unit_amount]"], "199");
  assert.equal(stripeCalls[0].form["line_items[0][price_data][currency]"], "usd");
});

test("crear pago: el token solo se guarda como hash y nunca aparece en la base ni en los registros", async () => {
  const { body } = await buy();
  const row = await dbRow(body.order_id);
  assert.equal(row.token_hash, createHash("sha256").update(body.token).digest("hex"));
  assert.ok(!JSON.stringify(row).includes(body.token));
  assert.ok(!JSON.stringify(logs).includes(body.token));
});

test("crear pago: peticiones inválidas se rechazan antes de llegar a Stripe", async () => {
  const cases = [
    [{ email: "no-es-correo", packs: ["animo"] }, 400, "invalid_email"],
    [{ packs: ["animo"] }, 400, "invalid_email"],
    [{ email: "a@b.co", packs: [] }, 400, "invalid_items"],
    [{ email: "a@b.co", packs: "animo" }, 400, "invalid_items"],
    [{ email: "a@b.co", packs: [1] }, 400, "invalid_items"],
    [{ email: "a@b.co", packs: ["Amor Y"] }, 400, "invalid_items"],
    [{ email: "a@b.co", packs: Array(21).fill("animo") }, 400, "invalid_items"],
    [{ email: "a@b.co", packs: ["no-existe"] }, 400, "unknown_pack"],
  ];
  for (const [body, status, error] of cases) {
    const res = await handlers.createCheckout(post(body));
    assert.deepEqual([res.status, (await res.json()).error], [status, error], JSON.stringify(body));
  }
  for (const raw of ["no json", "[]", "null", "42"]) {
    assert.equal((await handlers.createCheckout(post(null, { raw }))).status, 400, raw);
  }
  assert.equal((await handlers.createCheckout(post(null, { raw: JSON.stringify({ email: "a@b.co", packs: ["animo"], relleno: "x".repeat(5000) }) }))).status, 413);
  assert.equal(stripeCalls.length, 0);
});

test("crear pago: a la sexta compra pendiente del mismo correo responde 429", async () => {
  for (let i = 0; i < 5; i++) assert.equal((await buy()).res.status, 200);
  const { res, body } = await buy();
  assert.deepEqual([res.status, body.error], [429, "too_many_pending"]);
  assert.equal((await buy(["animo"], "otra@correo.com")).res.status, 200);
});

test("crear pago: si Stripe falla, 502, el pedido queda fallido y no se filtra ninguna clave", async () => {
  stripeAnswer = () => Response.json({ error: { type: "invalid_request_error", code: "x", message: `clave ${SK}` } }, { status: 400 });
  const { res, body } = await buy();
  assert.deepEqual([res.status, body.error], [502, "provider_error"]);
  assert.equal((await pg.query("select status from public.orders")).rows[0].status, "failed");
  assert.ok(!JSON.stringify(body).includes(SK));
  assert.ok(!JSON.stringify(logs).includes(SK), "los registros no deben llevar la clave");
  assert.ok(!JSON.stringify(logs).includes("ana@correo.com"), "los registros no deben llevar el correo");

  stripeAnswer = async () => { throw new TypeError("fetch failed"); };
  assert.equal((await buy()).res.status, 502);
  stripeAnswer = () => Response.json({ id: "cs_x", url: "https://malo.example.com/pagar" });
  assert.equal((await buy()).res.status, 502, "solo se redirige a dominios de Stripe");
  stripeAnswer = () => new Response("<html>caído</html>", { status: 503 });
  assert.equal((await buy()).res.status, 502);
});

test("crear pago: si no se puede guardar la sesión, el pago sigue y el webhook enlaza el pedido", async () => {
  handlers = build({ rpc: (fn, args) => (fn === "set_order_session" ? Promise.reject(new Error("caída momentánea")) : real.rpc(fn, args)) });
  const { res, body } = await buy();
  assert.equal(res.status, 200);
  assert.equal((await dbRow(body.order_id)).provider_session_id, null);
  assert.equal(logs.length, 1);

  const ev = completed({ ...body, sessionId: "cs_enlazada", amount: 199 });
  handlers = build();
  const done = await hook(ev);
  assert.deepEqual([done.status, (await done.json()).outcome], [200, "paid"]);
  assert.equal((await status(body)).body.status, "paid");
});

/* ---------- CORS ---------- */
test("CORS: solo responde al origen del sitio, nunca con *", async () => {
  const pre = await handlers.createCheckout(new Request("https://x/create-checkout", { method: "OPTIONS", headers: { origin: ORIGIN } }));
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), ORIGIN);
  assert.match(pre.headers.get("access-control-allow-methods"), /POST/);
  assert.equal(pre.headers.get("access-control-allow-headers"), "content-type");

  const ok = await handlers.createCheckout(post({ email: "a@b.co", packs: ["animo"] }));
  assert.equal(ok.headers.get("access-control-allow-origin"), ORIGIN);

  const evil = await handlers.createCheckout(post({ email: "a@b.co", packs: ["animo"] }, { origin: "https://malo.example.com" }));
  assert.equal(evil.status, 403);
  assert.notEqual(evil.headers.get("access-control-allow-origin"), "*");
  assert.equal(stripeCalls.length, 1, "la petición de otro origen no llegó a Stripe");

  assert.equal((await handlers.createCheckout(new Request("https://x/create-checkout"))).status, 405);
  assert.equal((await handlers.orderStatus(new Request("https://x/order-status"))).status, 405);
});

/* ---------- estado del pedido ---------- */
test("estado: pendiente no entrega packs; pagado sí; reembolsado vuelve a no entregarlos", async () => {
  const o = await bought(["reacciones", "animo"]);
  let s = await status(o);
  assert.deepEqual(s.body, { status: "pending", amount_cents: 348, currency: "usd" });

  assert.equal((await (await hook(completed(o))).json()).outcome, "paid");
  s = await status(o);
  assert.deepEqual(s.body, { status: "paid", amount_cents: 348, currency: "usd", packs: ["reacciones", "animo"] });

  const refund = { id: "evt_r", type: "charge.refunded", data: { object: { id: "ch_1", object: "charge", amount: 348, amount_refunded: 348, refunded: true, payment_intent: "pi_test_1" } } };
  assert.equal((await (await hook(refund)).json()).outcome, "refunded");
  s = await status(o);
  assert.deepEqual(s.body, { status: "refunded", amount_cents: 348, currency: "usd" });
});

test("estado: token equivocado y pedido inexistente dan exactamente la misma respuesta", async () => {
  const o = await bought();
  const wrong = await status(o, "x".repeat(43));
  const none = await status({ order_id: "00000000-0000-4000-8000-000000000000", token: o.token });
  assert.deepEqual([wrong.res.status, none.res.status], [404, 404]);
  assert.deepEqual(wrong.body, none.body);
  assert.deepEqual(wrong.body, { error: "not_found" });
});

test("estado: peticiones mal formadas dan 400", async () => {
  const o = await bought();
  for (const body of [{}, { order_id: o.order_id }, { token: o.token }, { order_id: "123", token: o.token }, { order_id: o.order_id, token: "corto" }, { order_id: 5, token: o.token }]) {
    assert.equal((await handlers.orderStatus(post(body, { path: "order-status" }))).status, 400, JSON.stringify(body));
  }
});

test("estado: otro origen se rechaza", async () => {
  const o = await bought();
  assert.equal((await handlers.orderStatus(post({ order_id: o.order_id, token: o.token }, { origin: "https://malo.example.com" }))).status, 403);
});

/* ---------- webhook ---------- */
test("webhook: firma válida + pago completado → pedido pagado una sola vez aunque Stripe lo repita", async () => {
  const o = await bought();
  const ev = completed(o);
  const first = await hook(ev), again = await hook(ev);
  assert.deepEqual([first.status, (await first.json()).outcome], [200, "paid"]);
  assert.deepEqual([again.status, (await again.json()).outcome], [200, "duplicate"]);
  assert.equal((await pg.query("select count(*)::int as n from public.payment_events")).rows[0].n, 1);
  assert.equal((await dbRow(o.order_id)).provider_payment_id, "pi_test_1");
});

test("webhook: firma inválida, cuerpo alterado, secreto equivocado o fecha vieja → 400 y la base no cambia", async () => {
  const o = await bought();
  const body = JSON.stringify(completed(o));
  const attempts = {
    "sin cabecera": () => handlers.webhook(new Request("https://x/w", { method: "POST", body })),
    "cuerpo alterado": () => hook(body.replace('"amount_total":199', '"amount_total":1'), sign(body)),
    "secreto equivocado": () => hook(body, sign(body, undefined, "whsec_otro")),
    "firma de otro cuerpo": () => hook(body, sign("{}")),
    "6 minutos de retraso": () => hook(body, sign(body, Math.floor(NOW / 1000) - 360)),
    "fecha del futuro": () => hook(body, sign(body, Math.floor(NOW / 1000) + 360)),
    "v1 no hexadecimal": () => hook(body, `t=${Math.floor(NOW / 1000)},v1=zz`),
    "t no numérico": () => hook(body, `t=abc,v1=${"0".repeat(64)}`),
  };
  for (const [name, run] of Object.entries(attempts)) {
    const res = await run();
    assert.deepEqual([name, res.status, (await res.json()).error], [name, 400, "invalid_signature"]);
  }
  assert.equal((await dbRow(o.order_id)).status, "pending");
  assert.equal((await pg.query("select count(*)::int as n from public.payment_events")).rows[0].n, 0);
});

test("webhook: dentro de la tolerancia de 5 minutos la firma vale; también con dos firmas v1", async () => {
  const o = await bought();
  const body = JSON.stringify(completed(o));
  const t = Math.floor(NOW / 1000) - 299;
  const res = await hook(body, `${sign(body, t, "whsec_vieja")},${sign(body, t).split(",")[1]}`);
  assert.equal(res.status, 200);
  assert.equal((await dbRow(o.order_id)).status, "paid");
});

test("webhook: pago diferido sin dinero todavía no entrega; async_payment_succeeded sí", async () => {
  const o = await bought();
  const wait = await hook(completed(o, { payment_status: "unpaid" }));
  assert.deepEqual(await wait.json(), { received: true, ignored: "pago_pendiente" });
  assert.equal((await dbRow(o.order_id)).status, "pending");
  const ok = await hook(completed(o, {}, "checkout.session.async_payment_succeeded"));
  assert.equal((await ok.json()).outcome, "paid");
});

test("webhook: pago fallido, sesión caducada y reembolso parcial/total", async () => {
  const f = await bought(), e = await bought(), r = await bought();
  assert.equal((await (await hook(completed(f, {}, "checkout.session.async_payment_failed"))).json()).outcome, "failed");
  assert.equal((await (await hook(completed(e, {}, "checkout.session.expired"))).json()).outcome, "expired");
  await hook(completed(r));
  const charge = (o) => ({ id: `evt_${++seq}`, type: "charge.refunded", data: { object: { object: "charge", amount: 199, payment_intent: "pi_test_1", ...o } } });
  const partial = await hook(charge({ amount_refunded: 50, refunded: false }));
  assert.deepEqual(await partial.json(), { received: true, ignored: "reembolso_parcial" });
  assert.equal((await dbRow(r.order_id)).status, "paid");
  assert.equal((await (await hook(charge({ amount_refunded: 199, refunded: true }))).json()).outcome, "refunded");
  assert.deepEqual((await pg.query("select status from public.orders order by status")).rows.map((x) => x.status), ["expired", "failed", "refunded"]);
});

test("webhook: importe distinto al del pedido → revisión y no se entrega", async () => {
  const o = await bought(["reacciones"], 1);
  const res = await hook(completed(o));
  assert.equal((await res.json()).outcome, "amount_mismatch");
  assert.equal(res.status, 200);
  assert.equal((await dbRow(o.order_id)).status, "review");
  assert.equal((await status(o)).body.packs, undefined);
  assert.equal(logs.length, 1, "queda en el registro para que alguien lo mire");
});

test("webhook: eventos que no usa la tienda se confirman sin tocar nada", async () => {
  for (const type of ["customer.created", "payment_intent.succeeded", "charge.succeeded"]) {
    const res = await hook({ id: `evt_${++seq}`, type, data: { object: { id: "x" } } });
    assert.deepEqual([res.status, (await res.json()).ignored], [200, "evento_no_usado"], type);
  }
  const sub = await hook(completed({ sessionId: "cs_x", order_id: null, amount: 1 }, { mode: "subscription" }));
  assert.equal((await sub.json()).ignored, "no_es_pago_unico");
  assert.equal((await pg.query("select count(*)::int as n from public.payment_events")).rows[0].n, 0);
});

test("webhook: sesión de otra compra de la misma cuenta de Stripe → 200 y queda registrada, sin cambios", async () => {
  const o = await bought();
  const res = await hook(completed({ sessionId: "cs_ajena", order_id: null, amount: 199 }, { client_reference_id: null, metadata: {} }));
  assert.equal((await res.json()).outcome, "unknown_order");
  assert.equal((await dbRow(o.order_id)).status, "pending");
});

test("webhook: si la base falla responde 500 (Stripe reintenta) y el reintento sí se aplica", async () => {
  const o = await bought();
  const ev = completed(o);
  handlers = build({ rpc: () => Promise.reject(new Error("base caída")) });
  assert.equal((await hook(ev)).status, 500);
  handlers = build();
  const retry = await hook(ev);
  assert.deepEqual([retry.status, (await retry.json()).outcome], [200, "paid"]);
});

test("webhook: solo POST y sin CORS", async () => {
  const get = await handlers.webhook(new Request("https://x/w"));
  assert.equal(get.status, 405);
  const o = await bought();
  const res = await hook(completed(o));
  assert.equal(res.headers.get("access-control-allow-origin"), null);
});

/* ---------- de punta a punta ---------- */
test("recorrido completo: comprar → pagar en Stripe → webhook → el comprador ve sus packs desde otro dispositivo", async () => {
  const { body } = await buy(["drama", "fiesta"]);
  const url = new URL(`${SITE}?pago=${body.order_id}.${body.token}`); // lo que Stripe abre al terminar
  const [orderId, token] = url.searchParams.get("pago").split(".");
  assert.equal((await status({ order_id: orderId, token })).body.status, "pending");

  const row = (await pg.query("select provider_session_id as s from public.orders")).rows[0];
  await hook(completed({ order_id: orderId, sessionId: row.s, amount: 199 + 99 }));
  const s = await status({ order_id: orderId, token });
  assert.deepEqual(s.body, { status: "paid", amount_cents: 298, currency: "usd", packs: ["drama", "fiesta"] });
});

/* ---------- configuración y base REST ---------- */
test("sin configuración las funciones responden 503 not_configured sin romperse y sin decir qué falta", async () => {
  const app = createApp({}, { log: quiet });
  for (const fn of ["createCheckout", "orderStatus", "webhook"]) {
    const res = await app[fn](new Request("https://x/f", { method: "POST", body: "{}" }));
    assert.deepEqual([res.status, await res.json()], [503, { error: "not_configured" }]);
  }
  assert.equal(logs.length, 3);
  assert.ok(logs.every(([, d]) => Array.isArray(d.missing) && d.missing.length > 0));
});

test("order-status solo necesita la base; el webhook, además, el secreto de firma", async () => {
  const env = { SITE_URL: SITE, SUPABASE_URL: "https://abc.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service" };
  const app = createApp(env, { log: quiet, fetchImpl: async () => Response.json(null) });
  const status = await app.orderStatus(post({ order_id: "00000000-0000-4000-8000-000000000000", token: "x".repeat(43) }, { path: "order-status" }));
  assert.equal(status.status, 404);
  assert.equal((await app.webhook(new Request("https://x/w", { method: "POST", body: "{}" }))).status, 503);
  assert.equal((await app.createCheckout(post({ email: "a@b.co", packs: ["animo"] }))).status, 503);
});

test("un proveedor distinto de stripe no tiene adaptador: not_configured, no un pago simulado", async () => {
  const app = createApp({ SITE_URL: SITE, SUPABASE_URL: "https://abc.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "s", STRIPE_SECRET_KEY: SK, PAYMENT_PROVIDER: "mercadopago" }, { log: quiet });
  assert.equal((await app.createCheckout(post({ email: "a@b.co", packs: ["animo"] }))).status, 503);
});

test("la clave de servicio sale de SUPABASE_SECRET_KEYS (nueva) y, si no, de SUPABASE_SERVICE_ROLE_KEY (heredada)", () => {
  assert.equal(serviceKey({ SUPABASE_SECRET_KEYS: '{"default":"sb_secret_nueva"}', SUPABASE_SERVICE_ROLE_KEY: "eyJheredada" }), "sb_secret_nueva");
  assert.equal(serviceKey({ SUPABASE_SECRET_KEYS: '{"otra":"sb_secret_otra"}' }), "sb_secret_otra");
  assert.equal(serviceKey({ SUPABASE_SECRET_KEYS: "no es json", SUPABASE_SERVICE_ROLE_KEY: "eyJheredada" }), "eyJheredada");
  assert.equal(serviceKey({ SUPABASE_SECRET_KEYS: "{}", SUPABASE_SERVICE_ROLE_KEY: "eyJheredada" }), "eyJheredada");
  assert.equal(serviceKey({ SUPABASE_SECRET_KEYS: '{"default":5}' }), "");
  assert.equal(serviceKey({}), "");
});

test("order-status funciona solo con la clave nueva (sb_secret_), enviada únicamente en apikey", async () => {
  const seen = [];
  const env = { SITE_URL: SITE, SUPABASE_URL: "https://abc.supabase.co", SUPABASE_SECRET_KEYS: '{"default":"sb_secret_abc"}' };
  const app = createApp(env, { log: quiet, fetchImpl: async (url, init) => { seen.push(init.headers); return Response.json(null); } });
  const res = await app.orderStatus(post({ order_id: "00000000-0000-4000-8000-000000000000", token: "x".repeat(43) }, { path: "order-status" }));
  assert.equal(res.status, 404);
  assert.equal(seen[0].apikey, "sb_secret_abc");
  assert.equal(seen[0].authorization, undefined, "una clave sb_secret_ en Authorization la rechaza la plataforma");
});

test("restDb: llama a /rest/v1/rpc/<función> con la clave de servicio y traduce los errores", async () => {
  const calls = [];
  const answer = [Response.json({ ok: 1 }), new Response(null, { status: 204 }), Response.json({ code: "P0001", message: "unknown_pack" }, { status: 400 }), new Response("<html>", { status: 502 })];
  const db = restDb({ url: "https://abc.supabase.co/", serviceKey: "svc", fetchImpl: async (url, init) => { calls.push({ url, init }); return answer.shift(); } });
  assert.deepEqual(await db.rpc("get_order", { p_order_id: "x" }), { ok: 1 });
  assert.equal(await db.rpc("fail_order", { p_order_id: "x" }), null);
  await assert.rejects(db.rpc("create_order", {}), { message: "unknown_pack", code: "P0001", status: 400 });
  await assert.rejects(db.rpc("get_order", {}), { message: "rpc_502", status: 502 });
  assert.equal(calls[0].url, "https://abc.supabase.co/rest/v1/rpc/get_order");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.apikey, "svc");
  assert.equal(calls[0].init.headers.authorization, "Bearer svc", "la clave heredada (JWT) va también en Authorization");
  assert.equal(calls[0].init.body, JSON.stringify({ p_order_id: "x" }));
});
