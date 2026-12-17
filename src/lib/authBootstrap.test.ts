import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock(
  "@/services/api",
  async () => (await import("@/test/mock-api")).apiModule,
)

import { restoreAuthSession, signInAnonymously } from "@/lib/authBootstrap"
import { ApiError } from "@/services/apiError"
import { lastCall, resetMockApi, setApi, setApiError } from "@/test/mock-api"

beforeEach(() => {
  resetMockApi()
})

describe("restoreAuthSession", () => {
  it("adopts an existing session", async () => {
    setApi("GET /auth/get-session", {
      session: { id: "s" },
      user: { id: "host", email: "host@example.com", isAnonymous: false },
    })

    await expect(restoreAuthSession()).resolves.toEqual({
      id: "host",
      email: "host@example.com",
      isAnonymous: false,
    })
  })

  it("reports no user when the browser holds no session", async () => {
    setApi("GET /auth/get-session", null)
    await expect(restoreAuthSession()).resolves.toBeNull()
  })
})

describe("signInAnonymously", () => {
  it("returns the guest the sign-in created", async () => {
    setApi("POST /auth/sign-in/anonymous", {
      token: "t",
      user: {
        id: "guest",
        email: "guest@anonymous.invalid",
        isAnonymous: true,
      },
    })

    await expect(signInAnonymously()).resolves.toMatchObject({
      id: "guest",
      isAnonymous: true,
    })
  })

  it("sends the captcha token as the header Better Auth reads", async () => {
    setApi("POST /auth/sign-in/anonymous", {
      user: { id: "guest", isAnonymous: true },
    })

    await signInAnonymously("captcha-token")

    expect(lastCall()?.init.headers).toEqual({
      "x-captcha-response": "captcha-token",
    })
  })

  it("re-reads the session when the sign-in returns no user", async () => {
    setApi("POST /auth/sign-in/anonymous", {})
    setApi("GET /auth/get-session", {
      user: { id: "re-read", isAnonymous: true },
    })

    await expect(signInAnonymously()).resolves.toMatchObject({ id: "re-read" })
  })

  it("throws when the sign-in fails", async () => {
    setApiError(
      "POST /auth/sign-in/anonymous",
      new ApiError(403, "MISSING_RESPONSE", "Captcha required"),
    )
    await expect(signInAnonymously()).rejects.toThrow("Captcha required")
  })
})
