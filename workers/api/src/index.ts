import { Hono } from "hono"

import { getAuth } from "./auth"
import { handleError } from "./http"
import { library } from "./library/routes"
import type { AppEnv } from "./session"

export { LiveSession } from "./liveSession"

export const app = new Hono<AppEnv>().basePath("/api")

app.onError(handleError)

app.get("/health", async (c) => {
  const row = await c.env.DB.prepare("select 1 as ok").first<{ ok: number }>()
  return c.json({ ok: row?.ok === 1 })
})

app.on(["GET", "POST"], "/auth/*", (c) => getAuth(c.env).handler(c.req.raw))

app.route("/", library)

export default { fetch: app.fetch } satisfies ExportedHandler<Env>
