#!/usr/bin/env node
/* Genera el SQL que sincroniza catalog_packs con js/catalog.js: los precios los decide el servidor, no el navegador.
   Uso:  node supabase/catalog-sql.mjs > supabase/migrations/<fecha>_catalogo.sql  (cada cambio de precios es una migración nueva) */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const CATALOG = new URL("../js/catalog.js", import.meta.url);

export function catalogRows() {
  const src = readFileSync(CATALOG, "utf-8");
  const { PACKS } = vm.runInNewContext(`${src}\n;({ PACKS })`);
  return Array.from(PACKS, (p) => ({ id: p.id, name: p.name, price_cents: Math.round(p.price * 100) })); // Array.from: el arreglo es de este contexto, no del de vm
}

export function catalogSql(rows = catalogRows()) {
  const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
  const values = rows.map((r) => `  (${q(r.id)}, ${q(r.name)}, ${r.price_cents})`).join(",\n");
  return `-- Generado con: node supabase/catalog-sql.mjs (los precios salen de js/catalog.js; no editar a mano)
insert into public.catalog_packs (id, name, price_cents) values
${values}
on conflict (id) do update set name = excluded.name, price_cents = excluded.price_cents, active = true;
update public.catalog_packs set active = false where id not in (${rows.map((r) => q(r.id)).join(", ")});
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(catalogSql());
