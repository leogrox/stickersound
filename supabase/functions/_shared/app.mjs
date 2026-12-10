/* Arma los manejadores con la configuración (variables de entorno) de la función. Si falta algo, responde 503
   "not_configured" en lugar de fallar a medias; el detalle de qué falta solo queda en el registro del servidor. */
import { restDb } from "./db.mjs";
import { createHandlers } from "./handlers.mjs";
import { json } from "./core.mjs";
import { stripeProvider } from "./stripe.mjs";

const NEED = {
  createCheckout: ["SITE_URL", "SUPABASE_URL", "STRIPE_SECRET_KEY"],
  orderStatus: ["SITE_URL", "SUPABASE_URL"],
  webhook: ["SITE_URL", "SUPABASE_URL", "STRIPE_WEBHOOK_SECRET"],
};

/* Supabase inyecta la clave secreta nueva en SUPABASE_SECRET_KEYS (JSON {"default": "sb_secret_…"}) y, mientras existan,
   la heredada en SUPABASE_SERVICE_ROLE_KEY. Se prefiere la nueva. */
export function serviceKey(env) {
  try {
    const keys = JSON.parse(env.SUPABASE_SECRET_KEYS || "{}");
    const key = keys.default ?? Object.values(keys)[0];
    if (typeof key === "string" && key) return key;
  } catch { /* JSON inválido: se prueba la heredada */ }
  return env.SUPABASE_SERVICE_ROLE_KEY || "";
}

export function createApp(env, { fetchImpl = fetch, now = () => Date.now(), log = console } = {}) {
  const providerName = (env.PAYMENT_PROVIDER || "stripe").toLowerCase();
  const build = (name) => {
    const missing = NEED[name].filter((k) => !env[k]);
    if (!serviceKey(env)) missing.push("SUPABASE_SECRET_KEYS o SUPABASE_SERVICE_ROLE_KEY");
    if (providerName !== "stripe") missing.push("PAYMENT_PROVIDER (solo hay adaptador de stripe)");
    if (env.SITE_URL) { try { new URL(env.SITE_URL); } catch { missing.push("SITE_URL (no es una URL)"); } }
    if (missing.length) {
      log.error("not_configured", { handler: name, missing });
      return async () => json({ error: "not_configured" }, 503, { "access-control-allow-origin": "*" });
    }
    const handlers = createHandlers({
      db: restDb({ url: env.SUPABASE_URL, serviceKey: serviceKey(env), fetchImpl }),
      provider: stripeProvider({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET, fetchImpl, now }),
      siteUrl: env.SITE_URL,
      currency: (env.CURRENCY || "usd").toLowerCase(),
      log,
    });
    return handlers[name];
  };
  return { createCheckout: build("createCheckout"), orderStatus: build("orderStatus"), webhook: build("webhook") };
}
