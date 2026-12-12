import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest"

const signMedia = vi.hoisted(() => vi.fn())
vi.mock("@/lib/mediaUrl", () => ({ resolveMediaUrls: signMedia }))

const clock = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }))
const rt = vi.hoisted(() => ({
  subscribeToSession: vi.fn(),
  unsubscribe: vi.fn(() => Promise.resolve()),
}))

vi.mock("@/services/gameService", () => ({
  gameService: {
    getSessionSnapshot: vi.fn(),
    updateSessionPresence: vi.fn(() => Promise.resolve(null)),
  },
}))

vi.mock("@/services/realtime", () => ({
  subscribeToSession: rt.subscribeToSession,
}))

vi.mock("@/stores/serverClock", () => ({
  useServerClockStore: () => ({
    start: clock.start,
    stop: clock.stop,
    now: () => 0,
  }),
  serverNow: () => 0,
}))

import { translate } from "@/i18n"
import { gameService } from "@/services/gameService"
import { primeSessionSnapshot, useSessionStore } from "@/stores/session"
import {
  makeLiveQuestion,
  makeLeaderboardEntry,
  makePlayer,
  makeSession,
  makeSnapshot,
} from "@/test/factories"
import { withTestPinia } from "@/test/pinia"

const getSessionSnapshot = gameService.getSessionSnapshot as Mock
const updateSessionPresence = gameService.updateSessionPresence as Mock

function lastSubscribeArgs() {
  return rt.subscribeToSession.mock.calls.at(-1) as [
    string,
    string | null,
    {
      onQuestion: (p: unknown) => void
      onQuestionChannelStatus: (connected: boolean) => void
      onSessionChange: (p: unknown) => void
      onPlayerChange: (p: unknown) => void
      onAnswerChange: (p: unknown) => void
    },
    (status: "connecting" | "connected" | "disconnected") => void,
  ]
}

