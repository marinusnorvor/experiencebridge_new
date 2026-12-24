import type { getApiClient } from "./client";

export type ApiClient = ReturnType<typeof getApiClient>;

export interface ApiResult<T> {
  data: T | null;
  error: string | null;
  status: number;
}

export function generateKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `key-${Math.random().toString(36).slice(2, 11)}-${Date.now()}`;
}

/** Every write carries a one-time key, and the version it was based on so newer changes are never overwritten. */
export function headers(rowVersion?: number, key = generateKey()): Record<string, string> {
  const h: Record<string, string> = {
    "Idempotency-Key": key,
  };
  if (typeof rowVersion === "number") {
    h["If-Match"] = `"${rowVersion}"`;
  }
  return h;
}

/** Plain-language versions of the API's technical concurrency errors. */
const HUMAN_ERRORS: Record<string, string> = {
  STALE_VERSION: "This changed while you were looking at it. Refresh to see the latest version, then try again.",
  PRECONDITION_REQUIRED: "This page is out of date. Refresh and try again.",
  IDEMPOTENCY_CONFLICT: "That action was already sent. Refresh to see the result.",
  TERMS_CHANGED: "The project changed after it was submitted. Refresh to review the latest version.",
};

/** The server's message is written for people; show it as-is. The fallback is only for when there is none. */
export function apiError(payload: unknown, fallback: string): string {
  if (payload && typeof payload === "object" && "error" in payload) {
    const detail = (payload as { error?: { code?: unknown; message?: unknown; field_errors?: unknown } }).error;
    if (typeof detail?.code === "string" && HUMAN_ERRORS[detail.code]) return HUMAN_ERRORS[detail.code];
    if (typeof detail?.message === "string") {
      const fields = detail.field_errors;
      const explanations = fields && typeof fields === "object" && !Array.isArray(fields)
        ? Object.entries(fields).flatMap(([field, messages]) => Array.isArray(messages)
          ? messages.filter((message): message is string => typeof message === "string").map(message => `${field}: ${message}`) : []) : [];
      return `${detail.message}${explanations.length ? ` ${explanations.join("; ")}` : ""}`;
    }
  }
  return fallback;
}

type ClientResult<T> = { data?: T; error?: unknown; response: Response };

/** Run one API call and return a result that never throws. Use this for new calls. */
export async function send<T>(call: Promise<ClientResult<T>>, fallback: string): Promise<ApiResult<T>> {
  try {
    const { data, error, response } = await call;
    if (!response.ok || data === undefined) return { data: null, error: apiError(error, fallback), status: response.status };
    return { data, error: null, status: response.status };
  } catch {
    return { data: null, error: "We couldn't reach ExperienceBridge. Check your connection and try again.", status: 0 };
  }
}
