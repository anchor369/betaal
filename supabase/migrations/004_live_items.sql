-- Betaal: live sounds, machines and rules (spec 03 part 2 + spec 05)
-- Run once in the Supabase SQL editor after 003_devices.sql. Safe to re-run.
--  * Language for spoken/shown alerts is stored on the home (en / hi / kn).
--  * Sounds, machines, rules and homes join realtime, so a rule added on the
--    dashboard reaches the sensor phone without a reload, and a sound taught on
--    the phone appears on the dashboard straight away.
--  * Alerts get a "kind" column so the dashboard can show them in its own language.

alter table public.homes add column if not exists lang text not null default 'en';
do $$
begin
  alter table public.homes add constraint homes_lang_check check (lang in ('en', 'hi', 'kn'));
exception when duplicate_object then null;
end $$;

alter table public.alerts add column if not exists kind text;
alter table public.alerts add column if not exists device_id uuid;

create index if not exists sounds_home on public.sounds (home_id);
create index if not exists machines_home on public.machines (home_id);
create index if not exists rules_home on public.rules (home_id);

-- UPDATE events on alerts (acknowledge) must carry home_id for the realtime filter.
alter table public.alerts replica identity full;
alter table public.rules replica identity full;
alter table public.sounds replica identity full;
alter table public.machines replica identity full;

do $$
begin
  begin alter publication supabase_realtime add table public.sounds; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.machines; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.rules; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.homes; exception when duplicate_object then null; end;
end $$;
