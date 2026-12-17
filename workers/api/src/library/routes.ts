import { Hono } from "hono"

import { badRequest, notFound, page, readJson } from "../http"
import { requireHost, requireUser, type AppEnv } from "../session"
import {
  getEntitlements,
  getGameStatus,
  listGameStatuses,
  listPastSessions,
  loadGames,
  moveGameToTrash,
  restoreGameFromTrash,
  scheduleMediaDeletion,
  setGamePrimaryLocale,
} from "./read"
import { saveGame, type SaveGameRequest } from "./save"

// The host's quiz library. Each route stands for one Postgres RPC or query
// the app made; every one checks ownership itself, in place of RLS.
export const library = new Hono<AppEnv>()

for (const path of [
  "/games",
  "/games/*",
  "/past-sessions",
  "/me/*",
  "/media/schedule-deletion",
]) {
  library.use(path, requireUser, requireHost)
}

library.get("/games", async (c) =>
  c.json(await loadGames(c.env.DB, c.get("user").id)),
)

library.get("/games/status", async (c) =>
  c.json(
    await listGameStatuses(c.env.DB, c.get("user").id, page(c.req.url, 50)),
  ),
)

library.get("/games/:id", async (c) => {
  const [game] = await loadGames(c.env.DB, c.get("user").id, c.req.param("id"))
  if (!game) throw notFound("Game not found")
  return c.json(game)
})

library.get("/games/:id/status", async (c) =>
  c.json(await getGameStatus(c.env.DB, c.get("user").id, c.req.param("id"))),
)

library.put("/games/:id", async (c) => {
  const body = (await readJson(c.req.raw)) as SaveGameRequest
  return c.json(
    await saveGame(c.env.DB, c.get("user").id, c.req.param("id"), body),
  )
})

library.put("/games/:id/primary-locale", async (c) => {
  const body = (await readJson(c.req.raw)) as { locale?: unknown }
  await setGamePrimaryLocale(
    c.env.DB,
    c.get("user").id,
    c.req.param("id"),
    body.locale,
  )
  return c.body(null, 204)
})

library.post("/games/:id/trash", async (c) =>
  c.json(await moveGameToTrash(c.env.DB, c.get("user").id, c.req.param("id"))),
)

library.post("/games/:id/restore", async (c) =>
  c.json(
    await restoreGameFromTrash(c.env.DB, c.get("user").id, c.req.param("id")),
  ),
)

library.get("/past-sessions", async (c) =>
  c.json(
    await listPastSessions(c.env.DB, c.get("user").id, page(c.req.url, 25)),
  ),
)

library.get("/me/entitlements", async (c) =>
  c.json(await getEntitlements(c.env.DB, c.get("user").id)),
)

library.post("/media/schedule-deletion", async (c) => {
  const body = (await readJson(c.req.raw)) as { paths?: unknown }
  if (
    !Array.isArray(body.paths) ||
    body.paths.length > 100 ||
    body.paths.some((path) => typeof path !== "string")
  ) {
    throw badRequest("paths must be a list of at most 100 strings")
  }
  const scheduled = await scheduleMediaDeletion(
    c.env.DB,
    c.get("user").id,
    body.paths as string[],
  )
  return c.json({ scheduled })
})
