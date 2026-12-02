-- Betaal 006: a Betaal keeps its identity when the phone's login changes.
-- Run once in the Supabase SQL editor after 005_home_v2.sql. Safe to re-run.
--
-- Problem: a Betaal (devices row) belongs to the login that paired it (user_id). A phone has one
-- login at a time, so signing in with email on a Betaal phone, signing out, or clearing site data
-- left the Betaal with no phone ("device not found for this sign-in"), and re-pairing created a
-- second Betaal ("Betaal 3") next to the stale one.
--
-- Fix:
--  1. heartbeat(): the home OWNER may also heartbeat a device of their home, and that adopts it
--     (user_id := owner). So signing in with the owner's email on a Betaal phone keeps it working.
--  2. join_home(pair_code, device_name, prev_device): a phone re-pairing sends the Betaal id it
--     remembers. If that Betaal is a sensor of the same home, it is reused and moved to the new
--     login: same name, same history, no duplicate. The fresh pair code is the owner's approval.

create or replace function public.heartbeat(device uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  t timestamptz;
  dv public.devices%rowtype;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into dv from public.devices where id = device;
  if not found then raise exception 'device not found for this sign-in'; end if;
  if dv.user_id = auth.uid() then
    update public.devices set last_seen = now() where id = device returning last_seen into t;
  elsif public.is_owner(dv.home_id) then
    -- The owner signed in on this Betaal phone: the Betaal follows the phone's new login.
    update public.devices set last_seen = now(), user_id = auth.uid() where id = device returning last_seen into t;
  else
    raise exception 'device not found for this sign-in';
  end if;
  return t;
end $$;

revoke all on function public.heartbeat(uuid) from public, anon;
grant execute on function public.heartbeat(uuid) to authenticated;

drop function if exists public.join_home(text, text);

create or replace function public.join_home(pair_code text, device_name text default '', prev_device uuid default null)
returns table (joined_home_id uuid, joined_device_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  pc public.pair_codes%rowtype;
  d uuid;
  old_user uuid;
  n text := nullif(trim(coalesce(device_name, '')), '');
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into pc from public.pair_codes where code = upper(trim(pair_code)) for update;
  if not found then raise exception 'invalid code'; end if;
  if pc.used then raise exception 'code already used'; end if;
  if pc.expires_at < now() then raise exception 'code expired'; end if;

  insert into public.home_members (home_id, user_id, role) values (pc.home_id, auth.uid(), 'sensor')
    on conflict on constraint home_members_pkey do nothing;

  -- 1. The Betaal this phone remembers, if it is still a sensor of this home.
  if prev_device is not null then
    select id, user_id into d, old_user from public.devices
      where id = prev_device and home_id = pc.home_id and kind = 'sensor';
  end if;

  -- 2. Else this login's existing Betaal in this home.
  if d is null then
    select id into d from public.devices
      where home_id = pc.home_id and user_id = auth.uid() and kind = 'sensor'
      order by last_seen desc limit 1;
  end if;

  if d is null then
    if n is null then
      n := 'Betaal ' || (select count(*) + 1 from public.devices where home_id = pc.home_id and kind = 'sensor');
    end if;
    insert into public.devices (home_id, user_id, name, kind) values (pc.home_id, auth.uid(), n, 'sensor')
      returning id into d;
  else
    update public.devices set last_seen = now(), user_id = auth.uid(), name = coalesce(n, name) where id = d;
    -- The old login keeps no sensor access to this home if it has no device left here.
    if old_user is not null and old_user <> auth.uid() then
      delete from public.home_members m
        where m.home_id = pc.home_id and m.user_id = old_user and m.role = 'sensor'
          and not exists (select 1 from public.devices o where o.home_id = pc.home_id and o.user_id = old_user);
    end if;
  end if;

  update public.pair_codes set used = true, claimed_device = d where code = pc.code;
  return query select pc.home_id, d;
end $$;

revoke all on function public.join_home(text, text, uuid) from public, anon;
grant execute on function public.join_home(text, text, uuid) to authenticated;

-- my_role: the caller's role in a home ('owner', 'sensor' or null), so screens can hide
-- owner-only actions instead of failing silently.
create or replace function public.my_role(target_home uuid)
returns text
language sql
security definer
set search_path = public
stable
as $$
  select role from public.home_members where home_id = target_home and user_id = auth.uid()
  order by case role when 'owner' then 0 else 1 end limit 1;
$$;

revoke all on function public.my_role(uuid) from public, anon;
grant execute on function public.my_role(uuid) to authenticated;
