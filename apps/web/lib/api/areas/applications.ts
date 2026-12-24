/** Applications, offers and participation. */
import type { ApplicationCreate, ApplicationDetail, ApplicationRead, OfferDetail, OfferRead, ParticipationDetail, ParticipationRead } from "@experiencebridge/api-client";
import { apiError, headers, type ApiClient, type ApiResult } from "../request";

export const applicationsApi = (client: ApiClient) => ({
  async withdrawParticipation(participationId: string, rowVersion: number, explanation: string): Promise<ApiResult<ParticipationRead>> {
    try {
      const res = await client.POST("/api/v1/participations/{participation_id}/withdraw", { params: { path: { participation_id: participationId } }, body: { explanation }, headers: headers(rowVersion) });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Action failed (${res.response.status})`), status: res.response.status };
      return { data: res.data, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async revokeOffer(offerId: string, rowVersion: number, explanation: string): Promise<ApiResult<OfferRead>> {
    try {
      const res = await client.POST("/api/v1/offers/{offer_id}/revoke", { params: { path: { offer_id: offerId } }, body: { explanation }, headers: headers(rowVersion) });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Action failed (${res.response.status})`), status: res.response.status };
      return { data: res.data, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async getApplication(applicationId: string): Promise<ApiResult<ApplicationDetail>> {
    try {
      const res = await client.GET("/api/v1/applications/{application_id}", { params: { path: { application_id: applicationId } } });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Request failed (${res.response.status})`), status: res.response.status };
      return { data: res.data, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async getOffer(offerId: string): Promise<ApiResult<OfferDetail>> {
    try {
      const res = await client.GET("/api/v1/offers/{offer_id}", { params: { path: { offer_id: offerId } } });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Request failed (${res.response.status})`), status: res.response.status };
      return { data: res.data, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async getParticipation(participationId: string): Promise<ApiResult<ParticipationDetail>> {
    try {
      const res = await client.GET("/api/v1/participations/{participation_id}", { params: { path: { participation_id: participationId } } });
      if (!res.response.ok || !res.data) return { data: null, error: apiError(res.error, `Request failed (${res.response.status})`), status: res.response.status };
      return { data: res.data, error: null, status: res.response.status };
    } catch (e) { return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 }; }
  },
  async getMyApplications(): Promise<ApiResult<ApplicationRead[]>> {
    try {
      const res = await client.GET("/api/v1/me/applications");
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch applications (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: ApplicationRead[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getProjectApplications(projectId: string): Promise<ApiResult<ApplicationRead[]>> {
    try {
      const res = await client.GET("/api/v1/projects/{project_id}/applications", {
        params: { path: { project_id: projectId } },
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch project applications (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: ApplicationRead[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async submitApplication(projectId: string, body: ApplicationCreate, rowVersion: number): Promise<ApiResult<ApplicationRead>> {
    try {
      const res = await client.POST("/api/v1/projects/{project_id}/applications", {
        params: { path: { project_id: projectId } },
        body,
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Application failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ApplicationRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async shortlistApplication(applicationId: string, rowVersion: number): Promise<ApiResult<ApplicationRead>> {
    try {
      const res = await client.POST("/api/v1/applications/{application_id}/shortlist", {
        params: { path: { application_id: applicationId } },
        body: {},
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Shortlist failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ApplicationRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async rejectApplication(applicationId: string, rowVersion: number, explanation: string): Promise<ApiResult<ApplicationRead>> {
    try {
      const res = await client.POST("/api/v1/applications/{application_id}/reject", {
        params: { path: { application_id: applicationId } },
        body: { explanation },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Decline failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ApplicationRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async withdrawApplication(applicationId: string, rowVersion: number, explanation: string): Promise<ApiResult<ApplicationRead>> {
    try {
      const res = await client.POST("/api/v1/applications/{application_id}/withdraw", {
        params: { path: { application_id: applicationId } },
        body: { explanation },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Withdraw failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ApplicationRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async issueOffer(applicationId: string, termsVersionId: string, expiresAt: string, rowVersion: number): Promise<ApiResult<OfferRead>> {
    try {
      const res = await client.POST("/api/v1/applications/{application_id}/offer", {
        params: { path: { application_id: applicationId } },
        body: { terms_version_id: termsVersionId, expires_at: expiresAt },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Offer failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as OfferRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getMyOffers(): Promise<ApiResult<OfferRead[]>> {
    try {
      const res = await client.GET("/api/v1/me/offers");
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch offers (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: OfferRead[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async acceptOffer(offerId: string, rowVersion: number, termsVersionId: string, termsHash: string): Promise<ApiResult<ParticipationRead>> {
    try {
      const res = await client.POST("/api/v1/offers/{offer_id}/accept", {
        params: { path: { offer_id: offerId } },
        body: {
          terms_version_id: termsVersionId,
          terms_hash: termsHash,
          consent_statement_version: "supervisor-v1",
          explicitly_accepted: true,
        },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Accept offer failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ParticipationRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async declineOffer(offerId: string, rowVersion: number, explanation?: string): Promise<ApiResult<OfferRead>> {
    try {
      const res = await client.POST("/api/v1/offers/{offer_id}/decline", {
        params: { path: { offer_id: offerId } },
        body: { explanation: explanation || undefined },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Decline offer failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as OfferRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getMyParticipations(): Promise<ApiResult<ParticipationRead[]>> {
    try {
      const res = await client.GET("/api/v1/me/participations");
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch participations (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: ParticipationRead[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async getProjectParticipations(projectId: string): Promise<ApiResult<ParticipationRead[]>> {
    try {
      const res = await client.GET("/api/v1/projects/{project_id}/participations", {
        params: { path: { project_id: projectId } },
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Failed to fetch participations (${res.response.status})`), status: res.response.status };
      }
      const items = (res.data as { items: ParticipationRead[] }).items ?? [];
      return { data: items, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async markParticipationReady(participationId: string, rowVersion: number, explanation: string, requestedOutcome: "completed" | "partially_completed" = "completed"): Promise<ApiResult<ParticipationRead>> {
    try {
      const res = await client.POST("/api/v1/participations/{participation_id}/mark-ready-for-review", {
        params: { path: { participation_id: participationId } },
        body: { explanation, requested_outcome: requestedOutcome },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Mark ready failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ParticipationRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
  async finalizeParticipation(participationId: string, rowVersion: number, explanation: string, outcome: "completed" | "partially_completed" = "completed"): Promise<ApiResult<ParticipationRead>> {
    try {
      const res = await client.POST("/api/v1/participations/{participation_id}/finalize", {
        params: { path: { participation_id: participationId } },
        body: { explanation, outcome },
        headers: headers(rowVersion),
      });
      if (!res.response.ok || !res.data) {
        return { data: null, error: apiError(res.error, `Finalize failed (${res.response.status})`), status: res.response.status };
      }
      return { data: res.data as ParticipationRead, error: null, status: res.response.status };
    } catch (e) {
      return { data: null, error: e instanceof Error ? e.message : "Network error", status: 0 };
    }
  },
});