describe("session store", () => {
  beforeEach(() => {
    withTestPinia()
    vi.clearAllMocks()
    rt.subscribeToSession.mockReturnValue(rt.unsubscribe)
    updateSessionPresence.mockResolvedValue(null)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe("computeds with no snapshot", () => {
    it("default to null/empty", () => {
      const store = useSessionStore()
      expect(store.session).toBeNull()
      expect(store.game).toBeNull()
      expect(store.players).toEqual([])
      expect(store.leaderboard).toEqual([])
      expect(store.currentQuestion).toBeNull()
      expect(store.currentPlayer).toBeNull()
    })
  })

  describe("loadSession", () => {
    it("loads a snapshot, populates state, subscribes, and starts the clock", async () => {
      const snap = makeSnapshot({ currentPlayerId: "player-1" })
      getSessionSnapshot.mockResolvedValue(snap)

      const store = useSessionStore()
      await store.loadSession("session-1")

      expect(getSessionSnapshot).toHaveBeenCalledWith("session-1")
      expect(store.session?.id).toBe("session-1")
      expect(store.isLoading).toBe(false)
      expect(clock.start).toHaveBeenCalled()
      expect(rt.subscribeToSession).toHaveBeenCalledTimes(1)
      expect(lastSubscribeArgs()[1]).toBe("player-1")

      store.teardown()
    })

    it("consumes a primed prefetch without hitting the network", async () => {
      const snap = makeSnapshot({ currentPlayerId: "player-1" })
      primeSessionSnapshot("session-1", snap)

      const store = useSessionStore()
      await store.loadSession("session-1")

      expect(getSessionSnapshot).not.toHaveBeenCalled()
      expect(store.session?.id).toBe("session-1")
      store.teardown()
    })

    it("falls back to the network once the prefetch TTL expires", async () => {
      vi.useFakeTimers()
      vi.setSystemTime(1_000_000)
      primeSessionSnapshot("session-1", makeSnapshot())
      vi.setSystemTime(1_000_000 + 6000) // past the 5s TTL

      getSessionSnapshot.mockResolvedValue(makeSnapshot())
      const store = useSessionStore()
      await store.loadSession("session-1")

      expect(getSessionSnapshot).toHaveBeenCalledTimes(1)
      store.teardown()
    })

    it("records and rethrows a load error", async () => {
      getSessionSnapshot.mockRejectedValue(new Error("load failed"))
      const store = useSessionStore()

      await expect(store.loadSession("session-1")).rejects.toThrow(
        "load failed",
      )
      expect(store.error).toBe(translate("storeErrors.sessionLoad"))
      expect(store.isLoading).toBe(false)
    })
  })

  describe("refreshSession", () => {
    it("re-fetches and updates the snapshot", async () => {
      getSessionSnapshot.mockResolvedValue(
        makeSnapshot({ currentPlayerId: "player-1" }),
      )
      const store = useSessionStore()
      await store.loadSession("session-1")

      getSessionSnapshot.mockResolvedValue(
        makeSnapshot({
          currentPlayerId: "player-1",
          session: makeSession({ phase: "question_active" }),
        }),
      )
      await store.refreshSession()

      expect(store.session?.phase).toBe("question_active")
      expect(store.isSyncing).toBe(false)
      store.teardown()
    })

    it("does nothing without a current session id", async () => {
      const store = useSessionStore()
      await store.refreshSession()
      expect(getSessionSnapshot).not.toHaveBeenCalled()
    })
  })

  describe("realtime handlers", () => {
    it("merges an in-place player score update and re-ranks the leaderboard", async () => {
      const snap = makeSnapshot({
        currentPlayerId: "player-1",
        players: [
          makePlayer({ id: "player-1", score: 0 }),
          makePlayer({ id: "player-2", score: 10 }),
        ],
        leaderboard: [
          makeLeaderboardEntry({ playerId: "player-2", score: 10, rank: 1 }),
          makeLeaderboardEntry({ playerId: "player-1", score: 0, rank: 2 }),
        ],
      })
      getSessionSnapshot.mockResolvedValue(snap)

      const store = useSessionStore()
      await store.loadSession("session-1")

      const [, , handlers] = lastSubscribeArgs()
      handlers.onPlayerChange({
        eventType: "UPDATE",
        new: { id: "player-1", score: 50 },
      })

      const player = store.players.find((p) => p.id === "player-1")
      expect(player?.score).toBe(50)
      expect(store.leaderboard[0].playerId).toBe("player-1")
      expect(store.leaderboard[0].rank).toBe(1)
      store.teardown()
    })

    it("merges a same-phase session row update", async () => {
      const snap = makeSnapshot({
        currentPlayerId: "player-1",
        session: makeSession({
          phase: "question_active",
          updatedAt: "2026-04-29T12:00:00.000Z",
        }),
      })
      getSessionSnapshot.mockResolvedValue(snap)

      const store = useSessionStore()
      await store.loadSession("session-1")

      const [, , handlers] = lastSubscribeArgs()
      handlers.onSessionChange({
        eventType: "UPDATE",
        new: {
          id: "session-1",
          phase: "question_active",
          updated_at: "2026-04-29T12:05:00.000Z",
        },
      })

      expect(store.session?.updatedAt).toBe("2026-04-29T12:05:00.000Z")
      store.teardown()
    })

    it("updates realtime status from the status callback", async () => {
      getSessionSnapshot.mockResolvedValue(makeSnapshot())
      const store = useSessionStore()
      await store.loadSession("session-1")

      const [, , , onStatus] = lastSubscribeArgs()
      onStatus("connected")
      expect(store.realtimeStatus).toBe("connected")

      onStatus("disconnected")
      expect(store.realtimeStatus).toBe("disconnected")
      store.teardown()
    })
  })

  describe("synchronized questions", () => {
    const event = {
      sessionId: "session-1",
      revision: 3,
      startedAt: new Date(500).toISOString(),
      endsAt: new Date(20500).toISOString(),
      updatedAt: new Date(0).toISOString(),
      partIndex: 1,
      partCount: 2,
      partStart: 1,
      partEnd: 1,
      sectionTitle: "Second",
      question: makeLiveQuestion({
        id: "next",
        position: 1,
        sectionId: "second",
      }),
    }
    const row = {
      eventType: "UPDATE",
      new: {
        id: event.sessionId,
        phase: "question_active",
        phase_revision: 3,
        current_question_index: 1,
        question_started_at: event.startedAt,
      },
    }
    async function setup() {
      vi.useFakeTimers()
      getSessionSnapshot.mockResolvedValue(
        makeSnapshot({
          session: makeSession({ phase: "answer_reveal", phaseRevision: 2 }),
          submittedOptionId: "previous",
          submittedPoints: 2,
          submittedIsCorrect: true,
        }),
      )
      const store = useSessionStore()
      await store.loadSession(event.sessionId)
      return { store, handlers: lastSubscribeArgs()[2] }
    }

    it.each(["broadcast", "row"])(
      "switches atomically with %s first and no extra RPC",
      async (first) => {
        const { store, handlers } = await setup()
        handlers.onQuestionChannelStatus(true)
        if (first === "row") handlers.onSessionChange(row)
        handlers.onQuestion(event)
        if (first === "broadcast") handlers.onSessionChange(row)
        await vi.advanceTimersByTimeAsync(500)
        expect(getSessionSnapshot).toHaveBeenCalledTimes(1)
        expect(store.snapshot).toMatchObject({
          session: {
            phaseRevision: 3,
            currentQuestionIndex: 1,
            currentSectionId: "second",
            questionStartedAt: event.startedAt,
          },
          currentQuestion: {
            id: "next",
            correctOptionId: null,
            revealText: null,
          },
          submittedOptionId: null,
          submittedPoints: null,
          submittedIsCorrect: null,
        })
        store.teardown()
      },
    )

    it("refreshes immediately without Broadcast and ignores old HTTP results", async () => {
      const { store, handlers } = await setup()
      handlers.onSessionChange(row)
      expect(getSessionSnapshot).toHaveBeenCalledTimes(2)
      handlers.onQuestion(event)
      await vi.advanceTimersByTimeAsync(500)
      handlers.onQuestion({
        ...event,
        revision: 2,
        question: makeLiveQuestion({ position: 1 }),
      })
      expect(store.currentQuestion?.id).toBe("next")
      store.teardown()
      handlers.onQuestion(event)
      expect(store.session).toBeNull()
    })

    it("publishes text before media signing and discards late URLs", async () => {
      const { store, handlers } = await setup()
      let finish!: (urls: Map<string, string>) => void
      signMedia.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        }),
      )
      handlers.onQuestion({
        ...event,
        question: {
          ...event.question,
          media: { kind: "image", path: "picture" },
        },
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(signMedia).toHaveBeenCalledWith(["picture"], {
        sessionId: event.sessionId,
      })
      expect(store.currentQuestion?.id).toBe("next")
      expect(store.currentQuestion?.media?.publicUrl).toBeUndefined()
      handlers.onQuestion({
        ...event,
        revision: 4,
        question: { ...event.question, id: "newer", media: null },
      })
      finish(new Map([["picture", "https://example.test/old"]]))
      await vi.advanceTimersByTimeAsync(0)
      expect(store.currentQuestion?.id).toBe("newer")
      expect(store.currentQuestion?.media).toBeNull()
      store.teardown()
    })

    it("recovers a missed broadcast even if an answer event is queued", async () => {
      const { store, handlers } = await setup()
      handlers.onQuestionChannelStatus(true)
      getSessionSnapshot.mockResolvedValue(
        makeSnapshot({
          session: makeSession({
            phase: "question_active",
            phaseRevision: 3,
            currentQuestionIndex: 1,
          }),
          currentQuestion: event.question,
        }),
      )
      handlers.onSessionChange(row)
      handlers.onAnswerChange({})
      await vi.advanceTimersByTimeAsync(61)
      expect(store.currentQuestion?.id).toBe("next")
      store.teardown()
    })
  })

  describe("teardown", () => {
    it("clears state, reports disconnection, and stops the clock", async () => {
      getSessionSnapshot.mockResolvedValue(
        makeSnapshot({ currentPlayerId: "player-1" }),
      )
      const store = useSessionStore()
      await store.loadSession("session-1")

      updateSessionPresence.mockClear()
      store.teardown()

      expect(store.snapshot).toBeNull()
      expect(store.error).toBeNull()
      expect(clock.stop).toHaveBeenCalled()
      expect(rt.unsubscribe).toHaveBeenCalled()
      // Presence is reported as disconnected on teardown.
      expect(updateSessionPresence).toHaveBeenCalledWith(
        "session-1",
        "player-1",
        false,
      )
    })
  })

  describe("sendPresence", () => {
    it("is a no-op without an active session", async () => {
      const store = useSessionStore()
      await store.sendPresence(true)
      expect(updateSessionPresence).not.toHaveBeenCalled()
    })
  })
})
