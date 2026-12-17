import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock(
  "@/services/api",
  async () => (await import("@/test/mock-api")).apiModule,
)

import {
  clearMediaUrlCache,
  getCachedMediaUrl,
  refreshMediaUrl,
  resolveMediaUrl,
  resolveMediaUrls,
} from "@/lib/mediaUrl"
import { apiCalls, resetMockApi, setApi, setApiError } from "@/test/mock-api"

const URLS = "POST /media/urls"

function urlCalls() {
  return apiCalls.filter((call) => call.path === "/media/urls")
}

const TWO_HOURS_S = 2 * 60 * 60

function issued(paths: string[]) {
  const expiresAt = Math.floor(Date.now() / 1000) + TWO_HOURS_S
  return {
    urls: Object.fromEntries(
      paths.map((path) => [
        path,
        { url: `https://r2.example/${path}?signed`, expiresAt },
      ]),
    ),
  }
}

describe("resolveMediaUrls", () => {
  beforeEach(() => {
    resetMockApi()
    clearMediaUrlCache()
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it("returns presigned URLs for a batch", async () => {
    setApi(URLS, issued(["assets/a.webp", "assets/b.mp4"]))

    const resolved = await resolveMediaUrls(["assets/a.webp", "assets/b.mp4"])

    expect(resolved.get("assets/a.webp")).toBe(
      "https://r2.example/assets/a.webp?signed",
    )
    expect(resolved.get("assets/b.mp4")).toBe(
      "https://r2.example/assets/b.mp4?signed",
    )
  })

  it("passes the session id through to the API", async () => {
    setApi(URLS, issued(["assets/a.webp"]))

    await resolveMediaUrls(["assets/a.webp"], { sessionId: "session-1" })

    expect(urlCalls().map((call) => call.init.json)).toEqual([
      { paths: ["assets/a.webp"], sessionId: "session-1" },
    ])
  })

  it("serves a cached URL without calling the API again", async () => {
    setApi(URLS, issued(["assets/a.webp"]))

    await resolveMediaUrls(["assets/a.webp"])
    await resolveMediaUrls(["assets/a.webp"])

    expect(urlCalls()).toHaveLength(1)
    expect(getCachedMediaUrl("assets/a.webp")).toBe(
      "https://r2.example/assets/a.webp?signed",
    )
  })

  it("shares one request between concurrent callers", async () => {
    setApi(URLS, issued(["assets/a.webp"]))

    const [first, second] = await Promise.all([
      resolveMediaUrl("assets/a.webp"),
      resolveMediaUrl("assets/a.webp"),
    ])

    expect(first).toBe(second)
    expect(urlCalls()).toHaveLength(1)
  })

  it("evicts a URL five minutes before it expires", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-08-27T10:00:00Z"))
    setApi(URLS, issued(["assets/a.webp"]))

    await resolveMediaUrls(["assets/a.webp"])
    vi.setSystemTime(new Date("2026-08-27T11:56:00Z"))
    expect(getCachedMediaUrl("assets/a.webp")).toBeNull()

    await resolveMediaUrls(["assets/a.webp"])
    expect(urlCalls()).toHaveLength(2)
  })

  it("leaves out a path the API did not sign", async () => {
    setApi(URLS, { urls: {} })

    const resolved = await resolveMediaUrls(["assets/gone.webp"])

    expect(resolved.has("assets/gone.webp")).toBe(false)
    expect(getCachedMediaUrl("assets/gone.webp")).toBeNull()
  })

  it("asks again after the API failed", async () => {
    setApiError(URLS, new Error("api is down"))
    expect((await resolveMediaUrls(["assets/a.webp"])).size).toBe(0)
    expect(console.warn).toHaveBeenCalled()

    setApi(URLS, issued(["assets/a.webp"]))
    await expect(resolveMediaUrl("assets/a.webp")).resolves.toBe(
      "https://r2.example/assets/a.webp?signed",
    )
    expect(urlCalls()).toHaveLength(2)
  })

  it("mints a new URL when the cached one stopped loading", async () => {
    setApi(URLS, issued(["assets/a.webp"]))
    await resolveMediaUrls(["assets/a.webp"])

    const expiresAt = Math.floor(Date.now() / 1000) + TWO_HOURS_S
    setApi(URLS, {
      urls: {
        "assets/a.webp": { url: "https://r2.example/fresh", expiresAt },
      },
    })

    await expect(refreshMediaUrl("assets/a.webp")).resolves.toBe(
      "https://r2.example/fresh",
    )
    expect(urlCalls()).toHaveLength(2)
  })
})
