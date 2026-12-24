import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signInAsAdmin } from "./admin-session";

/**
 * Organisation project lifecycle: rename a verified organisation, close a project to new applications,
 * then cancel it. Data is set up through the API; the UI is used only for the organisation's screens.
 * Synthetic test accounts only, created on a local database.
 */

// A fresh password each run, so no reusable credential lives in the repository.
const PASSWORD = `E2e-${randomUUID()}`;
const stamp = Date.now().toString(36);
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";

type Actor = { context: BrowserContext; page: Page; api: Api };

class Api {
  private csrf = "";
  constructor(private request: APIRequestContext, private origin: string) {}
  private async token() {
    const r = await this.request.get("/api/v1/auth/csrf", { headers: { Origin: this.origin } });
    this.csrf = (await r.json()).csrf_token;
    return this.csrf;
  }
  async login(email: string, password: string) {
    const r = await this.request.post("/api/v1/auth/login", { headers: { Origin: this.origin, "X-CSRF-Token": await this.token() }, data: { email, password } });
    expect(r.status(), `login ${email}`).toBe(200);
    await this.token();
  }
  async get(path: string) {
    const r = await this.request.get(`/api/v1${path}`, { headers: { Origin: this.origin } });
    expect(r.ok(), `GET ${path} → ${r.status()} ${await r.text()}`).toBeTruthy();
    return r.json();
  }
  async status(method: "GET" | "POST", path: string) {
    const r = method === "GET"
      ? await this.request.get(`/api/v1${path}`, { headers: { Origin: this.origin } })
      : await this.request.post(`/api/v1${path}`, { headers: { Origin: this.origin, "X-CSRF-Token": this.csrf || (await this.token()), "Idempotency-Key": randomUUID() }, data: {} });
    return r.status();
  }
  async post(path: string, body: object, rowVersion?: number) {
    if (!this.csrf) await this.token();
    const headers: Record<string, string> = { Origin: this.origin, "X-CSRF-Token": this.csrf, "Idempotency-Key": randomUUID() };
    if (rowVersion !== undefined) headers["If-Match"] = `"${rowVersion}"`;
    const r = await this.request.post(`/api/v1${path}`, { headers, data: body });
    expect([200, 201], `POST ${path} → ${r.status()} ${await r.text()}`).toContain(r.status());
    return r.json();
  }
}

async function actor(browser: Browser, baseURL: string): Promise<Actor> {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  return { context, page, api: new Api(context.request, baseURL) };
}

/** Real UI: role choice → details → onboarding path chosen by the role. */
async function signUp(page: Page, role: "student" | "organization" | "mentor", name: string, email: string) {
  await page.goto(`/sign-up?as=${role}`);
  await page.getByLabel("Full name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password").fill(PASSWORD);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(/\/onboarding/);
}

