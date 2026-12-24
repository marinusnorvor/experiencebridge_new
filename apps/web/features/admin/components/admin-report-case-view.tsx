"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import type { ReportActionCreate, ReportCase } from "@experiencebridge/api-client";
import { adminHref, useAdminBase } from "@/components/app/admin-base";
import { CATEGORY_LABEL } from "@/components/app/report-labels";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/field";
import { Card, CardHeader, PageHeader, PageSkeleton } from "@/components/ui/primitives";
import { Pill } from "@/components/ui/status-badge";
import { queryKeys } from "@/lib/api/live-queries";
import { requireData, usePortalResource, type PortalApi } from "@/lib/api/use-portal-resource";
import { CASE_STATUS, SeverityPill } from "./admin-reports-view";

type Action = ReportActionCreate["action"];

const ACTIONS: Record<Action, { label: string; done: string; help: string; confirm?: string }> = {
  triage: { label: "Mark as triaged", done: "Marked as triaged", help: "You've read it and checked how serious it is." },
  investigate: { label: "Start investigating", done: "Investigation started", help: "You're looking into what happened." },
  escalate: { label: "Escalate", done: "Escalated", help: "It needs someone more senior or a faster response. Tell them yourself: the app doesn't notify anyone." },
  resolve: { label: "Resolve the case", done: "Case resolved", help: "Nothing more to do. A resolved case can't be reopened.", confirm: "The case closes and can't be reopened. The person who reported it will see that it's closed, but not your reason." },
  hold_project: { label: "Pause the project", done: "Project paused", help: "Stops new applications, offers, and starting or finishing the project.", confirm: "The project leaves public listings. New applications, offers, acceptances, and starting or finishing it are refused until you lift the pause. People can still withdraw. They're told it's paused, not why." },
  release_project: { label: "Lift the pause", done: "Pause lifted", help: "The project carries on from where it was.", confirm: "The project carries on from where it was. Check first that no other open case needs it to stay paused." },
};

/** Mirrors the transition table in the API, which has the final say. */
function availableActions(report: ReportCase): Action[] {
  const moves: Record<ReportCase["status"], Action[]> = {
    open: ["triage", "investigate", "escalate", "resolve"],
    triaged: ["investigate", "escalate", "resolve"],
    investigating: ["escalate", "resolve"],
    escalated: ["investigate", "resolve"],
    resolved: [],
  };
  const hold: Action[] = report.project_on_hold ? ["release_project"] : report.status === "resolved" ? [] : ["hold_project"];
  return [...moves[report.status], ...hold];
}

const when = (value: string) => new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

