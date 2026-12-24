"use client";

import { useEffect, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ProjectRead } from "@experiencebridge/api-client";
import { usePortalApi } from "@/lib/api/portal-api";
import { liveQueryOptions, queryKeys } from "@/lib/api/live-queries";
import { useOrganizationDemo } from "./organization-demo-context";

/**
 * Lightweight status poll for the organisation's projects (one request every few seconds while visible).
 * When an administrator changes a project's status, the full workspace is reloaded once so every screen agrees.
 */
export function useLiveOrgProjects(): Map<string, ProjectRead> {
  const { orgId, preview, state, refetch, loading } = useOrganizationDemo();
  const { getApi, isSignedIn } = usePortalApi();
  const { data } = useQuery({
    queryKey: queryKeys.orgProjects(orgId),
    enabled: !preview && !!orgId && isSignedIn,
    ...liveQueryOptions,
    queryFn: async () => {
      const res = await (await getApi()).getOrganizationProjects(orgId!);
      if (res.error || !res.data) throw new Error(res.error ?? "Projects unavailable.");
      return res.data;
    },
  });
  const live = useMemo(() => new Map((data ?? []).map((p) => [p.id, p])), [data]);

  const lastSynced = useRef("");
  useEffect(() => {
    if (preview || loading || !data) return;
    const known = new Map(state.projects.map((p) => [p.id, p.backendStatus]));
    const drifted = data.some((p) => known.get(p.id) !== p.status);
    const signature = data.map((p) => `${p.id}:${p.status}`).join("|");
    if (drifted && signature !== lastSynced.current) {
      lastSynced.current = signature;
      void refetch().catch(() => {});
    }
  }, [data, state.projects, preview, loading, refetch]);

  return live;
}
