/** Submitted work and the separate mentor and organisation reviews. */
import type { ArtifactRead, MentorReviewCorrection, MentorReviewView, OrganizationReviewCorrection, OrganizationReviewRead, SubmissionPatch, SubmissionRead } from "@experiencebridge/api-client";
import { apiError, headers, send, type ApiClient, type ApiResult } from "../request";

export const assessmentsApi = (client: ApiClient) => ({
  async getSubmission(submissionId: string): Promise<ApiResult<SubmissionRead>> {
    try {
      const res = await client.GET("/api/v1/submissions/{submission_id}", { params: { path: { submission_id: submissionId } } });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Request failed (${res.response.status})`), status: res.response.status };
      return { data: res.data, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async getSubmissions(participationId: string): Promise<ApiResult<SubmissionRead[]>> {
    try {
      const res = await client.GET("/api/v1/participations/{participation_id}/submissions", { params: { path: { participation_id: participationId } } });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Request failed (${res.response.status})`), status: res.response.status };
      return { data: res.data.items, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async getMentorReviews(submissionId: string): Promise<ApiResult<MentorReviewView[]>> {
    try {
      const res = await client.GET("/api/v1/submissions/{submission_id}/mentor-reviews", { params: { path: { submission_id: submissionId } } });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Request failed (${res.response.status})`), status: res.response.status };
      return { data: res.data.items, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async getOrganizationReviews(submissionId: string): Promise<ApiResult<OrganizationReviewRead[]>> {
    try {
      const res = await client.GET("/api/v1/submissions/{submission_id}/organization-reviews", { params: { path: { submission_id: submissionId } } });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Request failed (${res.response.status})`), status: res.response.status };
      return { data: res.data.items, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async updateSubmission(submissionId: string, body: SubmissionPatch, rowVersion: number): Promise<ApiResult<SubmissionRead>> {
    try {
      const res = await client.PATCH("/api/v1/submissions/{submission_id}", { params: { path: { submission_id: submissionId } }, body, headers: headers(rowVersion) });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Update failed (${res.response.status})`), status: res.response.status };
      return { data: res.data, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async deleteArtifact(submissionId: string, artifactId: string): Promise<ApiResult<{ deleted: true }>> {
    try {
      const res = await client.DELETE("/api/v1/submissions/{submission_id}/external-artifacts/{artifact_id}", {
        params: { path: { submission_id: submissionId, artifact_id: artifactId } },
      });
      if (!res.response.ok) return { data: null, error: apiError(res.error, `Remove evidence failed (${res.response.status})`), status: res.response.status };
      return { data: { deleted: true }, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async createSubmission(participationId: string, rowVersion: number, milestoneIndex: number, summary: string, contributionStatement: string): Promise<ApiResult<SubmissionRead>> {
    try {
      const res = await client.POST("/api/v1/participations/{participation_id}/submissions", {
        params: { path: { participation_id: participationId } },
        body: { milestone_index: milestoneIndex, summary, contribution_statement: contributionStatement },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Create submission failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as SubmissionRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async attachArtifact(submissionId: string, label: string, url: string): Promise<ApiResult<ArtifactRead>> {
    try {
      const res = await client.POST("/api/v1/submissions/{submission_id}/external-artifacts", {
        params: { path: { submission_id: submissionId } },
        body: { kind: "external_url", label, url },
        headers: headers(),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Attach artifact failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ArtifactRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async submitDeliverable(submissionId: string, rowVersion: number): Promise<ApiResult<SubmissionRead>> {
    try {
      const res = await client.POST("/api/v1/submissions/{submission_id}/submit", {
        params: { path: { submission_id: submissionId } },
        body: {},
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Submit deliverable failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as SubmissionRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async submitMentorReview(submissionId: string, rowVersion: number, decision: "reviewed" | "revision_requested" | "unable_to_assess", participantFeedback: string, observations?: { criterion_text: string; observation: string; score?: number | null }[], managerSummary?: string): Promise<ApiResult<MentorReviewView>> {
    try {
      const res = await client.POST("/api/v1/submissions/{submission_id}/mentor-reviews", {
        params: { path: { submission_id: submissionId } },
        body: {
          decision,
          participant_feedback: participantFeedback,
          observations,
          manager_summary: managerSummary ?? null,
        },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Mentor review failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as MentorReviewView, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async submitOrganizationReview(submissionId: string, rowVersion: number, decision: "accepted" | "revisions_requested" | "rejected", criteriaResults: { criterion_text: string; met: boolean; explanation: string }[], explanation: string): Promise<ApiResult<OrganizationReviewRead>> {
    try {
      const res = await client.POST("/api/v1/submissions/{submission_id}/organization-reviews", {
        params: { path: { submission_id: submissionId } },
        body: { decision, criteria_results: criteriaResults, explanation },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Organization review failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as OrganizationReviewRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  correctMentorReview: (reviewId: string, body: MentorReviewCorrection, rowVersion: number) =>
    send(client.POST("/api/v1/mentor-reviews/{review_id}/corrections", { body, headers: headers(rowVersion), params: { path: { review_id: reviewId } } }), "Your correction didn't save. Try again."),
  correctOrganizationReview: (reviewId: string, body: OrganizationReviewCorrection, rowVersion: number) =>
    send(client.POST("/api/v1/organization-reviews/{review_id}/corrections", { body, headers: headers(rowVersion), params: { path: { review_id: reviewId } } }), "Your correction didn't save. Try again."),
});
