/* Adaptador de Stripe Checkout (página de pago alojada por Stripe: StickerSound nunca ve la tarjeta).
   Es el único archivo que conoce a Stripe: otro proveedor se añade con otro adaptador de la misma forma
   { name, createCheckout(...), parseWebhook(...) } y sin tocar la base de datos ni los manejadores. */
import { SignatureError, hexToBytes } from "./core.mjs";

const enc = new TextEncoder();
const API = "https://api.stripe.com/v1/checkout/sessions";
const SESSION_TTL_S = 3600; // Stripe exige entre 30 minutos y 24 horas
const TOLERANCE_S = 300; // margen de reloj de la firma del webhook (el mismo que usa la librería oficial)

/** Falla la creación de la sesión de pago (se registra el tipo y el código, nunca claves). */
export class ProviderError extends Error {
  constructor(message, { status, type, code } = {}) {
    super(message);
    Object.assign(this, { status, type, code });
  }
}

/** Comprueba la cabecera Stripe-Signature (t=…,v1=…): HMAC-SHA256 de `${t}.${cuerpo}` con la clave del webhook. */
export async function verifyStripeSignature({ payload, header, secret, nowSec }) {
  if (!header || !secret) return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = parts.find(([k]) => k === "t")?.[1];
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!t || !/^\d+$/.test(t) || sigs.length === 0) return false;
  if (Math.abs(nowSec - Number(t)) > TOLERANCE_S) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const data = enc.encode(`${t}.${payload}`);
  for (const sig of sigs) {
    const bytes = hexToBytes(sig);
    if (bytes && (await crypto.subtle.verify("HMAC", key, bytes, data))) return true; // verify() compara en tiempo constante
  }
  return false;
}

const idOf = (x) => (typeof x === "string" ? x : x?.id ?? null);

/** Traduce un evento de Stripe a { ignored } o a la acción que entiende la base de datos. */
export function mapStripeEvent(event) {
  const obj = event?.data?.object;
  const base = { eventId: event?.id, eventType: event?.type };
  if (!base.eventId || !base.eventType || !obj) return { ignored: "evento_incompleto" };
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      if (obj.mode !== "payment") return { ignored: "no_es_pago_unico" };
      // En medios de pago diferidos "completed" llega con payment_status "unpaid": aún no hay dinero.
      if (obj.payment_status !== "paid") return { ignored: "pago_pendiente" };
      return sessionAction(base, "paid", obj, true);
    }
    case "checkout.session.async_payment_failed":
      return sessionAction(base, "failed", obj);
    case "checkout.session.expired":
      return sessionAction(base, "expired", obj);
    case "charge.refunded":
      // Solo un reembolso total quita el acceso; uno parcial se ignora.
      if (!(obj.refunded === true || (obj.amount_refunded > 0 && obj.amount_refunded >= obj.amount))) return { ignored: "reembolso_parcial" };
      return { ...base, action: "refunded", orderId: null, sessionId: null, paymentId: idOf(obj.payment_intent), amountCents: null, currency: null };
    default:
      return { ignored: "evento_no_usado" };
  }
}

function sessionAction(base, action, s, withMoney = false) {
  return {
    ...base,
    action,
    orderId: s.client_reference_id ?? s.metadata?.order_id ?? null,
    sessionId: s.id ?? null,
    paymentId: idOf(s.payment_intent),
    amountCents: withMoney ? s.amount_total ?? null : null,
    currency: withMoney ? s.currency ?? null : null,
  };
}

export function stripeProvider({ secretKey, webhookSecret, fetchImpl = fetch, now = () => Date.now() }) {
  return {
    name: "stripe",

    /** Crea la sesión de Stripe Checkout de un pedido; los importes salen del pedido (servidor), no del navegador. */
    async createCheckout({ order, email, successUrl, cancelUrl }) {
      const f = new URLSearchParams({
        mode: "payment",
        client_reference_id: order.id,
        customer_email: email,
        success_url: successUrl,
        cancel_url: cancelUrl,
        expires_at: String(Math.floor(now() / 1000) + SESSION_TTL_S),
        "metadata[order_id]": order.id,
        "payment_intent_data[metadata][order_id]": order.id,
      });
      order.items.forEach((it, i) => {
        f.set(`line_items[${i}][quantity]`, "1");
        f.set(`line_items[${i}][price_data][currency]`, order.currency);
        f.set(`line_items[${i}][price_data][unit_amount]`, String(it.price_cents));
        f.set(`line_items[${i}][price_data][product_data][name]`, it.name);
        f.set(`line_items[${i}][price_data][product_data][metadata][pack_id]`, it.id);
      });
      let res;
      try {
        res = await fetchImpl(API, {
          method: "POST",
          headers: {
            authorization: `Bearer ${secretKey}`,
            "content-type": "application/x-www-form-urlencoded",
            "idempotency-key": `checkout-${order.id}`, // si se reintenta, Stripe devuelve la misma sesión
          },
          body: f,
          signal: AbortSignal.timeout(10_000),
        });
      } catch (e) {
        throw new ProviderError(`stripe_unreachable:${e?.name ?? "error"}`);
      }
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const err = body?.error ?? {};
        throw new ProviderError(`stripe_${res.status}:${err.type ?? "unknown"}`, { status: res.status, type: err.type, code: err.code });
      }
      let host = "";
      try { host = new URL(body?.url).hostname; } catch { /* sin URL válida */ }
      if (!body?.id || !(host === "stripe.com" || host.endsWith(".stripe.com"))) throw new ProviderError("stripe_respuesta_invalida");
      return { id: body.id, url: body.url };
    },

    /** Verifica la firma sobre el cuerpo EXACTO recibido y lo traduce. Lanza SignatureError si no es de Stripe. */
    async parseWebhook({ rawBody, headers }) {
      const ok = await verifyStripeSignature({
        payload: rawBody,
        header: headers.get("stripe-signature"),
        secret: webhookSecret,
        nowSec: Math.floor(now() / 1000),
      });
      if (!ok) throw new SignatureError("invalid_signature");
      let event;
      try { event = JSON.parse(rawBody); } catch { throw new SignatureError("invalid_json"); }
      return mapStripeEvent(event);
    },
  };
}
