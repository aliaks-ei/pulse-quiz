import { apiRequest } from "@/services/api"

// Better Auth on the Worker keeps the session in an httpOnly cookie, so the
// app only ever asks who it is.

export interface AuthUser {
  id: string
  email: string | null
  isAnonymous: boolean
}

type SessionResponse = {
  user?: { id?: unknown; email?: unknown; isAnonymous?: unknown }
} | null

function toUser(body: SessionResponse | undefined): AuthUser | null {
  const user = body?.user
  if (!user || typeof user.id !== "string") return null
  return {
    id: user.id,
    email: typeof user.email === "string" ? user.email : null,
    isAnonymous: Boolean(user.isAnonymous),
  }
}

// Reads whatever session the browser already holds. Never mints a user, so it
// is safe on routes a crawler or a first-time visitor can reach.
export async function restoreAuthSession(): Promise<AuthUser | null> {
  return toUser(await apiRequest<SessionResponse>("/auth/get-session"))
}

// Mints the guest the game routes need. Only call it on routes that cannot
// work without an identity: joining a room, and live session routes.
export async function signInAnonymously(
  captchaToken?: string,
): Promise<AuthUser> {
  const body = await apiRequest<SessionResponse>("/auth/sign-in/anonymous", {
    method: "POST",
    headers: captchaToken ? { "x-captcha-response": captchaToken } : {},
  })
  const user = toUser(body) ?? (await restoreAuthSession())
  if (!user) throw new Error("Guest sign-in returned no user")
  return user
}
