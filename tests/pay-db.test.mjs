/* SQL de pedidos y pagos probado sobre PostgreSQL real en memoria (ver pay-harness.mjs).
   Uso:  NODE_PATH=<carpeta con @electric-sql/pglite> node --test tests/pay-db.test.mjs */
import assert from "node:assert/strict";
import { before, beforeEach, test } from "node:test";
import { catalogRows } from "../supabase/catalog-sql.mjs";
import { asRole, bootDb, pgliteDb, resetOrders } from "./pay-harness.mjs";

const HASH = "a".repeat(64);
let pg, db, n = 0;

before(async () => { pg = await bootDb(); db = pgliteDb(pg); });
beforeEach(() => resetOrders(pg));

const order = (packs = ["reacciones"], email = "ana@correo.com") =>
  db.rpc("create_order", { p_email: email, p_pack_ids: packs, p_token_hash: HASH, p_provider: "stripe", p_currency: "usd" });
const withSession = async (packs, email) => {
  const o = await order(packs, email);
  const session = `cs_${++n}`;
  await db.rpc("set_order_session", { p_order_id: o.id, p_session_id: session });
  return { ...o, session };
};
const event = (o, over = {}) => db.rpc("apply_payment_event", {
  p_provider: "stripe", p_event_id: `evt_${++n}`, p_event_type: "checkout.session.completed", p_action: "paid",
  p_order_id: null, p_session_id: o.session, p_payment_id: "pi_1", p_amount_cents: o.amount_cents, p_currency: "usd",
  ...Object.fromEntries(Object.entries(over).map(([k, v]) => [`p_${k}`, v])),
});
const row = async (id) => (await pg.query("select * from public.orders where id = $1", [id])).rows[0];
const code = (re) => ({ message: re });

/* ---------- create_order ---------- */
test("el servidor fija el precio con el catálogo y guarda una copia de cada línea", async () => {
  const o = await order(["reacciones", "animo"]);
  assert.equal(o.amount_cents, 199 + 149);
  assert.equal(o.currency, "usd");
  assert.deepEqual(o.items, [
    { id: "reacciones", name: "Reacciones épicas", price_cents: 199 },
    { id: "animo", name: "Dale, tú puedes", price_cents: 149 },
  ]);
  assert.equal((await row(o.id)).status, "pending");
});

test("un pack repetido se cobra una sola vez y se conserva el orden de la primera aparición", async () => {
  const o = await order(["animo", "animo", "reacciones"]);
  assert.deepEqual(o.items.map((i) => i.id), ["animo", "reacciones"]);
  assert.equal(o.amount_cents, 348);
});

test("un pack que no existe o está desactivado rechaza todo el pedido", async () => {
  await assert.rejects(order(["reacciones", "no-existe"]), code("unknown_pack"));
  await pg.exec("update public.catalog_packs set active = false where id = 'fiesta'");
  try { await assert.rejects(order(["fiesta"]), code("unknown_pack")); }
  finally { await pg.exec("update public.catalog_packs set active = true where id = 'fiesta'"); }
  assert.equal((await pg.query("select count(*)::int as n from public.orders")).rows[0].n, 0);
});

test("lista vacía, nula o de más de 20 packs: invalid_items", async () => {
  await assert.rejects(order([]), code("invalid_items"));
  await assert.rejects(order(null), code("invalid_items"));
  await assert.rejects(order(Array(21).fill("animo")), code("invalid_items"));
});

test("el correo se valida y se guarda en minúsculas sin espacios", async () => {
  for (const bad of ["", "nope", "a@b", "a b@c.de", null]) await assert.rejects(order(["animo"], bad), code("invalid_email"), String(bad));
  const o = await order(["animo"], "  Ana@Correo.COM ");
  assert.equal((await row(o.id)).email, "ana@correo.com");
});

test("máximo 5 pedidos pendientes por correo y hora; otro correo, un pedido pagado o uno viejo no cuentan", async () => {
  for (let i = 0; i < 5; i++) await order();
  await assert.rejects(order(), code("too_many_pending"));
  await order(["animo"], "otra@correo.com");

  const first = (await pg.query("select id from public.orders where email = 'ana@correo.com' limit 1")).rows[0].id;
  await pg.query("update public.orders set status = 'paid' where id = $1", [first]);
  await order();
  await assert.rejects(order(), code("too_many_pending"));

  await pg.exec("update public.orders set created_at = now() - interval '2 hours' where email = 'ana@correo.com'");
  await order();
});

