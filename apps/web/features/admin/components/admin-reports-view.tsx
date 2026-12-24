"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { ChevronRight, ShieldAlert } from "lucide-react";
import type { ReportCase, ReportStatus } from "@experiencebridge/api-client";
import { adminHref, useAdminBase } from "@/components/app/admin-base";
import { CATEGORY_LABEL, SEVERITY_LABEL } from "@/components/app/report-labels";
import { Button } from "@/components/ui/button";
import { Field, inputClass } from "@/components/ui/field";
import { Card, EmptyState, PageHeader, Skeleton } from "@/components/ui/primitives";
import { Pill } from "@/components/ui/status-badge";
import { requireData, usePortalResource } from "@/lib/api/use-portal-resource";
import { useVisibleRefresh } from "@/lib/api/use-visible-refresh";

export const CASE_STATUS: Record<ReportStatus, { label: string; tone: "info" | "warning" | "brand" | "danger" | "muted" }> = {
  open: { label: "New", tone: "info" },
  triaged: { label: "Triaged", tone: "brand" },
  investigating: { label: "Investigating", tone: "warning" },
  escalated: { label: "Escalated", tone: "danger" },
  resolved: { label: "Resolved", tone: "muted" },
};

export function SeverityPill({ severity }: { severity: ReportCase["severity"] }) {
  return <Pill tone={severity === "urgent" ? "danger" : severity === "high" ? "warning" : "neutral"}>{SEVERITY_LABEL[severity]}</Pill>;
}

type StatusFilter = ReportStatus | "unresolved" | "all";

export function AdminReportsView() {
  const base = useAdminBase();
  const [status, setStatus] = useState<StatusFilter>("unresolved");
  const [severity, setSeverity] = useState<ReportCase["severity"] | "all">("all");
  const { data, error, reload } = usePortalResource(useCallback(async (api) => requireData(await api.getReports()).items, []));
  useVisibleRefresh(reload);

  const shown = data?.filter((report) =>
    (status === "all" || (status === "unresolved" ? report.status !== "resolved" : report.status === status)) &&
    (severity === "all" || report.severity === severity));

  return (
    <div className="space-y-5">
      <PageHeader className="pb-0" eyebrow="Admin" title="Reports" description="Private concerns people have raised, most serious first. Opening a case is recorded in the audit log." />

      <div className="grid gap-3 sm:max-w-md sm:grid-cols-2">
        <Field label="Status">
          {(props) => (
            <select {...props} className={inputClass} value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
              <option value="unresolved">Not resolved</option>
              {Object.entries(CASE_STATUS).map(([value, { label }]) => <option key={value} value={value}>{label}</option>)}
              <option value="all">All</option>
            </select>
          )}
        </Field>
        <Field label="Severity">
          {(props) => (
            <select {...props} className={inputClass} value={severity} onChange={(e) => setSeverity(e.target.value as typeof severity)}>
              <option value="all">Any</option>
              {(["urgent", "high", "medium", "low"] as const).map((value) => <option key={value} value={value}>{SEVERITY_LABEL[value]}</option>)}
            </select>
          )}
        </Field>
      </div>

      {error ? (
        <div role="alert" className="rounded-[var(--radius-card)] border border-danger/25 bg-danger-bg p-5 text-sm text-danger-text">
          <p className="font-semibold">We couldn&apos;t load the reports</p>
          <p className="mt-1">{error}</p>
          <Button size="sm" variant="secondary" className="mt-4" onClick={() => void reload().catch(() => {})}>Try again</Button>
        </div>
      ) : !shown ? (
        <div role="status" aria-label="Loading reports" className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div>
      ) : shown.length === 0 ? (
        <EmptyState icon={ShieldAlert} title={data?.length ? "No reports match these filters" : "No reports to handle"}
          description={data?.length ? "Change the status or severity to see others." : "New reports appear here. If you're connected to a case, it's left out and another administrator handles it."} />
      ) : (
        <Card>
          <ul className="divide-y divide-line">
            {shown.map((report) => (
              <li key={report.id}>
                <Link href={adminHref(base, `/admin/reports/${report.id}`)} prefetch={false} className="group flex items-center gap-4 px-4 py-4 hover:bg-canvas sm:px-5">
                  <span className="min-w-0 flex-1 space-y-1.5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <SeverityPill severity={report.severity} />
                      <Pill tone={CASE_STATUS[report.status].tone}>{CASE_STATUS[report.status].label}</Pill>
                      {report.project_on_hold && <Pill tone="warning">Project paused</Pill>}
                    </span>
                    <span className="block text-sm font-medium text-ink-900">{CATEGORY_LABEL[report.category]}</span>
                    <span className="block break-words text-[13px] text-ink-500">
                      {report.project_title}{report.organization_name && ` · ${report.organization_name}`} · <time dateTime={report.created_at}>{new Date(report.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</time>
                    </span>
                    <span className="block text-[13px] text-ink-500">{report.assigned_admin ? `Handled by ${report.assigned_admin.display_name}` : "Nobody has picked this up"}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-ink-400 transition group-hover:translate-x-0.5" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
