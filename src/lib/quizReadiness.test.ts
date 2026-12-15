import { describe, expect, it } from "vitest"

import { getReadinessIssues, getSaveBlockers } from "@/lib/quizReadiness"
import { makeGame, makeQuestion } from "@/test/factories"

describe("quiz readiness", () => {
  it("saves an unfinished question but keeps it from a game", () => {
    const question = makeQuestion({
      prompt: " ",
      correctOptionId: "",
      options: makeQuestion().options.map((option) => ({
        ...option,
        text: "",
      })),
    })
    const quiz = makeGame({ questions: [question] })

    expect(getSaveBlockers(quiz)).toEqual([])
    expect(getReadinessIssues(quiz).map(({ key }) => key)).toEqual([
      "gameBuilderView.validation.addQuestionText",
      "gameBuilderView.validation.fillAnswers",
      "gameBuilderView.validation.pickCorrect",
    ])
  })

  it("needs a question before a game", () => {
    expect(getReadinessIssues({ questions: [] })).toEqual([
      { key: "gameBuilderView.validation.addQuestion" },
    ])
  })

  it("blocks saving values the database refuses", () => {
    const quiz = makeGame({
      title: "",
      questions: [makeQuestion({ points: 0, durationSeconds: Number.NaN })],
    })

    expect(getSaveBlockers(quiz).map(({ key }) => key)).toEqual([
      "gameBuilderView.validation.addQuizTitle",
      "gameBuilderView.validation.setTimer",
      "gameBuilderView.validation.setPoints",
    ])
  })

  it("accepts a finished quiz", () => {
    const quiz = makeGame()

    expect(getSaveBlockers(quiz)).toEqual([])
    expect(getReadinessIssues(quiz)).toEqual([])
  })
})
