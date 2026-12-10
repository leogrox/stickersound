-- StickerSound · pedidos y pagos
--
-- Las tablas tienen RLS activado y NINGUNA política a propósito: ni "anon" ni "authenticated" leen o escriben nada.
-- Todo pasa por las funciones de abajo, que solo puede ejecutar "service_role" (las Edge Functions con la clave de servicio).
-- El navegador nunca habla con la base de datos: habla con las Edge Functions create-checkout y order-status.

create table public.catalog_packs (
  id          text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  name        text not null check (length(name) between 1 and 80),
  price_cents integer not null check (price_cents between 50 and 100000), -- 0,50 es el mínimo que cobra Stripe en USD
  active      boolean not null default true
);

create table public.orders (
  id                  uuid primary key default gen_random_uuid(),
  token_hash          text not null check (token_hash ~ '^[0-9a-f]{64}$'), -- SHA-256 del token que ve el comprador; el token no se guarda
  email               text not null check (length(email) between 3 and 254),
  items               jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 20),
  amount_cents        integer not null check (amount_cents > 0),
  currency            text not null check (currency ~ '^[a-z]{3}$'),
  status              text not null default 'pending'
                      check (status in ('pending', 'paid', 'failed', 'expired', 'refunded', 'review')),
  provider            text not null check (provider ~ '^[a-z_]{2,20}$'),
  provider_session_id text,
  provider_payment_id text,
  created_at          timestamptz not null default now(),
  paid_at             timestamptz,
  unique (provider, provider_session_id)
);
create index orders_email_created_idx on public.orders (email, created_at);
create index orders_payment_idx on public.orders (provider, provider_payment_id) where provider_payment_id is not null;

-- Un registro por evento recibido del proveedor: la clave primaria hace que repetir un evento no cambie nada.
create table public.payment_events (
  provider    text not null,
  event_id    text not null,
  event_type  text not null,
  order_id    uuid references public.orders (id) on delete set null,
  outcome     text not null default 'received',
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);

alter table public.catalog_packs   enable row level security;
alter table public.orders          enable row level security;
alter table public.payment_events  enable row level security;
revoke all on public.catalog_packs, public.orders, public.payment_events from public, anon, authenticated;

/* ---------------------------------------------------------------------------------------------
   create_order: el servidor pone los precios (nunca el navegador) y limita los pedidos pendientes por correo.
   Errores (el texto del mensaje es el código que lee la Edge Function):
   invalid_email · invalid_items · unknown_pack · too_many_pending
   --------------------------------------------------------------------------------------------- */
create function public.create_order(p_email text, p_pack_ids text[], p_token_hash text, p_provider text, p_currency text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email    text := lower(btrim(coalesce(p_email, '')));
  v_wanted   integer;
  v_found    integer;
  v_amount   integer;
  v_items    jsonb;
  v_id       uuid;
begin
  if length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'invalid_email';
  end if;
  if p_pack_ids is null or coalesce(array_length(p_pack_ids, 1), 0) not between 1 and 20 then
    raise exception 'invalid_items';
  end if;

  select count(distinct x) into v_wanted from unnest(p_pack_ids) as x;
  select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'price_cents', c.price_cents) order by u.ord),
         sum(c.price_cents)::integer,
         count(*)
    into v_items, v_amount, v_found
    from (select distinct on (x) x, ord from unnest(p_pack_ids) with ordinality as t(x, ord) order by x, ord) u
    join public.catalog_packs c on c.id = u.x and c.active;
  if v_found is distinct from v_wanted or v_found = 0 then
    raise exception 'unknown_pack';
  end if;

  if (select count(*) from public.orders
       where email = v_email and status = 'pending' and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'too_many_pending';
  end if;

  insert into public.orders (token_hash, email, items, amount_cents, currency, provider)
  values (p_token_hash, v_email, v_items, v_amount, lower(p_currency), p_provider)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'amount_cents', v_amount, 'currency', lower(p_currency), 'items', v_items);
end;
$$;

