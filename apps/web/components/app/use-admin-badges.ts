"use client";

import { useQuery } from "@tanstack/react-query";
import { usePortalApi } from "@/lib/api/portal-api";
import { liveQueryOptions, queryKeys } from "@/lib/api/live-queries";

/** Queue counts for the admin sidebar. Polls while visible so new submissions appear without a refresh. */
export function useAdminBadges() {
  const { getApi, isSignedIn } = usePortalApi();
  const { data } = useQuery({
    queryKey: queryKeys.adminBadges,
    enabled: isSignedIn,
    ...liveQueryOptions,
    queryFn: async () => {
      const api = await getApi();
      const [orgs, projects, mentors, reports] = await Promise.all([api.getPendingOrganizations(), api.getPendingProjects(), api.getMentorProfilesForAdmin(), api.getReports()]);
      return {
        orgs: orgs.data?.length ?? 0,
        projects: projects.data?.length ?? 0,
        mentors: (mentors.data ?? []).filter((m) => m.eligibility_status === "pending").length,
        reports: (reports.data?.items ?? []).filter((r) => r.status !== "resolved").length,
      };
    },
  });
  return data ?? { orgs: 0, projects: 0, mentors: 0, reports: 0 };
}
