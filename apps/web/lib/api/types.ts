import type { ProjectRead, ProjectReviewItem, TermsRead } from "@experiencebridge/api-client";

export interface StudentSelfReportedSkillDTO {
  id: string;
  name: string;
  category: string;
  proficiency: "beginner" | "intermediate" | "advanced";
  notes?: string | null;
}

export interface StudentProfileProjectDTO {
  id: string;
  title: string;
  summary: string;
  role: string;
  link_url?: string | null;
}

export interface StudentProfileUpsertInput {
  display_name: string;
  headline: string;
  bio: string;
  institution: string;
  program_of_study: string;
  graduation_year: number;
  weekly_hours_available: number;
  preferred_domains: string[];
  portfolio_url?: string | null;
  github_url?: string | null;
  linkedin_url?: string | null;
  self_reported_skills: StudentSelfReportedSkillDTO[];
  top_projects: StudentProfileProjectDTO[];
}

export interface StudentProfileDTO extends StudentProfileUpsertInput {
  user_id: string;
  identity_issuer: string;
  identity_subject: string;
  email: string | null;
  updated_at: string;
  row_version: number;
}

export interface AdminDashboardStats {
  organizations: Record<string, number>;
  projects: Record<string, number>;
  mentors: Record<string, number>;
  applications: Record<string, number>;
  offers?: Record<string, number>;
  participations: Record<string, number>;
  submissions?: Record<string, number>;
  users: Record<string, number>;
  total_audit_events: number;
}

export interface AdminProjectItem {
  project: ProjectRead;
  terms?: TermsRead | null;
  organization_name?: string | null;
  organization_verification_status?: string | null;
}

/** GET /admin/projects/pending item: the full submission an administrator reviews. */
export type AdminProjectReviewItem = ProjectReviewItem;

export interface AdminAuditLogItem {
  id: string;
  actor_user_id: string;
  actor_email?: string | null;
  actor_name?: string | null;
  event_type: string;
  entity_id: string;
  request_id: string;
  details: Record<string, unknown>;
  created_at: string;
  row_version: number;
}

export interface AdminUserOversightItem {
  id: string;
  email?: string | null;
  display_name: string;
  account_status?: string;
  roles: string[];
  created_at: string;
}

export interface AdminApplicationOversightItem {
  id: string;
  project_id: string;
  project_title?: string | null;
  student_user_id: string;
  student_email?: string | null;
  student_name?: string | null;
  status: string;
  offer_status?: string | null;
  weekly_minutes_available: number;
  created_at: string;
  row_version: number;
}

export interface AdminParticipationOversightItem {
  id: string;
  project_id: string;
  project_title?: string | null;
  student_user_id: string;
  student_email?: string | null;
  student_name?: string | null;
  status: string;
  started_at?: string | null;
  submission_counts?: Record<string, number>;
  created_at: string;
  row_version: number;
}