/* Guarda la sesión de pago del proveedor en el pedido (solo una vez y mientras esté pendiente). */
create function public.set_order_session(p_order_id uuid, p_session_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.orders set provider_session_id = p_session_id
   where id = p_order_id and status = 'pending' and provider_session_id is null;
  if not found then
    raise exception 'order_not_updatable';
  end if;
end;
$$;

/* Marca como fallido un pedido cuya sesión de pago no llegó a crearse. */
create function public.fail_order(p_order_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.orders set status = 'failed'
   where id = p_order_id and status = 'pending' and provider_session_id is null;
$$;

/* Devuelve el pedido (con el hash del token para que la Edge Function lo compare) o null. */
create function public.get_order(p_order_id uuid)
returns jsonb
language sql
security definer
set search_path = ''
stable
as $$
  select jsonb_build_object('id', id, 'token_hash', token_hash, 'status', status,
                            'amount_cents', amount_cents, 'currency', currency, 'items', items)
    from public.orders where id = p_order_id;
$$;

/* ---------------------------------------------------------------------------------------------
   apply_payment_event: aplica un evento del proveedor (ya verificado por la Edge Function) una sola vez.
   p_action: paid | failed | expired | refunded.
   Devuelve el resultado: paid · already_paid · amount_mismatch · late_payment · unexpected_state · failed ·
   expired · refunded · ignored_state · unknown_order · order_mismatch · duplicate
   Un pago cuyo importe o moneda no coinciden con el pedido NO entrega nada: queda en "review".
   --------------------------------------------------------------------------------------------- */
create function public.apply_payment_event(
  p_provider text, p_event_id text, p_event_type text, p_action text,
  p_order_id uuid, p_session_id text, p_payment_id text, p_amount_cents integer, p_currency text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  o         public.orders;
  v_outcome text;
begin
  if p_action is null or p_action not in ('paid', 'failed', 'expired', 'refunded') then
    raise exception 'invalid_action';
  end if;

  insert into public.payment_events (provider, event_id, event_type)
  values (p_provider, p_event_id, p_event_type)
  on conflict do nothing;
  if not found then
    return 'duplicate';
  end if;

  if p_action = 'refunded' then
    -- los reembolsos llegan referidos al pago, no a la sesión
    select * into o from public.orders
     where provider = p_provider and p_payment_id is not null and provider_payment_id = p_payment_id
       for update;
  else
    select * into o from public.orders
     where provider = p_provider and p_session_id is not null and provider_session_id = p_session_id
       for update;
    if not found and p_order_id is not null then
      -- si la sesión no llegó a guardarse en el pedido, se enlaza ahora con el id que el proveedor devuelve firmado
      select * into o from public.orders
       where id = p_order_id and provider = p_provider and provider_session_id is null
         for update;
      if found then
        update public.orders set provider_session_id = p_session_id where id = o.id;
      end if;
    end if;
  end if;

  if not found then
    v_outcome := 'unknown_order';
  elsif p_order_id is not null and o.id <> p_order_id then
    v_outcome := 'order_mismatch';
  elsif p_action = 'paid' then
    if o.status = 'paid' then
      v_outcome := 'already_paid';
    elsif o.status = 'pending' and o.amount_cents = p_amount_cents and o.currency = lower(coalesce(p_currency, '')) then
      update public.orders
         set status = 'paid', paid_at = now(), provider_payment_id = coalesce(p_payment_id, provider_payment_id)
       where id = o.id;
      v_outcome := 'paid';
    elsif o.status in ('pending', 'failed', 'expired') then
      update public.orders
         set status = 'review', provider_payment_id = coalesce(p_payment_id, provider_payment_id)
       where id = o.id;
      v_outcome := case when o.status = 'pending' then 'amount_mismatch' else 'late_payment' end;
    else
      v_outcome := 'unexpected_state';
    end if;
  elsif p_action = 'failed' then
    if o.status = 'pending' then
      update public.orders set status = 'failed' where id = o.id;
      v_outcome := 'failed';
    else
      v_outcome := 'ignored_state';
    end if;
  elsif p_action = 'expired' then
    if o.status = 'pending' then
      update public.orders set status = 'expired' where id = o.id;
      v_outcome := 'expired';
    else
      v_outcome := 'ignored_state';
    end if;
  else -- refunded
    if o.status in ('paid', 'review') then
      update public.orders set status = 'refunded' where id = o.id;
      v_outcome := 'refunded';
    else
      v_outcome := 'ignored_state';
    end if;
  end if;

  update public.payment_events set order_id = o.id, outcome = v_outcome
   where provider = p_provider and event_id = p_event_id;
  return v_outcome;
end;
$$;

-- Solo las Edge Functions (service_role) ejecutan las funciones.
revoke all on function public.create_order(text, text[], text, text, text)                                  from public, anon, authenticated;
revoke all on function public.set_order_session(uuid, text)                                                 from public, anon, authenticated;
revoke all on function public.fail_order(uuid)                                                              from public, anon, authenticated;
revoke all on function public.get_order(uuid)                                                               from public, anon, authenticated;
revoke all on function public.apply_payment_event(text, text, text, text, uuid, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.create_order(text, text[], text, text, text)                                  to service_role;
grant execute on function public.set_order_session(uuid, text)                                                 to service_role;
grant execute on function public.fail_order(uuid)                                                              to service_role;
grant execute on function public.get_order(uuid)                                                               to service_role;
grant execute on function public.apply_payment_event(text, text, text, text, uuid, text, text, integer, text) to service_role;
