---
inclusion: always
---

# Project structure

```
betaal/
├─ .kiro/
│  ├─ steering/          # product.md, tech.md, structure.md, design.md
│  ├─ specs/             # one folder per feature spec
│  └─ hooks/             # agent hooks
├─ apps/
│  └─ web/               # React + Vite PWA (routes: / dashboard, /sensor)
│     ├─ src/sensor/     # mic, motion, wake lock, teach flow, local engine runner
│     ├─ src/dashboard/  # live status, rules UI, history, cost
│     └─ src/shared/     # UI components, supabase client, i18n (en, hi, kn)
├─ packages/
│  └─ core/              # PURE TypeScript, no browser APIs
│     ├─ rules/          # RuleSchema (zod), rule engine step(), rule describer
│     ├─ detect/         # RMS, hysteresis state machine, cosine similarity, prototype math
│     └─ cost/           # energy & ₹ estimate
├─ api/                  # Vercel functions: compile-rule.ts
├─ supabase/             # SQL migrations
└─ README.md
```

## Rules
- Anything testable without a browser goes in `packages/core`.
- `apps/web` may import `packages/core`; never the reverse.
- New feature = new spec folder in `.kiro/specs/<feature>/` before code.
