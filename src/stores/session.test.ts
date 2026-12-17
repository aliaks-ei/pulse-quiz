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
  connectSessionSocket: vi.fn(),
  requestSnapshot: vi.fn(() => true),
  close: vi.fn(),
}))

vi.mock("@/services/gameService", () => ({
  gameService: { getSessionSnapshot: vi.fn() },
  normalizeSnapshot: (snapshot: unknown) => snapshot,
}))

vi.mock("@/services/realtime", () => ({
  connectSessionSocket: rt.connectSessionSocket,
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
import type { SessionSnapshot } from "@/types/domain"

const getSessionSnapshot = gameService.getSessionSnapshot as Mock

function socketHandlers() {
  return rt.connectSessionSocket.mock.calls.at(-1)?.[1] as {
    onSnapshot: (snapshot: SessionSnapshot, serverTime: number) => void
    onEnded: () => void
    onStatusChange: (
      status: "connecting" | "connected" | "disconnected",
    ) => void
  }
}

describe("session store", () => {
  beforeEach(() => {
    withTestPinia()
    vi.clearAllMocks()
    rt.requestSnapshot.mockReturnValue(true)
    rt.connectSessionSocket.mockReturnValue({
      requestSnapshot: rt.requestSnapshot,
      close: rt.close,
    })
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
    it("loads a snapshot, opens the socket, and starts the clock", async () => {
      const snap = makeSnapshot({ currentPlayerId: "player-1" })
      getSessionSnapshot.mockResolvedValue(snap)

      const store = useSessionStore()
      await store.loadSession("session-1")

      expect(getSessionSnapshot).toHaveBeenCalledWith("session-1")
      expect(store.session?.id).toBe("session-1")
      expect(store.isLoading).toBe(false)
      expect(clock.start).toHaveBeenCalled()
      expect(rt.connectSessionSocket).toHaveBeenCalledTimes(1)
      expect(rt.connectSessionSocket.mock.calls[0][0]).toBe("session-1")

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

  describe("game socket", () => {
    async function setup() {
      vi.useFakeTimers()
      getSessionSnapshot.mockResolvedValue(
        makeSnapshot({ session: makeSession({ phaseRevision: 2 }) }),
      )
      const store = useSessionStore()
      await store.loadSession("session-1")
      return { store, handlers: socketHandlers() }
    }

    function pushed(revision: number, overrides = {}) {
      return makeSnapshot({
        session: makeSession({
          phase: "question_active",
          phaseRevision: revision,
          currentQuestionIndex: 1,
        }),
        currentQuestion: makeLiveQuestion({ id: `q-${revision}` }),
        ...overrides,
      })
    }

    it("applies each pushed snapshot", async () => {
      const { store, handlers } = await setup()

      handlers.onSnapshot(
        pushed(3, {
          players: [makePlayer({ id: "player-1", score: 4 })],
          leaderboard: [makeLeaderboardEntry({ playerId: "player-1" })],
        }),
        0,
      )

      expect(store.session?.phase).toBe("question_active")
      expect(store.currentQuestion?.id).toBe("q-3")
      expect(store.players[0].score).toBe(4)
      store.teardown()
    })

    it("drops a snapshot older than the one it holds", async () => {
      const { store, handlers } = await setup()

      handlers.onSnapshot(pushed(4), 0)
      handlers.onSnapshot(pushed(3), 0)

      expect(store.currentQuestion?.id).toBe("q-4")
      store.teardown()
    })

    it("ignores an HTTP reply that lost the race to a push", async () => {
      const { store, handlers } = await setup()
      let reply!: (snapshot: SessionSnapshot) => void
      getSessionSnapshot.mockReturnValueOnce(
        new Promise((resolve) => {
          reply = resolve
        }),
      )

      const refresh = store.refreshSession()
      handlers.onSnapshot(pushed(5), 0)
      reply(pushed(4))
      await refresh

      expect(store.currentQuestion?.id).toBe("q-5")
      store.teardown()
    })

    it("tracks the socket status", async () => {
      const { store, handlers } = await setup()

      handlers.onStatusChange("connected")
      expect(store.realtimeStatus).toBe("connected")
      handlers.onStatusChange("disconnected")
      expect(store.realtimeStatus).toBe("disconnected")
      store.teardown()
    })

    it("fetches once more when the host ends the game", async () => {
      const { store, handlers } = await setup()
      getSessionSnapshot.mockClear()

      handlers.onEnded()

      expect(getSessionSnapshot).toHaveBeenCalledWith("session-1")
      store.teardown()
    })

    it("resyncs over the socket while it is up, else over HTTP", async () => {
      const { store } = await setup()
      getSessionSnapshot.mockClear()

      await store.resyncSession()
      expect(rt.requestSnapshot).toHaveBeenCalled()
      expect(getSessionSnapshot).not.toHaveBeenCalled()

      rt.requestSnapshot.mockReturnValue(false)
      await store.resyncSession()
      expect(getSessionSnapshot).toHaveBeenCalledTimes(1)
      store.teardown()
    })

    it("fetches after an action only while the socket is down", async () => {
      const { store, handlers } = await setup()
      getSessionSnapshot.mockClear()

      handlers.onStatusChange("connected")
      await store.syncAfterAction()
      expect(getSessionSnapshot).not.toHaveBeenCalled()

      handlers.onStatusChange("disconnected")
      await store.syncAfterAction()
      expect(getSessionSnapshot).toHaveBeenCalledTimes(1)
      store.teardown()
    })

    it("publishes text before media signing and discards late URLs", async () => {
      const { store, handlers } = await setup()
      let finish!: (urls: Map<string, string>) => void
      signMedia.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        }),
      )

      handlers.onSnapshot(
        pushed(3, {
          currentQuestion: makeLiveQuestion({
            id: "next",
            media: { kind: "image", path: "picture" },
          }),
        }),
        0,
      )
      await vi.advanceTimersByTimeAsync(0)
      expect(signMedia).toHaveBeenCalledWith(["picture"], {
        sessionId: "session-1",
      })
      expect(store.currentQuestion?.id).toBe("next")
      expect(store.currentQuestion?.media?.publicUrl).toBeUndefined()

      handlers.onSnapshot(
        pushed(4, {
          currentQuestion: makeLiveQuestion({ id: "newer", media: null }),
        }),
        0,
      )
      finish(new Map([["picture", "https://example.test/old"]]))
      await vi.advanceTimersByTimeAsync(0)
      expect(store.currentQuestion?.id).toBe("newer")
      expect(store.currentQuestion?.media).toBeNull()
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

      store.teardown()

      expect(store.snapshot).toBeNull()
      expect(store.error).toBeNull()
      expect(clock.stop).toHaveBeenCalled()
      expect(rt.close).toHaveBeenCalled()
      expect(store.realtimeStatus).toBe("disconnected")
    })
  })
})
