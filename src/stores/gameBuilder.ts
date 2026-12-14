import { defineStore } from "pinia"
import { computed, ref } from "vue"

import { currentAppLocale, i18n, translate } from "@/i18n"
import type { AppLocale } from "@/i18n/locale"
import { gameService } from "@/services/gameService"
import {
  DEFAULT_ANSWER_REVEAL_SECONDS,
  DEFAULT_QUESTION_POINTS,
  DEFAULT_QUESTION_SECONDS,
  DEFAULT_SECTION_INTERMISSION_SECONDS,
  MAX_ANSWER_REVEAL_SECONDS,
  type I18nMap,
  MAX_QUESTION_POINTS,
  MAX_SECTION_INTERMISSION_SECONDS,
  MIN_ANSWER_REVEAL_SECONDS,
  MIN_QUESTION_POINTS,
  MIN_SECTION_INTERMISSION_SECONDS,
  type Game,
  type GameSection,
  type QuizQuestion,
} from "@/types/domain"

function createEmptyQuestion(
  position: number,
  sectionId: string,
  points: number,
): QuizQuestion {
  const optionIds = Array.from({ length: 4 }, () => crypto.randomUUID())

  return {
    id: crypto.randomUUID(),
    type: "single_choice",
    sectionId,
    position,
    prompt: "",
    promptI18n: {},
    durationSeconds: DEFAULT_QUESTION_SECONDS,
    points,
    correctOptionId: "",
    media: null,
    revealMedia: null,
    revealText: "",
    revealTextI18n: {},
    options: optionIds.map((id) => ({
      id,
      text: "",
      textI18n: {},
    })),
  }
}

function createEmptySection(position: number): GameSection {
  return {
    id: crypto.randomUUID(),
    title: translate("gameBuilderView.sectionPlaceholder", {
      number: position + 1,
    }),
    titleI18n: {},
    position,
    questionIds: [],
    intermissionMode: "inherit",
    intermissionSeconds: null,
  }
}

