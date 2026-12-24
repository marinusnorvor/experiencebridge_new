"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import type { ProjectRead } from "@experiencebridge/api-client";
import { useOrganizationDemo } from "../hooks/organization-demo-context";
import { useLiveOrgProjects } from "../hooks/use-live-org-projects";
import { ProjectLifecycle } from "../components/project-lifecycle";
import { mapBackendStatusToDemo } from "../lib/organization-api-sync";
import { projectHref, projectStatuses, selectProjects } from "../lib/project-selectors";
import type { DemoProject } from "../types/portal";
import { ActionLink, Badge, Button, Empty, PortalPage, portalStyles as s } from "../components/ui/portal-ui";
import { StatusBadge } from "@/components/ui/status-badge";

/** Prefer the freshest status from the live poll over the last full workspace load. */
function withLiveStatus(project: DemoProject, live?: ProjectRead): DemoProject {
  return live && live.status !== project.backendStatus
    ? { ...project, status: mapBackendStatusToDemo(live.status), backendStatus: live.status }
    : project;
}

function statusHelp(project: DemoProject) {
  switch (project.backendStatus ?? "") {
    case "draft": return "Private draft. Submit it for review when it's ready.";
    case "pending_review": return "Waiting for an ExperienceBridge admin to review it. Students can't see it yet.";
    case "changes_requested": return "The reviewer asked for changes. Edit the brief and resubmit it.";
    case "rejected": return "Not approved. Students will never see this project.";
    case "open": return "Approved and live. Students can find it and apply.";
    case "closed_to_applications": return "Closed to new applications. You can still review, offer and start with the people who already applied.";
    case "cancelled": return "Cancelled. No further work happens on this project, and its records are kept.";
    case "in_progress": return "Underway with your selected students.";
    default:
      return project.status === "Draft" ? "Private draft. Submit for moderation to request publication."
        : project.status === "In review" ? "Awaiting independent administrator approval. Students cannot see this project yet."
        : project.status === "Recruiting" || project.status === "Published" ? "Published in the student portal and accepting applications."
        : "This project is not accepting new applications.";
  }
}

const editable = (project: DemoProject) => project.status === "Draft" || project.status === "Needs revision";

function ProjectStatus({ project, preview }: { project: DemoProject; preview: boolean }) {
  return preview || !project.backendStatus
    ? <Badge tone={project.status === "Active" ? "positive" : "muted"}>{project.status}</Badge>
    : <StatusBadge status={project.backendStatus} />;
}

/** The admin's latest decision and reason, shown to the organisation (live mode only). */
function ModerationNotice({ live, projectId }: { live?: ProjectRead; projectId: string }) {
  const decision = live?.latest_moderation;
  if (!live || !decision) return null;
  // Only show a decision while it still explains the current status.
  const current = { request_changes: "changes_requested", reject: "rejected", approve: "open" }[decision.decision];
  if (current !== live.status) return null;
  const tone = decision.decision === "approve" ? "border-success/30 bg-success-bg" : decision.decision === "reject" ? "border-danger/25 bg-danger-bg" : "border-warning/30 bg-warning-bg";
  const heading = decision.decision === "approve" ? "Approved by ExperienceBridge" : decision.decision === "reject" ? "Not approved by ExperienceBridge" : "Changes requested by ExperienceBridge";
  return (
    <div role="status" data-testid="moderation-notice" className={`rounded-xl border p-4 text-sm ${tone}`}>
      <p className="font-semibold text-ink-900">{heading}</p>
      <p className="mt-1 whitespace-pre-line text-ink-700">&ldquo;{decision.explanation}&rdquo;</p>
      <p className="mt-1 text-xs text-ink-500">{new Date(decision.decided_at).toLocaleString()}</p>
      {decision.decision === "request_changes" && <div className="mt-3"><ActionLink primary href={`${projectHref(projectId)}/edit`}>Edit and resubmit</ActionLink></div>}
    </div>
  );
}

