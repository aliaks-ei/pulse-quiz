// Runs the app's real gameService against the mock backend, so a change to an
// RPC contract that the mock no longer matches fails here, not in the browser.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/services/supabase", () => import("@/mocks/supabaseClient"))

import { setIdentity } from "@/mocks/auth"
import { coverKeys } from "@/lib/quizCover"
import { reloadDb, resetDb } from "@/mocks/db"
import { stageStudio } from "@/mocks/engine"
import { MOCK_IDS, MOCK_INVITE_CODES } from "@/mocks/seed"
import { gameService } from "@/services/gameService"
import { withTestPinia } from "@/test/pinia"
import type {
  GameStatusSummary,
  PastSessionSummary,
  SessionPhase,
} from "@/types/domain"

const asHost = () => setIdentity(MOCK_IDS.hostUser)
const asPlayer = () => setIdentity(MOCK_IDS.playerUser)

beforeEach(() => {
  withTestPinia()
  resetDb()
  asHost()
})

afterEach(() => {
  vi.useRealTimers()
})

describe("mock backend: host screens", () => {
  it("assigns existing quizzes a cover once and keeps it across reloads", async () => {
    const before = await gameService.listOwnedGameStatuses()
    expect(before.length).toBeGreaterThan(0)
    for (const game of before) expect(coverKeys).toContain(game.coverKey)
    reloadDb()
    expect(await gameService.listOwnedGameStatuses()).toEqual(before)
  })

  it("saves a cover with a new quiz and restores automatic selection", async () => {
    const source = await gameService.getGame(MOCK_IDS.capitalsGame)
    const { id } = await gameService.saveGame({
      ...source,
      id: crypto.randomUUID(),
      coverKey: "music",
    })
    const created = await gameService.getGame(id)
    expect(created.coverKey).toBe("music")
    expect(
      (await gameService.listOwnedGameStatuses()).find(
        (game) => game.gameId === id,
      )?.coverKey,
    ).toBe("music")
    await gameService.saveGame(
      { ...created, coverKey: null },
      { baseRevision: created.revision },
    )
    reloadDb()
    expect((await gameService.getGame(id)).coverKey).toBeNull()
  })

  it("lists quizzes in every library state and hides the trashed one", async () => {
    const games: GameStatusSummary[] = await gameService.listOwnedGameStatuses()
    const byId = new Map(games.map((game) => [game.gameId, game]))

    expect(byId.has(MOCK_IDS.trashedGame)).toBe(false)
    expect(byId.get(MOCK_IDS.pictureGame)?.activeSessionId).toBeNull()
    expect(byId.get(MOCK_IDS.textGame)?.activePhase).toBe("lobby")
    expect(byId.get(MOCK_IDS.textGame)?.activePlayerCount).toBe(8)
    expect(byId.get(MOCK_IDS.draftGame)?.questionCount).toBe(0)
  })

  it("resolves question and reveal pictures with their sizes", async () => {
    const game = await gameService.getGame(MOCK_IDS.pictureGame)
    const shapes = game.questions.map((question) => question.media?.width)

    expect(game.sections).toHaveLength(3)
    expect(shapes).toContain(1080)
    expect(game.questions[0].media?.publicUrl).toMatch(/^data:image\/svg/)
    expect(game.questions[0].revealMedia?.height).toBe(1920)
  })

  it("lists past sessions with winners", async () => {
    const sessions: PastSessionSummary[] = await gameService.listPastSessions()

    expect(sessions.map((session) => session.sessionId)).toEqual(
      MOCK_IDS.pastSessions,
    )
    expect(sessions[0].winnerName).toBe("Maria Kowalska-Wiśniewska")
    expect(sessions[0].topScore).toBe(15)
  })

  it("saves a quiz and reads it back", async () => {
    const draft = await gameService.getGame(MOCK_IDS.capitalsGame)
    const saved = await gameService.saveGame(
      { ...draft, title: "Renamed" },
      { baseRevision: draft.revision },
    )

    expect(saved).toEqual({
      id: MOCK_IDS.capitalsGame,
      revision: draft.revision + 1,
    })
    expect((await gameService.getGame(saved.id)).title).toBe("Renamed")
  })

  it("saves an unfinished quiz but refuses to start a game with it", async () => {
    const source = await gameService.getGame(MOCK_IDS.capitalsGame)
    const [first] = source.questions
    const unfinished = {
      ...first,
      prompt: "",
      correctOptionId: "",
      options: first.options.map((option) => ({ ...option, text: "" })),
    }
    const { id } = await gameService.saveGame({
      ...source,
      id: crypto.randomUUID(),
      questions: [unfinished],
      sections: [{ ...source.sections[0], questionIds: [first.id] }],
    })

    const stored = await gameService.getGame(id)
    expect(stored.questions[0].prompt).toBe("")
    expect(stored.questions[0].correctOptionId).toBe("")
    expect((await gameService.getGameStatus(id))?.isReady).toBe(false)
    await expect(gameService.startSession(id)).rejects.toMatchObject({
      key: "gameManageView.notReadyError",
    })
  })

  it("refuses a save from a window that missed a newer one", async () => {
    const draft = await gameService.getGame(MOCK_IDS.capitalsGame)
    await gameService.saveGame(draft, {
      baseRevision: draft.revision,
      editorId: "window-a",
    })

    await expect(
      gameService.saveGame(draft, {
        baseRevision: draft.revision,
        editorId: "window-b",
      }),
    ).rejects.toMatchObject({ key: "gameBuilderView.conflictError" })
    // The window that saved last may resend a save whose answer it lost.
    await expect(
      gameService.saveGame(draft, {
        baseRevision: draft.revision,
        editorId: "window-a",
      }),
    ).resolves.toMatchObject({ revision: draft.revision + 2 })
  })

  it("refuses to save a quiz that is in a live game", async () => {
    const live = await gameService.getGame(MOCK_IDS.textGame)

    await expect(gameService.saveGame(live)).rejects.toMatchObject({
      key: "gameBuilderView.liveGameSaveError",
    })
  })
})

