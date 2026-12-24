import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signInAsAdmin } from "./admin-session";

/**
 * Admin project review, end to end, in three browser contexts (org, admin, student). No page reloads:
 * every cross-account change must appear by itself within 10 seconds.
 *  1. Org submits a project in the wizard → it appears in the admin queue; the Projects badge goes up.
 *  2. Admin sees the full submission (brief, scope, milestones, criteria, skills, duration, places, pay and
 *     terms, organisation profile and status, reviewer).
 *  3/4. Admin requests changes (reason required) → org sees the status and reason → org edits and resubmits
 *     → back in the admin queue → admin approves → org sees it approved.
 *  5. Student sees the approved project; a rejected project (confirm dialog, reason required) never appears.
 *  Plus: a student can't use the admin API or open the admin page.
 *
 * Synthetic test accounts only (example.com) on a local database.
 */

// A fresh password each run, so no reusable credential lives in the repository.
const PASSWORD = `E2e-${randomUUID()}`;
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "";
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD ?? "";
const LIVE = { timeout: 10_000 }; // criterion: visible within 10 s without a manual refresh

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

const isoDay = (days: number) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

test("admin project review: submit → full review → changes → resubmit → approve; reject never publishes", async ({ browser, baseURL }) => {
  test.skip(!ADMIN_EMAIL || !ADMIN_PASSWORD, "Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD (super admin on the development database).");
  const stamp = Date.now().toString(36);
  const [org, admin, student] = await Promise.all([actor(browser, baseURL!), actor(browser, baseURL!), actor(browser, baseURL!)]);
  const orgName = `E2E Review Org ${stamp}`;
  const ownerName = `E2E Review Owner ${stamp}`;
  const ownerEmail = `e2e.review.org.${stamp}@example.com`;
  const title = `E2E Library Finder ${stamp}`;
  const titleV2 = `${title} v2`;
  const brief = {
    problem: "Students struggle to find free study seats in the campus library during exams.",
    audience: "Undergraduates revising for exams", outcome: "Students find a free seat in under two minutes.",
    skills: "React, Accessibility, Data visualisation", difficulty: "Advanced", seats: "2", hours: "5",
    eligibility: "Second-year students and above; no prior library systems experience needed.",
    deliverables: "A responsive seat-availability page and a short handover note.",
    criteria: ["Seat counts refresh without reloading the page", "Every control is reachable by keyboard"],
    evidence: "Repository link plus a two-minute demo video.", exclusions: "No integration with the real library card system.",
    start: isoDay(7), due: isoDay(35), milestonePlan: "Working seat-availability page", mentorPlan: "A mentor reviews the prototype within five days.",
    fee: "750", paymentTerms: "Paid by bank transfer within 14 days of acceptance.",
    ipTerms: "The organisation owns the delivered code; the student may show it in a portfolio.",
    privacyTerms: "Only synthetic seat data is used; no student records are shared.",
  };

  await test.step("setup: verified organisation (not created by the admin), student, admin pages open", async () => {
    await org.api.register(ownerEmail, ownerName);
    await org.api.login(ownerEmail);
    const created = await org.api.post("/organizations", { display_name: orgName, description: "A synthetic test organisation that runs the campus library." });
    const submitted = await org.api.post(`/organizations/${created.id}/submit-verification`, {}, created.row_version);
    await signInAsAdmin(admin.context);
    await admin.api.post(`/admin/organizations/${created.id}/decisions`, { decision: "verify", explanation: "E2E verification of a synthetic organisation." }, submitted.row_version);
    await student.api.register(`e2e.review.student.${stamp}@example.com`, `E2E Review Student ${stamp}`);
    await student.api.login(`e2e.review.student.${stamp}@example.com`);

    await admin.page.goto("/admin/projects");
    await expect(admin.page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
    await expect(admin.page.getByText(/\d+ waiting/).first()).toBeVisible();
    await student.page.goto("/student/applications");
    await expect(student.page.getByRole("heading", { name: "Open projects", exact: true })).toBeVisible();
  });

  const projectsLink = admin.page.getByRole("navigation").first().getByRole("link", { name: /^Projects/ });
  const badgeCount = async () => Number(((await projectsLink.textContent()) ?? "").match(/(\d+)\s*waiting/)?.[1] ?? 0);

  let projectId = "";
  await test.step("1. organisation submits in the wizard → admin queue and badge update by themselves", async () => {
    const before = await badgeCount();
    const p = org.page;
    await p.goto("/organization/projects/new");
    const fill = async (label: string, value: string) => p.getByLabel(label, { exact: true }).fill(value);
    await fill("Project title", title); await fill("Problem to solve", brief.problem);
    await fill("Who benefits?", brief.audience); await fill("What does success look like?", brief.outcome);
    await p.getByRole("button", { name: "Continue" }).click();
    await fill("Skills (comma separated)", brief.skills); await p.getByLabel("Difficulty").selectOption(brief.difficulty);
    await fill("Available places", brief.seats); await fill("Hours per week", brief.hours); await fill("Eligibility and support", brief.eligibility);
    await p.getByRole("button", { name: "Continue" }).click();
    await fill("Deliverables", brief.deliverables); await fill("Acceptance criteria", brief.criteria.join("\n"));
    await fill("Required evidence", brief.evidence); await fill("Out of scope", brief.exclusions);
    await p.getByRole("button", { name: "Continue" }).click();
    await fill("Start date", brief.start); await fill("End date", brief.due);
    await fill("Milestone plan", brief.milestonePlan); await fill("Mentor support plan", brief.mentorPlan);
    await expect(p.getByLabel("Organization reviewer")).toHaveCount(0); // live mode: the manager is the reviewer
    await p.getByRole("button", { name: "Continue" }).click();
    await fill("Sample fixed fee (GHS)", brief.fee); await fill("Payment terms", brief.paymentTerms);
    await fill("Intellectual property terms", brief.ipTerms); await fill("Privacy and access terms", brief.privacyTerms);
    await p.getByRole("button", { name: "Review submission" }).click();
    await p.getByRole("button", { name: "Submit for moderation" }).click();
    await p.waitForURL(/\/organization\/projects\/[0-9a-f-]{36}$/, { timeout: 90_000 });
    projectId = p.url().split("/").pop()!;

    await expect(admin.page.getByTestId("pending-project").filter({ hasText: title })).toBeVisible(LIVE);
    await expect.poll(badgeCount, LIVE).toBeGreaterThan(before);
  });

  await test.step("2. admin sees the full submission", async () => {
    const card = admin.page.getByTestId("pending-project").filter({ hasText: title });
    await card.getByRole("button", { name: /Review/ }).click();
    for (const text of [brief.problem, brief.audience, brief.outcome, brief.deliverables, brief.exclusions, brief.evidence,
      brief.milestonePlan, ...brief.criteria, "React", "Accessibility", "Data visualisation", brief.difficulty, brief.eligibility,
      "GHS 750.00", brief.paymentTerms, brief.ipTerms, brief.privacyTerms, brief.mentorPlan,
      orgName, "A synthetic test organisation that runs the campus library.", "Verified", ownerName, ownerEmail]) {
      await expect(card.getByText(text, { exact: false }).first(), `admin review shows “${text}”`).toBeVisible();
    }
    await expect(card.getByText(/About 5 hours a week/)).toBeVisible();
    await expect(card.getByText(/\(4 weeks\)|\(5 weeks\)/)).toBeVisible();
  });

  await test.step("3/4. request changes (reason required) → org sees it → edits and resubmits → admin approves", async () => {
    const card = admin.page.getByTestId("pending-project").filter({ hasText: title });
    await expect(card.getByRole("button", { name: "Request changes" })).toBeDisabled();
    await expect(card.getByRole("button", { name: "Reject" })).toBeDisabled();
    const reason = "Please say which day of the week payment is sent.";
    await card.getByLabel("Reason for your decision").fill(reason);
    await card.getByRole("button", { name: "Request changes" }).click();
    await expect(admin.page.getByText(/^Changes requested\./)).toBeVisible();
    await expect(admin.page.getByTestId("pending-project").filter({ hasText: title })).toHaveCount(0, { timeout: 3_000 });

    // The org is still on the project page it landed on after submitting — no reload.
    const notice = org.page.getByTestId("moderation-notice");
    await expect(notice).toContainText("Changes requested by ExperienceBridge", LIVE);
    await expect(notice).toContainText(reason);
    await expect(student.page.getByText(title)).toHaveCount(0);

    await notice.getByRole("link", { name: "Edit and resubmit" }).click();
    await org.page.getByRole("textbox", { name: "Project title", exact: true }).fill(titleV2);
    for (let i = 0; i < 4; i++) await org.page.getByRole("button", { name: "Continue" }).click();
    await org.page.getByRole("textbox", { name: "Payment terms", exact: true }).fill("Paid by bank transfer every Friday within 14 days of acceptance.");
    await org.page.getByRole("button", { name: "Review submission" }).click();
    await org.page.getByRole("button", { name: "Submit for moderation" }).click();
    await org.page.waitForURL(new RegExp(`/organization/projects/${projectId}$`), { timeout: 90_000 });

    const again = admin.page.getByTestId("pending-project").filter({ hasText: titleV2 });
    await expect(again).toBeVisible(LIVE);
    await expect(again.getByText("Resubmitted")).toBeVisible();
    await again.getByRole("button", { name: /Review/ }).click();
    await expect(again.getByText(reason)).toBeVisible(); // earlier decision shown to the admin
    await expect(again.getByText("every Friday")).toBeVisible();
    await again.getByRole("button", { name: "Approve and publish" }).click();
    await expect(admin.page.getByText(/^Approved\./)).toBeVisible();
    await expect(admin.page.getByTestId("pending-project").filter({ hasText: titleV2 })).toHaveCount(0, { timeout: 3_000 });

    await expect(org.page.getByTestId("moderation-notice")).toContainText("Approved by ExperienceBridge", LIVE);
  });

  await test.step("5. student sees the approved project without refreshing", async () => {
    await expect(student.page.getByText(titleV2).first()).toBeVisible(LIVE);
  });

  await test.step("rejection: confirm dialog, reason required, never shown to students", async () => {
    const orgRecord = (await org.api.get("/me/organizations")).items.find((o: { display_name: string }) => o.display_name === orgName);
    const me = await org.api.get("/me");
    const rejectTitle = `E2E Unpaid Shift Cover ${stamp}`;
    let project = await org.api.post(`/organizations/${orgRecord.id}/projects`, {
      title: rejectTitle, description: "Cover reception shifts during the exam period.", capacity: 1, org_reviewer_user_id: me.id,
      scope_in: "Front desk cover for four weeks.", scope_out: "Nothing else is included.", estimated_minutes: 2400,
      start_on: isoDay(7), due_on: isoDay(35), milestones: [{ title: "Shift cover", acceptance_criteria: ["All shifts covered"], due_on: isoDay(35) }],
    }, orgRecord.row_version);
    const terms = await org.api.post(`/projects/${project.id}/terms-versions`, {
      compensation_type: "paid_fixed", currency: "GHS", fee_amount: "50.00", payment_terms: "Paid at the end of the four weeks.",
      ip_ownership_terms: "No intellectual property is produced.", confidentiality_terms: "Visitor details must stay private.",
      mentor_plan: "No mentor is planned for this work.",
    }, project.row_version);
    project = await org.api.post(`/projects/${project.id}/submit-review`, { terms_version_id: terms.id }, terms.project_row_version);
    // The organisation is looking at this project when the admin decides (first load can be slow locally).
    await org.page.goto(`/organization/projects/${project.id}`);
    await expect(org.page.getByTestId("org-project-status-help")).toContainText("Waiting for an ExperienceBridge admin", { timeout: 90_000 });

    const card = admin.page.getByTestId("pending-project").filter({ hasText: rejectTitle });
    await expect(card).toBeVisible(LIVE);
    await card.getByRole("button", { name: /Review/ }).click();
    const reason = "This replaces a staff role rather than offering a learning project.";
    await card.getByLabel("Reason for your decision").fill(reason);
    await card.getByRole("button", { name: "Reject" }).click();
    const dialog = admin.page.getByRole("dialog");
    await expect(dialog).toContainText(`Reject “${rejectTitle}”?`);
    await dialog.getByRole("button", { name: "Reject project" }).click();
    await expect(admin.page.getByText(/^Rejected\./)).toBeVisible();
    await expect(card).toHaveCount(0, { timeout: 3_000 });

    await expect(org.page.getByTestId("moderation-notice")).toContainText("Not approved by ExperienceBridge", LIVE);
    await expect(org.page.getByTestId("moderation-notice")).toContainText(reason);

    await student.page.waitForTimeout(7_000); // more than one poll cycle
    await expect(student.page.getByText(rejectTitle)).toHaveCount(0);
    const open = (await student.api.get("/projects?limit=100")).items as { id: string }[];
    expect(open.some((p) => p.id === project.id)).toBeFalsy();
    expect(open.some((p) => p.id === projectId)).toBeTruthy();
  });

  await test.step("unauthorized: a student can't use the admin queue", async () => {
    expect(await student.api.status("/admin/projects/pending")).toBe(403);
    await student.page.goto("/admin/projects");
    await expect(student.page.getByText("This page isn't available")).toBeVisible();
  });

  await Promise.all([org.context.close(), admin.context.close(), student.context.close()]);
});
