import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock(
  "@/services/api",
  async () => (await import("@/test/mock-api")).apiModule,
)

const getCaptchaToken = vi.fn(
  async (): Promise<string | undefined> => undefined,
)

vi.mock("@/lib/turnstile", () => ({
  getCaptchaToken: () => getCaptchaToken(),
  getTurnstileSiteKey: () => null,
}))

import { useAuthStore } from "@/stores/auth"
import {
  apiCalls,
  lastCall,
  resetMockApi,
  setApi,
  setApiError,
} from "@/test/mock-api"
import { withTestPinia } from "@/test/pinia"

const anonUser = { id: "anon-1", email: null, isAnonymous: true }
const hostUser = {
  id: "host-1",
  email: "host@example.com",
  isAnonymous: false,
}

function signedInAs(user: object | null) {
  setApi("GET /auth/get-session", user ? { user } : null)
}

describe("auth store", () => {
  beforeEach(() => {
    withTestPinia()
    resetMockApi()
    getCaptchaToken.mockReset()
    getCaptchaToken.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  describe("restoreSession", () => {
    it("adopts an existing anonymous session and becomes ready", async () => {
      signedInAs(anonUser)
      const store = useAuthStore()

      await store.restoreSession()

      expect(store.isReady).toBe(true)
      expect(store.userId).toBe("anon-1")
      expect(store.isAnonymous).toBe(true)
      expect(store.isHostAuthenticated).toBe(false)
    })

    it("never mints a user when no session exists", async () => {
      signedInAs(null)
      const store = useAuthStore()

      await store.restoreSession()

      expect(store.isReady).toBe(true)
      expect(store.userId).toBeNull()
      expect(apiCalls.map((call) => call.path)).toEqual(["/auth/get-session"])
    })

    it("exposes host identity for a Google session", async () => {
      signedInAs(hostUser)
      const store = useAuthStore()

      await store.restoreSession()

      expect(store.isHostAuthenticated).toBe(true)
      expect(store.userEmail).toBe("host@example.com")
    })

    it("asks the API once", async () => {
      signedInAs(anonUser)
      const store = useAuthStore()
      await store.restoreSession()
      await store.restoreSession()
      expect(apiCalls).toHaveLength(1)
    })
  })

  describe("ensureIdentity", () => {
    it("signs in a guest when no session exists", async () => {
      signedInAs(null)
      setApi("POST /auth/sign-in/anonymous", { user: anonUser })
      const store = useAuthStore()

      await store.ensureIdentity()

      expect(store.userId).toBe("anon-1")
      expect(store.isReady).toBe(true)
    })

    it("keeps an existing session instead of minting a second user", async () => {
      signedInAs(hostUser)
      const store = useAuthStore()

      await store.ensureIdentity()

      expect(store.userId).toBe("host-1")
      expect(lastCall("POST /auth/sign-in/anonymous")).toBeUndefined()
    })

    it("passes a captcha token to the guest sign-in", async () => {
      signedInAs(null)
      setApi("POST /auth/sign-in/anonymous", { user: anonUser })
      getCaptchaToken.mockResolvedValue("captcha-token")
      const store = useAuthStore()

      await store.ensureIdentity()

      expect(lastCall("POST /auth/sign-in/anonymous")?.init.headers).toEqual({
        "x-captcha-response": "captcha-token",
      })
    })
  })

  describe("signInWithGoogle", () => {
    it("goes to Google and comes back through the callback page", async () => {
      const assign = vi.fn()
      vi.stubGlobal("location", { ...window.location, assign })
      setApi("POST /auth/sign-in/social", {
        url: "https://accounts.google.com/o/oauth2",
      })
      const store = useAuthStore()

      await store.signInWithGoogle("/games/new")

      expect(lastCall()?.init.json).toEqual({
        provider: "google",
        callbackURL: "/auth/callback?next=%2Fgames%2Fnew",
        errorCallbackURL: "/auth?next=%2Fgames%2Fnew",
      })
      expect(assign).toHaveBeenCalledWith(
        "https://accounts.google.com/o/oauth2",
      )
    })
  })

  describe("waitForHostSession", () => {
    it("resolves immediately when already host-authenticated", async () => {
      signedInAs(hostUser)
      const store = useAuthStore()
      await store.restoreSession()

      await expect(store.waitForHostSession()).resolves.toBeUndefined()
    })

    it("rejects after the timeout elapses", async () => {
      signedInAs(anonUser)
      const store = useAuthStore()
      await store.restoreSession()

      vi.useFakeTimers()
      const waiter = store.waitForHostSession(5000)
      const assertion = expect(waiter).rejects.toThrow()
      await vi.advanceTimersByTimeAsync(5000)
      await assertion
    })
  })

  describe("signOut", () => {
    it("clears the session without minting a replacement", async () => {
      signedInAs(hostUser)
      setApi("POST /auth/sign-out", { success: true })
      const store = useAuthStore()
      await store.restoreSession()

      await store.signOut()

      expect(store.userId).toBeNull()
      expect(store.isHostAuthenticated).toBe(false)
      expect(lastCall("POST /auth/sign-in/anonymous")).toBeUndefined()
    })

    it("throws when sign-out fails", async () => {
      signedInAs(hostUser)
      setApiError("POST /auth/sign-out", new Error("sign-out failed"))
      const store = useAuthStore()
      await store.restoreSession()

      await expect(store.signOut()).rejects.toThrow("sign-out failed")
    })
  })
})
