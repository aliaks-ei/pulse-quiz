import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock(
  "@/services/api",
  async () => (await import("@/test/mock-api")).apiModule,
)

import {
  gameService,
  isInvalidInviteError,
  normalizeSnapshot,
  validateQuestionMediaFile,
} from "@/services/gameService"
import { ApiError } from "@/services/apiError"
import {
  apiCalls,
  lastCall,
  resetMockApi,
  setApi,
  setApiError,
} from "@/test/mock-api"
import { clearMediaUrlCache } from "@/lib/mediaUrl"
import { makeGame, makeSnapshot } from "@/test/factories"
import type { GameWithQuestionsRow } from "@/types/dbRows"
import type { QuizQuestion } from "@/types/domain"

function gameRow(
  overrides: Partial<GameWithQuestionsRow> = {},
): GameWithQuestionsRow {
  return {
    id: "game-1",
    title: "Trivia",
    owner_id: "owner-1",
    default_question_points: 1,
    default_section_intermission_seconds: 10,
    created_at: "2026-04-29T12:00:00.000Z",
    updated_at: "2026-04-29T12:00:20.000Z",
    questions: [
      {
        id: "question-1",
        section_id: "section-1",
        position: 0,
        prompt: "Prompt",
        duration_seconds: 20,
        points: 2,
        correct_option_id: "option-1",
        media: null,
        reveal_media: null,
        reveal_text: null,
        options: [
          { id: "option-1", text: "A" },
          { id: "option-2", text: "B" },
        ],
      },
    ],
    ...overrides,
  }
}

function normalizedQuestion(): QuizQuestion {
  return {
    id: "question-1",
    type: "single_choice",
    sectionId: "section-1",
    position: 0,
    prompt: "Prompt",
    promptI18n: {},
    durationSeconds: 20,
    points: 1,
    correctOptionId: "option-1",
    media: null,
    revealMedia: null,
    revealText: "",
    revealTextI18n: {},
    options: [{ id: "option-1", text: "A", textI18n: {} }],
  }
}

beforeEach(() => {
  resetMockApi()
  clearMediaUrlCache()
})

