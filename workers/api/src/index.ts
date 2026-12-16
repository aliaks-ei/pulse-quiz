import { Hono } from "hono"

export { LiveSession } from "./liveSession"

const app = new Hono<{ Bindings: Env }>().basePath("/api")

app.get("/health", async (c) => {
  const row = await c.env.DB.prepare("select 1 as ok").first<{ ok: number }>()
  return c.json({ ok: row?.ok === 1 })
})

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>
