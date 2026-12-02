/**
 * Every request to the backend goes through here.
 *
 * - Base defaults to "" so production calls same-origin /api/... (Vercel rewrites
 *   it to the API host) and dev goes through the Vite proxy.
 * - Cookies always ride along (session auth).
 * - X-Requested-With is sent on every request; the backend requires it as a
 *   CSRF check, since a cross-site form or <img> can't set custom headers.
 */
export const API_BASE = (import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.data = data;
  }
}

function detailToMessage(detail, fallback) {
  if (!detail) return fallback;
  if (typeof detail === "string") return detail;
  // FastAPI validation errors come back as [{ msg, loc }]
  if (Array.isArray(detail)) return detail.map((d) => d?.msg).filter(Boolean).join(", ") || fallback;
  return fallback;
}

/**
 * @param {string} path  e.g. "/api/grades/saved"
 * @param {{ method?: string, json?: unknown, body?: BodyInit, headers?: Record<string,string>, signal?: AbortSignal }} [opts]
 */
export async function api(path, { method = "GET", json, body, headers = {}, signal } = {}) {
  const init = {
    method,
    credentials: "include",
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      Accept: "application/json",
      ...headers,
    },
    signal,
  };

  if (json !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(json);
  } else if (body !== undefined) {
    init.body = body;
  }

  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, init);
  } catch (err) {
    if (err?.name === "AbortError") throw err;
    throw new ApiError("Couldn't reach GradeFlow's server. Check your connection and try again.", 0);
  }

  const type = res.headers.get("content-type") || "";
  const data = type.includes("application/json") ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    const fallback =
      res.status === 401
        ? "Your session expired. Log in again."
        : res.status === 429
          ? "Too many tries. Wait a minute and try again."
          : res.status >= 500
            ? "The server hit a snag. Try again in a moment."
            : "Something went wrong.";
    throw new ApiError(detailToMessage(data?.detail, fallback), res.status, data);
  }

  return data;
}

export const isAuthError = (err) => err instanceof ApiError && (err.status === 401 || err.status === 403);

/** Where the Google sign-in form posts. A POST, so only our own pages can start the flow. */
export const GOOGLE_LOGIN_ACTION = `${API_BASE}/api/auth/google/login`;
