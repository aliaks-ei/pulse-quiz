import { createPinia, setActivePinia } from "pinia"
import { beforeEach, describe, expect, it } from "vitest"

import { useGameBuilderStore } from "@/stores/gameBuilder"

describe("gameBuilder store", () => {
  beforeEach(() => {
    setActivePinia(createPinia())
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

    expect(store.validationIssues).toContainEqual({
      message: "Question 1: choose the right answer.",
      questionId: store.questions[0].id,
      target: "correct-answer",
    })
    store.questions[0].correctOptionId = store.questions[0].options[0].id
    expect(store.isValid).toBe(true)

    store.setDefaultAnswerRevealSeconds(0)
    expect(store.validationErrors).toContain(
      "Choose how long the answer stays on the TV: 1 to 300 seconds.",
    )

    store.setDefaultAnswerRevealSeconds(301)
    expect(store.validationErrors).toContain(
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

  it("applyTranslations populates a question prompt's i18n entry", () => {
    const store = useGameBuilderStore()
    store.reset()
    store.questions[0].prompt = "How many planets?"
    const questionId = store.questions[0].id

    store.applyTranslations("ru", [
      { id: `question:${questionId}:prompt`, text: "Сколько планет?" },
    ])

    const entry = store.questions[0].promptI18n.ru
    expect(entry?.text).toBe("Сколько планет?")
    expect(entry?.sourceHash).toMatch(/^[0-9a-f]{8}$/)
  })

  it("hasAnyTranslation toggles after applying a translation", () => {
    const store = useGameBuilderStore()
    store.reset()
    expect(store.hasAnyTranslation).toBe(false)

    store.questions[0].prompt = "X"
    store.applyTranslations("ru", [
      { id: `question:${store.questions[0].id}:prompt`, text: "Y" },
    ])

    expect(store.hasAnyTranslation).toBe(true)
  })

  it("setPrimaryLocale throws once translations exist", () => {
    const store = useGameBuilderStore()
    store.reset()
    store.questions[0].prompt = "X"
    store.applyTranslations("ru", [
      { id: `question:${store.questions[0].id}:prompt`, text: "Y" },
    ])

    expect(() => store.setPrimaryLocale("pl")).toThrow(/Clear all translations/)
  })

  it("clearTranslation removes only the targeted locale", () => {
    const store = useGameBuilderStore()
    store.reset()
    store.questions[0].prompt = "X"

    store.applyTranslations("ru", [
      { id: `question:${store.questions[0].id}:prompt`, text: "RU" },
    ])
    store.applyTranslations("pl", [
      { id: `question:${store.questions[0].id}:prompt`, text: "PL" },
    ])

    store.clearTranslation("ru")
    expect(store.questions[0].promptI18n.ru).toBeUndefined()
    expect(store.questions[0].promptI18n.pl?.text).toBe("PL")
  })
})
