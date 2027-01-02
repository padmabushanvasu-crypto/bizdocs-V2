# BizDocs V2

Manufacturing ERP: purchasing, GRN and QC, stores, job work, assembly, dispatch. React 18 / TypeScript / Vite frontend, Supabase (Postgres) backend, hosted on Vercel. A merge to `main` deploys to production.

| To | Read |
|---|---|
| Work on this repo | `CLAUDE.md` |
| Find the code, tests and past causes for an issue | `docs/FIX-GUIDE.md` |
| Know how stock must behave | `STOCK_LIFECYCLE_GOVERNANCE.md`, `STOCK_REGISTER_STANDARDS.md` |
| See what is open | `PROGRESS.md` |
| Build a different ERP | `ERP-ENGINEERING-KNOWLEDGE/00-START-HERE.md` |

```sh
npm ci
npm run dev
npm test
npx tsc --noEmit -p tsconfig.app.json   # the build does not type-check
NODE_OPTIONS=--max-old-space-size=3072 npm run build
```

Copy `.env.example` to `.env` for local settings.
