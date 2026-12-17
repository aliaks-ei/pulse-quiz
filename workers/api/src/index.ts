import { Hono } from "hono"

import { getAuth } from "./auth"
import { runNightly } from "./crons"
import { handleError } from "./http"
import { library } from "./library/routes"
import { live } from "./live/routes"
import { media } from "./media/routes"
import type { AppEnv } from "./session"

export { LiveSession } from "./liveSession"

export const app = new Hono<AppEnv>().basePath("/api")

app.onError(handleError)

app.get("/health", async (c) => {
  const row = await c.env.DB.prepare("select 1 as ok").first<{ ok: number }>()
  return c.json({ ok: row?.ok === 1 })
})

app.on(["GET", "POST"], "/auth/*", (c) => getAuth(c.env).handler(c.req.raw))

app.route("/", media)
app.route("/", library)
app.route("/", live)

export default {
  fetch: app.fetch,
  async scheduled(_controller, env) {
    await runNightly(env)
  },
} satisfies ExportedHandler<Env>
