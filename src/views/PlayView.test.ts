import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { nextTick } from "vue"

import { useSessionStore } from "@/stores/session"
import {
  makeGameSummary,
  makeLiveQuestion,
  makeSession,
  makeSnapshot,
} from "@/test/factories"
import { mountWithApp } from "@/test/pinia"
import PlayView from "@/views/PlayView.vue"
import HostControls from "@/components/play/HostControls.vue"
import QuestionPhase from "@/components/play/QuestionPhase.vue"

vi.mock("@/composables/useSessionLifecycle", () => ({
  useSessionLifecycle: () => ({ sessionStore: useSessionStore() }),
}))
vi.mock("vue-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vue-router")>()),
  useRouter: () => ({ push: vi.fn() }),
}))

describe("live question timing", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(10000)
  })
  afterEach(() => vi.useRealTimers())

  function open(role: "host" | "player") {
    const view = mountWithApp(PlayView, {
      global: { stubs: { HostControls: true, ConnectionIndicator: true } },
    })
    const store = useSessionStore()
    const refresh = vi.spyOn(store, "refreshSession").mockResolvedValue()
    const resync = vi.spyOn(store, "resyncSession").mockResolvedValue()
    store.snapshot = makeSnapshot({
      session: makeSession({
        phase: "question_active",
        questionStartedAt: new Date(10500).toISOString(),
        questionEndsAt: new Date(15500).toISOString(),
      }),
      viewerRole: role,
      currentQuestion: makeLiveQuestion({ correctOptionId: null }),
    })
    return { view, store, refresh, resync }
  }

  it.each(["host", "player"] as const)(
    "shows the %s the question only at the server start",
    async (role) => {
      const { view } = open(role)
      try {
        await nextTick()
        await vi.advanceTimersByTimeAsync(499)
        const question = view.getComponent(QuestionPhase)
        expect(question.props("answerLocked")).toBe(true)
        expect(view.find("[inert]").exists()).toBe(true)
        await vi.advanceTimersByTimeAsync(1)
        expect(view.find("[inert]").exists()).toBe(false)
        expect(question.props("answerLocked")).toBe(role === "host")
      } finally {
        view.unmount()
      }
    },
  )

  it("polls while the socket is down and stops when the phase changes", async () => {
    const { view, store, refresh } = open("host")
    try {
      await nextTick()
      await vi.advanceTimersByTimeAsync(5499)
      expect(refresh).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2)
      expect(refresh).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(250)
      expect(refresh).toHaveBeenCalledTimes(2)
      store.snapshot!.session.phase = "answer_transition"
      await nextTick()
      await vi.advanceTimersByTimeAsync(1500)
      expect(refresh).toHaveBeenCalledTimes(2)
    } finally {
      view.unmount()
    }
  })

  it("waits for the push on a live socket and asks once if it is late", async () => {
    const { view, store, refresh, resync } = open("player")
    try {
      store.realtimeStatus = "connected"
      resync.mockImplementationOnce(async () => {
        store.snapshot!.session.phase = "answer_transition"
      })
      await nextTick()
      await vi.advanceTimersByTimeAsync(5501)
      expect(view.getComponent(QuestionPhase).props("answerLocked")).toBe(true)
      await vi.advanceTimersByTimeAsync(1498)
      expect(resync).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2)
      expect(resync).toHaveBeenCalledTimes(1)
      expect(refresh).not.toHaveBeenCalled()
      expect(store.session?.phase).toBe("answer_transition")
    } finally {
      view.unmount()
    }
  })
})

describe("host pause controls", () => {
  it("keeps the Continue button while the game is paused", async () => {
    const view = mountWithApp(PlayView, {
      global: { stubs: { ConnectionIndicator: true } },
    })
    const store = useSessionStore()
    store.snapshot = makeSnapshot({
      session: makeSession({
        phase: "answer_reveal",
        phaseEndsAt: null,
        isPaused: true,
      }),
      viewerRole: "host",
      currentQuestion: makeLiveQuestion(),
    })
    try {
      await nextTick()
      const controls = view.getComponent(HostControls)
      expect(controls.props("canPause")).toBe(true)
      expect(controls.props("isPaused")).toBe(true)
    } finally {
      view.unmount()
    }
  })
})

describe("player reveal", () => {
  it.each([
    [1, "question"],
    [5, "scores"],
    [11, "results"],
  ] as const)(
    "after question %i tells the player the TV shows the %s",
    async (index, nextOnTv) => {
      const view = mountWithApp(PlayView, {
        global: { stubs: { ConnectionIndicator: true } },
      })
      const store = useSessionStore()
      store.snapshot = makeSnapshot({
        session: makeSession({
          phase: "answer_reveal",
          currentQuestionIndex: index,
          partCount: 2,
          currentPartEndIndex: index < 6 ? 5 : 11,
        }),
        game: makeGameSummary({ questionCount: 12 }),
        viewerRole: "player",
        currentQuestion: makeLiveQuestion(),
      })
      try {
        await nextTick()
        expect(view.getComponent(QuestionPhase).props("nextOnTv")).toBe(
          nextOnTv,
        )
      } finally {
        view.unmount()
      }
    },
  )
})
