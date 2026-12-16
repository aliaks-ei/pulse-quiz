import { env } from "cloudflare:test"
import { expect, vi } from "vitest"

import { app } from "../src/index"

// A browser for the tests: a cookie jar, and Google and Turnstile faked at
// the fetch level so sign-in runs the real Better Auth code against D1.

export const ORIGIN = env.BETTER_AUTH_URL

export interface GoogleProfile {
  sub: string
  email: string
}

export const HOST_GOOGLE: GoogleProfile = {
  sub: "109876543210987654321",
  email: "host@gmail.com",
}

let googleProfile: GoogleProfile | null = null
export let turnstileCalls = 0

function base64url(value: unknown) {
  return btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

function fakeGoogleIdToken(profile: GoogleProfile) {
  const payload = {
    iss: "https://accounts.google.com",
    aud: env.GOOGLE_CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
    email_verified: true,
    name: "Family Member",
    ...profile,
  }
  return `${base64url({ alg: "none" })}.${base64url(payload)}.`
}

export function fakeExternalServices() {
  googleProfile = null
  turnstileCalls = 0
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.startsWith("https://challenges.cloudflare.com/")) {
      turnstileCalls += 1
      return Response.json({ success: true })
    }
    if (url === "https://oauth2.googleapis.com/token" && googleProfile) {
      return Response.json({
        access_token: "google-access-token",
        id_token: fakeGoogleIdToken(googleProfile),
        expires_in: 3600,
        token_type: "Bearer",
        scope: "openid email profile",
      })
    }
    throw new Error(`Unexpected fetch: ${url}`)
  })
}

export class CookieJar {
  private cookies = new Map<string, string>()

  store(response: Response) {
    for (const header of response.headers.getSetCookie()) {
      const [pair] = header.split(";")
      const index = pair.indexOf("=")
      this.cookies.set(pair.slice(0, index), pair.slice(index + 1))
    }
  }

  get header() {
    return [...this.cookies]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ")
  }
}

export async function call(
  path: string,
  jar: CookieJar,
  init: RequestInit = {},
) {
  const headers = new Headers(init.headers)
  headers.set("origin", ORIGIN)
  if (jar.header) headers.set("cookie", jar.header)
  const response = await app.request(
    new Request(`${ORIGIN}${path}`, { ...init, headers, redirect: "manual" }),
    undefined,
    env,
  )
  jar.store(response)
  return response
}

export async function callJson<T = unknown>(
  path: string,
  jar: CookieJar,
  method = "GET",
  body?: unknown,
): Promise<{ status: number; body: T }> {
  const response = await call(path, jar, {
    method,
    headers:
      body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  return {
    status: response.status,
    body: (text ? JSON.parse(text) : null) as T,
  }
}

export async function sessionUser(jar: CookieJar) {
  const response = await call("/api/auth/get-session", jar)
  const body = (await response.json()) as {
    user: { id: string; email: string; isAnonymous?: boolean }
  } | null
  return body?.user ?? null
}

export async function signInAsGuest(jar: CookieJar) {
  return call("/api/auth/sign-in/anonymous", jar, {
    method: "POST",
    headers: { "x-captcha-response": "turnstile-token" },
  })
}

export async function signInWithGoogle(jar: CookieJar, profile: GoogleProfile) {
  googleProfile = profile
  const start = await call("/api/auth/sign-in/social", jar, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ provider: "google", callbackURL: "/library" }),
  })
  const { url } = (await start.json()) as { url: string }
  const authorize = new URL(url)
  expect(authorize.searchParams.get("redirect_uri")).toBe(
    `${ORIGIN}/api/auth/callback/google`,
  )

  const state = authorize.searchParams.get("state")!
  const callback = await call(
    `/api/auth/callback/google?code=google-code&state=${state}`,
    jar,
  )
  expect(callback.status).toBe(302)
  expect(callback.headers.get("location")).toBe("/library")
  return sessionUser(jar)
}

export async function signedInHost(profile = HOST_GOOGLE) {
  const jar = new CookieJar()
  await signInWithGoogle(jar, profile)
  return jar
}

export async function count(sql: string, ...values: unknown[]) {
  const row = await env.DB.prepare(sql)
    .bind(...values)
    .first<{ n: number }>()
  return row?.n ?? 0
}