describe("mock backend: studio phases", () => {
  const phases: SessionPhase[] = [
    "lobby",
    "question_active",
    "answer_transition",
    "answer_reveal",
    "round_summary",
    "round_leaderboard",
    "finished",
  ]

  it.each(phases)("stages %s for the host and a player", async (phase) => {
    stageStudio({ phase, questionIndex: 4, answer: "correct", paused: false })

    const host = await gameService.getSessionSnapshot(MOCK_IDS.studioSession)
    asPlayer()
    const player = await gameService.getSessionSnapshot(MOCK_IDS.studioSession)

    expect(host.session.phase).toBe(phase)
    expect(host.viewerRole).toBe("host")
    expect(player.session.phase).toBe(phase)
    expect(player.viewerRole).toBe("player")
  })

  it("shows the question picture to everyone and reveal material to the host", async () => {
    stageStudio({
      phase: "question_active",
      questionIndex: 0,
      answer: "none",
      paused: false,
    })
    const question = await gameService.getSessionSnapshot(
      MOCK_IDS.studioSession,
    )
    expect(question.currentQuestion?.media?.width).toBe(1920)

    stageStudio({
      phase: "answer_reveal",
      questionIndex: 0,
      answer: "wrong",
      paused: false,
    })
    const host = await gameService.getSessionSnapshot(MOCK_IDS.studioSession)
    asPlayer()
    const player = await gameService.getSessionSnapshot(MOCK_IDS.studioSession)

    expect(host.currentQuestion?.revealMedia?.height).toBe(1920)
    expect(player.currentQuestion?.revealMedia).toBeNull()
    expect(player.currentQuestion?.correctOptionId).toBeTruthy()
    expect(player.submittedIsCorrect).toBe(false)
  })

  it("fills the round summary and holds a paused break", async () => {
    stageStudio({
      phase: "round_summary",
      questionIndex: 0,
      answer: "correct",
      paused: true,
    })
    const snapshot = await gameService.getSessionSnapshot(
      MOCK_IDS.studioSession,
    )

    expect(snapshot.session.isPaused).toBe(true)
    expect(snapshot.session.currentQuestionIndex).toBe(4)
    expect(snapshot.roundSummary.some((entry) => entry.pointsGained > 0)).toBe(
      true,
    )
  })
})

describe("mock backend: live game flow", () => {
  it("runs a room from join to the next question", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })

    const room = await gameService.startSession(MOCK_IDS.pictureGame)
    expect(room.reusedExisting).toBe(false)

    asPlayer()
    const joined = await gameService.joinSession({
      inviteCode: room.inviteCode.toLowerCase(),
      displayName: "Tester",
      avatarKey: "avatar-02",
    })
    expect(joined.viewerRole).toBe("player")

    asHost()
    await gameService.startGameplay(room.sessionId)

    asPlayer()
    vi.setSystemTime(Date.now() + 600)
    const open = await gameService.getSessionSnapshot(room.sessionId)
    const question = open.currentQuestion!
    const right = question.options.find((option) => option.text === "Venus")!
    await gameService.submitAnswer(room.sessionId, question.id, right.id)

    // The only player answered, so the question closes at once.
    expect(
      (await gameService.getSessionSnapshot(room.sessionId)).session.phase,
    ).toBe("answer_transition")

    vi.setSystemTime(Date.now() + 2100)
    const reveal = await gameService.getSessionSnapshot(room.sessionId)
    expect(reveal.session.phase).toBe("answer_reveal")
    expect(reveal.submittedIsCorrect).toBe(true)
    expect(reveal.leaderboard[0].score).toBe(1)

    asHost()
    await gameService.hostAdvanceSessionPhase(room.sessionId, "answer_reveal")
    const next = await gameService.getSessionSnapshot(room.sessionId)
    expect(next.session.phase).toBe("question_active")
    expect(next.session.currentQuestionIndex).toBe(1)
  })

  it("rejects an unknown invite code and a late joiner", async () => {
    asPlayer()
    await expect(
      gameService.getInviteSessionSummary("NOPE2345"),
    ).rejects.toThrow("Invalid invite code")

    stageStudio({
      phase: "question_active",
      questionIndex: 0,
      answer: "none",
      paused: false,
    })
    setIdentity(MOCK_IDS.emptyHostUser)
    await expect(
      gameService.joinSession({
        inviteCode: MOCK_INVITE_CODES.studio,
        displayName: "Late",
        avatarKey: "avatar-01",
      }),
    ).rejects.toThrow("New players can only join while the lobby is open")
  })
})
