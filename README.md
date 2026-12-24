# ExperienceBridge

**Real work. Verified experience.**

Organisations post small, paid projects. Students apply and deliver them. A mentor assesses the work, the organisation accepts it, and the student keeps an Experience Passport backed by that evidence.

Built by Team JAMS for the XANIX Challenge 2026.

> **Status:** the full journey works with demonstration data. It is not open to real participants yet: every record is marked `synthetic` until the safeguards in [AGENTS.md](AGENTS.md) section 10 are signed off.

## How it fits together

| Part | Where | What it does |
|---|---|---|
| Web app | `apps/web` | Next.js portals for students, organisations, mentors and admins |
| API | `apps/api` | FastAPI. Owns every rule and permission check |
| API types | `packages/api-client` | TypeScript types generated from the API |
| Database | Postgres (Neon when hosted) | Schema changes live in `apps/api/alembic` |

The browser only talks to the web app, which passes `/api` calls to the API. Hiding a button is never the security check; the API decides.

## Run it on your computer

You need Node 24, Python 3.11 and Docker.

```powershell
# 1. Install
npm ci
py -3.11 -m venv apps/api/.venv
.\apps\api\.venv\Scripts\python.exe -m pip install -r apps/api/requirements.txt

# 2. Create your private settings, then replace each <placeholder>
Copy-Item apps/api/.env.development.example apps/api/.env.development.local
Copy-Item apps/web/.env.development.example apps/web/.env.local

# 3. Start a local database
docker compose up -d db
```

Set this in `apps/api/.env.development.local` to use the local database:

```text
DATABASE_URL=postgresql://postgres@127.0.0.1:55432/experiencebridge
```

Then build the tables and start both apps, each in its own terminal:

```powershell
cd apps/api; .\.venv\Scripts\python.exe -m alembic upgrade head
.\apps\api\.venv\Scripts\python.exe apps/api/run_dev.py
npm run dev --workspace=web
```

Open <http://localhost:3000>. The API reference is at <http://127.0.0.1:8000/docs>.

## Check your work

```powershell
npm run lint --workspace=web
npm run typecheck --workspace=web
npm test --workspace=web
npm run build --workspace=web        # needs NEXT_PUBLIC_APP_ENV=development locally

$env:EB_TEST_DATABASE_URL = "postgresql://postgres@127.0.0.1:55432/experiencebridge"
cd apps/api; .\.venv\Scripts\python.exe -m pytest
```

Without `EB_TEST_DATABASE_URL`, tests that need a database are skipped. GitHub runs all of these on every pull request.

## Branches

1. Branch from `test`, one task per branch: `feat/EB-200-project-lifecycle`.
2. Open a pull request into `test`. Someone else reviews it.
3. A release goes from `test` to `main`. **Anything merged into `main` goes live on Vercel.**

Only `main` deploys. Other branches are switched off in `vercel.json` until they have their own database.

## Keep secrets out of Git

- Real values live only in `.env*.local` files or in Vercel settings.
- Example files hold placeholders, never something that would work.
- If a secret is committed, change it. Deleting the line does not remove it from history.

## More documentation

- [API guide](apps/api/README.md) and [web guide](apps/web/README.md)
- [Product requirements](docs/01-product-requirements.md)
- [Architecture](docs/02-system-architecture.md)
- [Data model and API](docs/03-database-api.md)
- [Interface design](docs/04-ui-ux.md)
- [Roadmap](docs/05-development-roadmap.md)
- [Engineering standards](docs/06-engineering-standards.md)
