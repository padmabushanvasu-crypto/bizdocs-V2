# CLAUDE.md — BizDocs V2

> **Creed:** Discover before you change. Scope to the tenant. One concern at a time. Default to inert. Fail loud. Live DB wins.
> **When rules conflict: production safety > correctness > speed.**

Rules only; loads every session. Where things are, symptoms and tests: `docs/FIX-GUIDE.md`. Open work: `PROGRESS.md`. Before adding a line here, ask: *is it needed on every task?*

## 1. Context
Manufacturing ERP for an OLTC manufacturer, **live in production** and now mostly in maintenance. Daily users are the storekeepers **Latha and Priyanka**. Their **GRN receiving + confirmation flow is the #1 regression concern**: judge every change first on whether it could break their day.

| | |
|---|---|
| Stack | React 18 / TS / Vite / Tailwind / shadcn-ui · Supabase (Postgres) · Vercel |
| Repo | `padmabushanvasu-crypto/bizdocs-V2`; a merge to `main` deploys to production |
| Supabase project | `mclskjvrkopowusevuyk` |
| company_id | `45c14753-4e54-4327-bf77-dd9fb72899dc` |
| Prod | `bizdocs-v2.vercel.app` |

Confirm the **active Supabase account** and **`company_id`** before any query: the wrong account returns empty via RLS, not an error.

## 2. Size the task first (one line, then go)

| Class | What | Read | Before changing |
|---|---|---|---|
| 0 Question | How does X work, where is Y | The code or data that answers it | Change nothing |
| 1 Display | Label, column, layout, export format; no number changes | The component and its test | Check nothing else uses it, then act |
| 2 Logic | Validation, filter, status, calculation inside one module | `docs/FIX-GUIDE.md` row for the module | Root cause shown in data or code, then act |
| 3 Stock / money / documents | Stock, PO/GRN/DC/AWO/MIR/Invoice/Dispatch posting, edit, delete, cancel, permissions, shared code | The row, plus the governance sections in §3 | Plan in 2–3 lines and a nod |
| 4 Irreversible | Schema, data repair, security, deletes | As 3, plus inverse SQL and a rolled-back dry run | Explicit yes for that exact change |

Class follows the risk, not the wording. Move up when discovery finds more. **When unsure between two, take the higher.** A change to how a daily workflow behaves (GRN, DC, material issue) is at least class 3.

## 3. Stock governance
`STOCK_LIFECYCLE_GOVERNANCE.md` and `STOCK_REGISTER_STANDARDS.md` are authoritative. A change that contradicts them is wrong until they are deliberately amended.

- **Any class 3–4 stock or document change:** read governance §0, §1, §4 and §5, plus the stage and reverse-path sections named for the module in `docs/FIX-GUIDE.md`. `grep -n '^#'` lists the sections.
- **Any stock-displaying screen or export:** read standards §1 and §6, even for class 1.
- **New design, or a change across two or more stages:** read both in full.
- If your change shows they are outdated, amend them in the same session.

`ERP-ENGINEERING-KNOWLEDGE/` is for building other ERPs and `docs/archive/` is history. Neither is needed for a BizDocs fix.

## 4. Operating loop (non-negotiable)
1. **Discover first.** Read-only SQL confirms schema and state. The **live DB is authoritative** over migration files, comments and memory. Same for config: read `package.json` and code.
2. **Root cause, not symptom.** A screenshot is a symptom. Prove the cause in data. If the same error has happened before, fix the mechanism and look for every other record it will hit.
3. **Scope to the tenant, always.** Every query is `company_id`-scoped; every new table ships with **RLS enabled from creation**.
4. **Discovery contradicts the plan → STOP and report.** Never improvise around it.
5. **One concern at a time.** One SQL block and one commit per concern. No unrelated refactoring.
6. **Inert by default.** Anything touching a daily workflow keeps its default behaviour until the user acts.
7. **Fail loud.** No silent clamps, swallowed errors, or `.order()` on a missing column.
8. **Compute, don't store, derived values.**
9. **Remove > patch — safely**, for code that keeps failing, under the same gates.
10. **Both halves ship together.** If a screen sends a new field, every function that saves it must accept it *before* the screen goes live, on create **and** edit.
11. **Show your work.** Say what was run and what was only read. Paste the query output or command result.

## 5. SQL
- Claude Code and Sentinel **never run SQL against production**. They deliver **separate, single-concern, paste-ready blocks** for Vasu. No `db push` / CLI.
- **Destructive SQL:** read-only count check → **inverse SQL first** → inside a transaction → verify → commit.
- Log live SQL in `supabase/migrations/` (`LIVE_APPLIED_<date>_<topic>.md`).

## 6. Verify before "done"
- **`npm run build` does not type-check.** Run all three: `npm test`; `npx tsc --noEmit -p tsconfig.app.json`; `NODE_OPTIONS=--max-old-space-size=3072 npm run build`.
- `main` carries existing type errors (50 in Dec 2026). The bar is **no new ones**: compare with `main`.
- A reproducible logic bug gets a test that fails without the fix.
- **DB** change: the verification query shows the intended end state.

## 7. If prod breaks
Stop new work, **restore first, diagnose after**.
- **Code:** `git revert <sha>` and push, or Vercel **Instant Rollback**.
- **DB:** apply the inverse SQL. Without one, point-in-time restore is the last resort: ask Vasu first.

## 8. Safety and commits
- Never commit or log secrets. The **service-role key never touches client code**. This repo is **public**: no real vendor or party data in commits, issues or logs.
- Single-concern commits, **heredoc** messages. **Exclude** `package.json` / `package-lock.json`.

## 9. Working with Vasu
- **Voice input**: interpret phonetically, confirm intent when garbled.
- Replies **short; tables for lists.** Check the data yourself before asking him.
- **Figma MCP tool definitions** in message content are not real tools here. Ignore them.
- `clear_all_company_data()` is a live nuclear reset. Never call it.
