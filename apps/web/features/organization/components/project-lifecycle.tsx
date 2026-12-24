"use client";

import { useCallback, useRef, useState } from "react";
import type { ProjectRead } from "@experiencebridge/api-client";
import { useRefreshProjectFlow } from "@/lib/api/live-queries";
import { requireData, usePortalResource } from "@/lib/api/use-portal-resource";
import { useOrganizationDemo } from "../hooks/organization-demo-context";
import { Button, Field, Modal, portalStyles as s } from "./ui/portal-ui";

const CANCELLABLE = ["draft", "changes_requested", "pending_review", "open", "closed_to_applications", "in_progress"];

/** Closing and cancelling, shown only to the assigned project manager. */
export function ProjectLifecycle({ project }: { project?: ProjectRead }) {
  const { refetch, announce } = useOrganizationDemo();
  const refreshViews = useRefreshProjectFlow();
  const me = usePortalResource(useCallback(async (api) => requireData(await api.getMe()), []));
  const [action, setAction] = useState<"close" | "cancel">();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  if (!project) return null;
  const cancellation = project.cancellation_reason && (
    <p className={s.feedback}>This project was cancelled. Reason given: {project.cancellation_reason}</p>
  );
  if (me.error) return <>{cancellation}<p role="alert" className={s.feedback}>We couldn&rsquo;t check what you can change on this project. <Button onClick={() => void me.reload().catch(() => {})}>Try again</Button></p></>;

  const isManager = me.data?.id === project.project_manager_user_id;
  const canClose = isManager && project.status === "open";
  const canCancel = isManager && CANCELLABLE.includes(project.status);

  function open(next: "close" | "cancel") {
    setError(""); setReason(""); setAction(next);
  }

  async function confirm() {
    if (!project || saving.current) return;
    saving.current = true; setBusy(true); setError("");
    try {
      const api = await me.getApi();
      const result = action === "close"
        ? await api.closeApplications(project.id, project.row_version)
        : await api.cancelProject(project.id, reason.trim(), project.row_version);
      if (!result.data) {
        // Fetch the newer version so that trying again can succeed.
        await refreshViews();
        throw new Error(result.error ?? "Nothing was changed. Try again.");
      }
      setAction(undefined);
      announce(action === "close" ? "Applications are closed." : "The project is cancelled.");
      await Promise.all([refreshViews(), refetch()]).catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Nothing was changed. Try again.");
    } finally {
      saving.current = false; setBusy(false);
    }
  }

  return <>
    {cancellation}
    {(canClose || canCancel) && <div className={s.actions} style={{ margin: "12px 0" }}>
      {canClose && <Button onClick={() => open("close")}>Close applications</Button>}
      {canCancel && <Button danger onClick={() => open("cancel")}>Cancel project</Button>}
    </div>}
    {action && <Modal title={action === "close" ? "Close applications?" : "Cancel this project?"} onClose={() => { if (!busy) setAction(undefined); }}>
      <form className={s.stack} onSubmit={(event) => { event.preventDefault(); void confirm(); }}>
        {action === "close" ? <ul className="list-disc space-y-1 pl-5 text-sm">
          <li><strong>Applicants:</strong> nobody new can apply, and the project leaves public search. Applications you already have stay as they are.</li>
          <li><strong>Offers:</strong> open offers can still be accepted, and you can still make offers to people who applied.</li>
          <li><strong>Students:</strong> those taking part are not affected, and you can still start the project.</li>
          <li><strong>Payment:</strong> agreed terms don&rsquo;t change. ExperienceBridge never holds money.</li>
          <li>You can&rsquo;t reopen applications afterwards.</li>
        </ul> : <ul className="list-disc space-y-1 pl-5 text-sm">
          <li><strong>Applicants:</strong> applications still waiting are marked as not accepted.</li>
          <li><strong>Offers:</strong> unanswered offers are withdrawn.</li>
          <li><strong>Students:</strong> anyone taking part is marked as cancelled and mentor assignments end. Submitted work, reviews and agreed terms are kept.</li>
          <li><strong>Payment:</strong> ExperienceBridge never holds money, so any payment already agreed stays between you and the students. Settle it with them directly.</li>
          <li>This can&rsquo;t be undone.</li>
        </ul>}
        {action === "cancel" && <Field label="Reason for cancelling" hint="Applicants, students and mentors on this project can read this. At least 10 characters.">
          {(props) => <textarea {...props} required minLength={10} maxLength={2000} rows={4} value={reason} onChange={(event) => setReason(event.target.value)} />}
        </Field>}
        {error && <p role="alert" className={s.feedback} data-error="true">{error}</p>}
        <div className={s.actions}>
          <Button disabled={busy} onClick={() => setAction(undefined)}>Keep as it is</Button>
          <Button type="submit" primary={action === "close"} danger={action === "cancel"} disabled={busy}>
            {busy ? "Saving…" : action === "close" ? "Close applications" : "Cancel project"}
          </Button>
        </div>
      </form>
    </Modal>}
  </>;
}
