/* Acceso a la base de datos: solo llamadas a las funciones SQL de la migración (PostgREST /rpc) con la clave de servicio.
   Los manejadores usan { rpc(nombre, argumentos) }; las pruebas ponen una base real en memoria con la misma forma. */

export class DbError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    Object.assign(this, { status, code });
  }
}

export function restDb({ url, serviceKey, fetchImpl = fetch }) {
  const base = url.replace(/\/+$/, "");
  return {
    async rpc(fn, args = {}) {
      const res = await fetchImpl(`${base}/rest/v1/rpc/${fn}`, {
        method: "POST",
        // Las claves nuevas (sb_secret_…) no son JWT: solo van en "apikey". La clave heredada service_role sí va también en Authorization.
        headers: { "content-type": "application/json", apikey: serviceKey, ...(serviceKey.startsWith("sb_") ? {} : { authorization: `Bearer ${serviceKey}` }) },
        body: JSON.stringify(args),
        signal: AbortSignal.timeout(10_000),
      });
      const text = await res.text();
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch { /* cuerpo vacío o no JSON */ }
      if (!res.ok) throw new DbError(body?.message ?? `rpc_${res.status}`, { status: res.status, code: body?.code });
      return body;
    },
  };
}