/* ---------- sesión, fallo y lectura ---------- */
test("la sesión del proveedor se guarda una sola vez", async () => {
  const o = await order();
  await db.rpc("set_order_session", { p_order_id: o.id, p_session_id: "cs_a" });
  await assert.rejects(db.rpc("set_order_session", { p_order_id: o.id, p_session_id: "cs_b" }), code("order_not_updatable"));
  assert.equal((await row(o.id)).provider_session_id, "cs_a");
});

test("fail_order solo marca como fallido un pedido sin sesión", async () => {
  const sin = await order(), con = await withSession();
  await db.rpc("fail_order", { p_order_id: sin.id });
  await db.rpc("fail_order", { p_order_id: con.id });
  assert.equal((await row(sin.id)).status, "failed");
  assert.equal((await row(con.id)).status, "pending");
});

test("get_order devuelve el pedido con el hash del token, o null si no existe", async () => {
  const o = await order();
  const got = await db.rpc("get_order", { p_order_id: o.id });
  assert.equal(got.token_hash, HASH);
  assert.equal(got.status, "pending");
  assert.equal(await db.rpc("get_order", { p_order_id: "00000000-0000-4000-8000-000000000000" }), null);
});

/* ---------- apply_payment_event ---------- */
test("un pago correcto pasa el pedido a pagado y guarda el pago", async () => {
  const o = await withSession(["reacciones", "animo"]);
  assert.equal(await event(o), "paid");
  const r = await row(o.id);
  assert.equal(r.status, "paid");
  assert.equal(r.provider_payment_id, "pi_1");
  assert.ok(r.paid_at);
});

test("repetir el mismo evento no cambia nada y no duplica el registro", async () => {
  const o = await withSession();
  const args = { event_id: "evt_fijo" };
  assert.equal(await event(o, args), "paid");
  const antes = await row(o.id);
  assert.equal(await event(o, args), "duplicate");
  assert.deepEqual(await row(o.id), antes);
  assert.equal((await pg.query("select count(*)::int as n from public.payment_events")).rows[0].n, 1);
});

test("otro evento de pago del mismo pedido ya pagado: already_paid", async () => {
  const o = await withSession();
  await event(o);
  assert.equal(await event(o, { event_type: "checkout.session.async_payment_succeeded" }), "already_paid");
});

test("importe o moneda distintos NO entregan: el pedido queda en revisión", async () => {
  for (const over of [{ amount_cents: 1 }, { currency: "eur" }, { amount_cents: null }, { currency: null }]) {
    const o = await withSession();
    assert.equal(await event(o, over), "amount_mismatch", JSON.stringify(over));
    const r = await row(o.id);
    assert.equal(r.status, "review");
    assert.equal(r.paid_at, null);
  }
});

test("la moneda se compara sin distinguir mayúsculas", async () => {
  const o = await withSession();
  assert.equal(await event(o, { currency: "USD" }), "paid");
});

test("un evento de una sesión desconocida se registra y no toca ningún pedido", async () => {
  const o = await withSession();
  assert.equal(await event({ ...o, session: "cs_ajena" }), "unknown_order");
  assert.equal((await row(o.id)).status, "pending");
  const ev = (await pg.query("select * from public.payment_events")).rows[0];
  assert.equal(ev.outcome, "unknown_order");
  assert.equal(ev.order_id, null);
});

test("si el id del pedido que firma el proveedor no es el de la sesión, no se toca nada", async () => {
  const a = await withSession(), b = await withSession();
  assert.equal(await event(a, { order_id: b.id }), "order_mismatch");
  assert.equal((await row(a.id)).status, "pending");
  assert.equal((await row(b.id)).status, "pending");
});

