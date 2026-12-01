# Design: 05 Dashboard

## Layout (mobile-first, max-width 960 px on desktop)
1. Header: Betaal avatar + home name + language switch + settings icon.
2. Unacknowledged alert banner (if any).
3. "Your machines & sounds" grid of item cards.
4. "Today" timeline.
5. Rules (sentences + toggles + "Add rule").
6. Devices (online/offline) + "Add a Betaal".

## Data hooks (apps/web/src/dashboard)
```
useHome()        // home row, members, devices; ensures anon session + creates home on first visit
useItems()       // sounds + machines + today's events (realtime)
useAlerts()      // recent alerts (realtime), acknowledge()
useRules()       // CRUD on rules table; validates with RuleSchema before save
```
Stats computed client-side with spec 02 helpers (`dailyCounts`, `runsFromEvents`, `estimateCost`).

## i18n
`src/i18n/{en,hi,kn}.json` + tiny `t(key, vars)` helper; language stored on the home (alerts) and in localStorage (UI). Fonts per design.md steering (Noto Sans Devanagari / Kannada).

## Accessibility checks
- All interactive elements ≥ 44 px tall; focus visible; status never colour-only; text contrast ≥ 4.5:1.
