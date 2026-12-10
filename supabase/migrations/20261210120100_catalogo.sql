-- Generado con: node supabase/catalog-sql.mjs (los precios salen de js/catalog.js; no editar a mano)
insert into public.catalog_packs (id, name, price_cents) values
  ('reacciones', 'Reacciones épicas', 199),
  ('animales', 'Animales divertidos', 249),
  ('frases', 'Frases del día', 199),
  ('emoticones', 'Emoticones express', 199),
  ('oficina', 'Vida de oficina', 249),
  ('amor', 'Amor y cariño', 149),
  ('futbol', 'Fútbol en el grupo', 199),
  ('fiesta', 'Modo fiesta', 99),
  ('gimnasio', 'Gimnasio y ánimo', 149)
on conflict (id) do update set name = excluded.name, price_cents = excluded.price_cents, active = true;
update public.catalog_packs set active = false where id not in ('reacciones', 'animales', 'frases', 'emoticones', 'oficina', 'amor', 'futbol', 'fiesta', 'gimnasio');
