// JSON columns are TEXT in D1. Rows read from D1 are parsed back before they
// leave the API, so responses carry objects as the Postgres jsonb did.

export function parseJson<T = unknown>(value: unknown): T | null {
  if (value === null || value === undefined) return null
  return JSON.parse(String(value)) as T
}

// Stable text for comparing two JSON values: object keys sorted, so a value
// read back from D1 and the same value from a request compare equal.
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      return Object.fromEntries(
        Object.entries(item as Record<string, unknown>).sort(([a], [b]) =>
          a < b ? -1 : a > b ? 1 : 0,
        ),
      )
    }
    return item
  })
}

export const nowIso = () => new Date().toISOString()
