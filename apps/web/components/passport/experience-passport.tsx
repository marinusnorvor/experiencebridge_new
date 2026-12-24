"use client";

import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion, useReducedMotion } from "motion/react";
import { toast } from "sonner";
import { ArrowUpRight, BadgeCheck, Building2, Check, ExternalLink, GraduationCap, Info, Lock, PenLine, Printer, Search, Sparkles, X } from "lucide-react";
import type { PassportDeliverable, PassportEntry } from "@experiencebridge/api-client";
import { usePortalApi } from "@/lib/api/portal-api";
import { requireData } from "@/lib/api/use-portal-resource";
import { GuillocheRosette, GuillocheWaves } from "@/components/marketing/guilloche";
import { Button } from "@/components/ui/button";
import { EmptyState, PageSkeleton } from "@/components/ui/primitives";
import { Pill, StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/utils/cn";

const SEEN_KEY = "eb:passport:seen";

function formatDate(value?: string | null) {
  return value ? new Date(value).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
}

function usePassport() {
  const { getApi, isSignedIn } = usePortalApi();
  return useQuery({
    queryKey: ["passport"],
    enabled: isSignedIn,
    queryFn: async () => {
      const api = await getApi();
      const [passport, profile] = await Promise.all([
        api.getMyPassport().then(requireData),
        // Only used for what the student says about themselves, so the Passport still opens without it.
        api.getStudentProfile().catch(() => ({ data: null })),
      ]);
      return { passport, profile: profile.data };
    },
  });
}

export function ExperiencePassport() {
  const { data, error, isError, refetch } = usePassport();
  const reduce = useReducedMotion();
  const entries = data?.passport.entries;

  // Celebrate an entry the student hasn't seen yet.
  useEffect(() => {
    const verified = entries?.filter((e) => e.verified) ?? [];
    if (!verified.length) return;
    try {
      const seen = new Set<string>(JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? "[]"));
      const fresh = verified.filter((e) => !seen.has(e.participation_id));
      if (fresh.length && seen.size > 0) toast.success(`New Passport entry: ${fresh[0].project_title}`, { icon: <BadgeCheck className="size-4 text-gold-500" /> });
      window.localStorage.setItem(SEEN_KEY, JSON.stringify(verified.map((e) => e.participation_id)));
    } catch { /* private mode */ }
  }, [entries]);

  if (!data || !entries) {
    if (isError) return <EmptyState icon={Lock} title="We couldn't open your Passport" description={error.message} action={<Button onClick={() => void refetch()}>Try again</Button>} />;
    return <PageSkeleton />;
  }

  const { passport, profile } = data;
  const verified = entries.filter((e) => e.verified);
  const unverified = entries.filter((e) => !e.verified);
  const work = entries.flatMap((e) => e.deliverables);
  const holder = passport.student_display_name;
  const passportNo = `EB-${passport.student_user_id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
  const firstVerified = verified.map((e) => e.completed_at).filter(Boolean).sort()[0];
  const listedSkills = profile?.self_reported_skills ?? [];

  return (
    <div data-passport className="space-y-10 print:space-y-6 print:[print-color-adjust:exact]">
      {/* The app's menus don't belong on the printed document. */}
      <style>{"@media print { body:has([data-passport]) :is(header, aside, nav) { display: none } }"}</style>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[13px] font-medium text-brand-600 print:hidden">Student</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink-900 sm:text-[28px]">Experience Passport</h1>
          <p className="mt-1.5 max-w-2xl text-[15px] text-ink-500">This record combines self-reported information with recorded reviews. Each item shows its evidence level.</p>
          <p className="mt-1.5 flex items-center gap-1.5 text-[13px] text-ink-500 print:hidden"><Lock className="size-3.5" aria-hidden />Only you can see this page.</p>
        </div>
        <Button variant="secondary" onClick={() => window.print()} className="self-start print:hidden"><Printer aria-hidden />Print or save as PDF</Button>
      </div>

      {/* The document */}
      <motion.section initial={reduce ? false : { opacity: 0, y: 14, rotateX: 6 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
        aria-label="Passport summary" className="relative overflow-hidden rounded-[20px] bg-ink-900 text-white shadow-pop print:shadow-none">
        <GuillocheRosette className="pointer-events-none absolute -right-16 -top-16 size-80 text-brand-500/25 sm:size-[26rem]" />
        <GuillocheWaves className="pointer-events-none absolute inset-x-0 bottom-0 h-24 w-full text-gold-400/20" />
        <div className="absolute -left-20 top-10 size-72 rounded-full bg-brand-600/30 blur-[90px] print:hidden" aria-hidden />
        <div className="relative grid gap-8 p-6 sm:p-9 md:grid-cols-[1fr_auto]">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-2 font-mono text-[11px] tracking-[0.25em] text-brand-100/70">
              EXPERIENCE · PASSPORT
              {entries.some((e) => e.data_origin === "synthetic") && <span className="rounded-full border border-white/30 px-2.5 py-0.5 font-sans text-xs tracking-normal text-white">Demonstration data</span>}
            </p>
            <p className="mt-6 text-[11px] uppercase tracking-[0.16em] text-white/60">Holder</p>
            <h2 className="mt-1 break-words text-3xl font-semibold tracking-[-0.02em] text-white sm:text-[40px] sm:leading-tight">{holder}</h2>
            {(profile?.institution || profile?.program_of_study) && (
              <p className="mt-1 text-white/70">{[profile.program_of_study, profile.institution].filter(Boolean).join(" · ")} <span className="text-white/60">(self-reported)</span></p>
            )}
            <dl className="mt-8 grid grid-cols-3 gap-4 sm:max-w-lg">
              {([
                ["Verified projects", verified.length],
                ["Mentor assessed", work.filter((d) => d.provenance.includes("mentor_reviewed")).length],
                ["Work accepted", work.filter((d) => d.provenance.includes("organization_accepted")).length],
              ] as const).map(([label, value]) => (
                <div key={label} className="flex flex-col justify-between">
                  <dt className="text-xs text-white/60">{label}</dt>
                  <dd className="mt-1 text-3xl font-semibold tabular-nums text-white">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="flex flex-row items-end justify-between gap-6 md:flex-col md:items-end">
            <div className="text-left md:text-right">
              <p className="text-[11px] uppercase tracking-[0.16em] text-white/60">Passport no.</p>
              <p className="font-mono text-sm tracking-wider text-white">{passportNo}</p>
              {firstVerified && <><p className="mt-3 text-[11px] uppercase tracking-[0.16em] text-white/60">First verified</p><p className="font-mono text-sm text-white">{formatDate(firstVerified)}</p></>}
            </div>
            <Seal earned={verified.length > 0} />
          </div>
        </div>
        <p aria-hidden className="relative truncate border-t border-white/10 px-6 py-2.5 font-mono text-[10px] tracking-[0.3em] text-white/30 sm:px-9">
          {`EB<PASSPORT<${holder.toUpperCase().replace(/[^A-Z]+/g, "<")}<<${passportNo}<<<<<<<<<<<<<<<<<<<<<<`}
        </p>
      </motion.section>

      {entries.length === 0 ? (
        <EmptyState icon={Sparkles} title="Your Passport starts with your first project"
          description="Join a project and it appears here. Each piece of work you submit is recorded, along with what the mentor and the organisation decide."
          action={<Button asChild><Link href="/student/applications"><Search aria-hidden />Find a project</Link></Button>} />
      ) : (
        <>
          <EntryList id="verified" title="Verified projects" entries={verified}
            description="The organisation accepted work and closed the project."
            empty="Nothing is verified yet. A project moves here when the organisation accepts your work and closes the project." />
          {unverified.length > 0 && <EntryList id="unverified" title="Not verified" entries={unverified}
            description="Recorded on ExperienceBridge, but without both an accepted piece of work and a finished project." />}
        </>
      )}

      {listedSkills.length > 0 && (
        <section aria-labelledby="self-heading" className="print:hidden">
          <h2 id="self-heading" className="text-lg font-semibold text-ink-900">Skills you&rsquo;ve listed</h2>
          <p className="mt-1 text-sm text-ink-500">From your profile. Nobody has checked these. <Link href="/student/profile" className="font-medium text-brand-600 hover:underline">Edit your skills</Link></p>
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {listedSkills.map((s) => <li key={s.id}><Pill>{s.name}</Pill></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

function EntryList({ id, title, description, entries, empty }: { id: string; title: string; description: string; entries: PassportEntry[]; empty?: string }) {
  return (
    <section aria-labelledby={`${id}-heading`} className="space-y-4">
      <div>
        <h2 id={`${id}-heading`} className="text-lg font-semibold text-ink-900">{title}</h2>
        {entries.length > 0 && <p className="mt-0.5 text-sm text-ink-500">{description}</p>}
      </div>
      {entries.length === 0 && <p className="rounded-[var(--radius-card)] border border-dashed border-line-strong bg-surface p-5 text-sm text-ink-500">{empty}</p>}
      {entries.map((entry) => <Entry key={entry.participation_id} entry={entry} />)}
    </section>
  );
}

function Seal({ earned }: { earned: boolean }) {
  const reduce = useReducedMotion();
  return (
    <motion.div initial={reduce ? false : { scale: 0.6, rotate: -25, opacity: 0 }} animate={{ scale: 1, rotate: -8, opacity: 1 }} transition={{ delay: 0.35, type: "spring", stiffness: 220, damping: 14 }}
      className={cn("relative grid size-24 shrink-0 place-items-center rounded-full sm:size-28", earned ? "text-gold-400" : "text-white/25")}>
      <svg viewBox="0 0 100 100" className="absolute inset-0" aria-hidden>
        <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2 3" />
        <circle cx="50" cy="50" r="38" fill="none" stroke="currentColor" strokeWidth="1" />
        <path id="seal-arc" d="M50 50 m-30 0 a30 30 0 1 1 60 0 a30 30 0 1 1 -60 0" fill="none" />
        <text fontSize="7.5" letterSpacing="2.4" fill="currentColor" fontFamily="var(--font-geist-mono)"><textPath href="#seal-arc">EXPERIENCE · PASSPORT ·</textPath></text>
      </svg>
      <BadgeCheck className="size-9" aria-hidden />
      <span className="sr-only">{earned ? "Has verified entries" : "No verified entries yet"}</span>
    </motion.div>
  );
}

function Entry({ entry }: { entry: PassportEntry }) {
  const finished = entry.completed_at ? ` to ${formatDate(entry.completed_at)}` : "";
  return (
    <article className="relative overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface shadow-card print:shadow-none">
      {entry.verified && <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-gold-400 to-gold-500" />}
      <div className="p-5 sm:p-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h3 className="break-words text-lg font-semibold text-ink-900">{entry.project_title}</h3>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-500">
              <span className="inline-flex items-center gap-1"><Building2 className="size-3.5 shrink-0" aria-hidden />{entry.organization_name}</span>
              <span aria-hidden>·</span>
              <span>{entry.organization_verified ? "Identity checked" : "Identity not currently checked"}</span>
              <span aria-hidden>·</span>
              <span>{finished ? "" : "Started "}{formatDate(entry.started_at)}{finished}</span>
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <StatusBadge status={entry.participation_status} />
            {entry.verified && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-gold-50 px-3 py-1 text-[13px] font-semibold text-gold-text ring-1 ring-inset ring-gold-500/30">
                <BadgeCheck className="size-4 text-gold-500" aria-hidden />Verified
              </span>
            )}
          </div>
        </div>
        <p className="mt-4 max-w-3xl whitespace-pre-line break-words text-sm leading-relaxed text-ink-700">{entry.project_description}</p>

        {entry.deliverables.map((work) => <Deliverable key={work.submission_id} work={work} />)}

        <div className="mt-6 flex gap-3 rounded-xl bg-canvas p-4 ring-1 ring-inset ring-line print:break-inside-avoid">
          <Info className="mt-0.5 size-4 shrink-0 text-ink-500" aria-hidden />
          <div>
            <h4 className="text-sm font-semibold text-ink-900">Limits of this entry</h4>
            <ul className="mt-1 space-y-0.5 text-sm text-ink-700">{entry.limits.map((limit) => <li key={limit}>{limit}</li>)}</ul>
          </div>
        </div>

        <Link href={`/student/projects/${entry.participation_id}`} className="mt-4 inline-flex min-h-6 items-center gap-1 text-sm font-medium text-brand-600 hover:underline print:hidden">
          Open workspace<ArrowUpRight className="size-3.5" aria-hidden /><span className="sr-only"> for {entry.project_title}</span>
        </Link>
      </div>
    </article>
  );
}

/** One piece of work with its three claims, each in its own look so none can be mistaken for another. */
function Deliverable({ work }: { work: PassportDeliverable }) {
  const mentor = work.mentor_review;
  const organization = work.organization_review;
  const assessed = work.provenance.includes("mentor_reviewed");
  const accepted = work.provenance.includes("organization_accepted");
  return (
    <section aria-label={work.milestone_title} className="mt-6 border-t border-line pt-5">
      <h4 className="break-words text-[15px] font-semibold text-ink-900">{work.milestone_title}</h4>
      <p className="mt-0.5 font-mono text-xs text-ink-500">Submitted {formatDate(work.submitted_at)} · revision {work.revision_no} · date recorded by ExperienceBridge</p>

      <div className="mt-4 space-y-3">
        <Claim look="self" icon={PenLine} title="The student says" note="Self-reported, not checked">
          <p className="whitespace-pre-line break-words">{work.summary}</p>
          <p className="mt-3 text-xs font-medium text-ink-500">Their own contribution</p>
          <p className="mt-0.5 whitespace-pre-line break-words">{work.contribution_statement}</p>
          {work.artifacts.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2">
              {work.artifacts.map((a, i) => (
                <li key={i} className="max-w-full">
                  {a.url ? (
                    <a href={a.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 py-1 text-[13px] text-ink-700 hover:border-brand-600 hover:text-brand-700">
                      <ExternalLink className="size-3.5 shrink-0" aria-hidden /><span className="min-w-0 break-words">{a.label}<span className="hidden break-all print:inline"> ({a.url})</span></span>
                    </a>
                  ) : <Pill>{a.label} (text)</Pill>}
                </li>
              ))}
            </ul>
          )}
        </Claim>

        {mentor ? (
          <Claim look={assessed ? "mentor" : "open"} icon={GraduationCap}
            title={assessed ? "Assessed by mentor" : mentor.decision === "unable_to_assess" ? "Mentor could not assess this" : "Mentor asked for changes"}
            note={<Reviewer name={mentor.mentor_name} date={mentor.reviewed_at} corrected={mentor.corrected} />}>
            {mentor.observations.length > 0 && (
              <ul className="space-y-2">
                {mentor.observations.map((o, i) => (
                  <li key={i}>
                    <span className="font-medium text-ink-900">{o.criterion_text}</span>
                    {o.score != null && <span className="ml-2 whitespace-nowrap font-mono text-xs text-brand-700">{o.score} out of 5</span>}
                    <span className="block break-words">{o.observation}</span>
                  </li>
                ))}
              </ul>
            )}
            {mentor.feedback && <p className={cn("whitespace-pre-line break-words", mentor.observations.length > 0 && "mt-3 border-t border-brand-600/15 pt-3")}>{mentor.feedback}</p>}
          </Claim>
        ) : <Claim look="open" icon={GraduationCap} title="No mentor assessment" />}

        {organization ? (
          <Claim look={accepted ? "organization" : "open"} icon={Building2}
            title={accepted ? "Accepted by organisation" : organization.decision === "rejected" ? "Not accepted" : "Organisation asked for changes"}
            note={<Reviewer name={organization.reviewer_name} date={organization.reviewed_at} corrected={organization.corrected} />}>
            <p className="whitespace-pre-line break-words">{organization.explanation}</p>
            {organization.criteria_results.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {organization.criteria_results.map((c, i) => (
                  <li key={i} className="flex gap-2">
                    {c.met ? <Check className="mt-0.5 size-4 shrink-0 text-gold-text" aria-hidden /> : <X className="mt-0.5 size-4 shrink-0 text-danger-text" aria-hidden />}
                    <span className="min-w-0 break-words"><span className="font-medium text-ink-900">{c.criterion_text}</span> ({c.met ? "met" : "not met"}). {c.explanation}</span>
                  </li>
                ))}
              </ul>
            )}
          </Claim>
        ) : <Claim look="open" icon={Building2} title="No organisation decision" />}
      </div>
    </section>
  );
}

function Reviewer({ name, date, corrected }: { name: string; date: string; corrected: boolean }) {
  return <>{name}<br />{formatDate(date)}{corrected && <><br />Corrected. This replaces an earlier review.</>}</>;
}

const LOOKS = {
  self: { box: "border-dashed border-line-strong bg-canvas", icon: "text-ink-500", title: "text-ink-700" },
  mentor: { box: "border-brand-600/25 bg-brand-50", icon: "text-brand-600", title: "text-brand-700" },
  organization: { box: "border-2 border-gold-500/50 bg-gold-50", icon: "text-gold-500", title: "text-gold-text" },
  open: { box: "border-line bg-surface", icon: "text-ink-400", title: "text-ink-500" },
};

function Claim({ look, icon: Icon, title, note, children }: { look: keyof typeof LOOKS; icon: typeof PenLine; title: string; note?: ReactNode; children?: ReactNode }) {
  const style = LOOKS[look];
  return (
    <div className={cn("grid gap-x-6 gap-y-3 rounded-xl border p-4 md:grid-cols-[190px_1fr] print:break-inside-avoid print:grid-cols-[170px_1fr]", style.box)}>
      <div className="flex gap-2.5">
        <Icon className={cn("mt-0.5 size-4 shrink-0", style.icon)} aria-hidden />
        <div className="min-w-0">
          <h5 className={cn("text-sm font-semibold", style.title)}>{title}</h5>
          {note && <p className="mt-0.5 break-words text-xs text-ink-700">{note}</p>}
        </div>
      </div>
      {children && <div className="min-w-0 text-sm leading-relaxed text-ink-800">{children}</div>}
    </div>
  );
}