function presigned(paths: string[]) {
  const expiresAt = Math.floor(Date.now() / 1000) + 2 * 60 * 60
  return {
    urls: Object.fromEntries(
      paths.map((path) => [
        path,
        { url: `https://r2.example/${path}?signed`, expiresAt },
      ]),
    ),
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("normalizeSnapshot", () => {
  it("keeps reveal-phase fields and fills derived counts", async () => {
    const snapshot = await normalizeSnapshot(makeSnapshot())

    expect(snapshot.game.questionCount).toBe(1)
    expect(snapshot.game.sectionCount).toBe(1)
    expect(snapshot.currentQuestion?.correctOptionId).toBe("option-2")
  })

  it("derives sectionCount from sections when absent", async () => {
    const base = makeSnapshot()
    const snapshot = await normalizeSnapshot({
      ...base,
      game: { ...base.game, sectionCount: undefined as unknown as number },
    })
    expect(snapshot.game.sectionCount).toBe(base.game.sections.length)
  })
})

describe("listGames", () => {
  it("reads the library and normalizes rows", async () => {
    setApi("GET /games", [gameRow()])

    const games = await gameService.listGames()

    expect(games).toHaveLength(1)
    expect(games[0]).toMatchObject({ id: "game-1", title: "Trivia" })
    expect(games[0].questions[0].points).toBe(2)
  })

  it("throws when the request fails", async () => {
    setApiError("GET /games", new Error("db down"))
    await expect(gameService.listGames()).rejects.toThrow("db down")
  })
})

describe("getGame", () => {
  it("normalizes a single game", async () => {
    setApi("GET /games/game-1", gameRow())
    const game = await gameService.getGame("game-1")
    expect(game.id).toBe("game-1")
    expect(game.questions).toHaveLength(1)
  })
})

describe("question media urls", () => {
  const stale =
    "https://r2.example/assets/q.webp?X-Amz-Date=20261211T150810Z&X-Amz-Expires=7200"

  it("mints a new url even when the row holds an old one", async () => {
    const row = gameRow()
    row.questions![0].media = {
      kind: "image",
      path: "assets/q.webp",
      publicUrl: stale,
    }
    setApi("GET /games/game-1", row)
    setApi("POST /media/urls", presigned(["assets/q.webp"]))

    const game = await gameService.getGame("game-1")

    expect(game.questions[0].media?.publicUrl).toBe(
      "https://r2.example/assets/q.webp?signed",
    )
  })

  it("saves the media path without the url", async () => {
    setApi("PUT /games/game-1", { id: "game-1", revision: 1 })
    const question = {
      ...normalizedQuestion(),
      media: {
        kind: "image" as const,
        path: "assets/q.webp",
        publicUrl: stale,
      },
      revealMedia: {
        kind: "image" as const,
        path: "assets/r.webp",
        publicUrl: stale,
      },
    }

    await gameService.saveGame({
      id: "game-1",
      title: "Quiz",
      primaryLocale: "en",
      titleI18n: {},
      defaultQuestionPoints: 1,
      defaultSectionIntermissionSeconds: 10,
      defaultAnswerRevealSeconds: 5,
      manualQuestionAdvance: false,
      questions: [question],
      sections: [
        {
          id: "section-1",
          title: "Round 1",
          titleI18n: {},
          position: 0,
          questionIds: [question.id],
          intermissionMode: "inherit",
          intermissionSeconds: null,
        },
      ],
    })

    const body = lastCall("PUT /games/game-1")?.init.json as {
      game: { sections: Array<{ questions: QuizQuestion[] }> }
    }
    const saved = body.game.sections[0].questions[0]
    expect(saved.media).toEqual({ kind: "image", path: "assets/q.webp" })
    expect(saved.revealMedia).toEqual({ kind: "image", path: "assets/r.webp" })
  })
})

describe("api wrappers", () => {
  it("startSession returns the created session", async () => {
    setApi("POST /sessions", {
      sessionId: "s-1",
      inviteCode: "ABC123",
      reusedExisting: false,
    })
    const result = await gameService.startSession("game-1")
    expect(result.sessionId).toBe("s-1")
    expect(lastCall()?.init.json).toEqual({ gameId: "game-1" })
  })

  it("getServerTime coerces the payload to a number", async () => {
    setApi("GET /time", { now: "1700000000000" })
    expect(await gameService.getServerTime()).toBe(1700000000000)
  })

  it("joinSession normalizes the returned snapshot", async () => {
    setApi("POST /sessions/join", makeSnapshot())
    const snapshot = await gameService.joinSession({
      inviteCode: "ABC123",
      displayName: "Ann",
      avatarKey: "avatar-01",
    })
    expect(snapshot.session.id).toBe("session-1")
    expect(snapshot.game.questionCount).toBe(1)
  })

  it("getInviteSessionSummary returns the invite summary", async () => {
    setApi("GET /invites/ABC123", {
      sessionId: "s-1",
      inviteCode: "ABC123",
      isJoinable: true,
    })
    const summary = await gameService.getInviteSessionSummary("ABC123")
    expect(summary.isJoinable).toBe(true)
  })

  it("treats an unknown invite as an invalid code", async () => {
    const notFound = new ApiError(
      404,
      "invite_not_found",
      "Invalid invite code",
    )
    setApiError("GET /invites/WRONG123", notFound)
    setApiError("POST /sessions/join", notFound)

    const lookup = gameService.getInviteSessionSummary("WRONG123")
    await expect(lookup).rejects.toSatisfy(isInvalidInviteError)
    const join = gameService.joinSession({
      inviteCode: "WRONG123",
      displayName: "Ann",
      avatarKey: "avatar-01",
    })
    await expect(join).rejects.toSatisfy(isInvalidInviteError)
  })

  it("explains that a quiz in a live game cannot be saved", async () => {
    setApiError(
      "PUT /games/game-1",
      new ApiError(409, "quiz_in_live_game", "This quiz is in a live game."),
    )
    await expect(
      gameService.saveGame({
        id: "game-1",
        title: "Quiz",
        primaryLocale: "en",
        titleI18n: {},
        defaultQuestionPoints: 1,
        defaultSectionIntermissionSeconds: 10,
        defaultAnswerRevealSeconds: 5,
        manualQuestionAdvance: false,
        questions: [],
        sections: [],
      }),
    ).rejects.toMatchObject({ key: "gameBuilderView.liveGameSaveError" })
  })

  it("explains that another window saved newer work", async () => {
    setApiError(
      "PUT /games/game-1",
      new ApiError(409, "quiz_changed", "This quiz was changed."),
    )
    await expect(
      gameService.saveGame(makeGame(), { baseRevision: 1, editorId: "w" }),
    ).rejects.toMatchObject({ key: "gameBuilderView.conflictError" })
    expect(lastCall()?.init.json).toMatchObject({
      baseRevision: 1,
      editorId: "w",
    })
  })

  it("explains that an unfinished quiz cannot start a game", async () => {
    setApiError(
      "POST /sessions",
      new ApiError(409, "quiz_not_ready", "This quiz is not finished."),
    )
    await expect(gameService.startSession("game-1")).rejects.toMatchObject({
      key: "gameManageView.notReadyError",
    })
  })

  it("hostAdvanceSessionPhase passes the expected phase", async () => {
    setApi("POST /sessions/s-1/advance", undefined)
    await gameService.hostAdvanceSessionPhase("s-1", "question_active")
    expect(lastCall()?.init.json).toEqual({ expectedPhase: "question_active" })
  })

  it("submitAnswer forwards the question and option", async () => {
    setApi("POST /sessions/s-1/answer", undefined)
    await gameService.submitAnswer("s-1", "q-1", "o-1")
    expect(lastCall()?.init.json).toEqual({
      questionId: "q-1",
      optionId: "o-1",
    })
  })

  it("propagates other errors", async () => {
    setApiError("POST /sessions", new Error("request failed"))
    await expect(gameService.startSession("game-1")).rejects.toThrow(
      "request failed",
    )
  })
})

describe("deleteGame", () => {
  it("moves the game to trash without deleting its media", async () => {
    setApi("POST /games/game-1/trash", { trashed: true })
    const result = await gameService.deleteGame("game-1")

    expect(result.trashed).toBe(true)
    expect(apiCalls.map((call) => call.path)).toEqual(["/games/game-1/trash"])
  })

  it("restores a trashed game", async () => {
    setApi("POST /games/game-1/restore", { restored: true })
    const result = await gameService.restoreGame("game-1")
    expect(result.restored).toBe(true)
  })
})

describe("uploadQuestionMedia", () => {
  it("sends the file as the body and presigns the stored path", async () => {
    setApi("PUT /media/upload", {
      assetId: "asset-1",
      path: "assets/asset-1.mp3",
      kind: "audio",
    })
    setApi("POST /media/urls", presigned(["assets/asset-1.mp3"]))
    const file = new File(["x"], "a.mp3", { type: "audio/mpeg" })

    const media = await gameService.uploadQuestionMedia(file)

    expect(media).toMatchObject({
      kind: "audio",
      path: "assets/asset-1.mp3",
      publicUrl: "https://r2.example/assets/asset-1.mp3?signed",
    })
    expect(lastCall("PUT /media/upload")?.init.body).toBe(file)
  })

  it("surfaces the quota message the gate returns", async () => {
    setApiError(
      "PUT /media/upload",
      new ApiError(409, "storage_quota_reached", "Storage quota reached", {
        usedBytes: 524288000,
        limitBytes: 524288000,
      }),
    )

    await expect(
      gameService.uploadQuestionMedia(
        new File(["x"], "a.mp3", { type: "audio/mpeg" }),
      ),
    ).rejects.toThrow("Storage quota reached: 500 MB of 500 MB used.")
  })
})

describe("deleteUploadedMedia", () => {
  it("marks the assets for the reaper instead of deleting objects", async () => {
    setApi("POST /media/schedule-deletion", { scheduled: 1 })
    await gameService.deleteUploadedMedia(["assets/a.png"])

    expect(lastCall()?.init.json).toEqual({ paths: ["assets/a.png"] })
  })

  it("does nothing for an empty list", async () => {
    await gameService.deleteUploadedMedia([])
    expect(apiCalls).toEqual([])
  })
})

describe("validateQuestionMediaFile", () => {
  it("accepts allowed media types within the size limit", () => {
    const file = new File(["x"], "a.png", { type: "image/png" })
    expect(() => validateQuestionMediaFile(file)).not.toThrow()
  })

  it("rejects disallowed types", () => {
    const file = new File(["x"], "a.pdf", { type: "application/pdf" })
    expect(() => validateQuestionMediaFile(file)).toThrow(
      "Upload an image, audio, or video file.",
    )
  })

  it("rejects oversized files", () => {
    const big = new File([], "a.png", { type: "image/png" })
    Object.defineProperty(big, "size", { value: 26 * 1024 * 1024 })
    expect(() => validateQuestionMediaFile(big)).toThrow(
      "Media files must be 25 MB or smaller.",
    )
  })
})

describe("isInvalidInviteError", () => {
  it("matches the plain Error message", () => {
    expect(isInvalidInviteError(new Error("Invalid invite code"))).toBe(true)
  })

  it("matches the API's invite_not_found", () => {
    expect(
      isInvalidInviteError(new ApiError(404, "invite_not_found", "Gone")),
    ).toBe(true)
  })

  it("rejects unrelated errors and non-objects", () => {
    expect(isInvalidInviteError(new Error("network"))).toBe(false)
    expect(isInvalidInviteError(null)).toBe(false)
    expect(isInvalidInviteError("nope")).toBe(false)
  })
})
