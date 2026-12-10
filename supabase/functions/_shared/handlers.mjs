/* Manejadores HTTP de la pasarela: crear pago, estado del pedido y aviso (webhook) del proveedor.
   Reciben todo lo externo por parámetro (base de datos, proveedor, reloj) para poder probarlos sin red. */
import {
  EMAIL_RE, PACK_ID_RE, SignatureError, TOKEN_RE, UUID_RE,
  corsHeaders, json, originOf, randomToken, readText, sha256Hex, timingSafeEqual,
} from "./core.mjs";

const MAX_BODY = 4096;
const MAX_WEBHOOK = 1_000_000;
const MAX_PACKS = 20;

/* Errores de la base de datos que son culpa de la petición, con su respuesta HTTP. */
const DB_ERRORS = {
  invalid_email: [400, "invalid_email"],
  invalid_items: [400, "invalid_items"],
  unknown_pack: [400, "unknown_pack"],
  too_many_pending: [429, "too_many_pending"],
};

export function createHandlers({ db, provider, siteUrl, currency = "usd", log = console }) {
  const origin = originOf(siteUrl);
  const cors = corsHeaders(origin);

  const reply = (body, status = 200) => json(body, status, cors);
  const fail = (status, code) => reply({ error: code }, status);

  /** Comprobaciones comunes de las rutas que llama el navegador; devuelve una Response si hay que cortar. */
  async function gate(req) {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return fail(405, "method_not_allowed");
    const from = req.headers.get("origin");
    if (from && from !== origin) return fail(403, "origin_not_allowed");
    return null;
  }

  async function readJson(req) {
    const text = await readText(req, MAX_BODY);
    if (text === null) return { error: fail(413, "payload_too_large") };
    try {
      const body = JSON.parse(text);
      if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Error("no_objeto");
      return { body };
    } catch {
      return { error: fail(400, "invalid_request") };
    }
  }

  return {
    /** POST { email, packs: [id…] } → { order_id, token, checkout_url }. El precio lo pone el servidor. */
    async createCheckout(req) {
      const stop = await gate(req);
      if (stop) return stop;
      const { body, error } = await readJson(req);
      if (error) return error;

      const email = typeof body.email === "string" ? body.email.trim() : "";
      const packs = body.packs;
      if (!EMAIL_RE.test(email) || email.length > 254) return fail(400, "invalid_email");
      if (!Array.isArray(packs) || packs.length < 1 || packs.length > MAX_PACKS || !packs.every((p) => typeof p === "string" && PACK_ID_RE.test(p))) {
        return fail(400, "invalid_items");
      }

      const token = randomToken();
      let order;
      try {
        order = await db.rpc("create_order", {
          p_email: email, p_pack_ids: packs, p_token_hash: await sha256Hex(token), p_provider: provider.name, p_currency: currency,
        });
      } catch (e) {
        const known = DB_ERRORS[e?.message];
        if (known) return fail(...known);
        log.error("create_order_failed", { message: e?.message, code: e?.code });
        return fail(500, "internal_error");
      }

      const ret = new URL(siteUrl);
      ret.search = ""; ret.hash = "";
      const successUrl = new URL(ret); successUrl.searchParams.set("pago", `${order.id}.${token}`);
      const cancelUrl = new URL(ret); cancelUrl.searchParams.set("pago", "cancelado");

      let session;
      try {
        session = await provider.createCheckout({ order, email: email.toLowerCase(), successUrl: successUrl.href, cancelUrl: cancelUrl.href });
      } catch (e) {
        log.error("create_checkout_failed", { order: order.id, message: e?.message, status: e?.status, type: e?.type, code: e?.code });
        await db.rpc("fail_order", { p_order_id: order.id }).catch((err) => log.error("fail_order_failed", { order: order.id, message: err?.message }));
        return fail(502, "provider_error");
      }

      try {
        await db.rpc("set_order_session", { p_order_id: order.id, p_session_id: session.id });
      } catch (e) {
        // No se corta el pago: el webhook enlaza la sesión con el pedido por el id firmado que devuelve el proveedor.
        log.error("set_order_session_failed", { order: order.id, message: e?.message });
      }
      return reply({ order_id: order.id, token, checkout_url: session.url });
    },

    /** POST { order_id, token } → { status, amount_cents, currency, packs? }. Los packs solo se devuelven si está pagado. */
    async orderStatus(req) {
      const stop = await gate(req);
      if (stop) return stop;
      const { body, error } = await readJson(req);
      if (error) return error;
      if (typeof body.order_id !== "string" || !UUID_RE.test(body.order_id) || typeof body.token !== "string" || !TOKEN_RE.test(body.token)) {
        return fail(400, "invalid_request");
      }

      let order;
      try {
        order = await db.rpc("get_order", { p_order_id: body.order_id });
      } catch (e) {
        log.error("get_order_failed", { message: e?.message, code: e?.code });
        return fail(500, "internal_error");
      }
      // Pedido inexistente y token equivocado dan la misma respuesta.
      if (!order || !timingSafeEqual(await sha256Hex(body.token), order.token_hash)) return fail(404, "not_found");

      const out = { status: order.status, amount_cents: order.amount_cents, currency: order.currency };
      if (order.status === "paid") out.packs = order.items.map((i) => i.id);
      return reply(out);
    },

    /** Aviso del proveedor (sin CORS: lo llama su servidor). 400 si la firma falla; 500 para que reintente si falla la base. */
    async webhook(req) {
      if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
      const raw = await readText(req, MAX_WEBHOOK);
      if (raw === null) return json({ error: "payload_too_large" }, 413);

      let ev;
      try {
        ev = await provider.parseWebhook({ rawBody: raw, headers: req.headers });
      } catch (e) {
        if (e instanceof SignatureError) return json({ error: "invalid_signature" }, 400);
        log.error("webhook_parse_failed", { message: e?.message });
        return json({ error: "invalid_request" }, 400);
      }
      if (ev.ignored) return json({ received: true, ignored: ev.ignored }, 200);

      try {
        const outcome = await db.rpc("apply_payment_event", {
          p_provider: provider.name, p_event_id: ev.eventId, p_event_type: ev.eventType, p_action: ev.action,
          p_order_id: ev.orderId && UUID_RE.test(ev.orderId) ? ev.orderId : null,
          p_session_id: ev.sessionId, p_payment_id: ev.paymentId, p_amount_cents: ev.amountCents, p_currency: ev.currency,
        });
        if (["amount_mismatch", "late_payment", "unexpected_state", "order_mismatch", "unknown_order"].includes(outcome)) {
          log.error("payment_event_needs_attention", { event: ev.eventId, type: ev.eventType, outcome });
        }
        return json({ received: true, outcome }, 200);
      } catch (e) {
        log.error("apply_payment_event_failed", { event: ev.eventId, message: e?.message, code: e?.code });
        return json({ error: "internal_error" }, 500);
      }
    },
  };
}