test("organisation renames itself, closes applications and cancels a project", async ({ browser, baseURL }) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (super admin on the development database).");
  const base = baseURL!;
  const [org, admin, student] = await Promise.all([actor(browser, base), actor(browser, base), actor(browser, base)]);
  const emails = { org: `e2e.lifecycle.org.${stamp}@example.com`, student: `e2e.lifecycle.student.${stamp}@example.com` };
  const name = `E2E Lifecycle Organisation ${stamp}`;
  const newName = `${name} renamed`;
  const title = `E2E Lifecycle Project ${stamp}`;
  const reason = "The funding for this synthetic piece of work has ended.";

  await signUp(org.page, "organization", `E2E Org Owner ${stamp}`, emails.org);
  await org.page.getByLabel("Organisation name").fill(name);
  await org.page.getByLabel("What does your organisation do?").fill("Browser test organisation (synthetic test data).");
  await org.page.getByRole("button", { name: "Create organisation" }).click();
  await org.page.getByRole("button", { name: "Submit for verification" }).click();
  await expect(org.page.getByText("Sent for verification").first()).toBeVisible();
  await org.api.login(emails.org, PASSWORD);
  await signInAsAdmin(admin.context);

  const verify = async () => {
    const pending = (await admin.api.get("/admin/organizations/pending")).items as { id: string; display_name: string; row_version: number }[];
    const record = pending.find((o) => o.display_name.startsWith(name))!;
    await admin.api.post(`/admin/organizations/${record.id}/decisions`, { decision: "verify", explanation: "Checked a synthetic test organisation." }, record.row_version);
  };
  await verify();

  const me = await org.api.get("/me");
  const orgRecord = (await org.api.get("/me/organizations")).items[0];
  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  let project = await org.api.post(`/organizations/${orgRecord.id}/projects`, {
    title, description: "Browser test project: an accessible appointment reminder page.", capacity: 1, org_reviewer_user_id: me.id,
    scope_in: "Form, validation and list view.", scope_out: "Real SMS delivery.", estimated_minutes: 900, start_on: today, due_on: due,
    milestones: [{ title: "Working prototype", acceptance_criteria: ["List is keyboard accessible"], due_on: due }],
  }, orgRecord.row_version);
  const terms = await org.api.post(`/projects/${project.id}/terms-versions`, {
    compensation_type: "paid_fixed", currency: "GHS", fee_amount: "500.00", payment_terms: "Test terms; no funds handled.",
    ip_ownership_terms: "Student keeps portfolio rights.", confidentiality_terms: "Synthetic data only.", mentor_plan: "One mentor review per milestone.",
  }, project.row_version);
  project = await org.api.post(`/projects/${project.id}/submit-review`, { terms_version_id: terms.id }, (await org.api.get(`/projects/${project.id}`)).row_version);
  project = await admin.api.post(`/admin/projects/${project.id}/decisions`, { decision: "approve", explanation: "Approval of a synthetic test project.", terms_version_id: terms.id, snapshot_hash: terms.content_hash }, project.row_version);

  await signUp(student.page, "student", `E2E Student ${stamp}`, emails.student);
  await student.api.login(emails.student, PASSWORD);
  await student.api.post(`/projects/${project.id}/applications`, {
    seen_terms_version_id: terms.id, motivation: "I build accessible forms and want real project experience.", declared_skills: ["React"],
    links: [], weekly_minutes_available: 600,
  }, project.row_version);

  await test.step("renaming a verified organisation warns first (keyboard, narrow screen)", async () => {
    await org.page.setViewportSize({ width: 375, height: 800 });
    await org.page.goto("/organization/settings");
    await org.page.getByRole("button", { name: "Edit profile" }).press("Enter");
    await org.page.getByLabel("Organisation name").fill(newName);
    await expect(org.page.getByText("sends your organisation for verification again")).toBeVisible();
    await org.page.getByRole("button", { name: "Save changes" }).press("Enter");
    const dialog = org.page.getByRole("dialog", { name: "Rename and verify again?" });
    await expect(dialog).toBeVisible();
    expect((await org.api.get("/me/organizations")).items[0].verification_status).toBe("verified");
    await dialog.getByRole("button", { name: "Save new name" }).click();
    await expect(org.page.getByRole("heading", { name: newName })).toBeVisible();
    expect((await org.api.get("/me/organizations")).items[0].verification_status).toBe("submitted");
    await verify();
  });

  const fits = () => org.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  await test.step("close applications", async () => {
    await org.page.goto(`/organization/projects/${project.id}`);
    await org.page.getByRole("button", { name: "Close applications" }).click();
    const dialog = org.page.getByRole("dialog", { name: "Close applications?" });
    await expect(dialog.getByText("open offers can still be accepted")).toBeVisible();
    expect(await fits()).toBeTruthy();
    await dialog.getByRole("button", { name: "Close applications" }).click();
    await expect(org.page.getByText("Applications closed", { exact: true }).first()).toBeVisible();
    await expect(org.page.getByRole("button", { name: "Close applications" })).toHaveCount(0);
  });

  await test.step("cancel the project; the applicant can read why", async () => {
    await org.page.getByRole("button", { name: "Cancel project" }).click();
    const dialog = org.page.getByRole("dialog", { name: "Cancel this project?" });
    await expect(dialog.getByText("ExperienceBridge never holds money")).toBeVisible();
    await dialog.getByLabel("Reason for cancelling").fill(reason);
    await dialog.getByRole("button", { name: "Cancel project" }).click();
    await expect(org.page.getByText(`Reason given: ${reason}`)).toBeVisible();
    await expect(org.page.getByText("Cancelled", { exact: true }).first()).toBeVisible();
    await expect(org.page.getByRole("button", { name: "Cancel project" })).toHaveCount(0);
    expect(await fits()).toBeTruthy();
    expect((await student.api.get(`/projects/${project.id}`)).cancellation_reason).toBe(reason);
  });

  await Promise.all([org, admin, student].map((a) => a.context.close()));
});
