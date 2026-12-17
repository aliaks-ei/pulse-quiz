import { DurableObject } from "cloudflare:workers"

import { isGameReady } from "./library/read"
import {
  insertAnswer,
  loadLiveGame,
  loadLiveState,
  upsertPlayer,
  upsertResults,
  upsertSession,
} from "./live/store"
import {
  buildSnapshot,
  canReadSession,
  cancelSession,
  ensureHost,
  generateInviteCode,
  hostAdvance,
  joinPlayer,
  LiveGameError,
  newSession,
  pauseFlow,
  phaseDeadline,
  resumeFlow,
  revealedThrough,
  startGameplay,
  submitAnswer,
  syncPhase,
  viewerPlayer,
  type AnswerInput,
  type JoinInput,
  type LiveAnswer,
  type LiveClock,
  type LiveGame,
  type LivePhase,
  type LivePlayer,
  type LiveSessionRow,
  type LiveState,
  type LiveViewer,
} from "../../../src/lib/liveGame"

// One object per live game. It owns the game while it runs: the rules run in
// memory (src/lib/liveGame.ts), every change is stored in the object, pushed
// to each open socket as that viewer's snapshot, and written back to D1 for
// the library, the history and media access. An alarm ends each timed phase.

export type LiveFailure = { status: number; code: string; message: string }
export type LiveResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: LiveFailure }

export type LiveAction = "start" | "advance" | "pause" | "resume" | "cancel"

/** Set by the Worker on the socket request; never read from the client. */
export const VIEWER_HEADER = "x-pulse-viewer"
export const SESSION_HEADER = "x-pulse-session"

interface SocketTag {
  userId: string
  connectedAt: number
}

// Clients ping every 20 seconds and the runtime answers without waking the
// object. A socket that stops pinging no longer counts as connected.
const STALE_SOCKET_MS = 60_000
const PING = new WebSocketRequestResponsePair("ping", "pong")

const answersKey = (questionId: string) => `answers:${questionId}`
const uuid = () => crypto.randomUUID()
const clock = (): LiveClock => ({ now: Date.now() })

interface Before {
  session: string
  phase: LivePhase
  players: Map<string, string>
  answerCount: number
}

const ok = <T>(value: T): LiveResult<T> => ({ ok: true, value })

function failure(error: unknown): LiveResult<never> {
  if (error instanceof LiveGameError) {
    return {
      ok: false,
      error: { status: error.status, code: error.code, message: error.message },
    }
  }
  throw error
}

const notFound = (message = "Session not found") =>
  new LiveGameError(404, "session_not_found", message)

