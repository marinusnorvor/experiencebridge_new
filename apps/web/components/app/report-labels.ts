import type { ReportCreate, ReportStatus } from "@experiencebridge/api-client";

export const CATEGORY_LABEL: Record<ReportCreate["category"], string> = {
  safety: "Someone's safety",
  harassment: "Harassment or discrimination",
  unfair_work: "Unfair or out-of-scope work",
  nonpayment: "Payment not made as agreed",
  confidentiality: "Privacy or confidential information",
  fraud: "Fraud or dishonesty",
  other: "Something else",
};

export const SEVERITY_LABEL: Record<ReportCreate["severity"], string> = { low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };

export const REPORT_STATUS_LABEL: Record<ReportStatus, string> = {
  open: "Not looked at yet",
  triaged: "Looked at",
  investigating: "Being looked into",
  escalated: "Escalated",
  resolved: "Closed",
};