test("pago fallido y sesión caducada solo afectan a pedidos pendientes", async () => {
  const f = await withSession(), e = await withSession(), p = await withSession();
  assert.equal(await event(f, { action: "failed", amount_cents: null, currency: null }), "failed");
  assert.equal(await event(e, { action: "expired", amount_cents: null, currency: null }), "expired");
  await event(p);
  assert.equal(await event(p, { action: "failed" }), "ignored_state");
  assert.equal(await event(p, { action: "expired" }), "ignored_state");
  assert.deepEqual([(await row(f.id)).status, (await row(e.id)).status, (await row(p.id)).status], ["failed", "expired", "paid"]);
});

test("un pago que llega a un pedido ya caducado o fallido va a revisión, no se entrega", async () => {
  const o = await withSession();
  await event(o, { action: "expired" });
  assert.equal(await event(o), "late_payment");
  assert.equal((await row(o.id)).status, "review");
});

test("un reembolso total pasa a reembolsado; en otros estados se ignora", async () => {
  const o = await withSession();
  const refund = (over = {}) => event(o, { action: "refunded", session_id: null, order_id: null, amount_cents: null, currency: null, ...over });
  assert.equal(await refund(), "unknown_order"); // todavía no hay ningún pedido con ese pago
  await event(o);
  assert.equal(await refund(), "refunded");
  assert.equal((await row(o.id)).status, "refunded");
  assert.equal(await refund(), "ignored_state");
  assert.equal(await refund({ payment_id: "pi_desconocido" }), "unknown_order");
  assert.equal(await refund({ payment_id: null }), "unknown_order");
});

test("un pedido sin sesión guardada se enlaza con el id firmado del proveedor y se cobra una sola vez", async () => {
  const o = await order();
  assert.equal(await event({ ...o, session: "cs_enlazada" }, { order_id: o.id }), "paid");
  const r = await row(o.id);
  assert.equal(r.provider_session_id, "cs_enlazada");
  assert.equal(r.status, "paid");
});

test("el enlace por id no sirve para un pedido que ya tiene otra sesión", async () => {
  const o = await withSession();
  assert.equal(await event({ ...o, session: "cs_otra" }, { order_id: o.id }), "unknown_order");
  assert.equal((await row(o.id)).status, "pending");
});

test("una acción desconocida se rechaza sin dejar registro", async () => {
  const o = await withSession();
  await assert.rejects(event(o, { action: "regalar" }), code("invalid_action"));
  assert.equal((await pg.query("select count(*)::int as n from public.payment_events")).rows[0].n, 0);
});

/* ---------- permisos ---------- */
test("anon y authenticated no leen ni escriben las tablas ni llaman a las funciones", async () => {
  const o = await order();
  const attempts = [
    "select * from public.orders", "select * from public.payment_events", "select * from public.catalog_packs",
    "insert into public.catalog_packs (id, name, price_cents) values ('x', 'x', 100)",
    "update public.orders set status = 'paid'", "delete from public.orders",
    `select public.get_order('${o.id}')`,
    `select public.create_order('a@b.co', array['animo'], '${HASH}', 'stripe', 'usd')`,
    `select public.set_order_session('${o.id}', 'cs')`, `select public.fail_order('${o.id}')`,
    "select public.apply_payment_event('stripe', 'e', 't', 'paid', null, 's', null, 1, 'usd')",
  ];
  for (const role of ["anon", "authenticated"]) {
    for (const sql of attempts) await assert.rejects(asRole(pg, role, sql), /permission denied/, `${role}: ${sql}`);
  }
  assert.equal((await row(o.id)).status, "pending");
});

test("las tres tablas tienen RLS activado y ninguna política", async () => {
  const t = (await pg.query(`select relname, relrowsecurity from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' order by relname`)).rows;
  assert.deepEqual(t.map((r) => [r.relname, r.relrowsecurity]), [["catalog_packs", true], ["orders", true], ["payment_events", true]]);
  assert.equal((await pg.query("select count(*)::int as n from pg_policies where schemaname = 'public'")).rows[0].n, 0);
});

/* ---------- catálogo ---------- */
test("catalog_packs coincide con js/catalog.js (precios en centavos)", async () => {
  const rows = (await pg.query("select id, name, price_cents, active from public.catalog_packs order by id")).rows;
  const want = catalogRows().map((r) => ({ ...r, active: true })).sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(rows, want);
});
