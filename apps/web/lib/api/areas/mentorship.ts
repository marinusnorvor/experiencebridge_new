/** Mentor profiles and assignments. */
import type { AssignmentAccept, AssignmentRead, MentorProfileRead, MentorProfileWrite } from "@experiencebridge/api-client";
import { apiError, headers, type ApiClient, type ApiResult } from "../request";

export const mentorshipApi = (client: ApiClient) => ({
  async getOrganizationMentors(orgId: string): Promise<ApiResult<MentorProfileRead[]>> {
    try {
      const res = await client.GET("/api/v1/organizations/{org_id}/mentors", { cache: "no-store", params: { path: { org_id: orgId } } });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Load failed (${res.response.status})`), status: res.response.status };
      return { data: res.data.items, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async getParticipationAssignments(participationId: string): Promise<ApiResult<AssignmentRead[]>> {
    try {
      const res = await client.GET("/api/v1/participations/{participation_id}/mentor-assignments", { cache: "no-store", params: { path: { participation_id: participationId } } });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Load failed (${res.response.status})`), status: res.response.status };
      return { data: res.data.items, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async endMentorAssignment(assignmentId: string, rowVersion: number, explanation: string): Promise<ApiResult<AssignmentRead>> {
    try {
      const res = await client.POST("/api/v1/mentor-assignments/{assignment_id}/end", { params: { path: { assignment_id: assignmentId } }, body: { explanation }, headers: headers(rowVersion) });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Action failed (${res.response.status})`), status: res.response.status };
      return { data: res.data, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async getMentorAssignment(assignmentId: string): Promise<ApiResult<AssignmentRead>> {
    try {
      const res = await client.GET("/api/v1/mentor-assignments/{assignment_id}", { params: { path: { assignment_id: assignmentId } } });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Request failed (${res.response.status})`), status: res.response.status };
      return { data: res.data, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async getMentorProfile(): Promise<ApiResult<MentorProfileRead>> {
    try {
      const res = await client.GET("/api/v1/me/mentor-profile");
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch mentor profile (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as MentorProfileRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async upsertMentorProfile(body: MentorProfileWrite, rowVersion?: number): Promise<ApiResult<MentorProfileRead>> {
    try {
      const res = await client.PUT("/api/v1/me/mentor-profile", {
        body,
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Save mentor profile failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as MentorProfileRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async inviteMentor(participationId: string, mentorUserId: string, context: string, expiresAt: string, rowVersion: number): Promise<ApiResult<AssignmentRead>> {
    try {
      const res = await client.POST("/api/v1/participations/{participation_id}/mentor-assignments", {
        params: { path: { participation_id: participationId } },
        body: { mentor_user_id: mentorUserId, context, expires_at: expiresAt },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Mentor invitation failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as AssignmentRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getMyMentorAssignments(): Promise<ApiResult<AssignmentRead[]>> {
    try {
      const res = await client.GET("/api/v1/me/mentor-assignments");
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch mentor assignments (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: AssignmentRead[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async acceptMentorAssignment(assignmentId: string, rowVersion: number, declaration: AssignmentAccept): Promise<ApiResult<AssignmentRead>> {
    try {
      const res = await client.POST("/api/v1/mentor-assignments/{assignment_id}/accept", {
        params: { path: { assignment_id: assignmentId } },
        body: declaration,
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Accept assignment failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as AssignmentRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async declineMentorAssignment(assignmentId: string, rowVersion: number, explanation: string): Promise<ApiResult<AssignmentRead>> {
    try {
      const res = await client.POST("/api/v1/mentor-assignments/{assignment_id}/decline", {
        params: { path: { assignment_id: assignmentId } },
        body: { explanation },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Decline assignment failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as AssignmentRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
});
