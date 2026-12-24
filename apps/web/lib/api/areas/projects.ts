/** Projects and their terms. */
import type { ProjectCreate, ProjectRead, TermsCreate, TermsRead } from "@experiencebridge/api-client";
import { apiError, headers, send, type ApiClient, type ApiResult } from "../request";

export const projectsApi = (client: ApiClient) => ({
  async getPublishedProjects(): Promise<ApiResult<ProjectRead[]>> {
    try {
      const items = new Map<string, ProjectRead>();
      let offset = 0;
      while (true) {
        const res = await client.GET("/api/v1/projects", { params: { query: { limit: 100, offset } }, cache: "no-store" });
        if (!res.response.ok || !res.data) {
          return { data: null, error: apiError(res.error, `Failed to fetch projects (${res.response.status})`), status: res.response.status };
        }
        for (const project of res.data.items) items.set(project.id, project);
        const next = res.data.next_offset;
        if (next == null) return { data: [...items.values()], error: null, status: res.response.status };
        if (next <= offset) throw new Error("The project list returned an invalid next page. Refresh to retry.");
        offset = next;
      }
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getProject(projectId: string): Promise<ApiResult<ProjectRead>> {
    try {
      const res = await client.GET("/api/v1/projects/{project_id}", {
        params: { path: { project_id: projectId } },
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch project (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ProjectRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getOrganizationProjects(orgId: string): Promise<ApiResult<ProjectRead[]>> {
    try {
      const res = await client.GET("/api/v1/organizations/{org_id}/projects", {
        params: { path: { org_id: orgId } },
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch org projects (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: ProjectRead[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async createProject(orgId: string, body: ProjectCreate, rowVersion: number): Promise<ApiResult<ProjectRead>> {
    try {
      const res = await client.POST("/api/v1/organizations/{org_id}/projects", {
        params: { path: { org_id: orgId } },
        body,
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to create project (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ProjectRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async updateProject(projectId: string, body: ProjectCreate, rowVersion: number): Promise<ApiResult<ProjectRead>> {
    const res = await client.PATCH("/api/v1/projects/{project_id}", {
      params: { path: { project_id: projectId } }, body, headers: headers(rowVersion),
    });
    return { data: res.data ?? null, error: res.response.ok ? null : `Draft update failed (${res.response.status})`, status: res.response.status };
  },
  async createTermsVersion(projectId: string, body: TermsCreate, rowVersion: number): Promise<ApiResult<TermsRead>> {
    try {
      const res = await client.POST("/api/v1/projects/{project_id}/terms-versions", {
        params: { path: { project_id: projectId } },
        body,
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to create terms (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as TermsRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getTermsVersion(projectId: string, versionId: string): Promise<ApiResult<TermsRead>> {
    try {
      const res = await client.GET("/api/v1/projects/{project_id}/terms-versions/{version_id}", {
        params: { path: { project_id: projectId, version_id: versionId } },
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch terms version (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as TermsRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async submitProjectReview(projectId: string, termsVersionId: string, rowVersion: number): Promise<ApiResult<ProjectRead>> {
    try {
      const res = await client.POST("/api/v1/projects/{project_id}/submit-review", {
        params: { path: { project_id: projectId } },
        body: { terms_version_id: termsVersionId },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to submit review (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ProjectRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async startProject(projectId: string, rowVersion: number): Promise<ApiResult<ProjectRead>> {
    try {
      const res = await client.POST("/api/v1/projects/{project_id}/start", {
        params: { path: { project_id: projectId } },
        body: {},
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to start project (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ProjectRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async completeProject(projectId: string, explanation: string, rowVersion: number): Promise<ApiResult<ProjectRead>> {
    try {
      const res = await client.POST("/api/v1/projects/{project_id}/complete", {
        params: { path: { project_id: projectId } },
        body: { explanation },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to complete project (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ProjectRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  closeApplications: (projectId: string, rowVersion: number) =>
    send(client.POST("/api/v1/projects/{project_id}/close-applications", { body: {}, headers: headers(rowVersion), params: { path: { project_id: projectId } } }), "Applications didn't close. Try again."),
  cancelProject: (projectId: string, explanation: string, rowVersion: number) =>
    send(client.POST("/api/v1/projects/{project_id}/cancel", { body: { explanation }, headers: headers(rowVersion), params: { path: { project_id: projectId } } }), "The project wasn't cancelled. Try again."),
});
