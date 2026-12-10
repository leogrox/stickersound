/* Banco de pruebas de la pasarela: una base de datos PostgreSQL real en memoria (PGlite, PostgreSQL compilado a
   WebAssembly) con los roles de Supabase y las migraciones del proyecto. Así se prueba el SQL y los manejadores
   de verdad, sin tocar ninguna cuenta ni red.  Requiere @electric-sql/pglite (en NODE_PATH, como Playwright). */
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const MIGRATIONS = new URL("../supabase/migrations/", import.meta.url);

export function requireOptional(name) {
  try { return require(name); } catch { return null; }
}

// Lo que Supabase ya trae antes de la primera migración: los tres roles y sus permisos por defecto en "public".
const SUPABASE_ROLES = `
  create role anon nologin noinherit;
  create role authenticated nologin noinherit;
  create role service_role nologin noinherit bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

export async function bootDb() {
  const lib = requireOptional("@electric-sql/pglite");
  if (!lib) throw new Error("Falta @electric-sql/pglite: instálalo fuera del proyecto y apunta NODE_PATH a su node_modules");
  const pg = await lib.PGlite.create();
  await pg.exec(SUPABASE_ROLES);
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) {
    await pg.exec(readFileSync(new URL(f, MIGRATIONS), "utf-8"));
  }
  return pg;
}

/** Misma forma que restDb: rpc(nombre, argumentos con nombre), ejecutado como service_role igual que PostgREST. */
export function pgliteDb(pg) {
  return {
    async rpc(fn, args = {}) {
      if (!/^[a-z_]+$/.test(fn)) throw new Error("nombre de función inválido");
      const keys = Object.keys(args);
      if (!keys.every((k) => /^p_[a-z_]+$/.test(k))) throw new Error("argumento inválido");
      const call = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`;
      return pg.transaction(async (tx) => {
        await tx.exec("set local role service_role");
        const { rows } = await tx.query(call, keys.map((k) => args[k]));
        return rows[0].r ?? null;
      });
    },
  };
}

/** Ejecuta SQL con los permisos de un rol de Supabase (anon, authenticated, service_role). */
export function asRole(pg, role, sql) {
  return pg.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`);
    return tx.query(sql);
  });
}

export const resetOrders = (pg) => pg.exec("truncate public.payment_events, public.orders cascade");
