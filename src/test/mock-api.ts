// A controllable fake of "@/services/api" shared by service and store tests:
//
//   vi.mock("@/services/api", async () => (await import("@/test/mock-api")).apiModule)
//
// Answer a route with `setApi("POST /sessions", value)` (a function gets the
// request), fail it with `setApiError(route, error)`, and assert against
// `apiCalls`. Call `resetMockApi()` in `beforeEach`. A route with no answer
// fails with a 404, as an unknown route on the Worker would.

import type { ApiRequestInit } from "@/services/api"
import { ApiError, isApiError } from "@/services/apiError"

export type ApiCall = {
  method: string
  path: string
  init: ApiRequestInit
}

type Answer =
  | { value: unknown | ((call: ApiCall) => unknown) }
  | { error: unknown }

const answers = new Map<string, Answer>()
export const apiCalls: ApiCall[] = []

export function setApi(
  route: string,
  value: unknown | ((call: ApiCall) => unknown),
) {
  answers.set(route, { value })
}

export function setApiError(route: string, error: unknown) {
  answers.set(route, { error })
}

export function resetMockApi() {
  answers.clear()
  apiCalls.length = 0
}

export function lastCall(route?: string) {
  const calls = route
    ? apiCalls.filter((call) => `${call.method} ${call.path}` === route)
    : apiCalls
  return calls.at(-1)
}

async function apiRequest<T = unknown>(
  path: string,
  init: ApiRequestInit = {},
): Promise<T> {
  const method =
    init.method ?? (init.json !== undefined || init.body ? "POST" : "GET")
  const call = { method, path, init }
  apiCalls.push(call)

  const answer = answers.get(`${method} ${path}`)
  if (!answer) {
    throw new ApiError(404, "not_found", `${method} ${path} is not mocked`)
  }
  if ("error" in answer) throw answer.error
  const value =
    typeof answer.value === "function"
      ? await (answer.value as (call: ApiCall) => unknown)(call)
      : answer.value
  return value as T
}

export const apiModule = {
  apiRequest,
  liveSocketUrl: (sessionId: string) =>
    `ws://localhost/api/sessions/${sessionId}/socket`,
  ApiError,
  isApiError,
}
