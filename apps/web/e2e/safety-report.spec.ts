import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signInAsAdmin } from "./admin-session";

/**
 * A student reports a concern from their workspace → an administrator finds it in the queue, opens the case,
 * triages it and pauses the project → the project leaves public listings and the organisation can't start it →
 * the student sees the new status → the administrator resolves the case and lifts the pause.
 * Plus: changing your display name, and a non-admin is kept out of the case.
 *
 * Synthetic test accounts only (example.com) on a local database.
 */

// A fresh password each run, so no reusable credential lives in the repository.
const PASSWORD = `E2e-${randomUUID()}`;
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";

class Api {
  private csrf = "";
  constructor(private request: APIRequestContext, private origin: string) {}
  private async token() {
    this.csrf = (await (await this.request.get("/api/v1/auth/csrf", { headers: { Origin: this.origin } })).json()).csrf_token;
    return this.csrf;
  }
  async register(email: string, name: string) {
    const r = await this.request.post("/api/v1/auth/register", { headers: { Origin: this.origin, "X-CSRF-Token": await this.token() }, data: { email, password: PASSWORD, display_name: name } });
    expect([200, 201, 202], `register ${email} → ${r.status()}`).toContain(r.status());
  }
  async login(email: string, password = PASSWORD) {
    const r = await this.request.post("/api/v1/auth/login", { headers: { Origin: this.origin, "X-CSRF-Token": await this.token() }, data: { email, password } });
    expect(r.status(), `login ${email}`).toBe(200);
    await this.token();
  }
  async get(path: string) {
    const r = await this.request.get(`/api/v1${path}`, { headers: { Origin: this.origin } });
    expect(r.ok(), `GET ${path} → ${r.status()}`).toBeTruthy();
    return r.json();
  }
  async status(path: string) {
    return (await this.request.get(`/api/v1${path}`, { headers: { Origin: this.origin } })).status();
  }
  async post(path: string, body: object, rowVersion?: number) {
    // The UI in the same browser rotates the CSRF cookie, so fetch a fresh token for every write.
    const headers: Record<string, string> = { Origin: this.origin, "X-CSRF-Token": await this.token(), "Idempotency-Key": randomUUID() };
    if (rowVersion !== undefined) headers["If-Match"] = `"${rowVersion}"`;
    const r = await this.request.post(`/api/v1${path}`, { headers, data: body });
    expect([200, 201], `POST ${path} → ${r.status()} ${await r.text()}`).toContain(r.status());
    return r.json();
  }
}

type Actor = { context: BrowserContext; page: Page; api: Api };
async function actor(browser: Browser, baseURL: string): Promise<Actor> {
  const context = await browser.newContext({ baseURL });
  return { context, page: await context.newPage(), api: new Api(context.request, baseURL) };
}

