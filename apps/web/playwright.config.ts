import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests of whole journeys.
 *
 * By default they start their own API and web app against the local Postgres (`docker compose up -d db`).
 * To test servers you started yourself, set E2E_BASE_URL, E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD.
 * The tests create accounts, so never point them at production.
 */
const external = process.env.E2E_BASE_URL;
const WEB_PORT = process.env.E2E_WEB_PORT ?? "3102";
const API_PORT = process.env.E2E_API_PORT ?? "8102";
const origin = `http://localhost:${WEB_PORT}`;

// Made fresh for each run. Workers inherit process.env, so they see the same values.
process.env.E2E_SECRET ??= randomBytes(32).toString("hex");
if (!external) {
  process.env.E2E_ADMIN_EMAIL = "e2e.admin@example.com";
  process.env.E2E_ADMIN_PASSWORD ??= `E2e-${randomBytes(16).toString("hex")}`;
}

const apiDir = resolve(__dirname, "../api");
const venvPython = resolve(apiDir, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python");
const python = existsSync(venvPython) ? `"${venvPython}"` : "python";
const databaseUrl = process.env.E2E_DATABASE_URL ?? "postgresql://postgres@127.0.0.1:55432/experiencebridge";
if (!["127.0.0.1", "localhost"].includes(new URL(databaseUrl).hostname)) {
  throw new Error("E2E_DATABASE_URL must be a local database.");
}

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/admin-session.ts",
  timeout: 5 * 60_000,
  expect: { timeout: 20_000 },
  // Each file signs up its own accounts, so files can run side by side.
  fullyParallel: false,
  workers: process.env.CI ? 2 : 3,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: external ?? origin,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 20_000,
    navigationTimeout: 45_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: external ? undefined : [
    {
      command: `${python} -m alembic upgrade head && ${python} -m uvicorn main:app --port ${API_PORT}`,
      cwd: apiDir,
      url: `http://127.0.0.1:${API_PORT}/health`,
      timeout: 60_000,
      env: {
        APP_ENV: "test",
        NEON_BRANCH: "test",
        DATABASE_URL: databaseUrl,
        DATABASE_URL_UNPOOLED: databaseUrl,
        FRONTEND_URL: origin,
        CORS_ALLOWED_ORIGINS: origin,
        AUTH_IDENTITY_ISSUER: "https://identity.example.invalid",
        AUTH_RATE_LIMIT_SECRET: process.env.E2E_SECRET,
        AUTH_LOGIN_PER_IP_PER_15MIN: "1000",
        AUTH_REGISTER_PER_IP_PER_HOUR: "1000",
        SUPER_ADMIN_EMAIL: process.env.E2E_ADMIN_EMAIL!,
        SUPER_ADMIN_PASSWORD: process.env.E2E_ADMIN_PASSWORD!,
        SUPER_ADMIN_NAME: "Test Administrator",
      },
    },
    {
      command: `npm run build && npm run start -- --port ${WEB_PORT}`,
      url: origin,
      timeout: 240_000,
      env: {
        NEXT_DIST_DIR: ".next-integration",
        NEXT_PUBLIC_APP_ENV: "development",
        NEXT_PUBLIC_PORTAL_PREVIEW: "false",
        NEXT_PUBLIC_API_BASE_URL: `http://127.0.0.1:${API_PORT}`,
        API_UPSTREAM_ORIGIN: `http://127.0.0.1:${API_PORT}`,
        API_UPSTREAM_ALLOWED_HOST: "127.0.0.1",
        ADMIN_PATH_SECRET: "",
        AUTH_PROXY_SECRET: process.env.E2E_SECRET,
      },
    },
  ],
});
