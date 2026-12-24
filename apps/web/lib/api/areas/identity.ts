/** Accounts and student profiles. */
import type { AccountUpdate, UserSelf } from "@experiencebridge/api-client";
import { apiError, headers, send, type ApiClient, type ApiResult } from "../request";
import type { StudentProfileDTO, StudentProfileUpsertInput } from "../types";

export const identityApi = (client: ApiClient) => ({
  async getMe(): Promise<ApiResult<UserSelf>> {
    try {
      const res = await client.GET("/api/v1/me");
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch profile (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as UserSelf, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getStudentProfile(): Promise<ApiResult<StudentProfileDTO>> {
    try {
      const rawClient = client as unknown as {
        GET: (path: string, init?: Record<string, unknown>) => Promise<{ response: Response; data?: unknown; error?: unknown }>;
      };
      const res = await rawClient.GET("/api/v1/me/student-profile", { cache: "no-store" });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch student profile (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as StudentProfileDTO, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async upsertStudentProfile(body: StudentProfileUpsertInput, rowVersion?: number): Promise<ApiResult<StudentProfileDTO>> {
    try {
      const rawClient = client as unknown as {
        PUT: (path: string, init?: Record<string, unknown>) => Promise<{ response: Response; data?: unknown; error?: unknown }>;
      };
      const res = await rawClient.PUT("/api/v1/me/student-profile", {
        body,
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Save student profile failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as StudentProfileDTO, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  updateAccount: (body: AccountUpdate, rowVersion: number) =>
    send(client.PATCH("/api/v1/me", { body, headers: headers(rowVersion) }), "Your changes didn't save. Try again."),
});
