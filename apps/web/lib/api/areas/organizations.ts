/** Organisation accounts. */
import type { OrganizationCreate, OrganizationRead, OrganizationUpdate } from "@experiencebridge/api-client";
import { apiError, headers, send, type ApiClient, type ApiResult } from "../request";

export const organizationsApi = (client: ApiClient) => ({
  async getMyOrganizations(): Promise<ApiResult<OrganizationRead[]>> {
    try {
      const res = await client.GET("/api/v1/me/organizations");
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch organizations (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: OrganizationRead[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async createOrganization(body: OrganizationCreate): Promise<ApiResult<OrganizationRead>> {
    try {
      const res = await client.POST("/api/v1/organizations", {
        body,
        headers: headers(),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to create organization (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as OrganizationRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async submitOrganizationVerification(orgId: string, rowVersion: number): Promise<ApiResult<OrganizationRead>> {
    try {
      const res = await client.POST("/api/v1/organizations/{org_id}/submit-verification", {
        params: { path: { org_id: orgId } },
        body: {},
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Verification submit failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as OrganizationRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  updateOrganization: (orgId: string, body: OrganizationUpdate, rowVersion: number) =>
    send(client.PATCH("/api/v1/organizations/{org_id}", { body, headers: headers(rowVersion), params: { path: { org_id: orgId } } }), "Your changes didn't save. Try again."),
});
