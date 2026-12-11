/* Arma los manejadores con la configuración (variables de entorno) de la función. Si falta algo, responde 503
   "not_configured" en lugar de fallar a medias; el detalle de qué falta solo queda en el registro del servidor. */
import { restDb } from "./db.mjs";
import { createHandlers } from "./handlers.mjs";
import { json } from "./core.mjs";
import { polarProvider } from "./polar.mjs";
import { stripeProvider } from "./stripe.mjs";

const BASE = ["SITE_URL", "SUPABASE_URL"];

/* Proveedores de pago: qué variables necesita cada función y cómo se construye su adaptador. Se elige con PAYMENT_PROVIDER.
   order-status solo lee la base de datos: no depende del proveedor. */
const PROVIDERS = {
  stripe: {
    need: { createCheckout: ["STRIPE_SECRET_KEY"], webhook: ["STRIPE_WEBHOOK_SECRET"] },
    build: (env, deps) => stripeProvider({ secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET, ...deps }),
  },
  polar: {
    need: { createCheckout: ["POLAR_ACCESS_TOKEN", "POLAR_PRODUCT_ID", "POLAR_SERVER"], webhook: ["POLAR_WEBHOOK_SECRET"] },
    check: (env) => (env.POLAR_SERVER && !["sandbox", "production"].includes(env.POLAR_SERVER) ? ["POLAR_SERVER (sandbox o production)"] : []),
    build: (env, deps) => polarProvider({
      accessToken: env.POLAR_ACCESS_TOKEN, webhookSecret: env.POLAR_WEBHOOK_SECRET, productId: env.POLAR_PRODUCT_ID,
      server: env.POLAR_SERVER, ...deps,
    }),
  },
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
  const provider = PROVIDERS[(env.PAYMENT_PROVIDER || "").toLowerCase()];
  const build = (name) => {
    const needsProvider = name !== "orderStatus";
    const missing = [...BASE, ...(needsProvider ? provider?.need[name] ?? [] : [])].filter((k) => !env[k]);
    if (!serviceKey(env)) missing.push("SUPABASE_SECRET_KEYS o SUPABASE_SERVICE_ROLE_KEY");
    if (needsProvider && !provider) missing.push(`PAYMENT_PROVIDER (${Object.keys(PROVIDERS).join(" o ")})`);
    if (needsProvider && provider?.check) missing.push(...provider.check(env));
    if (env.SITE_URL) { try { new URL(env.SITE_URL); } catch { missing.push("SITE_URL (no es una URL)"); } }
    if (missing.length) {
      log.error("not_configured", { handler: name, missing });
      return async () => json({ error: "not_configured" }, 503, { "access-control-allow-origin": "*" });
    }
    const handlers = createHandlers({
      db: restDb({ url: env.SUPABASE_URL, serviceKey: serviceKey(env), fetchImpl }),
      provider: needsProvider ? provider.build(env, { fetchImpl, now }) : null,
      siteUrl: env.SITE_URL,
      currency: (env.CURRENCY || "usd").toLowerCase(),
      log,
    });
    return handlers[name];
  };
  return { createCheckout: build("createCheckout"), orderStatus: build("orderStatus"), webhook: build("webhook") };
}
