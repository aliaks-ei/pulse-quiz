import { Hono } from "hono"
import type { ContentfulStatusCode } from "hono/utils/http-status"

import { ApiError, badRequest, readJson } from "../http"
import {
  SESSION_HEADER,
  VIEWER_HEADER,
  type LiveAction,
  type LiveResult,
} from "../liveSession"
import { requireHost, requireUser, type AppEnv } from "../session"
import {
  inviteSummary,
  LiveGameError,
  normalizeJoin,
  type LivePhase,
  type LiveSessionRow,
  type LiveViewer,
} from "../../../../src/lib/liveGame"

// Live games. The Worker checks the sign-in cookie and passes the viewer to
// the session's LiveSession object, which runs every rule. Replaces the
// session RPCs and the three Realtime channels with one WebSocket per viewer.

const INVITE_ATTEMPTS_PER_MINUTE = 12
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const live = new Hono<AppEnv>()

live.get("/time", (c) => c.json({ now: Date.now() }))

live.use("/sessions", requireUser)
live.use("/sessions/*", requireUser)
live.use("/invites/*", requireUser)

function viewerOf(c: { get(key: "user"): LiveViewer }): LiveViewer {
  const { id, isAnonymous } = c.get("user")
  return { id, isAnonymous }
}

function stub(env: Env, sessionId: string) {
  if (!UUID.test(sessionId)) {
    throw new ApiError(404, "session_not_found", "Session not found")
  }
  return env.LIVE_SESSION.get(env.LIVE_SESSION.idFromName(sessionId))
}

function unwrap<T>(result: LiveResult<T>): T {
  if (result.ok) return result.value
  const { status, code, message } = result.error
  throw new ApiError(status as ContentfulStatusCode, code, message)
}

const inviteNotFound = () =>
  new ApiError(404, "invite_not_found", "Invalid invite code")

/** consume_invite_lookup_quota: 12 lookups a minute for each account. */
async function consumeInviteQuota(db: D1Database, userId: string) {
  const now = Date.now()
  const row = await db
    .prepare(
      `INSERT INTO invite_lookup_attempts (user_id, window_started_at, attempts, updated_at)
       VALUES (?1, ?2, 1, ?2)
       ON CONFLICT (user_id) DO UPDATE SET
         window_started_at = CASE WHEN window_started_at <= ?3 THEN ?2 ELSE window_started_at END,
         attempts = CASE WHEN window_started_at <= ?3 THEN 1 ELSE attempts + 1 END,
         updated_at = ?2
       RETURNING attempts`,
    )
    .bind(
      userId,
      new Date(now).toISOString(),
      new Date(now - 60_000).toISOString(),
    )
    .first<{ attempts: number }>()
  if ((row?.attempts ?? 0) > INVITE_ATTEMPTS_PER_MINUTE) {
    throw new ApiError(
      429,
      "too_many_invite_attempts",
      "Too many invite attempts. Please wait a minute.",
    )
  }
}

function findByInvite(db: D1Database, code: unknown) {
  return db
    .prepare(
      `SELECT * FROM live_sessions
       WHERE invite_code = ?1 AND deleted_at IS NULL`,
    )
    .bind(
      String(code ?? "")
        .trim()
        .toUpperCase(),
    )
    .first<LiveSessionRow>()
}

// ---------------------------------------------------------------- routes

live.post("/sessions", requireHost, async (c) => {
  const body = (await readJson(c.req.raw)) as { gameId?: unknown }
  if (typeof body.gameId !== "string" || !UUID.test(body.gameId)) {
    throw badRequest("gameId is required")
  }
  const gameId = body.gameId
  const viewer = viewerOf(c)

  const owned = await c.env.DB.prepare(
    "SELECT 1 FROM games WHERE id = ?1 AND owner_id = ?2 AND deleted_at IS NULL",
  )
    .bind(gameId, viewer.id)
    .first()
  if (!owned) {
    throw new ApiError(
      404,
      "game_not_found",
      "Game not found or not owned by current user",
    )
  }

  // A second try covers a race with another tab and an open row in D1 for a
  // game that is already over.
  for (let attempt = 0; ; attempt += 1) {
    const existing = await c.env.DB.prepare(
      `SELECT id FROM live_sessions
       WHERE game_id = ?1 AND phase <> 'finished'
       ORDER BY updated_at DESC, created_at DESC LIMIT 1`,
    )
      .bind(gameId)
      .first<{ id: string }>()
    const sessionId = existing?.id ?? crypto.randomUUID()
    const result = await stub(c.env, sessionId).open({
      sessionId,
      gameId,
      viewer,
      create: !existing,
    })
    const retry =
      !result.ok &&
      attempt === 0 &&
      ["session_exists", "session_finished"].includes(result.error.code)
    if (!retry) return c.json(unwrap(result))
  }
})

