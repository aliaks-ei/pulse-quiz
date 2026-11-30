import { translate } from "@/i18n"

export class UserFacingError extends Error {
  constructor(
    readonly key: string,
    message: string,
    readonly params?: Record<string, unknown>,
  ) {
    super(message)
  }
}

export function getUserFacingError(error: unknown, fallbackKey: string) {
  if (error instanceof UserFacingError) {
    return translate(error.key, error.params)
  }

  if (import.meta.env.DEV && import.meta.env.MODE !== "test") {
    console.warn(fallbackKey, error)
  }
  return translate(fallbackKey)
}
