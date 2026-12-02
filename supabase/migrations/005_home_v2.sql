-- Betaal v2 (Dec 3): per-device alert settings, dashboards as devices, shared sounds,
-- wrong-alert feedback with negative examples, home brain state, home preferences.
-- Run once in the Supabase SQL editor after 004_live_items.sql. Safe to re-run.

-- Per-device alert settings (speak / sound / vibrate / torch / volume), editable from any device of the home.
alter table public.devices add column if not exists alert_prefs jsonb not null default '{}'::jsonb;
alter table public.devices add column if not exists created_at timestamptz not null default now();

-- Sounds are shared: null = every Betaal listens; otherwise only the listed Betaals.
alter table public.sounds add column if not exists listen_on uuid[];
alter table public.sounds add column if not exists samples int not null default 3;
-- Snooze a sound (e.g. guests ringing the bell): no alerts from it until this time.
alter table public.sounds add column if not exists snoozed_until timestamptz;

-- Home-wide preferences (quiet hours etc.) and the home brain (spec 07).
alter table public.homes add column if not exists prefs jsonb not null default '{}'::jsonb;
alter table public.homes add column if not exists engine_state jsonb;
alter table public.homes add column if not exists brain_device uuid;

-- Which logical event (spec 07 fusion cluster) a detection belonged to.
alter table public.events add column if not exists cluster_id text;

-- Wrong-alert / missed feedback.
create table if not exists public.feedback (
  id uuid primary key,
  home_id uuid not null references public.homes on delete cascade,
  kind text not null check (kind in ('wrong', 'missed')),
  alert_id uuid,
  event_id uuid,
  sound_id uuid,
  device_id uuid,
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create index if not exists feedback_home on public.feedback (home_id, created_at desc);

-- Negative examples: embeddings (never audio) of detections a person marked wrong.
create table if not exists public.sound_negatives (
  id uuid primary key default gen_random_uuid(),
  home_id uuid not null references public.homes on delete cascade,
  sound_id uuid not null references public.sounds on delete cascade,
  embedding float4[] not null,
  feedback_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists sound_negatives_sound on public.sound_negatives (sound_id);

alter table public.feedback enable row level security;
alter table public.sound_negatives enable row level security;
drop policy if exists feedback_member_all on public.feedback;
create policy feedback_member_all on public.feedback for all to authenticated
  using (public.is_member(home_id)) with check (public.is_member(home_id));
drop policy if exists sound_negatives_member_all on public.sound_negatives;
create policy sound_negatives_member_all on public.sound_negatives for all to authenticated
  using (public.is_member(home_id)) with check (public.is_member(home_id));
grant select, insert, update, delete on public.feedback, public.sound_negatives to authenticated;

-- Members may update home prefs/brain state (owner-only policy covers name/tariff);
-- done through an RPC so a sensor cannot rename the home.
create or replace function public.set_home_runtime(target_home uuid, new_engine_state jsonb, new_brain uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member(target_home) then raise exception 'not a member of this home'; end if;
  update public.homes set engine_state = new_engine_state, brain_device = new_brain where id = target_home;
end $$;

-- Any member can change any device's alert settings in their home (configure the old phone from the laptop).
create or replace function public.set_device_prefs(target_device uuid, prefs jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  select home_id into h from public.devices where id = target_device;
  if h is null then raise exception 'device not found'; end if;
  if not public.is_member(h) then raise exception 'not a member of this home'; end if;
  update public.devices set alert_prefs = coalesce(prefs, '{}'::jsonb) where id = target_device;
end $$;

-- A dashboard (browser) registers itself once so it gets its own alert settings.
-- Reuses the caller's existing dashboard device in that home with the same client id.
create or replace function public.register_dashboard(target_home uuid, device_name text, client_device uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare d uuid;
begin
  if not public.is_member(target_home) then raise exception 'not a member of this home'; end if;
  select id into d from public.devices
    where id = client_device and home_id = target_home and user_id = auth.uid() and kind = 'dashboard';
  if d is null then
    insert into public.devices (id, home_id, user_id, name, kind, last_seen)
    values (coalesce(client_device, gen_random_uuid()), target_home, auth.uid(),
            coalesce(nullif(trim(device_name), ''), 'Dashboard'), 'dashboard', now())
    on conflict (id) do nothing
    returning id into d;
    if d is null then raise exception 'device id already used'; end if;
  else
    update public.devices set last_seen = now() where id = d;
  end if;
  return d;
end $$;

grant execute on function public.set_home_runtime(uuid, jsonb, uuid) to authenticated;
grant execute on function public.set_device_prefs(uuid, jsonb) to authenticated;
grant execute on function public.register_dashboard(uuid, text, uuid) to authenticated;

alter table public.feedback replica identity full;
alter table public.sound_negatives replica identity full;
alter table public.devices replica identity full;
do $$
begin
  begin alter publication supabase_realtime add table public.feedback; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.sound_negatives; exception when duplicate_object then null; end;
end $$;
