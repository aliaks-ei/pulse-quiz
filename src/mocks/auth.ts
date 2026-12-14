// Stands in for Supabase Auth. The signed-in user is kept per tab in
// sessionStorage, so one window can be the host on the TV while another is a
// player on a phone. A new tab starts signed in as the seeded host.

import {
  db,
  networkDelay,
  nowIso,
  saveDb,
  uuid,
  type MockUser,
} from "@/mocks/db"
import { MOCK_EMAILS, MOCK_IDS } from "@/mocks/seed"

const IDENTITY_KEY = "pulse-quiz:mock-auth"
const SIGNED_OUT = "signed-out"

type AuthListener = (event: string, session: MockAuthSession | null) => void

export interface MockAuthSession {
  access_token: string
  refresh_token: string
  token_type: "bearer"
  expires_in: number
  expires_at: number
  user: {
    id: string
    aud: "authenticated"
    role: "authenticated"
    email?: string
    is_anonymous: boolean
    app_metadata: Record<string, unknown>
    user_metadata: Record<string, unknown>
    created_at: string
  }
}

const listeners = new Set<AuthListener>()

function readIdentity() {
  return sessionStorage.getItem(IDENTITY_KEY) ?? MOCK_IDS.hostUser
}

export function setIdentity(userId: string | null) {
  sessionStorage.setItem(IDENTITY_KEY, userId ?? SIGNED_OUT)
}

export function currentUser(): MockUser | null {
  const id = readIdentity()
  if (id === SIGNED_OUT) return null
  return db.users.find((user) => user.id === id) ?? null
}

function toSession(user: MockUser | null): MockAuthSession | null {
  if (!user) return null
  const expiresIn = 3600

  return {
    access_token: `mock-token-${user.id}`,
    refresh_token: "mock-refresh-token",
    token_type: "bearer",
    expires_in: expiresIn,
    expires_at: Math.floor(Date.now() / 1000) + expiresIn,
    user: {
      id: user.id,
      aud: "authenticated",
      role: "authenticated",
      ...(user.email ? { email: user.email } : {}),
      is_anonymous: user.isAnonymous,
      app_metadata: {},
      user_metadata: {},
      created_at: user.createdAt,
    },
  }
}

function signIn(user: MockUser, event = "SIGNED_IN") {
  setIdentity(user.id)
  const session = toSession(user)
  for (const listener of listeners) listener(event, session)
  return session
}

function findOrCreateEmailUser(email: string) {
  const normalized = email.trim().toLowerCase()
  let user = db.users.find((candidate) => candidate.email === normalized)
  if (!user) {
    user = {
      id: uuid(),
      email: normalized,
      isAnonymous: false,
      createdAt: nowIso(),
    }
    db.users.push(user)
    saveDb()
  }
  return user
}

export const mockAuth = {
  async getSession() {
    return { data: { session: toSession(currentUser()) }, error: null }
  },

  async getUser() {
    const session = toSession(currentUser())
    return { data: { user: session?.user ?? null }, error: null }
  },

  onAuthStateChange(callback: AuthListener) {
    listeners.add(callback)
    setTimeout(() => callback("INITIAL_SESSION", toSession(currentUser())), 0)
    return {
      data: {
        subscription: {
          id: uuid(),
          callback,
          unsubscribe: () => listeners.delete(callback),
        },
      },
    }
  },

  async signInAnonymously() {
    await networkDelay()
    const user: MockUser = {
      id: uuid(),
      email: null,
      isAnonymous: true,
      createdAt: nowIso(),
    }
    db.users.push(user)
    saveDb()
    const session = signIn(user)
    return { data: { session, user: session?.user ?? null }, error: null }
  },

  // Any address works. The code is not checked: enter any six digits.
  async signInWithOtp() {
    await networkDelay()
    return { data: { user: null, session: null }, error: null }
  },

  async verifyOtp({ email }: { email: string; token: string }) {
    await networkDelay()
    const session = signIn(findOrCreateEmailUser(email))
    return { data: { session, user: session?.user ?? null }, error: null }
  },

  // Signs in as the seeded host, then follows the redirect like the real flow.
  async signInWithOAuth({ options }: { options?: { redirectTo?: string } }) {
    await networkDelay()
    signIn(findOrCreateEmailUser(MOCK_EMAILS.host))
    if (options?.redirectTo) window.location.assign(options.redirectTo)
    return {
      data: { provider: "google", url: options?.redirectTo },
      error: null,
    }
  },

  async signOut() {
    setIdentity(null)
    for (const listener of listeners) listener("SIGNED_OUT", null)
    return { error: null }
  },
}
