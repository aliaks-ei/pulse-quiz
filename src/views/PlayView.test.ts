import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { nextTick } from "vue"

import { useSessionStore } from "@/stores/session"
import { makeLiveQuestion, makeSession, makeSnapshot } from "@/test/factories"
import { mountWithApp } from "@/test/pinia"
import PlayView from "@/views/PlayView.vue"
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
    store.snapshot = makeSnapshot({
      session: makeSession({
        phase: "question_active",
        questionStartedAt: new Date(10500).toISOString(),
        questionEndsAt: new Date(15500).toISOString(),
      }),
      viewerRole: role,
      currentQuestion: makeLiveQuestion({ correctOptionId: null }),
    })
    return { view, store, refresh }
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

  it("locks at expiry, retries early reads and cancels retries when the phase changes", async () => {
    const { view, store, refresh } = open("host")
    try {
      await nextTick()
      await vi.advanceTimersByTimeAsync(5499)
      expect(refresh).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2)
      expect(refresh).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(125)
      expect(refresh).toHaveBeenCalledTimes(2)
      store.snapshot!.session.phase = "answer_transition"
      await nextTick()
      await vi.advanceTimersByTimeAsync(1500)
      expect(refresh).toHaveBeenCalledTimes(2)
    } finally {
      view.unmount()
    }
  })

  it("gives a connected host time to advance and takes over if nothing arrives", async () => {
    const { view, store, refresh } = open("player")
    try {
      store.realtimeStatus = "connected"
      refresh.mockImplementationOnce(async () => {
        store.snapshot!.session.phase = "answer_transition"
      })
      await nextTick()
      await vi.advanceTimersByTimeAsync(5649)
      expect(view.getComponent(QuestionPhase).props("answerLocked")).toBe(true)
      expect(refresh).not.toHaveBeenCalled()
      // Cover the full 150–300 ms backup window and the first retry.
      await vi.advanceTimersByTimeAsync(300)
      expect(refresh).toHaveBeenCalledTimes(1)
      expect(store.session?.phase).toBe("answer_transition")
    } finally {
      view.unmount()
    }
  })
})