const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test("a concern is reported, handled and resolved in private", async ({ browser, baseURL }, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD.");
  const stamp = Date.now().toString(36);
  const title = `E2E Safety Project ${stamp}`;
  const details = `Synthetic concern ${stamp}: I was asked to work far outside the agreed scope.`;
  const [org, admin, student] = await Promise.all([actor(browser, baseURL!), actor(browser, baseURL!), actor(browser, baseURL!)]);
  let project: { id: string; row_version: number };
  let participation: { id: string };

  await test.step("set up a student on an open project (API)", async () => {
    await org.api.register(`e2e.safety.org.${stamp}@example.com`, "E2E Safety Owner");
    await org.api.login(`e2e.safety.org.${stamp}@example.com`);
    await student.api.register(`e2e.safety.student.${stamp}@example.com`, "E2E Safety Student");
    await student.api.login(`e2e.safety.student.${stamp}@example.com`);
    await signInAsAdmin(admin.context);
    const today = new Date().toISOString().slice(0, 10);
    const due = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    const me = await org.api.get("/me");
    const draftOrg = await org.api.post("/organizations", { display_name: `E2E Safety Org ${stamp}`, description: "Synthetic organisation for browser tests." });
    const sentOrg = await org.api.post(`/organizations/${draftOrg.id}/submit-verification`, {}, draftOrg.row_version);
    const verified = await admin.api.post(`/admin/organizations/${draftOrg.id}/decisions`, { decision: "verify", explanation: "Synthetic organisation check." }, sentOrg.row_version);
    const draft = await org.api.post(`/organizations/${draftOrg.id}/projects`, {
      title, description: "A synthetic project for the safety journey.", capacity: 2, org_reviewer_user_id: me.id,
      scope_in: "One accessible page.", scope_out: "No real data.", estimated_minutes: 600, start_on: today, due_on: due,
      milestones: [{ title: "Working page", acceptance_criteria: ["Works with a keyboard"], due_on: due }],
    }, verified.row_version);
    const terms = await org.api.post(`/projects/${draft.id}/terms-versions`, {
      fee_amount: "500.00", payment_terms: "Test terms; no funds handled.", ip_ownership_terms: "Student keeps portfolio rights.",
      confidentiality_terms: "Synthetic data only.", mentor_plan: "One mentor review per milestone.",
    }, draft.row_version);
    const submitted = await org.api.post(`/projects/${draft.id}/submit-review`, { terms_version_id: terms.id }, terms.project_row_version);
    project = await admin.api.post(`/admin/projects/${draft.id}/decisions`, { decision: "approve", explanation: "Synthetic project approval.", terms_version_id: terms.id, snapshot_hash: terms.content_hash }, submitted.row_version);
    const application = await student.api.post(`/projects/${project.id}/applications`, { seen_terms_version_id: terms.id, motivation: "I want to practise on a synthetic project.", declared_skills: ["React"], links: [], weekly_minutes_available: 600 }, project.row_version);
    const offer = await org.api.post(`/applications/${application.id}/offer`, { terms_version_id: terms.id, expires_at: new Date(Date.now() + 7 * 864e5).toISOString() }, application.row_version);
    participation = await student.api.post(`/offers/${offer.id}/accept`, { terms_version_id: terms.id, terms_hash: terms.content_hash, consent_statement_version: "supervisor-v1", explicitly_accepted: true }, offer.row_version);
  });

  await test.step("the student reports a concern on a phone-sized screen", async () => {
    await student.page.setViewportSize({ width: 375, height: 740 });
    await student.page.goto(`/student/projects/${participation.id}`);
    await student.page.getByRole("button", { name: "Help", exact: true }).click();
    await student.page.getByRole("button", { name: "Report a concern" }).click();
    const dialog = student.page.getByRole("dialog");
    await expect(dialog.getByText("In Ghana, call 112")).toBeVisible();
    await dialog.getByRole("button", { name: "Send report" }).click();
    await expect(dialog.getByText("Choose what it's about.")).toBeVisible();
    await expect(dialog.getByLabel("What is it about?")).toBeFocused();
    await info.attach("report-dialog", { body: await student.page.screenshot({ path: info.outputPath("report-dialog.png") }), contentType: "image/png" });
    await dialog.getByLabel("What is it about?").selectOption("unfair_work");
    await dialog.getByLabel("How serious is it?").selectOption("high");
    await dialog.getByLabel("What happened?").fill(details);
    await dialog.getByRole("button", { name: "Send report" }).click();
    await expect(dialog.getByText("Your report was sent")).toBeVisible();
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(student.page.getByText("Not looked at yet")).toBeVisible();
    expect(await noSidewaysScroll(student.page)).toBe(true);
    const kept = await student.page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
    expect(kept).not.toContain(stamp);
  });

  await test.step("an administrator opens the case and pauses the project", async () => {
    await admin.page.goto("/admin/reports");
    await expect(admin.page.getByRole("navigation").getByRole("link", { name: /Reports [1-9]\d* waiting/ })).toBeVisible();
    const row = admin.page.getByRole("main").getByRole("link").filter({ hasText: title });
    await expect(row).toContainText("High");
    await expect(admin.page.getByText(details)).toHaveCount(0);
    await admin.page.screenshot({ path: info.outputPath("queue.png") });
    await row.click();
    await expect(admin.page.getByText(details)).toBeVisible();
    await expect(admin.page.getByText(/E2E Safety Student/)).toBeVisible();

    await admin.page.getByRole("radio", { name: /Mark as triaged/ }).check();
    await expect(admin.page.getByRole("button", { name: "Mark as triaged" })).toBeDisabled();
    await admin.page.getByLabel("Reason").fill("Read it and checked the scope.");
    await admin.page.getByRole("button", { name: "Mark as triaged" }).click();
    await expect(admin.page.getByText("Read it and checked the scope.")).toBeVisible();

    await admin.page.getByRole("radio", { name: /Pause the project/ }).check();
    await admin.page.getByLabel("Reason").fill("Pausing while we check the scope.");
    await admin.page.getByRole("button", { name: "Pause the project" }).click();
    await admin.page.getByRole("dialog").getByRole("button", { name: "Pause the project" }).click();
    await expect(admin.page.getByRole("main").getByText("Project paused").first()).toBeVisible();
    await admin.page.screenshot({ path: info.outputPath("case.png"), fullPage: true });
    await admin.page.setViewportSize({ width: 375, height: 740 });
    expect(await noSidewaysScroll(admin.page)).toBe(true);
    await admin.page.setViewportSize({ width: 1280, height: 720 });
  });

  await test.step("the pause holds, and nobody else can see why", async () => {
    const open = (await student.api.get("/projects?limit=100")).items as { id: string }[];
    expect(open.some((item) => item.id === project.id)).toBe(false);
    const seen = JSON.stringify(await org.api.get(`/projects/${project.id}`));
    expect(seen).toContain('"on_hold":true');
    expect(seen).not.toContain("Synthetic concern");
    const caseId = admin.page.url().split("/").pop();
    expect(await org.api.status(`/admin/reports/${caseId}`)).toBe(403);
    await student.page.reload();
    await student.page.getByRole("button", { name: "Help", exact: true }).click();
    await expect(student.page.getByText("Looked at", { exact: true })).toBeVisible();
    await expect(student.page.getByText("Pausing while we check the scope.")).toHaveCount(0);
  });

  await test.step("the administrator resolves the case, then lifts the pause", async () => {
    for (const [name, reason] of [["Resolve the case", "Scope agreed with everyone."], ["Lift the pause", "Safe to carry on with the project."]]) {
      await admin.page.getByRole("radio", { name: new RegExp(name) }).check();
      await admin.page.getByLabel("Reason").fill(reason);
      await admin.page.getByRole("button", { name }).click();
      await admin.page.getByRole("dialog").getByRole("button", { name }).click();
      await expect(admin.page.getByText(reason)).toBeVisible();
    }
    await expect(admin.page.getByText("There's nothing left to do here.")).toBeVisible();
    expect((await student.api.get(`/projects/${project.id}`)).status).toBe("open");
  });

  await test.step("the student changes their name", async () => {
    await student.page.getByRole("button", { name: "Account and workspaces" }).click();
    await student.page.getByRole("menuitem", { name: "Change your name" }).click();
    const dialog = student.page.getByRole("dialog");
    await dialog.getByLabel("Display name").fill("E2E Renamed Student");
    await dialog.getByRole("button", { name: "Save name" }).click();
    await expect(student.page.getByText("Name changed")).toBeVisible();
    expect((await student.api.get("/me")).display_name).toBe("E2E Renamed Student");
  });

  await Promise.all([org, admin, student].map((a) => a.context.close()));
});
