-- Fleet service plans. Paste into the Supabase SQL editor and run once,
-- after schema.sql and portal.sql.
--
-- A fleet manager signs in to the customer portal and saves a service plan
-- for their account: which maintenance their vehicles get and how often.
-- The shop treats the plan as approval to do that work when it is due, so
-- who may write it matters: only someone signed in with the email the SHOP
-- has on file for that account (the account's customer_portal row, which
-- only shop staff can write), and only for an account the shop has marked
-- as a fleet. Shop staff can read and write every plan for their shop, to
-- take one down by phone.

create table if not exists fleet_plans (
  shop_id uuid not null references shops(id) on delete cascade,
  customer_id text not null,
  email text not null default '',   -- the login that last saved it ('' = taken down by the shop)
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (shop_id, customer_id),
  constraint fleet_plans_small check (octet_length(data::text) < 100000)
);

drop trigger if exists fleet_plans_touch on fleet_plans;
create trigger fleet_plans_touch before insert or update on fleet_plans
  for each row execute function touch_updated_at();

alter table fleet_plans enable row level security;

drop policy if exists "members rw fleet plans" on fleet_plans;
create policy "members rw fleet plans" on fleet_plans
  for all using (is_member(shop_id)) with check (is_member(shop_id));

-- Is the signed-in person the fleet manager of this account? True when the
-- shop's own portal record for the account carries their email and is a
-- fleet account. security definer so the check doesn't depend on what the
-- caller can read; it only ever answers yes or no about the caller.
create or replace function is_fleet_manager(p_shop uuid, p_customer text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from customer_portal cp
    where cp.shop_id = p_shop
      and cp.customer_id = p_customer
      and cp.email is not null
      and lower(cp.email) = lower(nullif(coalesce(auth.jwt() ->> 'email', ''), ''))
      and cp.data ? 'fleet'
  );
$$;
revoke all on function is_fleet_manager(uuid, text) from public;
grant execute on function is_fleet_manager(uuid, text) to authenticated;

drop policy if exists "fleet manager reads own plan" on fleet_plans;
create policy "fleet manager reads own plan" on fleet_plans
  for select using (is_fleet_manager(shop_id, customer_id));

drop policy if exists "fleet manager adds own plan" on fleet_plans;
create policy "fleet manager adds own plan" on fleet_plans
  for insert with check (
    is_fleet_manager(shop_id, customer_id)
    and lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );

drop policy if exists "fleet manager changes own plan" on fleet_plans;
create policy "fleet manager changes own plan" on fleet_plans
  for update using (is_fleet_manager(shop_id, customer_id))
  with check (
    is_fleet_manager(shop_id, customer_id)
    and lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