export class LiveSession extends DurableObject<Env> {
  private state: LiveState | null = null
  /** The last question position whose answers are in D1. */
  private flushedThrough = -1
  private d1Writes: Promise<void> = Promise.resolve()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(PING)
  }

  // ------------------------------------------------------------- RPCs

  /** create_live_session: a new game, or the host back in their open one. */
  async open(input: {
    sessionId: string
    gameId: string
    viewer: LiveViewer
    create: boolean
  }): Promise<
    LiveResult<{
      sessionId: string
      inviteCode: string
      reusedExisting: boolean
    }>
  > {
    try {
      const existing = await this.stored()
      if (input.create && !existing) return await this.create(input)

      const state = existing ?? (await this.load(input.sessionId))
      if (!state || state.session.game_id !== input.gameId) throw notFound()
      if (state.session.phase === "finished" || state.session.deleted_at) {
        // D1 still lists it as open: put the finished row back.
        await this.env.DB.batch([upsertSession(this.env.DB, state.session)])
        throw new LiveGameError(409, "session_finished", "This game is over")
      }
      await this.run(state, () => {
        const now = clock()
        syncPhase(state, now)
        ensureHost(state, input.viewer.id, now, uuid)
      })
      return ok({
        sessionId: state.session.id,
        inviteCode: state.session.invite_code,
        reusedExisting: true,
      })
    } catch (error) {
      return failure(error)
    }
  }

  async join(input: {
    sessionId: string
    viewer: LiveViewer
    join: JoinInput
  }) {
    try {
      const state = await this.readable(input.sessionId, input.viewer, false)
      await this.run(state, () =>
        joinPlayer(state, input.viewer, input.join, clock(), uuid),
      )
      return ok(this.snapshotFor(state, input.viewer.id))
    } catch (error) {
      return failure(error)
    }
  }

  async snapshot(input: { sessionId: string; viewer: LiveViewer }) {
    try {
      const state = await this.readable(input.sessionId, input.viewer, true)
      await this.run(state, () => syncPhase(state, clock()))
      return ok(this.snapshotFor(state, input.viewer.id))
    } catch (error) {
      return failure(error)
    }
  }

  async act(input: {
    sessionId: string
    viewer: LiveViewer
    action: LiveAction
    expectedPhase?: LivePhase | null
  }): Promise<LiveResult<null>> {
    try {
      const state = await this.load(input.sessionId)
      if (!state) throw notFound()
      const { viewer } = input
      await this.run(state, () => {
        const now = clock()
        if (input.action === "start") startGameplay(state, viewer, now)
        if (input.action === "pause") pauseFlow(state, viewer, now)
        if (input.action === "resume") resumeFlow(state, viewer, now)
        if (input.action === "cancel") cancelSession(state, viewer, now)
        if (input.action === "advance") {
          hostAdvance(state, viewer, input.expectedPhase ?? null, now)
        }
      })
      return ok(null)
    } catch (error) {
      return failure(error)
    }
  }

  async answer(input: {
    sessionId: string
    viewer: LiveViewer
    answer: AnswerInput
  }): Promise<LiveResult<null>> {
    try {
      const state = await this.load(input.sessionId)
      if (!state) throw notFound()
      await this.run(state, () => {
        submitAnswer(state, input.viewer, input.answer, clock(), uuid)
      })
      return ok(null)
    } catch (error) {
      return failure(error)
    }
  }

  // ------------------------------------------------------- WebSockets

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected a WebSocket", { status: 426 })
    }
    const viewer = JSON.parse(
      request.headers.get(VIEWER_HEADER) ?? "null",
    ) as LiveViewer | null
    const sessionId = request.headers.get(SESSION_HEADER) ?? ""
    const state = await this.load(sessionId)
    if (!viewer || !state || !canReadSession(state, viewer.id)) {
      return new Response("Session not found", { status: 404 })
    }

    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    server.serializeAttachment({
      userId: viewer.id,
      connectedAt: Date.now(),
    } satisfies SocketTag)

    const changed = await this.run(state, () => {
      const now = clock()
      syncPhase(state, now)
      markPresence(viewerPlayer(state, viewer.id), true, now)
    })
    // A change already reached every socket, this one included.
    if (!changed) server.send(this.message(state, viewer.id))
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    if (message !== "snapshot") return
    const state = await this.stored()
    const { userId } = ws.deserializeAttachment() as SocketTag
    if (state) ws.send(this.message(state, userId))
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 ? 1000 : code)
    } catch {
      // Already closed.
    }
    await this.socketGone(ws)
  }

  async webSocketError(ws: WebSocket) {
    await this.socketGone(ws)
  }

  async alarm() {
    const state = await this.stored()
    if (state) await this.run(state, () => syncPhase(state, clock()))
  }

  // ------------------------------------------------------------ state

  private async stored(): Promise<LiveState | null> {
    if (this.state) return this.state
    const saved = await this.ctx.storage.get<unknown>([
      "session",
      "game",
      "players",
      "flushedThrough",
    ])
    const session = saved.get("session") as LiveSessionRow | undefined
    if (!session) return null
    const answers = await this.ctx.storage.list<LiveAnswer[]>({
      prefix: "answers:",
    })
    // Another call may have loaded the state while this one waited.
    if (this.state) return this.state
    this.flushedThrough = (saved.get("flushedThrough") as number) ?? -1
    this.state = {
      session,
      game: saved.get("game") as LiveGame,
      players: (saved.get("players") as LivePlayer[]) ?? [],
      answers: [...answers.values()].flat(),
    }
    return this.state
  }

  /** The object's state, or the session's rows in D1 the first time. */
  private async load(sessionId: string): Promise<LiveState | null> {
    const state = await this.stored()
    if (state) return state.session.id === sessionId ? state : null
    const loaded = await loadLiveState(this.env.DB, sessionId)
    if (!loaded) return null
    if (this.state) return this.state
    this.state = loaded
    this.flushedThrough = revealedThrough(
      loaded.session,
      loaded.game.questions.length,
    )
    await this.storeAll(loaded)
    return loaded
  }

  private async readable(
    sessionId: string,
    viewer: LiveViewer,
    checkAccess: boolean,
  ) {
    const state = await this.load(sessionId)
    if (!state || state.session.deleted_at) throw notFound()
    if (checkAccess && !canReadSession(state, viewer.id)) {
      throw notFound("Session not found or access denied")
    }
    return state
  }

  private async create(input: {
    sessionId: string
    gameId: string
    viewer: LiveViewer
  }) {
    const db = this.env.DB
    const game = await loadLiveGame(db, input.gameId)
    if (!game || game.owner_id !== input.viewer.id) {
      throw new LiveGameError(
        404,
        "game_not_found",
        "Game not found or not owned by current user",
      )
    }
    if (!(await isGameReady(db, input.gameId))) {
      throw new LiveGameError(
        409,
        "quiz_not_ready",
        "This quiz is not finished. Fill in every question before you start a game.",
      )
    }

    const now = clock()
    const state: LiveState = {
      session: newSession({
        id: input.sessionId,
        game,
        inviteCode: await this.unusedInviteCode(),
        createdBy: input.viewer.id,
        now: now.now,
      }),
      game,
      players: [],
      answers: [],
    }
    const { player } = ensureHost(state, input.viewer.id, now, uuid)

    try {
      await db.batch([
        upsertSession(db, state.session),
        upsertPlayer(db, player),
      ])
    } catch (error) {
      // live_sessions_one_active_per_game_idx: another tab opened a game of
      // this quiz first. The Worker looks it up again.
      if (String(error).includes("UNIQUE")) {
        throw new LiveGameError(
          409,
          "session_exists",
          "This quiz already has an open game",
        )
      }
      throw error
    }

    this.state = state
    await this.storeAll(state)
    return ok({
      sessionId: state.session.id,
      inviteCode: state.session.invite_code,
      reusedExisting: false,
    })
  }

  private async unusedInviteCode() {
    for (;;) {
      const code = generateInviteCode()
      const taken = await this.env.DB.prepare(
        "SELECT 1 FROM live_sessions WHERE invite_code = ?1",
      )
        .bind(code)
        .first()
      if (!taken) return code
    }
  }

  private async storeAll(state: LiveState) {
    const entries: Array<[string, unknown]> = [
      ["session", state.session],
      ["game", state.game],
      ["players", state.players],
      ["flushedThrough", this.flushedThrough],
      ...[...new Set(state.answers.map((a) => a.question_id))].map(
        (id): [string, unknown] => [
          answersKey(id),
          state.answers.filter((answer) => answer.question_id === id),
        ],
      ),
    ]
    // put() takes at most 128 keys at a time.
    for (let i = 0; i < entries.length; i += 100) {
      await this.ctx.storage.put(Object.fromEntries(entries.slice(i, i + 100)))
    }
    await this.scheduleAlarm(state)
  }

  /**
   * Runs one change, then stores, broadcasts and writes back what it
   * changed. A rule that refuses the action may still have moved an overdue
   * phase on first, so that is saved before the error goes back.
   */
  private async run(
    state: LiveState,
    change: () => void,
    closing?: WebSocket,
  ): Promise<boolean> {
    const before: Before = {
      session: JSON.stringify(state.session),
      phase: state.session.phase,
      players: new Map(state.players.map((p) => [p.id, JSON.stringify(p)])),
      answerCount: state.answers.length,
    }
    let refused: unknown = null
    try {
      change()
    } catch (error) {
      refused = error
    }
    const changed = await this.save(state, before, closing)
    if (refused) throw refused
    return changed
  }

  private async save(state: LiveState, before: Before, closing?: WebSocket) {
    const sessionChanged = JSON.stringify(state.session) !== before.session
    const players = state.players.filter(
      (player) => before.players.get(player.id) !== JSON.stringify(player),
    )
    const newAnswers = state.answers.slice(before.answerCount)
    const through = revealedThrough(state.session, state.game.questions.length)
    const flush = through > this.flushedThrough

    if (!sessionChanged && !players.length && !newAnswers.length && !flush) {
      await this.scheduleAlarm(state)
      return false
    }

    const puts: Record<string, unknown> = {}
    if (sessionChanged) puts.session = state.session
    if (players.length) puts.players = state.players
    for (const id of new Set(newAnswers.map((answer) => answer.question_id))) {
      puts[answersKey(id)] = state.answers.filter((a) => a.question_id === id)
    }

    const db = this.env.DB
    const statements: D1PreparedStatement[] = []
    if (sessionChanged) statements.push(upsertSession(db, state.session))
    for (const player of players) statements.push(upsertPlayer(db, player))
    if (flush) {
      const positions = new Map(
        state.game.questions.map((question) => [
          question.id,
          question.position,
        ]),
      )
      for (const answer of state.answers) {
        const position = positions.get(answer.question_id) ?? -1
        if (position > this.flushedThrough && position <= through) {
          statements.push(insertAnswer(db, answer))
        }
      }
      this.flushedThrough = through
      puts.flushedThrough = through
    }
    if (state.session.phase === "finished" && before.phase !== "finished") {
      statements.push(upsertResults(db, state))
    }

    await this.ctx.storage.put(puts)
    await this.scheduleAlarm(state)
    this.broadcast(state, closing)
    if (statements.length) await this.writeBack(statements)
    return true
  }

  /** D1 writes go out one batch at a time, in the order of the changes. */
  private writeBack(statements: D1PreparedStatement[]) {
    this.d1Writes = this.d1Writes
      .then(() => this.env.DB.batch(statements))
      .then(
        () => undefined,
        (error) => {
          // D1 is the history: the game goes on, and the next change writes
          // the session row again.
          console.error(
            JSON.stringify({
              event: "live_session_write_failed",
              sessionId: this.state?.session.id,
              error: String(error),
            }),
          )
        },
      )
    return this.d1Writes
  }

  private async scheduleAlarm(state: LiveState) {
    const deadline = phaseDeadline(state.session)
    const current = await this.ctx.storage.getAlarm()
    if (deadline === null) {
      if (current !== null) await this.ctx.storage.deleteAlarm()
    } else if (current !== deadline) {
      await this.ctx.storage.setAlarm(deadline)
    }
  }

  // ---------------------------------------------------------- sockets

  private openSockets(closing?: WebSocket) {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws !== closing && ws.readyState === WebSocket.OPEN)
  }

  private connectedUsers(closing?: WebSocket) {
    const now = Date.now()
    const users = new Set<string>()
    for (const ws of this.openSockets(closing)) {
      const tag = ws.deserializeAttachment() as SocketTag
      const lastPing =
        this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0
      if (now - Math.max(lastPing, tag.connectedAt) < STALE_SOCKET_MS) {
        users.add(tag.userId)
      }
    }
    return users
  }

  private snapshotFor(state: LiveState, userId: string, closing?: WebSocket) {
    const users = this.connectedUsers(closing)
    return buildSnapshot(state, userId, (player) =>
      player.auth_user_id ? users.has(player.auth_user_id) : false,
    )
  }

  private message(state: LiveState, userId: string, closing?: WebSocket) {
    if (state.session.deleted_at || !canReadSession(state, userId)) {
      return JSON.stringify({ type: "ended" })
    }
    return JSON.stringify({
      type: "snapshot",
      serverTime: Date.now(),
      snapshot: this.snapshotFor(state, userId, closing),
    })
  }

  private broadcast(state: LiveState, closing?: WebSocket) {
    const messages = new Map<string, string>()
    for (const ws of this.openSockets(closing)) {
      const { userId } = ws.deserializeAttachment() as SocketTag
      let message = messages.get(userId)
      if (!message) {
        message = this.message(state, userId, closing)
        messages.set(userId, message)
      }
      try {
        ws.send(message)
        if (state.session.deleted_at) ws.close(4004, "Session ended")
      } catch {
        // The close event cleans up after it.
      }
    }
  }

  private async socketGone(ws: WebSocket) {
    const state = await this.stored()
    if (!state) return
    const { userId } = ws.deserializeAttachment() as SocketTag
    const stillOpen = this.openSockets(ws).some(
      (other) => (other.deserializeAttachment() as SocketTag).userId === userId,
    )
    if (stillOpen) return
    await this.run(
      state,
      () => markPresence(viewerPlayer(state, userId), false, clock()),
      ws,
    )
  }
}

function markPresence(
  player: LivePlayer | null,
  connected: boolean,
  now: LiveClock,
) {
  if (!player) return
  player.is_connected = connected
  player.last_seen_at = new Date(now.now).toISOString()
}
