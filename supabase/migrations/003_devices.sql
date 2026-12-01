-- Betaal: manage devices (spec 03)
-- Run once in the Supabase SQL editor after 002_heartbeat.sql. Safe to re-run.
--  * Scanning a new code with an already-paired phone reconnects the SAME device (no duplicates).
--  * A blank name becomes "Betaal N".
--  * The dashboard can see when its code was used, and can rename or remove devices.

alter table public.pair_codes add column if not exists claimed_device uuid;

-- join_home: validates the code, marks it used, adds the caller as a sensor member,
-- and reuses this phone's existing device in that home if it has one.
create or replace function public.join_home(pair_code text, device_name text default '')
returns table (joined_home_id uuid, joined_device_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  pc public.pair_codes%rowtype;
  d uuid;
  n text := nullif(trim(coalesce(device_name, '')), '');
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into pc from public.pair_codes where code = upper(trim(pair_code)) for update;
  if not found then raise exception 'invalid code'; end if;
  if pc.used then raise exception 'code already used'; end if;
  if pc.expires_at < now() then raise exception 'code expired'; end if;

  insert into public.home_members (home_id, user_id, role) values (pc.home_id, auth.uid(), 'sensor')
    on conflict on constraint home_members_pkey do nothing;

  select id into d from public.devices
    where home_id = pc.home_id and user_id = auth.uid() and kind = 'sensor'
    order by last_seen desc limit 1;

  if d is null then
    if n is null then
      n := 'Betaal ' || (select count(*) + 1 from public.devices where home_id = pc.home_id and kind = 'sensor');
    end if;
    insert into public.devices (home_id, user_id, name, kind) values (pc.home_id, auth.uid(), n, 'sensor')
      returning id into d;
  else
    update public.devices set last_seen = now(), name = coalesce(n, name) where id = d;
  end if;

  update public.pair_codes set used = true, claimed_device = d where code = pc.code;
  return query select pc.home_id, d;
end $$;

-- pair_code_status: lets the owner's dashboard see when its QR has been scanned.
create or replace function public.pair_code_status(pair_code text)
returns table (used boolean, device_id uuid, device_name text)
language plpgsql
security definer
set search_path = public
stable
as $$
declare pc public.pair_codes%rowtype;
begin
  select * into pc from public.pair_codes where code = upper(trim(pair_code));
  if not found or not public.is_owner(pc.home_id) then raise exception 'invalid code'; end if;
  return query
    select pc.used, pc.claimed_device, (select dv.name from public.devices dv where dv.id = pc.claimed_device);
end $$;

-- remove_device: the home owner removes any device; a phone can remove itself.
-- The phone also loses access to the home if it has no other device there.
create or replace function public.remove_device(device uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare dv public.devices%rowtype;
begin
  select * into dv from public.devices where id = device;
  if not found then return; end if;
  if not (public.is_owner(dv.home_id) or dv.user_id = auth.uid()) then raise exception 'not allowed'; end if;
  delete from public.devices where id = device;
  delete from public.home_members m
    where m.home_id = dv.home_id and m.user_id = dv.user_id and m.role = 'sensor'
      and not exists (select 1 from public.devices o where o.home_id = dv.home_id and o.user_id = dv.user_id);
end $$;

-- rename_device: the home owner or the phone itself.
create or replace function public.rename_device(device uuid, new_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare dv public.devices%rowtype;
begin
  if nullif(trim(coalesce(new_name, '')), '') is null then raise exception 'name required'; end if;
  select * into dv from public.devices where id = device;
  if not found then raise exception 'device not found'; end if;
  if not (public.is_owner(dv.home_id) or dv.user_id = auth.uid()) then raise exception 'not allowed'; end if;
  update public.devices set name = left(trim(new_name), 40) where id = device;
end $$;

revoke all on function public.join_home(text, text), public.pair_code_status(text),
  public.remove_device(uuid), public.rename_device(uuid, text) from public, anon;
grant execute on function public.join_home(text, text), public.pair_code_status(text),
  public.remove_device(uuid), public.rename_device(uuid, text) to authenticated;
