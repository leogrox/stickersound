/* Servidor de PRUEBAS de la pasarela: las funciones reales (supabase/functions/_shared) sobre PostgreSQL real en memoria,
   detrás de HTTP, para que el navegador las use como usaría las de Supabase. Lo único falso es Stripe: su API y su página de pago.
   Rutas /__stripe/* (solo de prueba): simulan lo que hace Stripe al pagar, caducar o reembolsar, enviando el webhook FIRMADO
   a /payment-webhook igual que lo haría Stripe. */
import { createHmac } from "node:crypto";
import http from "node:http";
import { createHandlers } from "../supabase/functions/_shared/handlers.mjs";
import { stripeProvider } from "../supabase/functions/_shared/stripe.mjs";
import { bootDb, pgliteDb } from "./pay-harness.mjs";

export const WHSEC = "whsec_e2e";
export const SK = "sk_test_e2e";

export async function startPayServer({ siteUrl, port = 0 }) {
  const pg = await bootDb();
  const sessions = new Map(); // id → { id, form, status }
  let n = 0;

  const fakeStripeApi = async (url, init) => {
    if (url !== "https://api.stripe.com/v1/checkout/sessions" || init.headers.authorization !== `Bearer ${SK}`) return Response.json({ error: { type: "invalid_request_error" } }, { status: 401 });
    const form = Object.fromEntries(new URLSearchParams(init.body));
    const id = `cs_test_${++n}`;
    sessions.set(id, { id, form, status: "open", payment_intent: `pi_test_${n}` });
    return Response.json({ id, url: `https://checkout.stripe.com/c/pay/${id}` });
  };
  const handlers = createHandlers({
    db: pgliteDb(pg), siteUrl, log: { error: () => {} },
    provider: stripeProvider({ secretKey: SK, webhookSecret: WHSEC, fetchImpl: fakeStripeApi }),
  });

  const amountOf = (s) => Object.entries(s.form).filter(([k]) => k.endsWith("[unit_amount]")).reduce((a, [, v]) => a + Number(v), 0);
  async function sendWebhook(event) {
    const body = JSON.stringify(event), t = Math.floor(Date.now() / 1000);
    const sig = `t=${t},v1=${createHmac("sha256", WHSEC).update(`${t}.${body}`).digest("hex")}`;
    return handlers.webhook(new Request("http://pay.test/payment-webhook", { method: "POST", headers: { "stripe-signature": sig }, body }));
  }
  const sessionEvent = (type, s, over = {}) => ({
    id: `evt_${++n}`, type,
    data: { object: { id: s.id, object: "checkout.session", mode: "payment", payment_status: "paid", client_reference_id: s.form.client_reference_id,
      amount_total: amountOf(s), currency: "usd", payment_intent: s.payment_intent, ...over } },
  });

  async function stripeAction(action, id) {
    const s = sessions.get(id);
    if (!s) return Response.json({ error: "no_session" }, { status: 404 });
    if (action === "info") return Response.json({ success_url: s.form.success_url, cancel_url: s.form.cancel_url, amount_cents: amountOf(s) });
    let hook;
    if (action === "pay") { hook = await sendWebhook(sessionEvent("checkout.session.completed", s)); s.status = "complete"; }
    else if (action === "expire") { hook = await sendWebhook(sessionEvent("checkout.session.expired", s, { payment_status: "unpaid" })); s.status = "expired"; }
    else if (action === "refund") {
      hook = await sendWebhook({ id: `evt_${++n}`, type: "charge.refunded", data: { object: { object: "charge", amount: amountOf(s), amount_refunded: amountOf(s), refunded: true, payment_intent: s.payment_intent } } });
    } else return Response.json({ error: "acción desconocida" }, { status: 400 });
    return Response.json({ success_url: s.form.success_url, cancel_url: s.form.cancel_url, amount_cents: amountOf(s), webhook: await hook.json() });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const url = new URL(req.url, "http://pay.test");
      const headers = { ...req.headers }; delete headers.host; delete headers.connection; delete headers["content-length"];
      const request = new Request(url, { method: req.method, headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) });
      const fn = url.pathname.split("/").filter(Boolean).pop();
      let response;
      if (url.pathname.startsWith("/__stripe/")) {
        response = await stripeAction(url.pathname.split("/")[2], url.searchParams.get("session"));
      } else if (fn === "create-checkout") response = await handlers.createCheckout(request);
      else if (fn === "order-status") response = await handlers.orderStatus(request);
      else if (fn === "payment-webhook") response = await handlers.webhook(request);
      else response = new Response("no existe", { status: 404 });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      res.writeHead(500); res.end(String(e));
    }
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`, pg, sessions,
    close: async () => { server.close(); await pg.close(); },
  };
}
