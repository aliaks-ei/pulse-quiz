import {
  MAX_ANSWER_REVEAL_SECONDS,
  MAX_QUESTION_POINTS,
  MAX_SECTION_INTERMISSION_SECONDS,
  MIN_ANSWER_REVEAL_SECONDS,
  MIN_QUESTION_POINTS,
  MIN_SECTION_INTERMISSION_SECONDS,
  type GameSection,
  type QuizQuestion,
} from "@/types/domain"

// The same limits as the questions table: a value outside them cannot be saved.
export const MIN_QUESTION_SECONDS = 5
export const MAX_QUESTION_SECONDS = 300

export interface QuizIssue {
  key: string
  params?: Record<string, unknown>
  questionId?: string
  target?: string
}

export interface QuizDraft {
  title: string
  defaultQuestionPoints: number
  defaultSectionIntermissionSeconds: number
  defaultAnswerRevealSeconds: number
  questions: QuizQuestion[]
  sections: GameSection[]
}

function inRange(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max
}

// Values the database refuses. While any is present, autosave waits.
export function getSaveBlockers(quiz: QuizDraft): QuizIssue[] {
  const issues: QuizIssue[] = []

  if (!quiz.title.trim()) {
    issues.push({ key: "gameBuilderView.validation.addQuizTitle" })
  }

  if (
    !inRange(
      quiz.defaultQuestionPoints,
      MIN_QUESTION_POINTS,
      MAX_QUESTION_POINTS,
    )
  ) {
    issues.push({
      key: "gameBuilderView.validation.setDefaultPoints",
      params: { min: MIN_QUESTION_POINTS, max: MAX_QUESTION_POINTS },
    })
  }

  if (
    !inRange(
      quiz.defaultSectionIntermissionSeconds,
      MIN_SECTION_INTERMISSION_SECONDS,
      MAX_SECTION_INTERMISSION_SECONDS,
    )
  ) {
    issues.push({
      key: "gameBuilderView.validation.setDefaultSectionIntermission",
      params: {
        min: MIN_SECTION_INTERMISSION_SECONDS,
        max: MAX_SECTION_INTERMISSION_SECONDS,
      },
    })
  }

  if (
    !inRange(
      quiz.defaultAnswerRevealSeconds,
      MIN_ANSWER_REVEAL_SECONDS,
      MAX_ANSWER_REVEAL_SECONDS,
    )
  ) {
    issues.push({
      key: "gameBuilderView.validation.setDefaultAnswerReveal",
      params: {
        min: MIN_ANSWER_REVEAL_SECONDS,
        max: MAX_ANSWER_REVEAL_SECONDS,
      },
    })
  }

  quiz.sections.forEach((section, index) => {
    if (!section.title.trim()) {
      issues.push({
        key: "gameBuilderView.validation.addSectionTitle",
        params: { number: index + 1 },
      })
    }

    if (
      index > 0 &&
      section.intermissionMode === "timer" &&
      (section.intermissionSeconds == null ||
        !inRange(
          section.intermissionSeconds,
          MIN_SECTION_INTERMISSION_SECONDS,
          MAX_SECTION_INTERMISSION_SECONDS,
        ))
    ) {
      issues.push({
        key: "gameBuilderView.validation.setSectionIntermission",
        params: {
          number: index + 1,
          min: MIN_SECTION_INTERMISSION_SECONDS,
          max: MAX_SECTION_INTERMISSION_SECONDS,
        },
      })
    }
  })

  quiz.questions.forEach((question, index) => {
    const number = index + 1

    if (
      !inRange(
        question.durationSeconds,
        MIN_QUESTION_SECONDS,
        MAX_QUESTION_SECONDS,
      )
    ) {
      issues.push({
        key: "gameBuilderView.validation.setTimer",
        params: { number },
        questionId: question.id,
        target: "question-timer",
      })
    }

    if (!inRange(question.points, MIN_QUESTION_POINTS, MAX_QUESTION_POINTS)) {
      issues.push({
        key: "gameBuilderView.validation.setPoints",
        params: { number, min: MIN_QUESTION_POINTS, max: MAX_QUESTION_POINTS },
        questionId: question.id,
        target: "question-points",
      })
    }
  })

  return issues
}

// What a game needs: the same rules as private.game_is_ready. The quiz saves
// without them; only starting a game waits.
export function getReadinessIssues(
  quiz: Pick<QuizDraft, "questions">,
): QuizIssue[] {
  const issues: QuizIssue[] = []

  if (!quiz.questions.length) {
    issues.push({ key: "gameBuilderView.validation.addQuestion" })
  }

  quiz.questions.forEach((question, index) => {
    const number = index + 1
    const add = (key: string, target: string) =>
      issues.push({ key, params: { number }, questionId: question.id, target })

    if (!question.prompt.trim()) {
      add("gameBuilderView.validation.addQuestionText", "question-prompt")
    }

    if (question.options.length !== 4) {
      add("gameBuilderView.validation.needsAnswers", "answers-heading")
    } else if (question.options.some((option) => !option.text.trim())) {
      add("gameBuilderView.validation.fillAnswers", "empty-answer")
    }

    if (
      !question.options.some((option) => option.id === question.correctOptionId)
    ) {
      add("gameBuilderView.validation.pickCorrect", "correct-answer")
    }
  })

  return issues
}
