"use client";

import { createContext, useContext, useCallback } from "react";
import { administrationApi } from "./areas/administration";
import { applicationsApi } from "./areas/applications";
import { assessmentsApi } from "./areas/assessments";
import { identityApi } from "./areas/identity";
import { mentorshipApi } from "./areas/mentorship";
import { organizationsApi } from "./areas/organizations";
import { passportsApi } from "./areas/passports";
import { projectsApi } from "./areas/projects";
import { safetyApi } from "./areas/safety";
import { getApiClient } from "./client";

export { apiError, type ApiResult } from "./request";
export type * from "./types";

/** All API calls in one object. Add new calls to the matching file in `areas/`. */
export function createPortalApi() {
  const client = getApiClient();
  return {
    ...identityApi(client),
    ...administrationApi(client),
    ...mentorshipApi(client),
    ...assessmentsApi(client),
    ...applicationsApi(client),
    ...projectsApi(client),
    ...organizationsApi(client),
    ...passportsApi(client),
    ...safetyApi(client),
  };
}

export interface PortalAuthContextValue {
  isLoaded: boolean;
  isSignedIn: boolean;
}

const defaultPortalAuth: PortalAuthContextValue = {
  isLoaded: true,
  isSignedIn: false,
};

export const PortalAuthContext = createContext<PortalAuthContextValue>(defaultPortalAuth);

export function usePortalApi() {
  const { isSignedIn, isLoaded } = useContext(PortalAuthContext);

  const getApi = useCallback(async () => {
    if (!isLoaded || !isSignedIn) throw new Error("Sign in before using the live API.");
    return createPortalApi();
  }, [isSignedIn, isLoaded]);

  return { getApi, isSignedIn, isLoaded };
}
