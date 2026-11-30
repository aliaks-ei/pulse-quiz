import { defineStore } from "pinia"
import { computed, ref } from "vue"

import { i18n, translate } from "@/i18n"
import { defaultAppLocale, type AppLocale } from "@/i18n/locale"
import { computeSourceHash } from "@/lib/localized"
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
  const primaryLocale = ref<AppLocale>(defaultAppLocale)
  const titleI18n = ref<I18nMap>({})
  const activeLocale = ref<AppLocale>(defaultAppLocale)
  const defaultQuestionPoints = ref(DEFAULT_QUESTION_POINTS)
  const defaultSectionIntermissionSeconds = ref(
    DEFAULT_SECTION_INTERMISSION_SECONDS,
  )
  const defaultAnswerRevealSeconds = ref(DEFAULT_ANSWER_REVEAL_SECONDS)
  const manualQuestionAdvance = ref(false)
  const questions = ref<QuizQuestion[]>([])
  const sections = ref<GameSection[]>([])
  const isSaving = ref(false)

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
    if (!game) {
      id.value = ""
      title.value = ""
      primaryLocale.value = defaultAppLocale
      titleI18n.value = {}
      activeLocale.value = defaultAppLocale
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
    primaryLocale.value = game.primaryLocale
    titleI18n.value = game.titleI18n
    activeLocale.value = game.primaryLocale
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

  const hasAnyTranslation = computed(() => {
    if (Object.keys(titleI18n.value).length > 0) return true
    if (sections.value.some((section) => Object.keys(section.titleI18n).length))
      return true

    return questions.value.some(
      (question) =>
        Object.keys(question.promptI18n).length > 0 ||
        Object.keys(question.revealTextI18n).length > 0 ||
        question.options.some((option) => Object.keys(option.textI18n).length),
    )
  })

  function withTranslation(
    map: I18nMap,
    locale: AppLocale,
    translatedText: string,
    sourceText: string,
  ): I18nMap {
    return {
      ...map,
      [locale]: {
        text: translatedText,
        sourceHash: computeSourceHash(sourceText),
      },
    }
  }

  function applyTranslations(
    targetLocale: AppLocale,
    results: Array<{ id: string; text: string }>,
  ) {
    for (const { id: resultId, text: translatedText } of results) {
      const [kind, uuid, field] = resultId.split(":")

      if (kind === "game" && uuid === "title") {
        titleI18n.value = withTranslation(
          titleI18n.value,
          targetLocale,
          translatedText,
          title.value,
        )
        continue
      }

      if (kind === "section") {
        const index = sections.value.findIndex((section) => section.id === uuid)
        if (index === -1) continue

        const section = sections.value[index]
        sections.value[index] = {
          ...section,
          titleI18n: withTranslation(
            section.titleI18n,
            targetLocale,
            translatedText,
            section.title,
          ),
        }
        continue
      }

      if (kind === "question") {
        const index = questions.value.findIndex(
          (question) => question.id === uuid,
        )
        if (index === -1) continue

        const question = questions.value[index]
        if (field === "prompt") {
          questions.value[index] = {
            ...question,
            promptI18n: withTranslation(
              question.promptI18n,
              targetLocale,
              translatedText,
              question.prompt,
            ),
          }
        } else if (field === "reveal") {
          questions.value[index] = {
            ...question,
            revealTextI18n: withTranslation(
              question.revealTextI18n,
              targetLocale,
              translatedText,
              question.revealText ?? "",
            ),
          }
        }
        continue
      }

      if (kind === "option") {
        const questionIndex = questions.value.findIndex(
          (question) => question.id === uuid,
        )
        if (questionIndex === -1) continue

        const question = questions.value[questionIndex]
        const optionIndex = question.options.findIndex(
          (option) => option.id === field,
        )
        if (optionIndex === -1) continue

        const options = [...question.options]
        options[optionIndex] = {
          ...options[optionIndex],
          textI18n: withTranslation(
            options[optionIndex].textI18n,
            targetLocale,
            translatedText,
            options[optionIndex].text,
          ),
        }
        questions.value[questionIndex] = { ...question, options }
      }
    }
  }

  function setPrimaryLocale(locale: AppLocale) {
    if (hasAnyTranslation.value) {
      throw new Error(
        "Clear all translations before changing the primary language",
      )
    }

    primaryLocale.value = locale
    activeLocale.value = locale
  }

  function clearTranslation(locale: AppLocale) {
    const stripped = (map: I18nMap) => {
      const next = { ...map }
      delete next[locale]
      return next
    }

    titleI18n.value = stripped(titleI18n.value)
    sections.value = sections.value.map((section) => ({
      ...section,
      titleI18n: stripped(section.titleI18n),
    }))
    questions.value = questions.value.map((question) => ({
      ...question,
      promptI18n: stripped(question.promptI18n),
      revealTextI18n: stripped(question.revealTextI18n),
      options: question.options.map((option) => ({
        ...option,
        textI18n: stripped(option.textI18n),
      })),
    }))
  }

  async function save() {
    isSaving.value = true
    try {
      const gameId = await gameService.saveGame({
        id: id.value,
        title: title.value,
        primaryLocale: primaryLocale.value,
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
    primaryLocale,
    titleI18n,
    activeLocale,
    defaultQuestionPoints,
    defaultSectionIntermissionSeconds,
    defaultAnswerRevealSeconds,
    manualQuestionAdvance,
    questions,
    sections,
    isSaving,
    isValid,
    hasAnyTranslation,
    validationErrors,
    validationIssues,
    reset,
    addQuestion,
    moveQuestion,
    removeQuestion,
    setDefaultQuestionPoints,
    setDefaultAnswerRevealSeconds,
    setManualQuestionAdvance,
    applyTranslations,
    setPrimaryLocale,
    clearTranslation,
    save,
  }
})
