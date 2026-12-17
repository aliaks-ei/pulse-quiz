// The one way the app reaches the Worker under /api. Mock mode swaps this
// module for src/mocks/apiClient.ts (see vite.config.ts), so nothing here
// may hold state the mock would need to copy.

import { ApiError } from "@/services/apiError"

export { ApiError, isApiError } from "@/services/apiError"

export interface ApiRequestInit {
  method?: string
  /** Sent as JSON. */
  json?: unknown
  /** Sent as the raw request body, for uploads. */
  body?: Blob
  headers?: Record<string, string>
  query?: Record<string, string | number | null | undefined>
}

function buildUrl(path: string, query: ApiRequestInit["query"]) {
  const url = new URL(`/api${path}`, window.location.origin)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== null && value !== undefined) {
      url.searchParams.set(key, String(value))
    }
  }
  return url
}

async function readError(response: Response) {
  type ErrorBody = { code?: unknown; message?: unknown }
  let body: (ErrorBody & { error?: ErrorBody }) | null = null
  try {
    body = await response.json()
  } catch {
    // Not JSON: a proxy or the platform answered.
  }
  // Our routes nest the error under `error`; Better Auth sends it bare.
  const { code, message, ...details } =
    (typeof body?.error === "object" ? body.error : body) ?? {}
  return new ApiError(
    response.status,
    typeof code === "string" ? code : "http_error",
    typeof message === "string"
      ? message
      : `Request failed with status ${response.status}`,
    details,
  )
}

/** Calls the API and returns its JSON body, or undefined for an empty one. */
export async function apiRequest<T = unknown>(
  path: string,
  init: ApiRequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers)
  let body: BodyInit | undefined
  if (init.json !== undefined) {
    headers.set("content-type", "application/json")
    body = JSON.stringify(init.json)
  } else if (init.body) {
    if (init.body.type) headers.set("content-type", init.body.type)
    body = init.body
  }

  const response = await fetch(buildUrl(path, init.query), {
    method: init.method ?? (body ? "POST" : "GET"),
    headers,
    body,
    credentials: "same-origin",
  })
  if (!response.ok) throw await readError(response)

  const text = await response.text()
  return (text ? JSON.parse(text) : undefined) as T
}

/** The game socket for a live session. The cookie signs it in. */
export function liveSocketUrl(sessionId: string) {
  const url = buildUrl(`/sessions/${encodeURIComponent(sessionId)}/socket`, {})
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  return url.toString()
}
