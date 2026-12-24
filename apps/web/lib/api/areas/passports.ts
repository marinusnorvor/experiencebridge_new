/** The student's own Passport, built by the API from recorded facts. */
import { send, type ApiClient } from "../request";

export const passportsApi = (client: ApiClient) => ({
  getMyPassport: () =>
    send(client.GET("/api/v1/me/passport", { cache: "no-store" }), "We couldn't load your Passport."),
  getPassportPreview: (participationId: string) =>
    send(client.GET("/api/v1/participations/{participation_id}/passport-preview", { cache: "no-store", params: { path: { participation_id: participationId } } }), "We couldn't load this Passport entry."),
});
