-- Betaal: server-side heartbeat (spec 03)
-- Run once in the Supabase SQL editor after 001_init.sql. Safe to re-run.
-- last_seen now uses the server clock, so phone clock drift cannot mark a phone OFFLINE.

-- heartbeat: the calling phone marks its own device as seen now.
create or replace function public.heartbeat(device uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare t timestamptz;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  update public.devices set last_seen = now()
    where id = device and user_id = auth.uid()
    returning last_seen into t;
  if t is null then raise exception 'device not found for this sign-in'; end if;
  return t;
end $$;

revoke all on function public.heartbeat(uuid) from public, anon;
grant execute on function public.heartbeat(uuid) to authenticated;

-- Any event from a phone also proves it is alive.
create or replace function public.touch_device_from_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.device_id is not null then
    update public.devices set last_seen = greatest(last_seen, now()) where id = new.device_id;
  end if;
  return new;
end $$;

drop trigger if exists events_touch_device on public.events;
create trigger events_touch_device after insert on public.events
  for each row execute function public.touch_device_from_event();
