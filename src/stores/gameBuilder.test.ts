import { createPinia, setActivePinia } from "pinia"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { getAppLocale, setAppLocale } from "@/i18n"
import { UserFacingError } from "@/lib/userFacingError"
import { gameService } from "@/services/gameService"
import { useGameBuilderStore } from "@/stores/gameBuilder"

describe("gameBuilder store", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("releases replaced media only after the quiz is saved", async () => {
    vi.spyOn(gameService, "saveGame").mockResolvedValue({
      id: "game-1",
      revision: 1,
    })
    const release = vi
      .spyOn(gameService, "deleteUploadedMedia")
      .mockResolvedValue()
    const store = useGameBuilderStore()
    store.reset()
    store.title = "Trivia"
    store.questions[0].media = { kind: "image", path: "assets/new.webp" }

    store.discardMedia("assets/old.webp")
    store.discardMedia("assets/new.webp")
    expect(release).not.toHaveBeenCalled()

    await store.save()
    await vi.waitFor(() => expect(release).toHaveBeenCalledTimes(1))
    expect(release).toHaveBeenCalledWith(["assets/old.webp"])
  })

  it("keeps discarded media when the save fails", async () => {
    vi.spyOn(gameService, "saveGame").mockRejectedValue(new Error("offline"))
    const release = vi
      .spyOn(gameService, "deleteUploadedMedia")
      .mockResolvedValue()
    const store = useGameBuilderStore()
    store.reset()
    store.title = "Trivia"
    store.discardMedia("assets/old.webp")

    await expect(store.save()).rejects.toThrow("offline")
    expect(release).not.toHaveBeenCalled()
    expect(store.saveStatus).toBe("error")
    expect(store.isDirty).toBe(true)
  })

  it("creates the quiz on the first save and sends its revision after", async () => {
    const save = vi
      .spyOn(gameService, "saveGame")
      .mockResolvedValueOnce({ id: "x", revision: 1 })
      .mockResolvedValueOnce({ id: "x", revision: 2 })
    const store = useGameBuilderStore()
    store.reset()
    const id = store.id
    store.title = "Trivia"

    expect(store.isCreated).toBe(false)
    await store.save()
    expect(store.isCreated).toBe(true)
    expect(store.isDirty).toBe(false)
    expect(store.saveStatus).toBe("saved")

    // Nothing changed: no request.
    await store.save()
    expect(save).toHaveBeenCalledTimes(1)

    store.questions[0].prompt = "Capital of France?"
    await store.save()
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[0][0].id).toBe(id)
    expect(save.mock.calls[0][1]).toMatchObject({ baseRevision: null })
    expect(save.mock.calls[1][1]).toMatchObject({ baseRevision: 1 })
  })

  it("does not save without a name, and saves an unfinished question", async () => {
    const save = vi
      .spyOn(gameService, "saveGame")
      .mockResolvedValue({ id: "x", revision: 1 })
    const store = useGameBuilderStore()
    store.reset()

    await store.save()
    expect(save).not.toHaveBeenCalled()
    expect(store.saveStatus).toBe("blocked")

    store.title = "Trivia"
    await store.save()
    expect(save).toHaveBeenCalledTimes(1)
    expect(store.isReady).toBe(false)
  })

  it("runs one save at a time and saves edits made meanwhile", async () => {
    let finishFirst: (value: {
      id: string
      revision: number
    }) => void = () => {}
    const save = vi
      .spyOn(gameService, "saveGame")
      .mockImplementationOnce(
        () => new Promise((resolve) => (finishFirst = resolve)),
      )
      .mockResolvedValueOnce({ id: "x", revision: 2 })
    const store = useGameBuilderStore()
    store.reset()
    store.title = "Trivia"

    const first = store.save()
    store.questions[0].prompt = "Typed while saving"
    const second = store.save()
    expect(save).toHaveBeenCalledTimes(1)

    finishFirst({ id: "x", revision: 1 })
    await Promise.all([first, second])
    expect(save).toHaveBeenCalledTimes(2)
    expect(save.mock.calls[1][0].questions[0].prompt).toBe("Typed while saving")
    expect(store.isDirty).toBe(false)
  })

  it("stops saving after another window saved newer work", async () => {
    vi.spyOn(gameService, "saveGame").mockRejectedValue(
      new UserFacingError("gameBuilderView.conflictError", "conflict"),
    )
    const store = useGameBuilderStore()
    store.reset()
    store.title = "Trivia"

    await expect(store.save()).rejects.toThrow("conflict")
    expect(store.saveStatus).toBe("conflict")
    expect(store.isStopped).toBe(true)
  })

  it("starts with empty i18n for every field", () => {
    const store = useGameBuilderStore()
    store.reset()

    expect(store.titleI18n).toEqual({})
    expect(store.questions[0].promptI18n).toEqual({})
    expect(store.questions[0].revealTextI18n).toEqual({})
    expect(store.questions[0].options[0].textI18n).toEqual({})
    expect(store.sections[0].titleI18n).toEqual({})
  })

  it("appends, reorders and removes questions in a single list", () => {
    const store = useGameBuilderStore()
    store.reset()
    const firstId = store.questions[0].id
    const secondId = store.addQuestion()
    const thirdId = store.addQuestion()

    store.moveQuestion(secondId, -1)
    store.removeQuestion(firstId)

    expect(store.sections).toHaveLength(1)
    expect(store.sections[0].questionIds).toEqual([secondId, thirdId])
    expect(store.questions.map(({ id, position }) => [id, position])).toEqual([
      [secondId, 0],
      [thirdId, 1],
    ])
  })

  it("restores a removed question and its round without reverting later edits", () => {
    const store = useGameBuilderStore()
    store.reset()
    const firstId = store.questions[0].id
    const secondId = store.addQuestion()
    const firstSection = store.sections[0]
    store.sections = [
      { ...firstSection, questionIds: [firstId] },
      {
        ...firstSection,
        id: "existing-round",
        questionIds: [secondId],
        intermissionMode: "timer",
        intermissionSeconds: 30,
      },
    ]

    store.moveQuestion(secondId, -1)

    expect(store.sections.map(({ questionIds }) => questionIds)).toEqual([
      [secondId],
      [firstId],
    ])
    expect(store.sections[1].intermissionSeconds).toBe(30)
    expect(store.questions.map(({ id }) => id)).toEqual([secondId, firstId])

    const removedQuestion = store.questions[1]
    const restore = store.removeQuestion(firstId)
    expect(store.sections.map(({ id }) => id)).toEqual([firstSection.id])
    expect(store.questions[0].position).toBe(0)

    store.questions[0].prompt = "Edited after removal"
    const thirdId = store.addQuestion()
    restore?.()
    restore?.()

    expect(
      store.sections.map(({ id, questionIds }) => [id, questionIds]),
    ).toEqual([
      [firstSection.id, [secondId, thirdId]],
      ["existing-round", [firstId]],
    ])
    expect(store.sections[1].intermissionSeconds).toBe(30)
    expect(store.questions[0].prompt).toBe("Edited after removal")
    expect(store.questions[2]).toEqual({ ...removedQuestion, position: 2 })
  })

  it("validates default answer reveal duration", () => {
    const store = useGameBuilderStore()
    store.reset()
    store.title = "Trivia"
    store.questions[0].prompt = "Question?"
    store.questions[0].options.forEach((option, index) => {
      option.text = `Answer ${index + 1}`
    })

    expect(store.readinessIssues).toContainEqual({
      message: "Question 1: choose the right answer.",
      questionId: store.questions[0].id,
      target: "correct-answer",
    })
    store.questions[0].correctOptionId = store.questions[0].options[0].id
    expect(store.isReady).toBe(true)

    store.setDefaultAnswerRevealSeconds(0)
    expect(store.blockerIssues.map(({ message }) => message)).toContain(
      "Choose how long the answer stays on the TV: 1 to 300 seconds.",
    )

    store.setDefaultAnswerRevealSeconds(301)
    expect(store.blockerIssues.map(({ message }) => message)).toContain(
      "Choose how long the answer stays on the TV: 1 to 300 seconds.",
    )
  })

  it("keeps manual question advance as an explicit quiz setting", () => {
    const store = useGameBuilderStore()
    store.reset()

    expect(store.manualQuestionAdvance).toBe(false)

    store.setManualQuestionAdvance(true)
    expect(store.manualQuestionAdvance).toBe(true)
  })

  it("writes a new quiz in the language the app is shown in", () => {
    const previousLocale = getAppLocale()
    setAppLocale("pl")
    try {
      const store = useGameBuilderStore()
      store.reset()

      expect(store.primaryLocale).toBe("pl")
    } finally {
      setAppLocale(previousLocale)
    }
  })
})
