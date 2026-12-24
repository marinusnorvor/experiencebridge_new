"use client";
import { useCallback, useRef, useState, type FormEvent } from "react";
import type { OrganizationReviewRead } from "@experiencebridge/api-client";
import { usePortalApi } from "@/lib/api/portal-api";
import { requireData, usePortalResource } from "@/lib/api/use-portal-resource";
import { Button, Field, Modal, portalStyles as s } from "./ui/portal-ui";

const ENDED = ["completed", "partially_completed", "withdrawn", "cancelled"];

/** Lets reviewers replace their own current decision while the work is still running. The original stays on record. */
export function OrganizationReviewCorrection({ submissionId, participationId, criteria, onSaved }: {
  submissionId: string; participationId: string; criteria: string[]; onSaved: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const { data, reload } = usePortalResource(useCallback(async (api) => {
    const [reviews, me, participation] = await Promise.all([api.getOrganizationReviews(submissionId), api.getMe(), api.getParticipation(participationId)]);
    const current = requireData(reviews).find((review) => review.is_current);
    const mine = current?.reviewer_user_id === requireData(me).id;
    return { review: mine ? current : undefined, ended: ENDED.includes(requireData(participation).status) };
  }, [submissionId, participationId]));

  if (!data?.review) return null;
  if (data.ended) return <p className={s.muted}>This participation has ended, so the decision can no longer be corrected.</p>;
  return <>
    <Button onClick={() => setOpen(true)}>Correct this decision</Button>
    {open && <CorrectionForm original={data.review} criteria={criteria} onClose={() => setOpen(false)}
      onSaved={async () => { setOpen(false); await Promise.all([reload(), onSaved()]); }} />}
  </>;
}

function CorrectionForm({ original, criteria, onClose, onSaved }: {
  original: OrganizationReviewRead; criteria: string[]; onClose: () => void; onSaved: () => Promise<unknown>;
}) {
  const { getApi } = usePortalApi();
  const [decision, setDecision] = useState(original.decision);
  const [met, setMet] = useState(() => criteria.map((text) => original.criteria_results.some((result) => result.criterion_text === text && result.met)));
  const [explanation, setExplanation] = useState(original.explanation);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving.current) return;
    if (decision === "accepted" && !met.every(Boolean)) { setError("To accept the work, check every criterion."); return; }
    if (explanation.trim().length < 10) { setError("Explain the decision (10+ characters)."); return; }
    if (reason.trim().length < 10) { setError("Say why you're correcting it (10+ characters)."); return; }
    saving.current = true; setBusy(true); setError("");
    try {
      const result = await (await getApi()).correctOrganizationReview(original.id, {
        decision, explanation: explanation.trim(), correction_reason: reason.trim(),
        criteria_results: criteria.map((criterion_text, index) => ({ criterion_text, met: met[index]!, explanation: explanation.trim() })),
      }, original.row_version);
      if (result.error) { setError(result.error); return; }
      await onSaved();
    } catch { setError("We couldn't confirm your correction. Reload the page to check, then try again."); }
    finally { saving.current = false; setBusy(false); }
  }

  return <Modal title="Correct your decision" onClose={() => { if (!busy) onClose(); }}>
    <form className={s.stack} noValidate onSubmit={save}>
      <p>The earlier decision stays on record, and the student sees why you changed it.</p>
      <Field label="Decision">{(props) => <select {...props} value={decision} onChange={(event) => setDecision(event.target.value as typeof decision)}>
        <option value="accepted">Accept the work</option>
        <option value="revisions_requested">Ask for changes</option>
        <option value="rejected">Reject the work</option>
      </select>}</Field>
      {criteria.map((criterion, index) => <label className={s.check} key={criterion}>
        <input type="checkbox" checked={met[index]} onChange={(event) => setMet((all) => all.map((value, position) => position === index ? event.target.checked : value))} />{criterion}
      </label>)}
      <Field label="Explanation">{(props) => <textarea {...props} maxLength={2000} value={explanation} onChange={(event) => setExplanation(event.target.value)} />}</Field>
      <Field label="Why are you correcting it?">{(props) => <textarea {...props} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} />}</Field>
      {error && <p role="alert" className={s.feedback} data-error="true">{error}</p>}
      <div className={s.actions}><Button onClick={onClose} disabled={busy}>Cancel</Button><Button primary type="submit" disabled={busy}>Save correction</Button></div>
    </form>
  </Modal>;
}
