import { expect, test, type APIRequestContext, type Browser } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signInAsAdmin } from "./admin-session";

/**
 * Revisions and corrections: the mentor asks for changes → the student sends a revision from the previous text →
 * the mentor reviews the latest version, then corrects that review → the student sees every version and review →
 * the organisation accepts and corrects its decision → everyone can report a concern → a cancelled project says so.
 *
 * Synthetic test accounts only (example.com), created on a local database.
 */

// A fresh password each run, so no reusable credential lives in the repository.
const PASSWORD = `E2e-${randomUUID()}`;
const stamp = Date.now().toString(36);
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";

class Api {
  constructor(private request: APIRequestContext, private origin: string) {}
  private async token() {
    const r = await this.request.get("/api/v1/auth/csrf", { headers: { Origin: this.origin } });
    return (await r.json()).csrf_token as string;
  }
  async login(email: string, password: string) {
    const r = await this.request.post("/api/v1/auth/login", { headers: { Origin: this.origin, "X-CSRF-Token": await this.token() }, data: { email, password } });
    expect(r.status(), `login ${email}`).toBe(200);
  }
  async register(name: string, email: string) {
    const r = await this.request.post("/api/v1/auth/register", { headers: { Origin: this.origin, "X-CSRF-Token": await this.token() }, data: { display_name: name, email, password: PASSWORD } });
    expect(r.status(), `register ${email} ${await r.text()}`).toBe(202);
    await this.login(email, PASSWORD);
  }
  async get(path: string) {
    const r = await this.request.get(`/api/v1${path}`, { headers: { Origin: this.origin } });
    expect(r.ok(), `GET ${path} → ${r.status()} ${await r.text()}`).toBeTruthy();
    return r.json();
  }
  async send(method: "post" | "put", path: string, body: object, rowVersion?: number) {
    // The page in the same browser replaces the token, so fetch a new one for every write.
    const headers: Record<string, string> = { Origin: this.origin, "X-CSRF-Token": await this.token(), "Idempotency-Key": randomUUID() };
    if (rowVersion !== undefined) headers["If-Match"] = `"${rowVersion}"`;
    const r = await this.request[method](`/api/v1${path}`, { headers, data: body });
    expect([200, 201], `${method} ${path} → ${r.status()} ${await r.text()}`).toContain(r.status());
    return r.json();
  }
  post(path: string, body: object, rowVersion?: number) {
    return this.send("post", path, body, rowVersion);
  }
}

async function actor(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ baseURL, viewport: { width: 375, height: 800 } });
  return { context, page: await context.newPage(), api: new Api(context.request, baseURL) };
}

