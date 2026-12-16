import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { fixtureIds } from "../../../scripts/d1-transfer.fixture"
import {
  call,
  CookieJar,
  count,
  fakeExternalServices,
  HOST_GOOGLE,
  sessionUser,
  signInAsGuest,
  signInWithGoogle,
  turnstileCalls,
} from "./client"
import { importFixture } from "./seed"

// Sign-in against a D1 holding the imported users.

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

beforeEach(async () => {
  await importFixture()
  fakeExternalServices()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("guest sign-in", () => {
  it("refuses a request without a Turnstile token", async () => {
    const response = await call(
      "/api/auth/sign-in/anonymous",
      new CookieJar(),
      { method: "POST" },
    )

    expect(response.status).toBe(400)
    expect(turnstileCalls).toBe(0)
  })

  it("creates a guest with a UUID and a placeholder email", async () => {
    const jar = new CookieJar()
    const response = await signInAsGuest(jar)
    const user = await sessionUser(jar)

    expect(response.status).toBe(200)
    expect(turnstileCalls).toBe(1)
    expect(user?.id).toMatch(UUID)
    expect(user?.isAnonymous).toBe(true)
    expect(user?.email).toMatch(/^anon-.+@anonymous\.invalid$/)
  })
})

describe("Google sign-in for imported users", () => {
  it("finds the account by its Google subject", async () => {
    const users = await count('SELECT count(*) AS n FROM "user"')
    const user = await signInWithGoogle(new CookieJar(), HOST_GOOGLE)

    expect(user?.id).toBe(fixtureIds.HOST)
    expect(await count('SELECT count(*) AS n FROM "user"')).toBe(users)
  })

  it("links the email-only account by its Gmail address", async () => {
    const user = await signInWithGoogle(new CookieJar(), {
      sub: "200000000000000000001",
      email: "family@gmail.com",
    })

    expect(user?.id).toBe(fixtureIds.EMAIL_ONLY)
    expect(
      await count(
        `SELECT count(*) AS n FROM account WHERE "userId" = ? AND "providerId" = 'google'`,
        fixtureIds.EMAIL_ONLY,
      ),
    ).toBe(1)
  })

  it("keeps the guest user, and its games, when a guest signs in", async () => {
    const jar = new CookieJar()
    await signInAsGuest(jar)
    const guest = await sessionUser(jar)
    const host = await signInWithGoogle(jar, HOST_GOOGLE)

    expect(host?.id).toBe(fixtureIds.HOST)
    expect(
      await count('SELECT count(*) AS n FROM "user" WHERE id = ?', guest!.id),
    ).toBe(1)
  })
})
