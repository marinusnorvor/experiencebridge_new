"use client";

import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";

/**
 * Handoffs between accounts (org submits → admin decides → student sees) happen in different browsers,
 * so pages involved in the project review flow poll while visible. React Query pauses polling for hidden
 * tabs and refetches when the window regains focus.
 */
export const LIVE_INTERVAL_MS = 5_000;

export const liveQueryOptions = {
  refetchInterval: LIVE_INTERVAL_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
} as const;

export const queryKeys = {
  adminPendingProjects: ["admin", "pending-projects"] as const,
  adminProjects: (status: string) => ["admin", "projects", status] as const,
  adminBadges: ["admin", "badges"] as const,
  orgProjects: (orgId: string | null) => ["org-projects", orgId] as const,
  studentOpenProjects: ["student", "open-projects"] as const,
  actionCentre: ["action-centre"] as const,
};

/** After any project review action, refresh every view that shows project status in this browser. */
export function useRefreshProjectFlow() {
  const client = useQueryClient();
  return useCallback(() => Promise.all([
    client.invalidateQueries({ queryKey: ["admin"] }),
    client.invalidateQueries({ queryKey: ["org-projects"] }),
    client.invalidateQueries({ queryKey: queryKeys.studentOpenProjects }),
    client.invalidateQueries({ queryKey: queryKeys.actionCentre }),
  ]), [client]);
}
