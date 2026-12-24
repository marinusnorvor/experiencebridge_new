"use client";

import { useCallback, useState } from "react";
import { requireData, usePortalResource } from "@/lib/api/use-portal-resource";
import { ReportConcernDialog, type ReportTarget } from "./report-concern-dialog";
import { CATEGORY_LABEL, REPORT_STATUS_LABEL } from "./report-labels";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/status-badge";

/** Report a concern about this project, and see where earlier reports are up to. */
export function SafetyPanel({ target, projectTitle, preview = false, heading: Heading = "h2" }: {
  target: ReportTarget; projectTitle: string; preview?: boolean; heading?: "h2" | "h4";
}) {
  const participationId = "participationId" in target ? target.participationId : null;
  const projectId = "projectId" in target ? target.projectId : null;
  const [open, setOpen] = useState(false);
  const { data, error, reload } = usePortalResource(useCallback(async (api) => {
    const { items } = requireData(await api.getMyReports());
    return items.filter((report) => participationId ? report.participation_id === participationId : report.project_id === projectId);
  }, [participationId, projectId]), !preview);
  const refresh = () => void reload().catch(() => {});

  return (
    <section aria-labelledby="safety-heading" className="space-y-3 rounded-xl border border-danger/20 bg-danger-bg/50 p-4">
      <Heading id="safety-heading" className="text-sm font-semibold text-ink-900">Worried about something?</Heading>
      <p className="text-sm text-ink-700">
        If something feels unsafe, unfair or wrong, you can report it to the ExperienceBridge administrators. We don&apos;t show your report to anyone else on the project.
      </p>
      <p className="text-sm text-ink-700">
        This isn&apos;t an emergency service. If someone is in immediate danger, contact local emergency services. In Ghana, call 112.
      </p>
      {preview ? <p className="text-sm font-medium text-ink-900">This is a preview, so reports can&apos;t be sent from here.</p> : (
        <>
          <Button variant="secondary" onClick={() => setOpen(true)}>Report a concern</Button>
          <ReportConcernDialog open={open} onOpenChange={setOpen} target={target} subject={projectTitle} onSent={refresh} />
          {error && (
            <p role="alert" className="text-sm text-danger-text">
              We couldn&apos;t load your earlier reports. <button type="button" onClick={refresh} className="font-medium underline">Try again</button>
            </p>
          )}
          {!!data?.length && (
            <div>
              <p className="text-[13px] font-medium text-ink-900">Your reports about this project</p>
              <ul className="mt-1.5 divide-y divide-line rounded-lg border border-line bg-surface">
                {data.map((report) => (
                  <li key={report.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm text-ink-700">
                    <span>{CATEGORY_LABEL[report.category]} <span className="text-ink-500">· sent {new Date(report.created_at).toLocaleDateString()}</span></span>
                    <Pill>{REPORT_STATUS_LABEL[report.status]}</Pill>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