test("a revision keeps the earlier version, and a corrected review keeps the original", async ({ browser, baseURL }) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (super admin on the development database).");
  const [org, admin, student, mentor] = await Promise.all([1, 2, 3, 4].map(() => actor(browser, baseURL!)));
  const title = `E2E Revision Project ${stamp}`;
  const firstSummary = "Prototype with a validated form and a reminder list.";
  const secondSummary = "Added the missing error messages for every required field.";
  let participationId = "";

  await test.step("set up a started project with submitted work (API)", async () => {
    await org!.api.register("E2E Revision Owner", `e2e.rev.org.${stamp}@example.com`);
    await student!.api.register("E2E Revision Student", `e2e.rev.student.${stamp}@example.com`);
    await mentor!.api.register("E2E Revision Mentor", `e2e.rev.mentor.${stamp}@example.com`);
    await signInAsAdmin(admin!.context);

    const created = await org!.api.post("/organizations", { display_name: `E2E Revision Organisation ${stamp}`, description: "Synthetic test organisation." });
    const pending = await org!.api.post(`/organizations/${created.id}/submit-verification`, {}, created.row_version);
    const verified = await admin!.api.post(`/admin/organizations/${created.id}/decisions`, { decision: "verify", explanation: "Synthetic test organisation." }, pending.row_version);
    const owner = await org!.api.get("/me");
    const today = new Date().toISOString().slice(0, 10);
    const due = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    let project = await org!.api.post(`/organizations/${created.id}/projects`, {
      title, description: "Synthetic test project: an appointment reminder page.", capacity: 1, org_reviewer_user_id: owner.id,
      scope_in: "Form, validation and list view.", scope_out: "Real SMS delivery.", estimated_minutes: 900, start_on: today, due_on: due,
      milestones: [{ title: "Working prototype", acceptance_criteria: ["Form validates required fields"], due_on: due }],
    }, verified.row_version);
    const terms = await org!.api.post(`/projects/${project.id}/terms-versions`, {
      compensation_type: "paid_fixed", currency: "GHS", fee_amount: "500.00", payment_terms: "Test terms; no funds handled.",
      ip_ownership_terms: "Student keeps portfolio rights.", confidentiality_terms: "Synthetic data only.", mentor_plan: "One mentor review per milestone.",
    }, (await org!.api.get(`/projects/${project.id}`)).row_version);
    project = await org!.api.post(`/projects/${project.id}/submit-review`, { terms_version_id: terms.id }, (await org!.api.get(`/projects/${project.id}`)).row_version);
    await admin!.api.post(`/admin/projects/${project.id}/decisions`, { decision: "approve", explanation: "Synthetic test project.", terms_version_id: terms.id, snapshot_hash: terms.content_hash }, project.row_version);

    const application = await student!.api.post(`/projects/${project.id}/applications`, {
      seen_terms_version_id: terms.id, motivation: "I build accessible forms and want real project experience.", declared_skills: ["React"],
      links: [], weekly_minutes_available: 600,
    }, (await student!.api.get(`/projects/${project.id}`)).row_version);
    const offer = await org!.api.post(`/applications/${application.id}/offer`, { terms_version_id: terms.id, expires_at: new Date(Date.now() + 7 * 864e5).toISOString() }, application.row_version);
    const participation = await student!.api.post(`/offers/${offer.id}/accept`, { terms_version_id: terms.id, terms_hash: terms.content_hash, consent_statement_version: "supervisor-v1", explicitly_accepted: true }, offer.row_version);
    participationId = participation.id;

    const profile = await mentor!.api.send("put", "/me/mentor-profile", { bio: "Synthetic mentor for browser tests.", skills: ["Accessibility"], availability_text: "Weekday evenings", weekly_review_capacity: 3, directory_opt_in: true });
    const mentorUser = await mentor!.api.get("/me");
    await admin!.api.post(`/admin/mentors/${mentorUser.id}/eligibility`, { decision: "approve", explanation: "Synthetic test mentor." }, profile.row_version);
    const assignment = await org!.api.post(`/participations/${participationId}/mentor-assignments`, { mentor_user_id: mentorUser.id, context: "Review the prototype.", expires_at: new Date(Date.now() + 7 * 864e5).toISOString() }, participation.row_version);
    await mentor!.api.post(`/mentor-assignments/${assignment.id}/accept`, { conflict_declared: false, confidentiality_acknowledged: true }, assignment.row_version);
    await org!.api.post(`/projects/${project.id}/start`, {}, (await org!.api.get(`/projects/${project.id}`)).row_version);

    const submission = await student!.api.post(`/participations/${participationId}/submissions`, { milestone_index: 0, summary: firstSummary, contribution_statement: "I built the form, validation and list." }, (await student!.api.get(`/participations/${participationId}`)).row_version);
    await student!.api.post(`/submissions/${submission.id}/external-artifacts`, { kind: "external_url", label: "Repository evidence", url: "https://example.com/e2e-repo" });
    await student!.api.post(`/submissions/${submission.id}/submit`, {}, submission.row_version);
    await mentor!.api.post(`/submissions/${submission.id}/mentor-reviews`, { decision: "revision_requested", participant_feedback: "Please show a message when a required field is empty." }, (await mentor!.api.get(`/submissions/${submission.id}`)).row_version);
  });

  await test.step("student sees why and sends a revision (UI)", async () => {
    const page = student!.page;
    await page.goto(`/student/projects/${participationId}`);
    await expect(page.getByText("Please show a message when a required field is empty.").first()).toBeVisible({ timeout: 180_000 });
    await page.getByRole("button", { name: "Send a revision" }).click();
    const dialog = page.getByRole("dialog", { name: "Send your work" });
    await expect(dialog.getByLabel("What you did")).toHaveValue(firstSummary);
    await expect(dialog.getByLabel("Code link")).toHaveValue("https://example.com/e2e-repo");
    await dialog.getByLabel("What you did").fill(secondSummary);
    await dialog.getByRole("button", { name: "Submit for review" }).click();
    await expect(page.getByRole("article", { name: "Working prototype, version 2" })).toBeVisible();
    await expect(page.getByRole("article", { name: "Working prototype, version 1" })).toContainText(firstSummary);
  });

  await test.step("mentor reviews the latest version, then corrects the review (UI)", async () => {
    const page = mentor!.page;
    await page.goto(`/mentor/participations/${participationId}`);
    const panel = page.locator("#review");
    await expect(panel.getByRole("heading", { name: "Working prototype · Version 2" })).toBeVisible({ timeout: 180_000 });
    await expect(panel.getByText("Earlier versions (1)")).toBeVisible();
    await panel.getByLabel("Feedback for the student").fill("The messages are there, but I could not open the preview.");
    await panel.getByLabel("Your decision").selectOption("unable_to_assess");
    await panel.getByRole("button", { name: "Send review" }).click();

    await panel.getByRole("button", { name: "Correct this review" }).click();
    const form = panel.getByRole("form", { name: "Correct your review" });
    await form.getByLabel("Your decision").selectOption("reviewed");
    await form.getByLabel("Feedback for the student").fill("Every required field now shows a clear message.");
    await form.getByRole("button", { name: "Save correction" }).click();
    await expect(form.getByRole("alert")).toContainText("why you're correcting it");
    await form.getByLabel("Why are you correcting it?").fill("The preview link works from another network.");
    await form.getByRole("button", { name: "Save correction" }).click();
    await expect(panel.getByText("Your review (corrected)")).toBeVisible();
    await panel.getByText("Before the correction (1)").click();
    await expect(panel.getByText("I could not open the preview.")).toBeVisible();
  });

  await test.step("student sees the correction and the original (UI)", async () => {
    const page = student!.page;
    await page.reload();
    await page.getByRole("button", { name: "Submissions (2)" }).click();
    const latest = page.getByRole("article", { name: "Working prototype, version 2" });
    await expect(latest).toContainText("Corrected: The preview link works from another network.");
    await latest.getByText("Before the correction (1)").click();
    await expect(latest.getByText("I could not open the preview.")).toBeVisible();
    await expect(page.getByRole("article", { name: "Working prototype, version 1" })).toContainText("replaced by version 2");
    // No sideways scrolling on a phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });

  await test.step("organisation accepts, then corrects its decision (UI)", async () => {
    const submissions = (await org!.api.get(`/participations/${participationId}/submissions`)).items as { id: string; revision_no: number; row_version: number }[];
    const latest = submissions.find((s) => s.revision_no === 2)!;
    await org!.api.post(`/submissions/${latest.id}/organization-reviews`, { decision: "accepted", criteria_results: [{ criterion_text: "Form validates required fields", met: true, explanation: "Checked it." }], explanation: "Every field is checked." }, latest.row_version);

    const page = org!.page;
    await page.goto(`/organization/reviews?submission=${latest.id}`);
    await page.getByRole("button", { name: "Correct this decision" }).click();
    const dialog = page.getByRole("dialog", { name: "Correct your decision" });
    await dialog.getByLabel("Decision", { exact: true }).selectOption("revisions_requested");
    await dialog.getByLabel("Explanation").fill("The date field still accepts a day in the past.");
    await dialog.getByRole("button", { name: "Save correction" }).click();
    await expect(dialog.getByRole("alert")).toContainText("why you're correcting it");
    await dialog.getByLabel("Why are you correcting it?").fill("I missed the date field the first time.");
    await dialog.getByRole("button", { name: "Save correction" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Why it was corrected: I missed the date field the first time.")).toBeVisible();
    await expect(page.getByText("Replaced by a correction")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });

  await test.step("mentor and organisation can report a concern (UI)", async () => {
    const { project_id } = await org!.api.get(`/participations/${participationId}`);
    for (const [person, path] of [[mentor!, `/mentor/participations/${participationId}`], [org!, `/organization/projects/${project_id}/workspace`]] as const) {
      await person.page.goto(path);
      await person.page.getByRole("button", { name: "Report a concern" }).click();
      const dialog = person.page.getByRole("dialog");
      await dialog.getByLabel("What is it about?").selectOption("other");
      await dialog.getByLabel("How serious is it?").selectOption("low");
      await dialog.getByLabel("What happened?").fill("Synthetic concern raised by a browser test.");
      await dialog.getByRole("button", { name: "Send report" }).click();
      await dialog.getByRole("button", { name: "Done" }).click();
      await expect(person.page.getByText("Not looked at yet")).toHaveCount(1);
    }
  });

  await test.step("student sees that the project was cancelled, and why (UI)", async () => {
    const reason = "The programme funding for this work has ended.";
    const { project_id } = await org!.api.get(`/participations/${participationId}`);
    await org!.api.post(`/projects/${project_id}/cancel`, { explanation: reason }, (await org!.api.get(`/projects/${project_id}`)).row_version);
    await student!.page.reload();
    await expect(student!.page.getByText(`Reason given: ${reason}`)).toBeVisible();
    await expect(student!.page.getByText("Cancelled", { exact: true })).toBeVisible();
    await expect(student!.page.getByText("Active", { exact: true })).toHaveCount(0);
    await expect(student!.page.getByText("Verified organisation")).toHaveCount(0);
  });

  await Promise.all([org, admin, student, mentor].map((a) => a!.context.close()));
});
