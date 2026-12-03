-- Betaal 007: ready-made sounds and per-sound vibration. Run after 006. Safe to re-run.
--  * sounds.builtin: key of a ready-made sound (YAMNet class group, see apps/web/src/lib/readySounds.ts).
--    Such a sound has no taught mean ('{}') and fires on YAMNet's score; threshold is that score.
--  * sounds.vibe: the sound's own vibration rhythm (null = by urgency).
-- Routine Guardian and escalation settings live in homes.prefs (jsonb, added in 005): no schema change.

alter table public.sounds add column if not exists builtin text;
alter table public.sounds add column if not exists vibe text;

-- One ready-made sound of each kind per home.
create unique index if not exists sounds_builtin_per_home on public.sounds (home_id, builtin) where builtin is not null;
