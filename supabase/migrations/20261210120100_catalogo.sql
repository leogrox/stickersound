-- Generado con: node supabase/catalog-sql.mjs (los precios salen de js/catalog.js; no editar a mano)
insert into public.catalog_packs (id, name, price_cents) values
  ('reacciones', 'Reacciones épicas', 199),
  ('drama', 'Drama total', 199),
  ('animo', 'Dale, tú puedes', 149),
  ('oficina', 'Vida de oficina', 199),
  ('fiesta', 'Modo fiesta', 99)
on conflict (id) do update set name = excluded.name, price_cents = excluded.price_cents, active = true;
update public.catalog_packs set active = false where id not in ('reacciones', 'drama', 'animo', 'oficina', 'fiesta');
