# ExperienceBridge web app

Next.js 16, React 19 and Tailwind 4. Setup steps are in the [main README](../../README.md).

## Where things are

| Folder | Holds |
|---|---|
| `app/(public)` | Home, sign-in and account pages |
| `app/(portals)` | Routes for students, organisations, mentors and admins |
| `features/<portal>` | Screens and logic that belong to one portal |
| `components/ui` | Shared buttons, fields, dialogs and badges. Look here before making a new one |
| `lib/api` | The only place that calls the API, plus live refresh settings |
| `lib/auth` | Session and portal access |
| `e2e` | Browser tests of whole journeys |

## Good to know

- Pages call `/api/v1` on the same site. `app/api/v1/[...path]/route.ts` passes the request to the API.
- `NEXT_PUBLIC_PORTAL_PREVIEW=true` shows labelled sample screens in local development. It grants no access.
- `/admin` can be moved to a private address with `ADMIN_PATH_SECRET`. The API still checks every admin request.

## Browser tests

```powershell
docker compose up -d db
npx playwright install chromium --only-shell   # first time only
npm run test:e2e --workspace=web
```

The tests start their own API and web app, use the local database and make their own accounts. Set `E2E_BASE_URL`, `E2E_ADMIN_EMAIL` and `E2E_ADMIN_PASSWORD` to test servers you started yourself. Never point them at production.
