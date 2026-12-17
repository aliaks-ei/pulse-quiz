// Stands in for Better Auth. The signed-in user is kept per tab in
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
    setIdentity(user.id)
    return user
  },

  // Google always answers with the seeded host.
  async signInWithGoogle() {
    await networkDelay()
    const user = findOrCreateEmailUser(MOCK_EMAILS.host)
    setIdentity(user.id)
    return user
  },

  async signOut() {
    setIdentity(null)
  },
}
