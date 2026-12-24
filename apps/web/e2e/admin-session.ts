import { expect, request, type BrowserContext, type FullConfig } from "@playwright/test";

/**
 * Signs the test administrator in once per run and shares that session with every journey.
 * An account may only sign in five times in 15 minutes, so each file signing in for itself would be refused.
 * The session is passed on in memory and never written to disk.
 */
export default async function globalSetup(config: FullConfig) {
  const { E2E_ADMIN_EMAIL: email, E2E_ADMIN_PASSWORD: password } = process.env;
  if (!email || !password) return; // the journeys skip themselves
  const origin = config.projects[0]!.use.baseURL!;
  const api = await request.newContext({ baseURL: origin, extraHTTPHeaders: { Origin: origin } });
  const { csrf_token } = await (await api.get("/api/v1/auth/csrf")).json();
  const response = await api.post("/api/v1/auth/login", { headers: { "X-CSRF-Token": csrf_token }, data: { email, password } });
  expect(response.status(), "administrator sign-in").toBe(200);
  process.env.E2E_ADMIN_SESSION = JSON.stringify((await api.storageState()).cookies);
  await api.dispose();
}

export async function signInAsAdmin(context: BrowserContext) {
  await context.addCookies(JSON.parse(process.env.E2E_ADMIN_SESSION!));
}
