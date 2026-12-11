/* Adaptador de Polar (https://polar.sh): página de pago alojada y «vendedor oficial» (merchant of record): Polar
   cobra, se encarga de los impuestos de cada país y paga al vendedor. StickerSound nunca ve la tarjeta.
   Misma forma que el de Stripe, { name, createCheckout(...), parseWebhook(...) }: no toca la base de datos ni los manejadores.

   Cómo encaja el carrito: Polar vende UN producto por pago, así que existe un único producto «Pedido» (POLAR_PRODUCT_ID) y
   cada sesión lleva un precio fijo de un solo uso (`prices`) con el total que calculó el servidor. Qué packs se compraron
   lo sabe nuestra base de datos, no Polar. */
import { ProviderError, SignatureError, base64ToBytes } from "./core.mjs";

const enc = new TextEncoder();
const SERVERS = { sandbox: "https://sandbox-api.polar.sh", production: "https://api.polar.sh" };
const API_VERSION = "2026-10"; // versión del esquema que documenta Polar y que fijan estas pruebas
const TOLERANCE_S = 300; // margen de reloj de la firma (el de Standard Webhooks)

/** Claves posibles de un secreto `whsec_…`: Standard Webhooks (lo que sigue al prefijo, en base64) y, para los secretos
    antiguos de Polar, los bytes UTF-8 del texto completo. Ambas son HMAC con el secreto: aceptar las dos no debilita nada. */
function candidateKeys(secret) {
  const keys = [];
  const decoded = base64ToBytes(secret.startsWith("whsec_") ? secret.slice(6) : secret);
  if (decoded?.length) keys.push(decoded);
  keys.push(enc.encode(secret));
  return keys;
}

/** Standard Webhooks: cabeceras webhook-id, webhook-timestamp y webhook-signature ("v1,<base64>", varias separadas por
    espacios). Firma = base64(HMAC-SHA256(clave, `${id}.${timestamp}.${cuerpo}`)) sobre el cuerpo EXACTO recibido. */
export async function verifyStandardWebhook({ payload, id, timestamp, signature, secret, nowSec }) {
  if (!id || !timestamp || !signature || typeof secret !== "string" || !secret) return false;
  if (!/^\d+$/.test(timestamp) || Math.abs(nowSec - Number(timestamp)) > TOLERANCE_S) return false;
  const data = enc.encode(`${id}.${timestamp}.${payload}`);
  const sigs = signature.split(" ").map((part) => {
    const [version, value] = part.split(",");
    return version === "v1" ? base64ToBytes(value) : null;
  }).filter(Boolean);
  for (const raw of candidateKeys(secret)) {
    const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    for (const sig of sigs) {
      if (await crypto.subtle.verify("HMAC", key, sig, data)) return true; // verify() compara en tiempo constante
    }
  }
  return false;
}

/** Traduce un evento de Polar a { ignored } o a la acción que entiende la base de datos.
    Importe = net_amount (después de descuentos y ANTES de impuestos): es el precio que fijó el servidor. Si Polar cobrara
    otra cosa (un descuento, por ejemplo), no coincide y el pedido queda en revisión en lugar de entregarse. */
export function mapPolarEvent({ webhookId, event }) {
  const o = event?.data;
  if (!webhookId || typeof event?.type !== "string" || !o || typeof o !== "object") return { ignored: "evento_incompleto" };
  const base = { eventId: webhookId, eventType: event.type };
  switch (event.type) {
    case "order.paid":
      if (o.status !== "paid") return { ignored: "pago_pendiente" };
      return {
        ...base, action: "paid",
        orderId: typeof o.metadata?.order_id === "string" ? o.metadata.order_id : null,
        sessionId: typeof o.checkout_id === "string" ? o.checkout_id : null,
        paymentId: typeof o.id === "string" ? o.id : null,
        amountCents: Number.isInteger(o.net_amount) ? o.net_amount : null,
        currency: typeof o.currency === "string" ? o.currency : null,
      };
    case "order.refunded":
      // Solo un reembolso total quita el acceso; uno parcial llega con status "partially_refunded" y se ignora.
      if (o.status !== "refunded") return { ignored: "reembolso_parcial" };
      return { ...base, action: "refunded", orderId: null, sessionId: null, paymentId: typeof o.id === "string" ? o.id : null, amountCents: null, currency: null };
    default:
      return { ignored: "evento_no_usado" };
  }
}

export function polarProvider({ accessToken, webhookSecret, productId, server, fetchImpl = fetch, now = () => Date.now() }) {
  return {
    name: "polar",

    /** Crea la sesión de pago de un pedido; el importe sale del pedido (servidor), no del navegador. */
    async createCheckout({ order, email, successUrl }) {
      const base = SERVERS[server]; // sin valor por defecto: apuntar a producción por descuido movería dinero real
      if (!base) throw new ProviderError("polar_servidor_invalido");
      const body = {
        products: [productId],
        prices: { [productId]: [{ amount_type: "fixed", price_amount: order.amount_cents, price_currency: order.currency }] },
        customer_email: email,
        success_url: successUrl,
        allow_discount_codes: false,
        metadata: { order_id: order.id, packs: order.items.map((i) => i.id).join(",").slice(0, 500) }, // Polar admite 500 caracteres por valor
      };
      let res;
      try {
        res = await fetchImpl(`${base}/v1/checkouts/`, {
          method: "POST",
          headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json", "polar-version": API_VERSION },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(10_000),
        });
      } catch (e) {
        throw new ProviderError(`polar_unreachable:${e?.name ?? "error"}`);
      }
      const answer = await res.json().catch(() => null);
      if (!res.ok) {
        // Un 422 trae el campo que falla (detail[].loc), nunca valores; con eso se diagnostica una mala configuración.
        const invalid = Array.isArray(answer?.detail);
        const code = invalid ? answer.detail.slice(0, 5).map((d) => (Array.isArray(d?.loc) ? d.loc.join(".") : "?")).join(",") : undefined;
        throw new ProviderError(`polar_${res.status}:${invalid ? "validation" : answer?.error ?? "unknown"}`, { status: res.status, type: invalid ? "validation" : answer?.error, code });
      }
      let host = "";
      try { host = new URL(answer?.url).hostname; } catch { /* sin URL válida */ }
      if (typeof answer?.id !== "string" || !answer.id || !(host === "polar.sh" || host.endsWith(".polar.sh"))) throw new ProviderError("polar_respuesta_invalida");
      return { id: answer.id, url: answer.url };
    },

    /** Verifica la firma sobre el cuerpo EXACTO recibido y lo traduce. Lanza SignatureError si no es de Polar. */
    async parseWebhook({ rawBody, headers }) {
      const id = headers.get("webhook-id");
      const ok = await verifyStandardWebhook({
        payload: rawBody, id,
        timestamp: headers.get("webhook-timestamp"),
        signature: headers.get("webhook-signature"),
        secret: webhookSecret,
        nowSec: Math.floor(now() / 1000),
      });
      if (!ok) throw new SignatureError("invalid_signature");
      let event;
      try { event = JSON.parse(rawBody); } catch { throw new SignatureError("invalid_json"); }
      return mapPolarEvent({ webhookId: id, event });
    },
  };
}
