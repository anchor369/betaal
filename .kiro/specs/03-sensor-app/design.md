# Design: 03 Sensor app + home backend

## Routes (apps/web, react-router)
| Route | Purpose |
|---|---|
| `/` | Dashboard (spec 05) — creates home on first visit |
| `/s` | Sensor screen; `?pair=CODE` joins a home first |
| `/spike` | Keep for debugging |

## Supabase (supabase/migrations/001_init.sql)
Enable **Anonymous sign-ins** in Supabase Auth settings (manual step for the user).
```sql
create table homes (id uuid primary key default gen_random_uuid(), name text not null default 'My home',
  tariff_per_kwh numeric not null default 7, ntfy_topic text, created_at timestamptz default now());
create table home_members (home_id uuid references homes on delete cascade, user_id uuid not null,
  role text not null check (role in ('owner','sensor')), primary key (home_id, user_id));
create table pair_codes (code text primary key, home_id uuid references homes on delete cascade,
  expires_at timestamptz not null, used boolean not null default false);
create table devices (id uuid primary key default gen_random_uuid(), home_id uuid references homes on delete cascade,
  user_id uuid not null, name text not null, kind text not null check (kind in ('sensor','dashboard')),
  last_seen timestamptz default now());
create table sounds (id uuid primary key, home_id uuid references homes on delete cascade, device_id uuid references devices,
  name text not null, mean float4[] not null, threshold real not null, cooldown_ms int not null default 3000,
  created_at timestamptz default now());
create table machines (id uuid primary key, home_id uuid references homes on delete cascade, device_id uuid references devices,
  name text not null, rated_watts int, on_threshold real, off_threshold real, created_at timestamptz default now());
create table rules (id uuid primary key, home_id uuid references homes on delete cascade, body jsonb not null,
  enabled boolean not null default true, created_at timestamptz default now());
create table events (id uuid primary key, home_id uuid references homes on delete cascade, device_id uuid,
  type text not null, ref_id uuid not null, state text, confidence real, ts timestamptz not null);
create table alerts (id uuid primary key, home_id uuid references homes on delete cascade, rule_id uuid,
  severity text not null, message text not null, data jsonb, ts timestamptz not null, acknowledged_at timestamptz);
```
- RLS on every table: `home_id in (select home_id from home_members where user_id = auth.uid())`.
- RPCs (security definer): `create_home(name) returns uuid` (adds caller as owner), `create_pair_code(home_id) returns text` (owner only), `join_home(code, device_name) returns table(home_id, device_id)` (validates expiry/unused, marks used, adds member + device).
- Realtime enabled for `events`, `alerts`, `devices`.

## Client modules (apps/web/src)
```
lib/supabase.ts        // client from VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
lib/home.ts            // ensureAnonSession, createHome, createPairCode, joinHome
lib/outbox.ts          // IndexedDB queue (idb-keyval), flush with upsert, retry backoff
sensor/useDetector.ts  // wraps spike pipeline: emits DetectorEvent
sensor/useEngine.ts    // loads rules, runs core step(), persists state in localStorage, ticks every 15 s
sensor/SensorPage.tsx  // big-status UI, teach/calibrate entry points
```
Reuse spike hooks (`useYamnet`, `useAudioFramer`) and core detect modules unchanged.

## Property test (packages/core or web/lib with fake IDB)
- **Outbox exactly-once:** for any interleaving of enqueue / flush success / flush failure / reload, every event reaches the server exactly once (simulate server as a Map keyed by id).
