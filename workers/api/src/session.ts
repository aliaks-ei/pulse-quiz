import { createMiddleware } from "hono/factory"

import { getAuth } from "./auth"
import { ApiError } from "./http"

export interface SessionUser {
  id: string
  isAnonymous: boolean
}

export type AppEnv = {
  Bindings: Env
  Variables: { user: SessionUser }
}

// Any signed-in user, guests included: players in a live game.
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const session = await getAuth(c.env).api.getSession({
    headers: c.req.raw.headers,
  })
  if (!session) {
    throw new ApiError(401, "sign_in_required", "Sign in required")
  }
  c.set("user", {
    id: session.user.id,
    isAnonymous: Boolean(session.user.isAnonymous),
  })
  await next()
})

// A Google account. Replaces public.require_permanent_user(): quizzes, the
// library and uploads are for hosts only.
export const requireHost = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get("user").isAnonymous) {
    throw new ApiError(403, "host_sign_in_required", "Host sign in required")
  }
  await next()
})