export function AdminReportCaseView({ reportId }: { reportId: string }) {
  const base = useAdminBase();
  // Kept in this component only, so the text goes when the page closes or the person signs out.
  const { data: report, error, reload, getApi } = usePortalResource(useCallback(async (api) => requireData(await api.getReport(reportId)), [reportId]));
  const back = (
    <Link href={adminHref(base, "/admin/reports")} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">
      <ArrowLeft className="size-4" aria-hidden />All reports
    </Link>
  );

  if (error) {
    return (
      <div className="space-y-5">
        {back}
        <div role="alert" className="rounded-[var(--radius-card)] border border-danger/25 bg-danger-bg p-5 text-sm text-danger-text">
          <h1 className="font-semibold">We couldn&apos;t open this case</h1>
          <p className="mt-1">{error}</p>
          <Button size="sm" variant="secondary" className="mt-4" onClick={() => void reload().catch(() => {})}>Try again</Button>
        </div>
      </div>
    );
  }
  if (!report) return <PageSkeleton />;

  const facts: [string, string | null | undefined][] = [
    ["Project", report.project_title],
    ["Organisation", report.organization_name],
    ["About", report.participation_id ? "One student's place on the project" : "The project as a whole"],
    ["Reported by", [report.reporter.display_name, report.reporter.email].filter(Boolean).join(" · ")],
    ["Sent", when(report.created_at)],
    ["Handled by", report.assigned_admin?.display_name ?? "Nobody yet"],
  ];

  return (
    <div className="space-y-5">
      {back}
      <PageHeader className="pb-0" title={CATEGORY_LABEL[report.category]} description={
        <span className="flex flex-wrap items-center gap-1.5">
          <SeverityPill severity={report.severity} />
          <Pill tone={CASE_STATUS[report.status].tone}>{CASE_STATUS[report.status].label}</Pill>
          {report.project_on_hold && <Pill tone="warning">Project paused</Pill>}
        </span>} />
      <p className="text-sm text-ink-500">This is one person&apos;s account. Don&apos;t share it, or who sent it, outside the people handling the case.</p>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="What they told us" />
            <p className="whitespace-pre-wrap break-words px-5 py-4 text-[15px] leading-relaxed text-ink-900">{report.details}</p>
            <dl className="grid gap-x-6 gap-y-3 border-t border-line px-5 py-4 sm:grid-cols-2">
              {facts.map(([label, value]) => (
                <div key={label} className="min-w-0"><dt className="text-[13px] text-ink-500">{label}</dt><dd className="break-words text-sm text-ink-900">{value || "Not recorded"}</dd></div>
              ))}
            </dl>
          </Card>
          <Card>
            <CardHeader title="What we've done" description="Only administrators can read this." />
            {!report.actions?.length ? <p className="px-5 py-6 text-sm text-ink-500">Nothing yet. Choose a next step to start.</p> : (
              <ol className="divide-y divide-line">
                {report.actions.map((entry, index) => (
                  <li key={index} className="px-5 py-3.5">
                    <p className="text-sm font-medium text-ink-900">{ACTIONS[entry.action].done}</p>
                    <p className="text-[13px] text-ink-500">{entry.admin_name} · {when(entry.created_at)}</p>
                    <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-ink-700">{entry.explanation}</p>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>
        <ActionPanel report={report} getApi={getApi} reload={reload} />
      </div>
    </div>
  );
}

function ActionPanel({ report, getApi, reload }: { report: ReportCase; getApi: () => Promise<PortalApi>; reload: () => Promise<unknown> }) {
  const queries = useQueryClient();
  const actions = availableActions(report);
  const [chosen, setAction] = useState<Action | null>(null);
  // Another administrator may have moved the case on; keep the typed reason but drop a step that no longer applies.
  const action = chosen && actions.includes(chosen) ? chosen : null;
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready = action && reason.trim().length >= 10;

  async function save() {
    if (!action || busy) return;
    setBusy(true); setError("");
    try {
      const result = await (await getApi()).actOnReport(report.id, { action, explanation: reason }, report.row_version);
      if (result.error) { setError(result.error); return; }
      toast.success(ACTIONS[action].done);
      setAction(null); setReason("");
      void queries.invalidateQueries({ queryKey: queryKeys.adminBadges });
      await reload();
    } catch {
      setError("That action didn't save. Try again.");
    } finally { setBusy(false); }
  }

  if (!actions.length) return <Card className="p-5"><h2 className="text-[15px] font-semibold text-ink-900">Case resolved</h2><p className="mt-1 text-sm text-ink-500">There&apos;s nothing left to do here.</p></Card>;

  return (
    <Card>
      <CardHeader title="Next step" />
      <div className="space-y-4 p-5">
        <fieldset className="space-y-2" disabled={busy}>
          <legend className="mb-1.5 text-sm font-medium text-ink-900">What do you want to do?</legend>
          {actions.map((name) => (
            <label key={name} className="flex cursor-pointer gap-3 rounded-xl border border-line p-3 hover:border-line-strong has-[:checked]:border-brand-600 has-[:checked]:bg-brand-50 has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-brand-100">
              <input type="radio" name="action" className="mt-1 accent-brand-600" checked={action === name} onChange={() => { setAction(name); setError(""); }} />
              <span><span className="block text-sm font-medium text-ink-900">{ACTIONS[name].label}</span><span className="block text-[13px] text-ink-500">{ACTIONS[name].help}</span></span>
            </label>
          ))}
        </fieldset>
        <Field label="Reason" hint="At least 10 characters. Only administrators can read it.">
          {(props) => <Textarea {...props} required maxLength={2000} disabled={busy} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
        {error && (
          <div role="alert" className="space-y-2 rounded-xl border border-danger/25 bg-danger-bg p-3 text-sm text-danger-text">
            <p>{error}</p>
            <button type="button" className="font-medium underline" onClick={() => void reload().catch(() => {})}>Refresh the case</button>
          </div>
        )}
        {action && ACTIONS[action].confirm ? (
          <ConfirmDialog title={`${ACTIONS[action].label}?`} consequence={ACTIONS[action].confirm} confirmLabel={ACTIONS[action].label} onConfirm={save}
            trigger={(open) => <Button className="w-full" disabled={!ready} loading={busy} onClick={open}>{ACTIONS[action].label}</Button>} />
        ) : <Button className="w-full" disabled={!ready} loading={busy} onClick={() => void save()}>{action ? ACTIONS[action].label : "Choose a next step"}</Button>}
      </div>
    </Card>
  );
}
