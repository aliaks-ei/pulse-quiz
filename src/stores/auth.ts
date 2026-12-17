import { defineStore } from "pinia"
import { computed, ref } from "vue"

import {
  restoreAuthSession,
  signInAnonymously,
  type AuthUser,
} from "@/lib/authBootstrap"
import { UserFacingError } from "@/lib/userFacingError"
import { getCaptchaToken } from "@/lib/turnstile"
import { apiRequest } from "@/services/api"

function callbackPath(next: string) {
  return `/auth/callback?${new URLSearchParams({ next })}`
}

export const useAuthStore = defineStore("auth", () => {
  const user = ref<AuthUser | null>(null)
  const isReady = ref(false)
  let restorePromise: Promise<void> | null = null
  let identityPromise: Promise<void> | null = null
  let hostSessionWaiters: Array<{
    resolve: () => void
    timeoutId: number
  }> = []

  function setUser(next: AuthUser | null) {
    user.value = next
    if (next && !next.isAnonymous) {
      for (const waiter of hostSessionWaiters) {
        window.clearTimeout(waiter.timeoutId)
        waiter.resolve()
      }
      hostSessionWaiters = []
    }
  }

  // Adopts an existing session without creating one. Every route runs this.
  async function restoreSession() {
    if (isReady.value) return
    if (restorePromise) return restorePromise

    restorePromise = (async () => {
      try {
        setUser(await restoreAuthSession())
        isReady.value = true
      } finally {
        restorePromise = null
      }
    })()

    return restorePromise
  }

  // Guarantees a user id. Only the game routes need one: a guest is minted
  // for a player who has not signed in.
  async function ensureIdentity() {
    await restoreSession()
    if (user.value) return
    if (identityPromise) return identityPromise

    identityPromise = (async () => {
      try {
        setUser(await signInAnonymously(await getCaptchaToken()))
      } finally {
        identityPromise = null
      }
    })()

    return identityPromise
  }

  // Better Auth sends the browser to Google and back to /auth/callback, which
  // finishes on the page `next` names. A guest who signs in keeps their user.
  async function signInWithGoogle(next = "/library") {
    const { url } = await apiRequest<{ url: string }>("/auth/sign-in/social", {
      json: {
        provider: "google",
        callbackURL: callbackPath(next),
        errorCallbackURL: `/auth?${new URLSearchParams({ next })}`,
      },
    })
    window.location.assign(url)
  }

  // Drops the session outright. The next route that needs an identity mints a
  // fresh guest; signing out should not mint one on its own.
  async function signOut() {
    await apiRequest("/auth/sign-out", { method: "POST", json: {} })
    setUser(null)
  }

  async function waitForHostSession(timeoutMs = 10000) {
    if (isHostAuthenticated.value) return

    await new Promise<void>((resolve, reject) => {
      const timeoutId = window.setTimeout(() => {
        hostSessionWaiters = hostSessionWaiters.filter(
          (waiter) => waiter.timeoutId !== timeoutId,
        )
        reject(
          new UserFacingError(
            "storeErrors.finishSignInTimeout",
            "Timed out waiting for the host session.",
          ),
        )
      }, timeoutMs)

      hostSessionWaiters.push({ resolve, timeoutId })
    })
  }

  const userId = computed(() => user.value?.id ?? null)
  const userEmail = computed(() => user.value?.email ?? null)
  const isAnonymous = computed(() => Boolean(user.value?.isAnonymous))
  const isHostAuthenticated = computed(() =>
    Boolean(user.value && !user.value.isAnonymous),
  )

  return {
    user,
    userId,
    userEmail,
    isAnonymous,
    isHostAuthenticated,
    isReady,
    restoreSession,
    ensureIdentity,
    signInWithGoogle,
    signOut,
    waitForHostSession,
  }
})