export const useGameBuilderStore = defineStore("gameBuilder", () => {
  const id = ref("")
  const title = ref("")
  const coverKey = ref<import("@/lib/quizCover").CoverKey | null>(null)
  // A new quiz is written in the language the app is shown in. An existing
  // quiz keeps the language it was written in.
  const primaryLocale = ref<AppLocale>(currentAppLocale.value)
  const titleI18n = ref<I18nMap>({})
  const defaultQuestionPoints = ref(DEFAULT_QUESTION_POINTS)
  const defaultSectionIntermissionSeconds = ref(
    DEFAULT_SECTION_INTERMISSION_SECONDS,
  )
  const defaultAnswerRevealSeconds = ref(DEFAULT_ANSWER_REVEAL_SECONDS)
  const manualQuestionAdvance = ref(false)
  const questions = ref<QuizQuestion[]>([])
  const sections = ref<GameSection[]>([])
  const isSaving = ref(false)
  // Media the host replaced or removed. The saved quiz still shows it until
  // the next save lands, so it is only handed to the reaper after that.
  const discardedMediaPaths = new Set<string>()

  function syncStructure(
    nextSections: GameSection[],
    nextQuestions: QuizQuestion[],
  ) {
    const questionMap = new Map(
      nextQuestions.map((question) => [question.id, question]),
    )
    let position = 0

    sections.value = nextSections.map((section, index) => ({
      ...section,
      position: index,
      questionIds: section.questionIds.filter((questionId) =>
        questionMap.has(questionId),
      ),
    }))

    questions.value = sections.value.flatMap((section) =>
      section.questionIds
        .map((questionId) => questionMap.get(questionId))
        .filter((question): question is QuizQuestion => question != null)
        .map((question) => ({
          ...question,
          sectionId: section.id,
          position: position++,
        })),
    )
  }

  function reset(game?: Game) {
    discardedMediaPaths.clear()
    if (!game) {
      id.value = ""
      title.value = ""
      coverKey.value = null
      primaryLocale.value = currentAppLocale.value
      titleI18n.value = {}
      defaultQuestionPoints.value = DEFAULT_QUESTION_POINTS
      defaultSectionIntermissionSeconds.value =
        DEFAULT_SECTION_INTERMISSION_SECONDS
      defaultAnswerRevealSeconds.value = DEFAULT_ANSWER_REVEAL_SECONDS
      manualQuestionAdvance.value = false
      const firstSection = createEmptySection(0)
      const firstQuestion = createEmptyQuestion(
        0,
        firstSection.id,
        defaultQuestionPoints.value,
      )
      syncStructure(
        [
          {
            ...firstSection,
            questionIds: [firstQuestion.id],
          },
        ],
        [firstQuestion],
      )
      return
    }

    id.value = game.id
    title.value = game.title
    coverKey.value = game.coverKey ?? null
    primaryLocale.value = game.primaryLocale
    titleI18n.value = game.titleI18n
    defaultQuestionPoints.value = game.defaultQuestionPoints
    defaultSectionIntermissionSeconds.value =
      game.defaultSectionIntermissionSeconds ??
      DEFAULT_SECTION_INTERMISSION_SECONDS
    defaultAnswerRevealSeconds.value =
      game.defaultAnswerRevealSeconds ?? DEFAULT_ANSWER_REVEAL_SECONDS
    manualQuestionAdvance.value = game.manualQuestionAdvance ?? false
    const nextQuestions = game.questions.map((question, index) => {
      const fallbackQuestion = createEmptyQuestion(
        index,
        question.sectionId,
        question.points,
      )
      const nextOptions =
        question.options.length === 4
          ? question.options
          : fallbackQuestion.options.map((option, optionIndex) => ({
              ...option,
              text: question.options[optionIndex]?.text ?? "",
              textI18n: question.options[optionIndex]?.textI18n ?? {},
            }))

      return {
        ...question,
        sectionId: question.sectionId,
        position: index,
        media: question.media ?? null,
        promptI18n: question.promptI18n ?? {},
        revealMedia: question.revealMedia ?? null,
        revealText: question.revealText ?? "",
        revealTextI18n: question.revealTextI18n ?? {},
        points: question.points,
        options: nextOptions.map((option) => ({
          ...option,
          textI18n: option.textI18n ?? {},
        })),
        correctOptionId: nextOptions.some(
          (option) => option.id === question.correctOptionId,
        )
          ? question.correctOptionId
          : nextOptions[0].id,
      }
    })

    const nextSections =
      game.sections.length > 0
        ? game.sections.map((section, index) => ({
            ...section,
            position: index,
            questionIds: section.questionIds.filter((questionId) =>
              nextQuestions.some((question) => question.id === questionId),
            ),
          }))
        : [
            {
              ...createEmptySection(0),
              questionIds: nextQuestions.map((question) => question.id),
            },
          ]

    syncStructure(nextSections, nextQuestions)
  }

  function addQuestion() {
    const lastSection = sections.value.at(-1) ?? createEmptySection(0)
    const nextQuestion = createEmptyQuestion(
      questions.value.length,
      lastSection.id,
      defaultQuestionPoints.value,
    )
    const nextSections = [
      ...sections.value.slice(0, -1),
      {
        ...lastSection,
        questionIds: [...lastSection.questionIds, nextQuestion.id],
      },
    ]
    syncStructure(nextSections, [...questions.value, nextQuestion])
    return nextQuestion.id
  }

  function moveQuestion(questionId: string, direction: -1 | 1) {
    const index = questions.value.findIndex(
      (question) => question.id === questionId,
    )
    const neighbor = questions.value[index + direction]
    if (index < 0 || !neighbor) return

    // Keep the break at the same position in older quizzes with rounds.
    const nextSections = sections.value.map((section) => ({
      ...section,
      questionIds: section.questionIds.map((id) =>
        id === questionId ? neighbor.id : id === neighbor.id ? questionId : id,
      ),
    }))
    syncStructure(nextSections, questions.value)
  }

  function removeQuestion(questionId: string) {
    const remainingQuestions = questions.value.filter(
      (question) => question.id !== questionId,
    )

    if (!remainingQuestions.length) {
      const fallbackSection = sections.value[0] ?? createEmptySection(0)
      const fallbackQuestion = createEmptyQuestion(
        0,
        fallbackSection.id,
        defaultQuestionPoints.value,
      )
      syncStructure(
        [
          {
            ...fallbackSection,
            questionIds: [fallbackQuestion.id],
          },
        ],
        [fallbackQuestion],
      )
      return
    }

    const question = questions.value.find(({ id }) => id === questionId)
    const section = sections.value.find(({ questionIds }) =>
      questionIds.includes(questionId),
    )
    const nextSections = sections.value
      .map((section) => ({
        ...section,
        questionIds: section.questionIds.filter((id) => id !== questionId),
      }))
      .filter((section) => section.questionIds.length > 0)

    syncStructure(nextSections, remainingQuestions)

    if (!question || !section) return

    return () => {
      if (questions.value.some(({ id }) => id === questionId)) return

      const restoredSections = [...sections.value]
      const currentSectionIndex = restoredSections.findIndex(
        ({ id }) => id === section.id,
      )
      if (currentSectionIndex < 0) {
        restoredSections.splice(section.position, 0, {
          ...section,
          questionIds: [questionId],
        })
      } else {
        const currentSection = restoredSections[currentSectionIndex]
        const questionIds = currentSection.questionIds.slice()
        const previousPosition = section.questionIds.indexOf(questionId)
        questionIds.splice(previousPosition, 0, questionId)
        restoredSections[currentSectionIndex] = {
          ...currentSection,
          questionIds,
        }
      }
      syncStructure(restoredSections, [...questions.value, question])
    }
  }

  function setDefaultQuestionPoints(points: number) {
    defaultQuestionPoints.value = points
    questions.value = questions.value.map((question) => ({
      ...question,
      points,
    }))
  }

  function setDefaultAnswerRevealSeconds(seconds: number) {
    defaultAnswerRevealSeconds.value = seconds
  }

  function setManualQuestionAdvance(isManual: boolean) {
    manualQuestionAdvance.value = isManual
  }

  function discardMedia(path: string | null | undefined) {
    if (path) discardedMediaPaths.add(path)
  }

  // Runs after a save, so only media the saved quiz no longer shows is
  // released. The RPC refuses any path a question still references.
  async function releaseDiscardedMedia() {
    const inUse = new Set(
      questions.value.flatMap((question) => [
        question.media?.path,
        question.revealMedia?.path,
      ]),
    )
    const released = [...discardedMediaPaths].filter((path) => !inUse.has(path))
    if (!released.length) return

    try {
      await gameService.deleteUploadedMedia(released)
      for (const path of released) discardedMediaPaths.delete(path)
    } catch {
      // The nightly retention job marks unreferenced media anyway.
    }
  }

  async function save() {
    isSaving.value = true
    try {
      const gameId = await gameService.saveGame({
        id: id.value,
        title: title.value,
        coverKey: coverKey.value,
        primaryLocale: id.value ? primaryLocale.value : currentAppLocale.value,
        titleI18n: titleI18n.value,
        defaultQuestionPoints: defaultQuestionPoints.value,
        defaultSectionIntermissionSeconds:
          defaultSectionIntermissionSeconds.value,
        defaultAnswerRevealSeconds: defaultAnswerRevealSeconds.value,
        manualQuestionAdvance: manualQuestionAdvance.value,
        questions: questions.value,
        sections: sections.value,
      })

      id.value = gameId
      void releaseDiscardedMedia()
      return gameId
    } finally {
      isSaving.value = false
    }
  }

  const validationIssues = computed(() => {
    // Reactivity hook: recompute validation messages when the locale changes.
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    i18n.global.locale
    const issues: { message: string; questionId?: string; target?: string }[] =
      []
    const addError = (message: string) => issues.push({ message })

    if (!title.value.trim()) {
      addError(translate("gameBuilderView.validation.addQuizTitle"))
    }

    if (!questions.value.length) {
      addError(translate("gameBuilderView.validation.addQuestion"))
    }

    if (
      defaultQuestionPoints.value < MIN_QUESTION_POINTS ||
      defaultQuestionPoints.value > MAX_QUESTION_POINTS
    ) {
      addError(
        translate("gameBuilderView.validation.setDefaultPoints", {
          min: MIN_QUESTION_POINTS,
          max: MAX_QUESTION_POINTS,
        }),
      )
    }

    if (
      defaultSectionIntermissionSeconds.value <
        MIN_SECTION_INTERMISSION_SECONDS ||
      defaultSectionIntermissionSeconds.value > MAX_SECTION_INTERMISSION_SECONDS
    ) {
      addError(
        translate("gameBuilderView.validation.setDefaultSectionIntermission", {
          min: MIN_SECTION_INTERMISSION_SECONDS,
          max: MAX_SECTION_INTERMISSION_SECONDS,
        }),
      )
    }

    if (
      defaultAnswerRevealSeconds.value < MIN_ANSWER_REVEAL_SECONDS ||
      defaultAnswerRevealSeconds.value > MAX_ANSWER_REVEAL_SECONDS
    ) {
      addError(
        translate("gameBuilderView.validation.setDefaultAnswerReveal", {
          min: MIN_ANSWER_REVEAL_SECONDS,
          max: MAX_ANSWER_REVEAL_SECONDS,
        }),
      )
    }

    sections.value.forEach((section, index) => {
      if (!section.title.trim()) {
        addError(
          translate("gameBuilderView.validation.addSectionTitle", {
            number: index + 1,
          }),
        )
      }

      if (section.questionIds.length === 0) {
        addError(
          translate("gameBuilderView.validation.addSectionQuestion", {
            number: index + 1,
          }),
        )
      }

      if (
        index > 0 &&
        section.intermissionMode === "timer" &&
        (section.intermissionSeconds == null ||
          section.intermissionSeconds < MIN_SECTION_INTERMISSION_SECONDS ||
          section.intermissionSeconds > MAX_SECTION_INTERMISSION_SECONDS)
      ) {
        addError(
          translate("gameBuilderView.validation.setSectionIntermission", {
            number: index + 1,
            min: MIN_SECTION_INTERMISSION_SECONDS,
            max: MAX_SECTION_INTERMISSION_SECONDS,
          }),
        )
      }
    })

    questions.value.forEach((question, index) => {
      const addQuestionError = (target: string, message: string) =>
        issues.push({ message, questionId: question.id, target })
      if (!question.prompt.trim()) {
        addQuestionError(
          "question-prompt",
          translate("gameBuilderView.validation.addQuestionText", {
            number: index + 1,
          }),
        )
      }

      if (question.durationSeconds < 5 || question.durationSeconds > 300) {
        addQuestionError(
          "question-timer",
          translate("gameBuilderView.validation.setTimer", {
            number: index + 1,
          }),
        )
      }

      if (
        question.points < MIN_QUESTION_POINTS ||
        question.points > MAX_QUESTION_POINTS
      ) {
        addQuestionError(
          "question-points",
          translate("gameBuilderView.validation.setPoints", {
            number: index + 1,
            min: MIN_QUESTION_POINTS,
            max: MAX_QUESTION_POINTS,
          }),
        )
      }

      if (question.options.length !== 4) {
        addQuestionError(
          "answers-heading",
          translate("gameBuilderView.validation.needsAnswers", {
            number: index + 1,
          }),
        )
      }

      if (question.options.some((option) => !option.text.trim())) {
        addQuestionError(
          "empty-answer",
          translate("gameBuilderView.validation.fillAnswers", {
            number: index + 1,
          }),
        )
      }

      if (
        !question.options.some(
          (option) => option.id === question.correctOptionId,
        )
      ) {
        addQuestionError(
          "correct-answer",
          translate("gameBuilderView.validation.pickCorrect", {
            number: index + 1,
          }),
        )
      }
    })

    return issues
  })

  const validationErrors = computed(() =>
    validationIssues.value.map(({ message }) => message),
  )

  const isValid = computed(() => {
    return validationErrors.value.length === 0
  })

  return {
    id,
    title,
    coverKey,
    primaryLocale,
    titleI18n,
    defaultQuestionPoints,
    defaultSectionIntermissionSeconds,
    defaultAnswerRevealSeconds,
    manualQuestionAdvance,
    questions,
    sections,
    isSaving,
    isValid,
    validationErrors,
    validationIssues,
    reset,
    addQuestion,
    moveQuestion,
    removeQuestion,
    discardMedia,
    setDefaultQuestionPoints,
    setDefaultAnswerRevealSeconds,
    setManualQuestionAdvance,
    save,
  }
})
