import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signInAsAdmin } from "./admin-session";

/**
 * The student's Passport page: empty at first, truthful while work is only submitted, and verified only once the
 * organisation accepts the work and closes the project. Records are made through the API; only the Passport uses the UI.
 * Synthetic test accounts only (example.com), created on a local database.
 */

const PASSWORD = `E2e-${randomUUID()}`;
const stamp = Date.now().toString(36);
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
const inDays = (days: number) => new Date(Date.now() + days * 864e5).toISOString();

class Api {
  private csrf = "";
  constructor(private request: APIRequestContext, private origin: string) {}
  private async token() {
    const r = await this.request.get("/api/v1/auth/csrf", { headers: { Origin: this.origin } });
    this.csrf = (await r.json()).csrf_token;
  }
  async login(email: string, password: string) {
    await this.token();
    const r = await this.request.post("/api/v1/auth/login", { headers: { Origin: this.origin, "X-CSRF-Token": this.csrf }, data: { email, password } });
    expect(r.status(), `login ${email}`).toBe(200);
    await this.token();
  }
  async get(path: string) {
    const r = await this.request.get(`/api/v1${path}`, { headers: { Origin: this.origin } });
    expect(r.ok(), `GET ${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
    return r.json();
  }
  async status(path: string) {
    return (await this.request.get(`/api/v1${path}`, { headers: { Origin: this.origin } })).status();
  }
  async send(method: "post" | "put", path: string, body: object, rowVersion?: number) {
    if (!this.csrf) await this.token();
    const headers: Record<string, string> = { Origin: this.origin, "X-CSRF-Token": this.csrf, "Idempotency-Key": randomUUID() };
    if (rowVersion !== undefined) headers["If-Match"] = `"${rowVersion}"`;
    const r = await this.request[method](`/api/v1${path}`, { headers, data: body });
    expect(r.ok(), `${method} ${path}: ${r.status()} ${await r.text()}`).toBeTruthy();
    return r.json();
  }
}

async function actor(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL });
  return { context, page: await context.newPage(), api: new Api(context.request, baseURL) };
}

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

test("the Passport claims only what each person recorded", async ({ browser, baseURL }, info) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD.");
  const [org, admin, student, mentor] = await Promise.all([1, 2, 3, 4].map(() => actor(browser, baseURL!)));
  const title = `Passport Test ${stamp}`;
  const criterion = "Form explains each error";
  const entry = student.page.locator("article").filter({ hasText: title });

  await Promise.all([
    signUp(org.page, "organization", "Synthetic Reviewer", `pass.org.${stamp}@example.com`).then(() => org.api.login(`pass.org.${stamp}@example.com`, PASSWORD)),
    signUp(student.page, "student", "Synthetic Student", `pass.student.${stamp}@example.com`).then(() => student.api.login(`pass.student.${stamp}@example.com`, PASSWORD)),
    signUp(mentor.page, "mentor", "Synthetic Mentor", `pass.mentor.${stamp}@example.com`).then(() => mentor.api.login(`pass.mentor.${stamp}@example.com`, PASSWORD)),
    signInAsAdmin(admin.context),
  ]);

  await test.step("a student with no projects gets a way forward", async () => {
    await student.page.goto("/student/passport");
    await expect(student.page.getByText("Your Passport starts with your first project")).toBeVisible();
    await expect(student.page.getByRole("link", { name: "Find a project" })).toBeVisible();
  });

  let participationId = "", projectId = "", submissionId = "";
  await test.step("set up a project with one submitted piece of work", async () => {
    const me = await org.api.get("/me");
    let record = await org.api.send("post", "/organizations", { display_name: `Synthetic Clinic ${stamp}`, description: "Synthetic organisation for browser tests." });
    record = await org.api.send("post", `/organizations/${record.id}/submit-verification`, {}, record.row_version);
    record = await admin.api.send("post", `/admin/organizations/${record.id}/decisions`, { decision: "verify", explanation: "Synthetic organisation checked for a test." }, record.row_version);
    let project = await org.api.send("post", `/organizations/${record.id}/projects`, {
      title, description: "An accessible appointment form, using synthetic data.", capacity: 1, org_reviewer_user_id: me.id,
      scope_in: "One accessible form.", scope_out: "Real patient data.", estimated_minutes: 600, start_on: inDays(0).slice(0, 10), due_on: inDays(30).slice(0, 10),
      milestones: [{ title: "Working form", acceptance_criteria: [criterion], due_on: inDays(30).slice(0, 10) }],
    }, record.row_version);
    projectId = project.id;
    const terms = await org.api.send("post", `/projects/${projectId}/terms-versions`, {
      compensation_type: "paid_fixed", currency: "GHS", fee_amount: "500.00", payment_terms: "Test terms; no funds handled.",
      ip_ownership_terms: "Student keeps portfolio rights.", confidentiality_terms: "Synthetic data only.", mentor_plan: "One mentor review per milestone.",
    }, project.row_version);
    project = await org.api.send("post", `/projects/${projectId}/submit-review`, { terms_version_id: terms.id }, (await org.api.get(`/projects/${projectId}`)).row_version);
    project = await admin.api.send("post", `/admin/projects/${projectId}/decisions`, { decision: "approve", explanation: "Synthetic project approved for a test.", terms_version_id: terms.id, snapshot_hash: terms.content_hash }, project.row_version);

    const application = await student.api.send("post", `/projects/${projectId}/applications`, { seen_terms_version_id: terms.id, motivation: "I build accessible forms and want project experience.", declared_skills: ["React"], links: [], weekly_minutes_available: 600 }, project.row_version);
    const offer = await org.api.send("post", `/applications/${application.id}/offer`, { terms_version_id: terms.id, expires_at: inDays(7) }, application.row_version);
    const part = await student.api.send("post", `/offers/${offer.id}/accept`, { terms_version_id: terms.id, terms_hash: terms.content_hash, consent_statement_version: "supervisor-v1", explicitly_accepted: true }, offer.row_version);
    participationId = part.id;

    const mentorId = (await mentor.api.get("/me")).id;
    const profile = await mentor.api.send("put", "/me/mentor-profile", { bio: "Synthetic mentor with web experience.", skills: ["React"], availability_text: "Evenings", weekly_review_capacity: 3, directory_opt_in: true });
    await admin.api.send("post", `/admin/mentors/${mentorId}/eligibility`, { decision: "approve", explanation: "Synthetic mentor approved for a test." }, profile.row_version);
    const assignment = await org.api.send("post", `/participations/${participationId}/mentor-assignments`, { mentor_user_id: mentorId, context: "Review the submitted form.", expires_at: inDays(7) }, part.row_version);
    await mentor.api.send("post", `/mentor-assignments/${assignment.id}/accept`, { conflict_declared: false, confidentiality_acknowledged: true }, assignment.row_version);
    await org.api.send("post", `/projects/${projectId}/start`, {}, (await org.api.get(`/projects/${projectId}`)).row_version);

    const draft = await student.api.send("post", `/participations/${participationId}/submissions`, { milestone_index: 0, summary: "A form that explains every error in plain words.", contribution_statement: "I designed and built the whole form myself." }, (await student.api.get(`/participations/${participationId}`)).row_version);
    submissionId = draft.id;
    await student.api.send("post", `/submissions/${submissionId}/external-artifacts`, { kind: "external_url", label: "Form repository", url: "https://example.com/form" });
    await student.api.send("post", `/submissions/${submissionId}/submit`, {}, (await student.api.get(`/submissions/${submissionId}`)).row_version);
  });

  await test.step("submitted work is shown as the student's own claim, with its limits", async () => {
    await student.page.reload();
    await expect(entry.getByText("Self-reported, not checked")).toBeVisible();
    await expect(entry.getByText("The organisation has not accepted this work yet.")).toBeVisible();
    await expect(entry.getByText("No mentor has assessed this work.")).toBeVisible();
    await expect(entry.getByText("Verified", { exact: true })).toHaveCount(0);
    await expect(entry.getByText("Accepted by organisation")).toHaveCount(0);
  });

  await test.step("the mentor assesses, the organisation accepts and closes the project", async () => {
    await mentor.api.send("post", `/submissions/${submissionId}/mentor-reviews`, { decision: "reviewed", observations: [{ criterion_text: criterion, score: 4, observation: "Every field shows a clear message." }], participant_feedback: "Clear structure and careful wording.", manager_summary: "Private note for the manager only." }, (await mentor.api.get(`/submissions/${submissionId}`)).row_version);
    await org.api.send("post", `/submissions/${submissionId}/organization-reviews`, { decision: "accepted", criteria_results: [{ criterion_text: criterion, met: true, explanation: "Checked on a phone." }], explanation: "We accept this form as delivered." }, (await org.api.get(`/submissions/${submissionId}`)).row_version);
    const ready = await student.api.send("post", `/participations/${participationId}/mark-ready-for-review`, { requested_outcome: "completed", explanation: "The form is delivered and accepted." }, (await student.api.get(`/participations/${participationId}`)).row_version);
    await org.api.send("post", `/participations/${participationId}/finalize`, { outcome: "completed", explanation: "The agreed form was delivered." }, ready.row_version);
    const passport = await student.api.get("/me/passport");
    expect(passport.entries[0].verified).toBe(true);
    expect(passport.entries[0].completed_at).toBeTruthy();
  });

  await test.step("the entry is verified and keeps the three claims apart", async () => {
    await student.page.reload();
    await expect(entry.getByText("Verified", { exact: true })).toBeVisible();
    for (const claim of ["The student says", "Assessed by mentor", "Accepted by organisation"]) await expect(entry.getByRole("heading", { name: claim })).toBeVisible();
    await expect(entry.getByText("4 out of 5")).toBeVisible();
    await expect(entry.getByText("This is demonstration data, not a real project.")).toBeVisible();
    await expect(student.page.getByText("Private note for the manager only.")).toHaveCount(0);
    await student.page.screenshot({ path: info.outputPath("desktop.png"), fullPage: true });
  });

  await test.step("it fits a phone and prints without the app around it", async () => {
    await student.page.setViewportSize({ width: 375, height: 800 });
    expect(await student.page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await student.page.screenshot({ path: info.outputPath("phone.png"), fullPage: true });
    await student.page.setViewportSize({ width: 794, height: 1100 });
    await student.page.emulateMedia({ media: "print" });
    await expect(entry.getByText("Accepted by organisation")).toBeVisible();
    await expect(entry.getByText("https://example.com/form")).toBeVisible();
    await expect(student.page.getByRole("banner")).toBeHidden();
    await expect(student.page.getByRole("button", { name: "Print or save as PDF" })).toBeHidden();
    await student.page.screenshot({ path: info.outputPath("print.png"), fullPage: true });
    await student.page.emulateMedia({ media: null });
  });

  await test.step("nobody else can open the entry", async () => {
    for (const other of [org, mentor, admin]) expect(await other.api.status(`/participations/${participationId}/passport-preview`)).toBe(404);
  });

  await test.step("a failed load says so and can be retried", async () => {
    await student.page.route("**/api/v1/me/passport", (route) => route.fulfill({ status: 500, json: {} }));
    await student.page.reload();
    await expect(student.page.getByText("We couldn't open your Passport")).toBeVisible();
    await student.page.unroute("**/api/v1/me/passport");
    await student.page.getByRole("button", { name: "Try again" }).click();
    await expect(entry).toBeVisible();
  });

  await Promise.all([org, admin, student, mentor].map((a) => a.context.close()));
});
