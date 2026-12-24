/** Everything an administrator reads or decides. */
import type { MentorProfileRead, OrganizationRead, ProjectRead } from "@experiencebridge/api-client";
import { apiError, headers, type ApiClient, type ApiResult } from "../request";
import type { AdminApplicationOversightItem, AdminAuditLogItem, AdminDashboardStats, AdminParticipationOversightItem, AdminProjectItem, AdminProjectReviewItem, AdminUserOversightItem } from "../types";

export const administrationApi = (client: ApiClient) => ({
  async getMentorProfilesForAdmin(): Promise<ApiResult<MentorProfileRead[]>> {
    try {
      const res = await client.GET("/api/v1/admin/mentors", { cache: "no-store" });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Load failed (${res.response.status})`), status: res.response.status };
      return { data: res.data.items, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async getPendingOrganizations(): Promise<ApiResult<OrganizationRead[]>> {
    try {
      const res = await client.GET("/api/v1/admin/organizations/pending");
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch pending orgs (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: OrganizationRead[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async decideOrganization(orgId: string, rowVersion: number, decision: "verify" | "reject" | "request_changes", explanation: string): Promise<ApiResult<OrganizationRead>> {
    try {
      const res = await client.POST("/api/v1/admin/organizations/{org_id}/decisions", {
        params: { path: { org_id: orgId } },
        body: { decision, explanation },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Org decision failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as OrganizationRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getPendingProjects(): Promise<ApiResult<AdminProjectReviewItem[]>> {
    try {
      const res = await client.GET("/api/v1/admin/projects/pending");
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch pending projects (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: AdminProjectReviewItem[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async decideProject(projectId: string, rowVersion: number, decision: "approve" | "reject" | "request_changes", explanation: string, termsVersionId?: string | null, snapshotHash?: string | null): Promise<ApiResult<ProjectRead>> {
    try {
      const res = await client.POST("/api/v1/admin/projects/{project_id}/decisions", {
        params: { path: { project_id: projectId } },
        body: { decision, explanation, terms_version_id: termsVersionId ?? "", snapshot_hash: snapshotHash ?? "" },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Project decision failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ProjectRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async decideMentorEligibility(mentorUserId: string, rowVersion: number, decision: "approve" | "reject" | "suspend", explanation: string): Promise<ApiResult<MentorProfileRead>> {
    try {
      const res = await client.POST("/api/v1/admin/mentors/{mentor_user_id}/eligibility", {
        params: { path: { mentor_user_id: mentorUserId } },
        body: { decision, explanation },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Mentor eligibility decision failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as MentorProfileRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getAdminStats(): Promise<ApiResult<AdminDashboardStats>> {
    try {
      const raw = client as unknown as { GET: (p: string, init?: Record<string, unknown>) => Promise<{ response: Response; data?: unknown; error?: unknown }> };
      const res = await raw.GET("/api/v1/admin/stats", { cache: "no-store" });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch admin stats (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as AdminDashboardStats, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getAdminAuditLogs(options?: { limit?: number; offset?: number; event_type?: string }): Promise<ApiResult<{ items: AdminAuditLogItem[]; total: number }>> {
    try {
      const raw = client as unknown as { GET: (p: string, init?: Record<string, unknown>) => Promise<{ response: Response; data?: unknown; error?: unknown }> };
      const res = await raw.GET("/api/v1/admin/audit-logs", { params: { query: options }, cache: "no-store" });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch audit logs (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as { items: AdminAuditLogItem[]; total: number }, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getAllOrganizations(status?: string): Promise<ApiResult<OrganizationRead[]>> {
    try {
      const raw = client as unknown as { GET: (p: string, init?: Record<string, unknown>) => Promise<{ response: Response; data?: unknown; error?: unknown }> };
      const res = await raw.GET("/api/v1/admin/organizations", { params: { query: status ? { status } : undefined }, cache: "no-store" });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch organizations (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: OrganizationRead[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getAllProjects(status?: string): Promise<ApiResult<AdminProjectItem[]>> {
    try {
      const raw = client as unknown as { GET: (p: string, init?: Record<string, unknown>) => Promise<{ response: Response; data?: unknown; error?: unknown }> };
      const res = await raw.GET("/api/v1/admin/projects", { params: { query: status ? { status } : undefined }, cache: "no-store" });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch admin projects (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: AdminProjectItem[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async createAdminUser(data: { email: string; password: string; display_name: string; role?: string }): Promise<ApiResult<AdminUserOversightItem>> {
    try {
      const raw = client as unknown as { POST: (p: string, init?: Record<string, unknown>) => Promise<{ response: Response; data?: unknown; error?: unknown }> };
      const res = await raw.POST("/api/v1/admin/users", { body: data, headers: headers() });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to create user (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as AdminUserOversightItem, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async grantUserRole(userId: string, role: string, reason?: string): Promise<ApiResult<AdminUserOversightItem>> {
    try {
      const raw = client as unknown as { POST: (p: string, init?: Record<string, unknown>) => Promise<{ response: Response; data?: unknown; error?: unknown }> };
      const res = await raw.POST(`/api/v1/admin/users/${userId}/roles`, { body: { role, reason }, headers: headers() });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to grant role (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as AdminUserOversightItem, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async revokeUserRole(userId: string, role: string): Promise<ApiResult<AdminUserOversightItem>> {
    try {
      const raw = client as unknown as { DELETE: (p: string, init?: Record<string, unknown>) => Promise<{ response: Response; data?: unknown; error?: unknown }> };
      const res = await raw.DELETE(`/api/v1/admin/users/${userId}/roles/${role}`, { headers: headers() });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to revoke role (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as AdminUserOversightItem, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getAdminOversightUsers(role?: string): Promise<ApiResult<AdminUserOversightItem[]>> {
    try {
      const raw = client as unknown as { GET: (p: string, init?: Record<string, unknown>) => Promise<{ response: Response; data?: unknown; error?: unknown }> };
      const res = await raw.GET("/api/v1/admin/oversight/users", { params: { query: role ? { role } : undefined }, cache: "no-store" });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch user oversight (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: AdminUserOversightItem[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getAdminOversightApplications(status?: string): Promise<ApiResult<AdminApplicationOversightItem[]>> {
    try {
      const raw = client as unknown as { GET: (p: string, init?: Record<string, unknown>) => Promise<{ response: Response; data?: unknown; error?: unknown }> };
      const res = await raw.GET("/api/v1/admin/oversight/applications", { params: { query: status ? { status } : undefined }, cache: "no-store" });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch application oversight (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: AdminApplicationOversightItem[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getAdminOversightParticipations(status?: string): Promise<ApiResult<AdminParticipationOversightItem[]>> {
    try {
      const raw = client as unknown as { GET: (p: string, init?: Record<string, unknown>) => Promise<{ response: Response; data?: unknown; error?: unknown }> };
      const res = await raw.GET("/api/v1/admin/oversight/participations", { params: { query: status ? { status } : undefined }, cache: "no-store" });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch participation oversight (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: AdminParticipationOversightItem[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
});
