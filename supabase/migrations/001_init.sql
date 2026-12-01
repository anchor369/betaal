-- Betaal: initial schema (spec 03, task 1.1)
-- Run once in the Supabase SQL editor. Also enable:
--   Authentication > Sign In / Providers > "Allow anonymous sign-ins".
-- Raw audio is never stored: sounds keep only the mean embedding.

create extension if not exists pgcrypto with schema extensions;

-- ── Tables ────────────────────────────────────────────────────────────
create table if not exists public.homes (
  id uuid primary key default gen_random_uuid(),
  name text not null default 'My home',
  tariff_per_kwh numeric not null default 7,
  ntfy_topic text,
  created_at timestamptz not null default now()
);

create table if not exists public.home_members (
  home_id uuid not null references public.homes on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('owner', 'sensor')),
  primary key (home_id, user_id)
);

create table if not exists public.pair_codes (
  code text primary key,
  home_id uuid not null references public.homes on delete cascade,
  expires_at timestamptz not null,
  used boolean not null default false
);

create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references public.homes on delete cascade,
  user_id uuid not null,
  name text not null,
  kind text not null check (kind in ('sensor', 'dashboard')),
  last_seen timestamptz not null default now()
);

create table if not exists public.sounds (
  id uuid primary key,
  home_id uuid not null references public.homes on delete cascade,
  device_id uuid references public.devices on delete set null,
  name text not null,
  mean float4[] not null,
  threshold real not null,
  cooldown_ms int not null default 3000,
  created_at timestamptz not null default now()
);

create table if not exists public.machines (
  id uuid primary key,
  home_id uuid not null references public.homes on delete cascade,
  device_id uuid references public.devices on delete set null,
  name text not null,
  rated_watts int,
  on_threshold real,
  off_threshold real,
  created_at timestamptz not null default now()
);

create table if not exists public.rules (
  id uuid primary key,
  home_id uuid not null references public.homes on delete cascade,
  body jsonb not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.events (
  id uuid primary key,
  home_id uuid not null references public.homes on delete cascade,
  device_id uuid,
  type text not null,
  ref_id uuid not null,
  state text,
  confidence real,
  ts timestamptz not null
);

create table if not exists public.alerts (
  id uuid primary key,
  home_id uuid not null references public.homes on delete cascade,
  rule_id uuid,
  severity text not null check (severity in ('critical', 'warning', 'info', 'success')),
  message text not null,
  data jsonb,
  ts timestamptz not null,
  acknowledged_at timestamptz
);

create index if not exists events_home_ts on public.events (home_id, ts desc);
create index if not exists alerts_home_ts on public.alerts (home_id, ts desc);
create index if not exists devices_home on public.devices (home_id);

-- ── Membership helper (security definer avoids RLS recursion) ─────────
create or replace function public.is_member(h uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.home_members m where m.home_id = h and m.user_id = auth.uid());
$$;

create or replace function public.is_owner(h uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (select 1 from public.home_members m where m.home_id = h and m.user_id = auth.uid() and m.role = 'owner');
$$;

-- ── Row-level security ────────────────────────────────────────────────
alter table public.homes enable row level security;
alter table public.home_members enable row level security;
alter table public.pair_codes enable row level security;   -- no policies: RPC access only
alter table public.devices enable row level security;
alter table public.sounds enable row level security;
alter table public.machines enable row level security;
alter table public.rules enable row level security;
alter table public.events enable row level security;
alter table public.alerts enable row level security;

drop policy if exists homes_select on public.homes;
create policy homes_select on public.homes for select to authenticated using (public.is_member(id));
drop policy if exists homes_update on public.homes;
create policy homes_update on public.homes for update to authenticated using (public.is_owner(id)) with check (public.is_owner(id));

drop policy if exists members_select on public.home_members;
create policy members_select on public.home_members for select to authenticated using (public.is_member(home_id));

drop policy if exists devices_select on public.devices;
create policy devices_select on public.devices for select to authenticated using (public.is_member(home_id));
drop policy if exists devices_update_own on public.devices;
create policy devices_update_own on public.devices for update to authenticated
  using (user_id = auth.uid() and public.is_member(home_id))
  with check (user_id = auth.uid() and public.is_member(home_id));

do $$
declare t text;
begin
  foreach t in array array['sounds', 'machines', 'rules', 'events', 'alerts'] loop
    execute format('drop policy if exists %I on public.%I', t || '_member_all', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_member(home_id)) with check (public.is_member(home_id))',
      t || '_member_all', t);
  end loop;
end $$;

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.sounds, public.machines, public.rules, public.events, public.alerts to authenticated;
grant select, update on public.homes, public.devices to authenticated;
grant select on public.home_members to authenticated;

-- ── RPCs ──────────────────────────────────────────────────────────────
-- create_home: creates a home and makes the caller its owner.
create or replace function public.create_home(home_name text default 'My home')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare h uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into public.homes (name) values (coalesce(nullif(trim(home_name), ''), 'My home')) returning id into h;
  insert into public.home_members (home_id, user_id, role) values (h, auth.uid(), 'owner');
  return h;
end $$;

-- create_pair_code: 6 characters, no look-alike letters, valid 10 minutes, single use. Owner only.
create or replace function public.create_pair_code(target_home uuid)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  bytes bytea;
  c text;
  i int;
begin
  if not public.is_owner(target_home) then raise exception 'only the home owner can add a Betaal'; end if;
  delete from public.pair_codes where expires_at < now() - interval '1 day';
  loop
    bytes := extensions.gen_random_bytes(6);
    c := '';
    for i in 0..5 loop
      c := c || substr(alphabet, 1 + (get_byte(bytes, i) % length(alphabet)), 1);
    end loop;
    exit when not exists (select 1 from public.pair_codes where code = c);
  end loop;
  insert into public.pair_codes (code, home_id, expires_at) values (c, target_home, now() + interval '10 minutes');
  return c;
end $$;

-- join_home: validates the code, marks it used, adds the caller as a sensor member and registers the device.
create or replace function public.join_home(pair_code text, device_name text default 'Betaal 1')
returns table (joined_home_id uuid, joined_device_id uuid)
language plpgsql
security definer
set search_path = public
as $$
declare
  pc public.pair_codes%rowtype;
  d uuid;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select * into pc from public.pair_codes where code = upper(trim(pair_code)) for update;
  if not found then raise exception 'invalid code'; end if;
  if pc.used then raise exception 'code already used'; end if;
  if pc.expires_at < now() then raise exception 'code expired'; end if;

  update public.pair_codes set used = true where code = pc.code;
  insert into public.home_members (home_id, user_id, role) values (pc.home_id, auth.uid(), 'sensor')
    on conflict on constraint home_members_pkey do nothing;
  insert into public.devices (home_id, user_id, name, kind)
    values (pc.home_id, auth.uid(), coalesce(nullif(trim(device_name), ''), 'Betaal 1'), 'sensor')
    returning id into d;

  return query select pc.home_id, d;
end $$;

revoke all on function public.create_home(text), public.create_pair_code(uuid), public.join_home(text, text) from public, anon;
grant execute on function public.create_home(text), public.create_pair_code(uuid), public.join_home(text, text) to authenticated;
grant execute on function public.is_member(uuid), public.is_owner(uuid) to authenticated;

-- ── Realtime ──────────────────────────────────────────────────────────
do $$
begin
  begin alter publication supabase_realtime add table public.events; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.alerts; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.devices; exception when duplicate_object then null; end;
end $$;
