/* Utilidades puras de las funciones de pago. Solo APIs estándar (Web Crypto, Request/Response, fetch)
   para que corran igual en Deno (Supabase Edge Functions) y en Node (pruebas). */

const enc = new TextEncoder();

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/; // 32 bytes aleatorios en base64url
export const PACK_ID_RE = /^[a-z0-9-]{1,40}$/;
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** La firma de un webhook no es válida (el proveedor debe recibir 400, no un reintento). */
export class SignatureError extends Error {}

/** Falla la creación de la sesión de pago en el proveedor (se registra el tipo y el código, nunca claves). */
export class ProviderError extends Error {
  constructor(message, { status, type, code } = {}) {
    super(message);
    Object.assign(this, { status, type, code });
  }
}

export const bytesToHex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

export function hexToBytes(hex) {
  if (typeof hex !== "string" || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) return null;
  return Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16));
}

/** Decodifica base64 estándar (con o sin relleno); null si no lo es. */
export function base64ToBytes(b64) {
  if (typeof b64 !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  try {
    return Uint8Array.from(atob(b64.replace(/=+$/, "")), (c) => c.charCodeAt(0));
  } catch { return null; }
}

export async function sha256Hex(text) {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))));
}

/** Token que ve el comprador (256 bits). En la base de datos solo se guarda su SHA-256. */
export function randomToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** Comparación de cadenas en tiempo constante (mismo largo). */
export function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Origen permitido para CORS: el de SITE_URL, nunca "*". */
export const originOf = (siteUrl) => new URL(siteUrl).origin;

export function corsHeaders(allowedOrigin) {
  return {
    "access-control-allow-origin": allowedOrigin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "600",
    vary: "origin",
  };
}

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

/** Lee el cuerpo como texto con tope de tamaño; null si lo supera. */
export async function readText(req, maxBytes) {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  const text = await req.text();
  return text.length > maxBytes ? null : text;
}
