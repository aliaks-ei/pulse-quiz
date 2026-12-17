import type { ErrorHandler } from "hono"
import type { ContentfulStatusCode } from "hono/utils/http-status"

// Every failure leaves the API as { error: { code, message, ...details } }.
// `code` is stable and is what the app maps to translated text; `message` is
// English for logs and for errors the app does not translate.
export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

export const badRequest = (message: string) =>
  new ApiError(400, "invalid_request", message)

export const notFound = (message: string) =>
  new ApiError(404, "not_found", message)

export const handleError: ErrorHandler = (error, c) => {
  if (error instanceof ApiError) {
    return c.json(
      {
        error: { code: error.code, message: error.message, ...error.details },
      },
      error.status,
    )
  }
  console.error(error)
  return c.json(
    { error: { code: "internal", message: "Something went wrong" } },
    500,
  )
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    throw badRequest("Expected a JSON body")
  }
}

// `?limit=&offset=` with the same clamping the Postgres functions used.
export function page(url: string, defaultLimit: number) {
  const params = new URL(url).searchParams
  const limit = Number.parseInt(params.get("limit") ?? "", 10)
  const offset = Number.parseInt(params.get("offset") ?? "", 10)
  return {
    limit: Math.min(
      Math.max(Number.isNaN(limit) ? defaultLimit : limit, 1),
      200,
    ),
    offset: Math.max(Number.isNaN(offset) ? 0 : offset, 0),
  }
}
