# Tasks: 03 Sensor app + home backend

- [x] 1. Backend
  - [x] 1.1 Write `supabase/migrations/001_init.sql` (tables, RLS, RPCs, realtime). USER: run it in Supabase SQL editor and enable Anonymous sign-ins
  - [x] 1.2 `lib/supabase.ts`, `lib/home.ts` (anon session, create home, pair code, join)
  - _Requirements: 1_

- [x] 2. Routing & pairing
  - [x] 2.1 Add react-router: `/`, `/s`, `/spike`
  - [x] 2.2 Pair flow on `/s?pair=CODE` with error states
  - _Requirements: 2_

- [x] 3. Detector & engine on the sensor
  - [x] 3.1 `useDetector` emitting DetectorEvents from spike pipeline (sounds by id, machines by hysteresis)
  - [x] 3.2 Sounds/machines saved to Supabase (embedding mean only)
  - [x] 3.3 `useEngine`: load enabled rules for this device, run `step()` on events + 15 s ticks, persist state
  - _Requirements: 3.2, 4.1, 4.2, 4.4_

- [x] 4. Sync
  - [x] 4.1 `lib/outbox.ts` IndexedDB queue + upsert flush + property test (exactly-once)
  - [x] 4.2 Heartbeat `last_seen` every 30 s
  - _Requirements: 4.3, 5_

- [ ] 5. Sensor UI
  - [x] 5.1 `SensorPage` big-status layout per design.md steering (avatar, items, states), wake-lock + charging banners
  - [x] 5.2 Build passes; deploy; pair the Nothing Phone from laptop dashboard and see events in Supabase table editor
  - _Requirements: 3_
