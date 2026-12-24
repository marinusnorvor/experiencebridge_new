/** Safety reports, and the administrator actions taken on them. */
import type { ReportActionCreate, ReportCreate, ReportStatus } from "@experiencebridge/api-client";
import { headers, send, type ApiClient } from "../request";

export const safetyApi = (client: ApiClient) => ({
  /** Pass the same key when retrying, so a lost reply never sends the report twice. */
  createReport: (body: ReportCreate, key: string) =>
    send(client.POST("/api/v1/reports", { body, headers: headers(undefined, key) }), "Your report didn't send. Try again."),
  getMyReports: () =>
    send(client.GET("/api/v1/me/reports", { cache: "no-store" }), "We couldn't load your reports."),
  getReports: (status?: ReportStatus) =>
    send(client.GET("/api/v1/admin/reports", { cache: "no-store", params: { query: { status } } }), "We couldn't load the reports."),
  getReport: (reportId: string) =>
    send(client.GET("/api/v1/admin/reports/{report_id}", { cache: "no-store", params: { path: { report_id: reportId } } }), "We couldn't load this report."),
  actOnReport: (reportId: string, body: ReportActionCreate, rowVersion: number) =>
    send(client.POST("/api/v1/admin/reports/{report_id}/actions", { body, headers: headers(rowVersion), params: { path: { report_id: reportId } } }), "That action didn't save. Try again."),
});
