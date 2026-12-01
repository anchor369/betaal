---
inclusion: always
---

# Dev environment & working rules

## Machine
- Windows 11, project at `D:\betaal`. Default shell: **Windows PowerShell 5.1**.
- NEVER chain commands with `&&`. Use `;` or one command per step.
- Use `--workspace` flags instead of `cd` chains (`npm test --workspace packages/core`).
- Interactive CLIs (create-vite, vercel login, supabase login): stop and tell the user which prompt to answer.

## Files
- **All files must be UTF-8.** Never write files with PowerShell `Set-Content` / `Out-File` / `>` redirection; use Kiro's file editing tools. After editing UI strings, make sure characters like ✓ … — • ₹ and Devanagari/Kannada text render correctly.

## Hosting layout (important)
- Vercel project Root Directory = `apps/web`. Serverless functions therefore live in **`apps/web/api/`** (not the repo root).
- Environment variables: `GEMINI_API_KEY` (Vercel only, never in client code), `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (client-safe), `VITE_NTFY_TOPIC_DEFAULT` (optional). Local copies go in `apps/web/.env.local` (gitignored).

## Credit-saving workflow
- Execute ONE task at a time from a spec's tasks.md; do not run "all tasks".
- Before marking a task done: run `npm test --workspace packages/core` and `npx tsc --noEmit -p packages/core` (if core changed) and `npm run build --workspace=apps/web` (if web changed).
- Prefer small, focused edits over regenerating whole files.
- Do not refactor code outside the current task.

## Git
- After each completed task group: `git add -A`; `git commit -m "<type>(<scope>): <msg>"`; `git push`.
