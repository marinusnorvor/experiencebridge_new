"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ReportCreate } from "@experiencebridge/api-client";
import { usePortalApi } from "@/lib/api/portal-api";
import { generateKey } from "@/lib/api/request";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Textarea, inputClass } from "@/components/ui/field";
import { CATEGORY_LABEL } from "./report-labels";

/** What the report is about. The API accepts one or the other. */
export type ReportTarget = { participationId: string } | { projectId: string };

const SEVERITY_OPTIONS: [ReportCreate["severity"], string][] = [
  ["low", "Low: worth knowing about"],
  ["medium", "Medium: it's affecting me or my work"],
  ["high", "High: it's serious or getting worse"],
  ["urgent", "Urgent: someone could be harmed"],
];
const MIN = 20, MAX = 5000;

/** For anyone linked to a project. The text stays in this component's memory: never put it in a cache, storage, URL or log. */
export function ReportConcernDialog({ open, onOpenChange, target, subject, onSent }: {
  open: boolean; onOpenChange: (open: boolean) => void; target: ReportTarget; subject: string; onSent?: () => void;
}) {
  const { getApi } = usePortalApi();
  const [category, setCategory] = useState<ReportCreate["category"] | "">("");
  const [severity, setSeverity] = useState<ReportCreate["severity"] | "">("");
  const [details, setDetails] = useState("");
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  // One key per version of the report: a retry reuses it, an edit starts a new one.
  const key = useRef("");
  useEffect(() => { key.current = ""; }, [category, severity, details]);

  const length = details.trim().length;
  const errors = checked ? {
    category: category ? undefined : "Choose what it's about.",
    severity: severity ? undefined : "Choose how serious it is.",
    details: length < MIN ? `Tell us a little more. Use at least ${MIN} characters.` : undefined,
  } : {};

  function change(next: boolean) {
    if (busy) return;
    if (!next) { setSent(false); setError(""); setChecked(false); }
    onOpenChange(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setChecked(true); setError("");
    if (!category || !severity || length < MIN) {
      const first = !category ? "category" : !severity ? "severity" : "details";
      (form.current?.elements.namedItem(first) as HTMLElement | null)?.focus();
      return;
    }
    setBusy(true);
    key.current ||= generateKey();
    try {
      const where = "participationId" in target ? { participation_id: target.participationId } : { project_id: target.projectId };
      const result = await (await getApi()).createReport({ ...where, category, severity, details }, key.current);
      if (result.error) { setError(result.error); return; }
      setCategory(""); setSeverity(""); setDetails(""); setSent(true);
      onSent?.();
    } catch {
      setError("Your report didn't send. Sign in again, then try once more.");
    } finally { setBusy(false); }
  }

  if (sent) {
    return (
      <Dialog open={open} onOpenChange={change} title="Your report was sent" description="An ExperienceBridge administrator can now read it."
        footer={<Button autoFocus onClick={() => change(false)}>Done</Button>}>
        <p role="status" className="text-sm text-ink-700">You can check where it&apos;s up to in the place you reported it from. If someone is in immediate danger, contact local emergency services. In Ghana, call 112.</p>
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={change} className="sm:max-w-lg" title="Report a concern" description={`About ${subject}`}
      footer={<>
        <Button variant="secondary" disabled={busy} onClick={() => change(false)}>Cancel</Button>
        <Button type="submit" form="report-concern" loading={busy}>Send report</Button>
      </>}>
      <form id="report-concern" ref={form} noValidate onSubmit={submit} className="space-y-4">
        <p className="rounded-xl border border-danger/25 bg-danger-bg p-3 text-sm text-danger-text">
          <strong className="font-semibold">This isn&apos;t an emergency service.</strong> If someone is in immediate danger, contact local emergency services. In Ghana, call 112.
        </p>
        <Field label="What is it about?" error={errors.category}>
          {(props) => (
            <select {...props} name="category" className={inputClass} value={category} onChange={(e) => setCategory(e.target.value as ReportCreate["category"])}>
              <option value="" disabled>Choose one</option>
              {Object.entries(CATEGORY_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          )}
        </Field>
        <Field label="How serious is it?" error={errors.severity}>
          {(props) => (
            <select {...props} name="severity" className={inputClass} value={severity} onChange={(e) => setSeverity(e.target.value as ReportCreate["severity"])}>
              <option value="" disabled>Choose one</option>
              {SEVERITY_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          )}
        </Field>
        <Field label="What happened?" error={errors.details} hint="Say what happened, when, and who was involved. Leave out passwords and bank details.">
          {(props) => <Textarea {...props} name="details" className="min-h-32" maxLength={MAX} autoComplete="off" value={details} onChange={(e) => setDetails(e.target.value)} />}
        </Field>
        <div className="space-y-1 text-[13px] text-ink-500">
          <p className="font-medium text-ink-900">Who can see this</p>
          <p>Administrators can read your report and see your name. An administrator who is part of this project can&apos;t open it.</p>
          <p>We don&apos;t show it to the organisation, the student or the mentor. If we act on it, they may still guess that someone raised a concern.</p>
        </div>
        {error && <p role="alert" className="rounded-xl border border-danger/25 bg-danger-bg p-3 text-sm text-danger-text">{error}</p>}
      </form>
    </Dialog>
  );
}
