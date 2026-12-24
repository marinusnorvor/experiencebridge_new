"use client";

import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Building2, CalendarDays, ChevronDown, Inbox, ShieldCheck, UserRound } from "lucide-react";
import type { ModerationSummary } from "@experiencebridge/api-client";
import { usePortalApi, type AdminProjectReviewItem } from "@/lib/api/portal-api";
import { liveQueryOptions, queryKeys, useRefreshProjectFlow } from "@/lib/api/live-queries";
import { termsSnapshot, computeDurationWeeks } from "../../student/lib/api-records";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/field";
import { Card, CardHeader, EmptyState, PageHeader, Skeleton } from "@/components/ui/primitives";
import { Pill, StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils/cn";

type Decision = "approve" | "request_changes" | "reject";
type Scope = {
  scope_in?: string; scope_out?: string; estimated_minutes?: number; start_on?: string; due_on?: string;
  milestones?: { title: string; due_on: string; acceptance_criteria?: string[] }[];
  intended_users?: string; success_outcome?: string; skills?: string[]; difficulty?: string; eligibility?: string; required_evidence?: string;
};

const MIN_REASON = 10;
const DEFAULT_APPROVAL_NOTE = "Approved: scope, pay, ownership and confidentiality terms checked.";
const DECISION_LABEL: Record<string, string> = { approve: "Approved", request_changes: "Changes requested", reject: "Rejected", verify: "Verified" };
const fmtDate = (value?: string | null) => value ? new Date(value).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "Not set";

export function AdminProjectsView() {
  const { getApi, isSignedIn } = usePortalApi();
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");

  const pending = useQuery({
    queryKey: queryKeys.adminPendingProjects,
    enabled: isSignedIn,
    ...liveQueryOptions,
    queryFn: async () => {
      const res = await (await getApi()).getPendingProjects();
      if (res.error || !res.data) throw new Error(res.error ?? "We couldn't load the review queue.");
      return res.data;
    },
  });
  const all = useQuery({
    queryKey: queryKeys.adminProjects(statusFilter),
    enabled: isSignedIn,
    ...liveQueryOptions,
    refetchInterval: 10_000,
    queryFn: async () => {
      const res = await (await getApi()).getAllProjects(statusFilter === "all" ? undefined : statusFilter);
      if (res.error || !res.data) throw new Error(res.error ?? "We couldn't load projects.");
      return res.data;
    },
  });

  const queue = pending.data ?? [];
  const filteredProjects = (all.data ?? []).filter((item) => !searchQuery.trim() || item.project.title.toLowerCase().includes(searchQuery.trim().toLowerCase()));

  return (
    <div className="space-y-8">
      <PageHeader eyebrow="Admin" title="Projects" description="Check the scope, pay, ownership terms and milestones before a project goes live to students." />

      <Card>
        <CardHeader
          title={<span id="project-queue-heading">Awaiting review</span>}
          description="Approve to publish, ask for changes, or reject. The organisation sees your reason."
          action={<Pill tone={queue.length ? "brand" : "neutral"}>{queue.length} waiting</Pill>}
        />
        <div className="p-4 sm:p-5" aria-labelledby="project-queue-heading" aria-live="polite">
          {pending.isPending ? (
            <div className="space-y-3" aria-label="Loading"><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
          ) : pending.isError && !pending.data ? (
            <div role="alert" className="rounded-xl border border-danger/25 bg-danger-bg p-4 text-sm text-danger-text">
              {pending.error.message} <Button size="sm" variant="secondary" className="ml-2" onClick={() => void pending.refetch()}>Try again</Button>
            </div>
          ) : queue.length === 0 ? (
            <EmptyState icon={Inbox} title="Nothing waiting" description="When an organisation submits a project, it appears here within a few seconds." />
          ) : (
            <ul className="space-y-3">
              {queue.map((item) => <PendingProject key={item.project.id} item={item} />)}
            </ul>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader
          title={<span id="all-projects-title">All projects</span>}
          description="Search and filter every project on the platform."
          action={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <input type="search" aria-label="Search projects by title" placeholder="Search by title" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                className="h-9 w-40 rounded-lg border border-line bg-canvas px-3 text-sm text-ink-900 placeholder:text-ink-400 focus:border-brand-600 focus:outline-none sm:w-52" />
              <select aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
                className="h-9 rounded-lg border border-line bg-canvas px-2 text-sm text-ink-900 focus:border-brand-600 focus:outline-none">
                <option value="all">All statuses</option>
                <option value="pending_review">Awaiting review</option>
                <option value="changes_requested">Changes requested</option>
                <option value="open">Open</option>
                <option value="in_progress">In progress</option>
                <option value="completed">Completed</option>
                <option value="rejected">Rejected</option>
                <option value="draft">Draft</option>
              </select>
            </div>
          }
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-line text-xs text-ink-500">
              <tr><th className="px-4 py-2.5 font-medium">Title</th><th className="px-4 py-2.5 font-medium">Organisation</th><th className="px-4 py-2.5 font-medium">Status</th><th className="px-4 py-2.5 font-medium">Places</th><th className="px-4 py-2.5 font-medium">Created</th></tr>
            </thead>
            <tbody className="divide-y divide-line text-ink-700">
              {all.isPending ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-ink-500">Loading…</td></tr>
              ) : filteredProjects.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-ink-500">No projects match this search.</td></tr>
              ) : filteredProjects.map((item) => (
                <tr key={item.project.id} className="hover:bg-canvas">
                  <td className="px-4 py-2.5 font-medium text-ink-900">{item.project.title}</td>
                  <td className="px-4 py-2.5">{item.organization_name || "—"}</td>
                  <td className="px-4 py-2.5"><StatusBadge status={item.project.status} /></td>
                  <td className="px-4 py-2.5">{item.project.capacity}</td>
                  <td className="px-4 py-2.5 text-ink-500">{fmtDate(item.project.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function PendingProject({ item }: { item: AdminProjectReviewItem }) {
  const [open, setOpen] = useState(false);
  const snapshot = item.terms ? termsSnapshot(item.terms) : null;
  const history = item.moderation_history ?? [];
  const resubmitted = history[0]?.decision === "request_changes";
  return (
    <li data-testid="pending-project" data-project-id={item.project.id} className="rounded-xl border border-line bg-surface">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        className="flex w-full items-start gap-3 rounded-xl p-4 text-left hover:bg-canvas focus-visible:outline-2 focus-visible:outline-brand-600">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-xs font-medium text-brand-600">
            <Building2 className="size-3.5" aria-hidden />{item.organization?.display_name ?? item.organization_name ?? "Organisation"}
            {resubmitted && <Pill tone="gold">Resubmitted</Pill>}
          </span>
          <span className="mt-1 block text-base font-semibold text-ink-900">{item.project.title}</span>
          <span className="mt-0.5 block text-sm text-ink-500">
            {item.project.capacity} place{item.project.capacity === 1 ? "" : "s"} · {snapshot ? `${snapshot.terms.currency} ${snapshot.terms.fee_amount}` : "No terms attached"} · Terms v{item.terms?.version_no ?? "–"}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-brand-600">{open ? "Hide" : "Review"}<ChevronDown className={cn("size-4 transition", open && "rotate-180")} aria-hidden /></span>
      </button>
      {open && <ProjectReview item={item} history={history} />}
    </li>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="space-y-2"><h5 className="text-xs font-semibold uppercase tracking-wide text-ink-500">{title}</h5>{children}</section>;
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[minmax(0,11rem)_1fr]">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="font-medium text-ink-700">{label}</dt>
          <dd className="whitespace-pre-line text-ink-900">{value || <span className="text-ink-400">Not provided</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

function ProjectReview({ item, history }: { item: AdminProjectReviewItem; history: ModerationSummary[] }) {
  const snapshot = item.terms ? termsSnapshot(item.terms) : null;
  // The terms snapshot is the exact, hashed version the organisation submitted; fall back to the live scope.
  const scope = (snapshot?.scope ?? item.project.scope) as Scope;
  const terms = snapshot?.terms;
  const weeks = computeDurationWeeks(scope.start_on ?? "", scope.due_on ?? "");
  const totalHours = scope.estimated_minutes ? Math.round(scope.estimated_minutes / 60) : null;
  const perWeek = totalHours ? Math.max(1, Math.round(totalHours / Math.max(1, weeks))) : null;
  const org = item.organization;

  return (
    <div className="space-y-6 border-t border-line p-4 sm:p-5">
      {history.length > 0 && (
        <div className="rounded-lg border border-gold-500/30 bg-gold-50 p-3 text-sm">
          <p className="font-medium text-ink-900">Earlier decisions on this project</p>
          <ul className="mt-1 space-y-1 text-ink-700">
            {history.map((h, i) => <li key={i}><strong>{DECISION_LABEL[h.decision] ?? h.decision}</strong> · {fmtDate(h.decided_at)}: “{h.explanation}”</li>)}
          </ul>
        </div>
      )}

      <Section title="The brief">
        <p className="whitespace-pre-line text-sm text-ink-900">{snapshot?.description ?? item.project.description}</p>
        <Facts rows={[["Who benefits", scope.intended_users], ["What success looks like", scope.success_outcome]]} />
      </Section>

      <Section title="Scope">
        <Facts rows={[["Deliverables (in scope)", scope.scope_in], ["Out of scope", scope.scope_out], ["Evidence required", scope.required_evidence]]} />
      </Section>

      <Section title={`Milestones and acceptance criteria (${scope.milestones?.length ?? 0})`}>
        <ol className="space-y-2">
          {(scope.milestones ?? []).map((m, idx) => (
            <li key={idx} className="rounded-lg border border-line bg-canvas p-3 text-sm">
              <p className="font-medium text-ink-900">{idx + 1}. {m.title} <span className="font-normal text-ink-500">· due {fmtDate(m.due_on)}</span></p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-ink-700">{m.acceptance_criteria?.map((c, i) => <li key={i}>{c}</li>)}</ul>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="People and skills">
        <Facts rows={[
          ["Skills", scope.skills?.length ? <span className="flex flex-wrap gap-1.5">{scope.skills.map((s) => <Pill key={s}>{s}</Pill>)}</span> : null],
          ["Difficulty", scope.difficulty],
          ["Eligibility and support", scope.eligibility],
          ["Places", `${item.project.capacity}`],
        ]} />
      </Section>

      <Section title="Duration">
        <Facts rows={[
          ["Dates", <span key="d" className="inline-flex items-center gap-1.5"><CalendarDays className="size-4 text-ink-400" aria-hidden />{fmtDate(scope.start_on)} → {fmtDate(scope.due_on)} ({weeks} week{weeks === 1 ? "" : "s"})</span>],
          ["Effort", totalHours ? `About ${perWeek} hour${perWeek === 1 ? "" : "s"} a week (${totalHours} hours in total)` : null],
        ]} />
      </Section>

      <Section title={`Compensation and terms (version ${item.terms?.version_no ?? "–"})`}>
        {terms ? (
          <Facts rows={[
            ["Pay", `${terms.currency} ${terms.fee_amount} · fixed fee, paid by the organisation`],
            ["Payment terms", terms.payment_terms],
            ["Intellectual property", terms.ip_ownership_terms],
            ["Confidentiality", terms.confidentiality_terms],
            ["Mentor support plan", terms.mentor_plan],
            ["Submitted", fmtDate(item.terms?.created_at)],
          ]} />
        ) : <p className="text-sm text-danger-text">No terms were attached to this submission. Request changes and ask the organisation to add them.</p>}
        <p className="text-xs text-ink-500">ExperienceBridge doesn&rsquo;t hold or transfer money. Students accept this exact version before they start.</p>
      </Section>

      <Section title="Organisation">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-line p-3 text-sm">
            <p className="flex items-center gap-2 font-medium text-ink-900"><Building2 className="size-4 text-ink-400" aria-hidden />{org?.display_name ?? item.organization_name}</p>
            {org && <p className="mt-1 flex items-center gap-2"><StatusBadge status={org.verification_status} /><span className="text-xs text-ink-500">Joined {fmtDate(org.created_at)}</span></p>}
            <p className="mt-2 whitespace-pre-line text-ink-700">{org?.description}</p>
          </div>
          <div className="space-y-2 rounded-lg border border-line p-3 text-sm">
            <Person label="Organisation reviewer" person={item.org_reviewer} />
            <Person label="Project manager" person={item.project_manager} />
          </div>
        </div>
      </Section>

      <DecisionPanel item={item} />
    </div>
  );
}

function Person({ label, person }: { label: string; person?: AdminProjectReviewItem["org_reviewer"] }) {
  return (
    <div>
      <p className="text-xs text-ink-500">{label}</p>
      <p className="flex items-center gap-2 font-medium text-ink-900"><UserRound className="size-4 text-ink-400" aria-hidden />{person?.display_name ?? "Not set"}</p>
      {person?.email && <p className="pl-6 text-ink-500">{person.email}</p>}
    </div>
  );
}

function DecisionPanel({ item }: { item: AdminProjectReviewItem }) {
  const { getApi } = usePortalApi();
  const queryClient = useQueryClient();
  const refreshFlow = useRefreshProjectFlow();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<Decision | null>(null);
  const [error, setError] = useState("");
  const trimmed = reason.trim();
  const reasonOk = trimmed.length >= MIN_REASON;

  async function decide(decision: Decision) {
    if (decision !== "approve" && !reasonOk) { setError(`Write a reason of at least ${MIN_REASON} characters. The organisation sees it.`); return; }
    if (decision === "approve" && trimmed && !reasonOk) { setError(`Make the note at least ${MIN_REASON} characters, or leave it empty.`); return; }
    setBusy(decision); setError("");
    try {
      const api = await getApi();
      const res = await api.decideProject(item.project.id, item.project.row_version, decision,
        decision === "approve" && !trimmed ? DEFAULT_APPROVAL_NOTE : trimmed, item.terms?.id, item.terms?.content_hash);
      if (res.error) { setError(res.error); toast.error(res.error); return; }
      // Leave the queue at once; the refetch below confirms it.
      queryClient.setQueryData<AdminProjectReviewItem[]>(queryKeys.adminPendingProjects, (items) => items?.filter((i) => i.project.id !== item.project.id));
      toast.success(decision === "approve" ? `Approved. “${item.project.title}” is now open to students.`
        : decision === "request_changes" ? `Changes requested. The organisation can edit and resubmit “${item.project.title}”.`
        : `Rejected. “${item.project.title}” won't be shown to students.`);
      void refreshFlow();
    } catch {
      setError("That decision didn't save. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="Your decision" className="space-y-3 rounded-xl border border-line bg-canvas p-4">
      <Field label="Reason for your decision" hint={`Required to request changes or reject (at least ${MIN_REASON} characters). Optional when approving. The organisation sees it.`} error={error || undefined}>
        {(props) => <Textarea {...props} rows={3} value={reason} onChange={(e) => { setReason(e.target.value); setError(""); }}
          placeholder="What you checked, or exactly what needs to change" />}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void decide("approve")} loading={busy === "approve"} disabled={!!busy}><ShieldCheck aria-hidden />Approve and publish</Button>
        <Button variant="secondary" onClick={() => void decide("request_changes")} loading={busy === "request_changes"} disabled={!!busy || !reasonOk}>Request changes</Button>
        <ConfirmDialog
          danger
          title={`Reject “${item.project.title}”?`}
          consequence="The project won't be published and the organisation can't resubmit it. They'll see your reason. To let them fix it instead, use Request changes."
          confirmLabel="Reject project"
          onConfirm={() => decide("reject")}
          trigger={(openDialog) => <Button variant="ghost" className="text-danger-text" onClick={() => reasonOk ? openDialog() : setError(`Write a reason of at least ${MIN_REASON} characters before rejecting.`)} disabled={!!busy || !reasonOk}>Reject</Button>}
        />
      </div>
    </section>
  );
}
