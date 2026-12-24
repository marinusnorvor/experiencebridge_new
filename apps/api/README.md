# ExperienceBridge API

FastAPI, SQLAlchemy 2 and Alembic on Postgres. Setup steps are in the [main README](../../README.md).

## Where things are

| Folder | Holds |
|---|---|
| `app/core` | Settings, error format, logging, and the shared rules for safe writes (`commands.py`) |
| `app/database` | Database connection and the guard that blocks production migrations |
| `app/identity` | Sign-up, sign-in, sessions and roles |
| `app/organizations`, `app/projects` | Organisations, projects, terms and admin review |
| `app/applications` | Applications, offers and participation |
| `app/mentorship` | Mentor profiles, eligibility and assignments |
| `app/assessments` | Submissions, mentor reviews and organisation decisions |
| `app/passports` | The Experience Passport, built from recorded facts |
| `app/safety` | Safety reports and the actions administrators take |
| `app/administration` | Read-only oversight pages for administrators |
| `alembic/versions` | Schema changes, oldest first |

## Rules every write follows

- **Who:** the route checks the person's role *and* their link to that record.
- **Once:** send an `Idempotency-Key`. Repeating a request returns the first result.
- **Latest version:** send `If-Match` with the record's `row_version`. An out-of-date version is refused.
- **Traceable:** each decision writes an audit event.

A submission, a mentor assessment and an organisation's acceptance are separate records. One never implies another.

## Change the database

```powershell
cd apps/api
.\.venv\Scripts\python.exe -m alembic revision -m "add project notes"
.\.venv\Scripts\python.exe -m alembic upgrade head
```

Production migrations are blocked unless `ALLOW_PRODUCTION_MIGRATIONS=true` is set for a reviewed release. Nothing migrates automatically at startup.

## Change an endpoint

Regenerate the web app's types and commit the result:

```powershell
.\apps\api\.venv\Scripts\python.exe apps/api/export_openapi.py
npx openapi-typescript packages/api-client/openapi.json -o packages/api-client/src/generated/schema.d.ts
```

## Settings

`.env.example` lists every production setting. Check a private file without printing its values:

```powershell
.\apps\api\.venv\Scripts\python.exe apps/api/check_config.py --env-file apps/api/.env.production.local
```

| Setting | Meaning |
|---|---|
| `EB_BUILD_DEMO_WORKFLOWS` | Turns the workflows on outside development, for demonstration data only |
| `AUTH_PROXY_SECRET` | Shared with the web app, so the API trusts only its requests |
| `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD` | Create the first administrator at startup |
