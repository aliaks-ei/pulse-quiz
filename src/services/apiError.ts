// The Worker sends every failure as { error: { code, message, ...details } }.
// `code` is stable: services map it to translated errors. Shared by the real
// API client and the mock one.
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = "ApiError"
  }
}

export function isApiError(error: unknown, code?: string): error is ApiError {
  return (
    error instanceof ApiError && (code === undefined || error.code === code)
  )
}