export function OrganizationProjectsScreen() {
  const { state, preview, organization } = useOrganizationDemo();
  const live = useLiveOrgProjects();
  const params = useSearchParams();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState(params.get("status") ?? "All");
  const [sort, setSort] = useState("deadline");
  const [view, setView] = useState("grid");
  const projects = selectProjects(state.projects.map((p) => withLiveStatus(p, live.get(p.id))), query, status, sort);
  return <PortalPage title="Your projects" description="From the first brief to the final handover. Keep every collaboration in view." action={<ActionLink primary href="/organization/projects/new">＋ Create project</ActionLink>}>
    {!preview && !organization && <Empty title="Create your organization first" action={<ActionLink href="/organization/settings">Organization settings</ActionLink>}>An organization membership is required to save project drafts.</Empty>}
    <div className={s.toolbar}><label className={s.search}><span className={s.label}>Search projects</span><input className={s.input} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search titles, skills, or challenges…" /></label><label><span className={s.label}>Status</span><select className={s.input} value={status} onChange={(event) => setStatus(event.target.value)}><option>All</option>{projectStatuses.map((value) => <option key={value}>{value}</option>)}</select></label><label><span className={s.label}>Sort by</span><select className={s.input} value={sort} onChange={(event) => setSort(event.target.value)}><option value="deadline">Deadline</option><option value="name">Name</option></select></label><div className={s.actions} role="group" aria-label="Project layout"><Button aria-pressed={view === "grid"} onClick={() => setView("grid")}>Grid</Button><Button aria-pressed={view === "list"} onClick={() => setView("list")}>List</Button></div></div>
    <p role="status" className={s.muted}>{projects.length} projects shown</p><div className={view === "grid" ? s.grid : s.list} style={{ marginTop: 16 }}>{projects.map((project) => <article key={project.id} className={s.card} data-testid="org-project-card" data-project-id={project.id}><p className={s.help}>{statusHelp(project)}</p><div className={s.cardTop}><ProjectStatus project={project} preview={preview} /><span className={s.muted}>Terms v{project.termsVersion}</span></div><h2>{project.title}</h2><p className={s.muted}>{project.problem}</p>{!preview && <ModerationNotice live={live.get(project.id)} projectId={project.id} />}<div className={s.tags}>{project.skills.split(",").map((skill) => skill.trim()).filter(Boolean).map((skill) => <span key={skill} className={s.tag}>{skill}</span>)}</div><div className={s.meta}><span>Due {project.due || "Not set"}</span><span>{state.applications.filter((item) => item.projectId === project.id).length} applications</span><span>{project.members.length} members</span><span>{state.invitations.some((item) => item.projectId === project.id && item.status === "Accepted") ? (preview ? "Sample mentor assigned" : "Mentor assigned") : state.invitations.some((item) => item.projectId === project.id && item.status === "Pending") ? "Mentor invitation pending" : "Mentor not assigned"}</span></div><div className={s.cardFooter}><span className={s.muted}>GHS {project.fee || "—"}{preview ? " · sample fixed fee" : " · fixed fee"}</span><ActionLink href={editable(project) ? `${projectHref(project.id)}/edit` : projectHref(project.id)}>{editable(project) ? (project.status === "Needs revision" ? "Edit and resubmit" : "Continue editing") : ["Completed", "Cancelled", "Closed"].includes(project.status) ? "View history" : "View project"} ↗</ActionLink></div></article>)}</div>
    {!projects.length && <Empty title="No projects in this view" action={<Button onClick={() => { setQuery(""); setStatus("All"); }}>Clear filters</Button>}>Try a different skill or status, or create your first project brief.</Empty>}
  </PortalPage>;
}

export function OrganizationProjectDetail({ id }: { id: string }) {
  const { state, preview } = useOrganizationDemo();
  const live = useLiveOrgProjects();
  const loaded = state.projects.find((item) => item.id === id);
  if (!loaded) return <PortalPage title="Project unavailable" description="This project is not in the authorized workspace."><Empty title="We couldn’t find that project" action={<ActionLink href="/organization/projects">Back to projects</ActionLink>}>Check the link or choose a project from your list.</Empty></PortalPage>;
  const project = withLiveStatus(loaded, live.get(id));
  return <PortalPage title={project.title} description={project.outcome} action={<ActionLink href="/organization/projects">← All projects</ActionLink>}>
    <p className={s.help} data-testid="org-project-status-help">{statusHelp(project)}</p>
    <div className={s.cardTop}><ProjectStatus project={project} preview={preview} /><span className={s.muted}>Terms version {project.termsVersion}</span></div>
    {!preview && <ProjectLifecycle project={live.get(id)} />}
    {!preview && <div style={{ margin: "12px 0" }}><ModerationNotice live={live.get(id)} projectId={id} /></div>}
    <div className={s.split}><div className={s.stack}><section className={s.card}><h2>The challenge</h2><p className={s.text}>{project.problem}</p><dl className={s.facts}><dt>Intended users</dt><dd>{project.audience}</dd><dt>Deliverables</dt><dd>{project.deliverables}</dd><dt>Acceptance criteria</dt><dd>{project.criteria}</dd><dt>Evidence</dt><dd>{project.evidence}</dd><dt>Out of scope</dt><dd>{project.exclusions}</dd></dl></section><section className={s.card}><h2>Terms & privacy</h2><dl className={s.facts}><dt>Fixed fee</dt><dd>GHS {project.fee}</dd><dt>Payment arrangement</dt><dd>{project.paymentTerms}</dd><dt>Rights</dt><dd>{project.ipTerms}</dd><dt>Disclosure</dt><dd>{project.privacyTerms}</dd></dl><p className={s.muted}>ExperienceBridge doesn&rsquo;t hold or transfer payments. Students agree to these terms before they start.</p></section></div><aside className={s.stack}><section className={s.card}><h2>At a glance</h2><dl className={s.facts}><dt>Dates</dt><dd>{project.start} → {project.due}</dd><dt>Capacity</dt><dd>{project.seats} places · {project.hours} hours/week</dd><dt>Skills</dt><dd>{project.skills}</dd><dt>Eligibility</dt><dd>{project.eligibility}</dd>{preview && <><dt>Reviewer</dt><dd>{project.reviewer}</dd></>}</dl><div className={s.cardFooter}>{editable(project) ? <ActionLink primary href={`${projectHref(id)}/edit`}>{project.status === "Needs revision" ? "Edit and resubmit" : "Continue editing"}</ActionLink> : project.backendStatus === "rejected" || project.backendStatus === "pending_review" ? null : <ActionLink primary href={`${projectHref(id)}/workspace`}>Open workspace</ActionLink>}</div></section><section className={s.card}><h2>Activity history</h2><ul className={s.timeline}>{state.events.filter((event) => event.projectId === id).map((event) => <li key={event.id}>{event.title}<small>{event.actor} · {event.at}</small></li>)}</ul>{!state.events.some((event) => event.projectId === id) && <p className={s.muted}>No activity yet.</p>}</section></aside></div></PortalPage>;
}