live.get("/invites/:code", async (c) => {
  await consumeInviteQuota(c.env.DB, c.get("user").id)
  const session = await findByInvite(c.env.DB, c.req.param("code"))
  if (!session) throw inviteNotFound()
  return c.json(inviteSummary(session))
})

live.post("/sessions/join", async (c) => {
  const body = (await readJson(c.req.raw)) as {
    inviteCode?: unknown
    displayName?: unknown
    avatarKey?: unknown
    avatarAssetId?: unknown
    resumePlayerId?: unknown
  }
  const viewer = viewerOf(c)
  const text = (value: unknown) => (typeof value === "string" ? value : null)

  const join = {
    displayName: text(body.displayName) ?? "",
    avatarKey: text(body.avatarKey),
    avatarAssetId: text(body.avatarAssetId),
    avatarAssetPath: null as string | null,
    resumePlayerId: text(body.resumePlayerId),
  }
  unwrapJoin(join)

  if (join.avatarAssetId) {
    const asset = await c.env.DB.prepare(
      `SELECT object_path FROM media_assets
       WHERE id = ?1 AND owner_id = ?2
         AND bucket_id = 'player-avatars' AND status = 'ready'`,
    )
      .bind(join.avatarAssetId, viewer.id)
      .first<{ object_path: string }>()
    if (!asset) {
      throw new ApiError(
        400,
        "avatar_unavailable",
        "Avatar upload is unavailable",
      )
    }
    join.avatarAssetPath = asset.object_path
  }

  const session = await findByInvite(c.env.DB, body.inviteCode)
  if (!session) {
    await consumeInviteQuota(c.env.DB, viewer.id)
    throw inviteNotFound()
  }
  const result = await stub(c.env, session.id).join({
    sessionId: session.id,
    viewer,
    join,
  })
  return c.json(unwrap(result))
})

function unwrapJoin(join: { displayName: string; avatarKey: string | null }) {
  try {
    normalizeJoin(join)
  } catch (error) {
    if (error instanceof LiveGameError) {
      throw new ApiError(error.status, error.code, error.message)
    }
    throw error
  }
}

live.get("/sessions/:id", async (c) => {
  const sessionId = c.req.param("id")
  const result = await stub(c.env, sessionId).snapshot({
    sessionId,
    viewer: viewerOf(c),
  })
  return c.json(unwrap(result))
})

live.get("/sessions/:id/socket", async (c) => {
  if (c.req.header("Upgrade") !== "websocket") {
    throw new ApiError(426, "websocket_required", "Expected a WebSocket")
  }
  const sessionId = c.req.param("id")
  const request = new Request(c.req.raw)
  request.headers.set(VIEWER_HEADER, JSON.stringify(viewerOf(c)))
  request.headers.set(SESSION_HEADER, sessionId)
  return stub(c.env, sessionId).fetch(request)
})

const ACTIONS: Record<string, LiveAction> = {
  start: "start",
  advance: "advance",
  pause: "pause",
  resume: "resume",
}

live.post("/sessions/:id/cancel", requireHost, async (c) => {
  const sessionId = c.req.param("id")
  const result = await stub(c.env, sessionId).act({
    sessionId,
    viewer: viewerOf(c),
    action: "cancel",
  })
  unwrap(result)
  return c.json({ cancelled: true })
})

live.post("/sessions/:id/answer", async (c) => {
  const body = (await readJson(c.req.raw)) as {
    questionId?: unknown
    optionId?: unknown
  }
  if (
    typeof body.questionId !== "string" ||
    typeof body.optionId !== "string"
  ) {
    throw badRequest("questionId and optionId are required")
  }
  const sessionId = c.req.param("id")
  const result = await stub(c.env, sessionId).answer({
    sessionId,
    viewer: viewerOf(c),
    answer: { questionId: body.questionId, optionId: body.optionId },
  })
  unwrap(result)
  return c.body(null, 204)
})

live.post("/sessions/:id/:action", async (c) => {
  const action = ACTIONS[c.req.param("action")]
  if (!action) throw new ApiError(404, "not_found", "Not found")
  // Only advance reads a body: the phase the host saw when they tapped.
  const body = (
    action === "advance" ? await readJson(c.req.raw).catch(() => null) : null
  ) as { expectedPhase?: unknown } | null
  const sessionId = c.req.param("id")
  const result = await stub(c.env, sessionId).act({
    sessionId,
    viewer: viewerOf(c),
    action,
    expectedPhase:
      typeof body?.expectedPhase === "string"
        ? (body.expectedPhase as LivePhase)
        : null,
  })
  unwrap(result)
  return c.body(null, 204)
})
