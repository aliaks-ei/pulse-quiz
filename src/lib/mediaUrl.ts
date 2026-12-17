import { apiRequest } from "@/services/api"

// Question media and uploaded avatars live in a private R2 bucket, so their
// URLs expire. The resolver batches issuance through POST /api/media/urls and
// holds the results until shortly before they lapse.

// Drop a presigned URL five minutes early so a fetch started mid-question
// cannot race its own deadline.
const EXPIRY_MARGIN_MS = 5 * 60 * 1000

type CacheEntry = { url: string | null; staleAt: number }
type MediaUrlResponse = {
  urls?: Record<string, { url?: unknown; expiresAt?: unknown } | null>
}

export type MediaUrlOptions = { sessionId?: string | null }

const cache = new Map<string, CacheEntry>()
const pending = new Map<string, Promise<CacheEntry>>()

// A path the API refuses or does not know gets no URL. staleAt 0 keeps it out
// of the cache, so the next refresh asks again.
const MISSING: CacheEntry = { url: null, staleAt: 0 }

async function requestUrls(
  paths: string[],
  options: MediaUrlOptions,
): Promise<Map<string, CacheEntry>> {
  const entries = new Map<string, CacheEntry>()
  try {
    const response = await apiRequest<MediaUrlResponse>("/media/urls", {
      json: { paths, sessionId: options.sessionId ?? null },
    })
    const urls = response?.urls ?? {}
    for (const path of paths) {
      const issued = urls[path]
      if (
        typeof issued?.url === "string" &&
        typeof issued.expiresAt === "number"
      ) {
        entries.set(path, {
          url: issued.url,
          staleAt: issued.expiresAt * 1000 - EXPIRY_MARGIN_MS,
        })
      }
    }
  } catch (error) {
    console.warn("[media-url] could not issue URLs", error)
  }
  return entries
}

/** The cached URL for a path, or null when none is held or it has gone stale. */
export function getCachedMediaUrl(path: string): string | null {
  const entry = cache.get(path)
  if (!entry || entry.staleAt <= Date.now()) return null
  return entry.url
}

export function clearMediaUrlCache() {
  cache.clear()
  pending.clear()
}

/** Resolve a batch of asset paths to playable URLs. */
export async function resolveMediaUrls(
  paths: readonly string[],
  options: MediaUrlOptions = {},
): Promise<Map<string, string>> {
  const now = Date.now()
  const resolved = new Map<string, string>()
  const awaited: Array<Promise<void>> = []
  const missing: string[] = []

  for (const path of new Set(paths)) {
    const entry = cache.get(path)
    if (entry?.url && entry.staleAt > now) {
      resolved.set(path, entry.url)
      continue
    }

    const inFlight = pending.get(path)
    if (inFlight) {
      awaited.push(
        inFlight.then((ready) => {
          if (ready.url) resolved.set(path, ready.url)
        }),
      )
      continue
    }

    missing.push(path)
  }

  if (missing.length) {
    const request = requestUrls(missing, options)

    for (const path of missing) {
      const entryPromise = request.then((entries) => {
        const entry = entries.get(path) ?? MISSING
        if (entry.staleAt > Date.now()) cache.set(path, entry)
        return entry
      })

      pending.set(path, entryPromise)
      awaited.push(
        entryPromise
          .then((entry) => {
            if (entry.url) resolved.set(path, entry.url)
          })
          .finally(() => {
            if (pending.get(path) === entryPromise) pending.delete(path)
          }),
      )
    }
  }

  await Promise.all(awaited)
  return resolved
}

/**
 * Mint a new URL for a path whose current one stopped loading, for a page left
 * open past the URL's lifetime. A cached entry is dropped first, since it is
 * the URL that just failed.
 */
export async function refreshMediaUrl(
  path: string,
  options: MediaUrlOptions = {},
): Promise<string | null> {
  if (!pending.has(path)) cache.delete(path)
  return resolveMediaUrl(path, options)
}

/** Resolve a single asset path. */
export async function resolveMediaUrl(
  path: string,
  options: MediaUrlOptions = {},
): Promise<string | null> {
  const resolved = await resolveMediaUrls([path], options)
  return resolved.get(path) ?? null
}
