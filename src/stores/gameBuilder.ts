import { defineStore } from "pinia"
import { computed, ref } from "vue"

import { currentAppLocale, i18n, translate } from "@/i18n"
import type { AppLocale } from "@/i18n/locale"
import {
  getReadinessIssues,
  getSaveBlockers,
  type QuizIssue,
} from "@/lib/quizReadiness"
import { getUserFacingError, UserFacingError } from "@/lib/userFacingError"
import {
  gameService,
  withoutMediaUrl,
  type SaveGameInput,
} from "@/services/gameService"
import {
  DEFAULT_ANSWER_REVEAL_SECONDS,
  DEFAULT_QUESTION_POINTS,
  DEFAULT_QUESTION_SECONDS,
  DEFAULT_SECTION_INTERMISSION_SECONDS,
  type I18nMap,
  type Game,
  type GameSection,
  type QuizQuestion,
} from "@/types/domain"

// idle: nothing to save yet. blocked: a value the database refuses.
// conflict: another window saved newer work. live: the quiz is in a game.
export type SaveStatus =
  | "idle"
  | "saving"
  | "saved"
  | "error"
  | "blocked"
  | "conflict"
  | "live"

export interface BuilderIssue {
  message: string
  questionId?: string
  target?: string
}

function toBuilderIssues(issues: QuizIssue[]): BuilderIssue[] {
  return issues.map(({ key, params, questionId, target }) => ({
    message: translate(key, params),
    questionId,
    target,
  }))
}

// What the server stores, without the presigned URLs that change per viewer.
function serialize(input: SaveGameInput) {
  return JSON.stringify({
    ...input,
    questions: input.questions.map((question) => ({
      ...question,
      media: withoutMediaUrl(question.media),
      revealMedia: withoutMediaUrl(question.revealMedia),
    })),
  })
}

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
  // Null until the server has the quiz. The id is chosen here, so a retried
  // first save finds the quiz it created instead of making another.
  const revision = ref<number | null>(null)
  const saveStatus = ref<SaveStatus>("idle")
  const saveErrorMessage = ref<string | null>(null)
  const lastSavedAt = ref<number | null>(null)
  const savedSnapshot = ref<string | null>(null)
  // One per window: lets this window retry a save whose answer was lost.
  const editorId = crypto.randomUUID()
  let running: Promise<void> | null = null
  let rerun = false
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
    saveStatus.value = "idle"
    saveErrorMessage.value = null
    lastSavedAt.value = null
    if (!game) {
      id.value = crypto.randomUUID()
      revision.value = null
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
      // Untouched, a new quiz has nothing to save.
      savedSnapshot.value = serialize(buildInput())
      return
    }

    id.value = game.id
    revision.value = game.revision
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
        // An unfinished quiz may have no right answer yet; keep it unpicked.
        correctOptionId: nextOptions.some(
          (option) => option.id === question.correctOptionId,
        )
          ? question.correctOptionId
          : "",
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
    // A quiz saved with only a name opens on its first, empty question.
    if (!questions.value.length) addQuestion()
    savedSnapshot.value = serialize(buildInput())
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

  function buildInput(): SaveGameInput {
    return {
      id: id.value,
      title: title.value,
      coverKey: coverKey.value,
      primaryLocale:
        revision.value === null ? currentAppLocale.value : primaryLocale.value,
      titleI18n: titleI18n.value,
      defaultQuestionPoints: defaultQuestionPoints.value,
      defaultSectionIntermissionSeconds:
        defaultSectionIntermissionSeconds.value,
      defaultAnswerRevealSeconds: defaultAnswerRevealSeconds.value,
      manualQuestionAdvance: manualQuestionAdvance.value,
      questions: questions.value,
      sections: sections.value,
    }
  }

  const snapshot = computed(() => serialize(buildInput()))
  const isDirty = computed(() => snapshot.value !== savedSnapshot.value)
  const isCreated = computed(() => revision.value !== null)
  const blockerIssues = computed(() => {
    // Recompute the messages when the locale changes.
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    i18n.global.locale
    return toBuilderIssues(getSaveBlockers(buildInput()))
  })
  const readinessIssues = computed(() => {
    // eslint-disable-next-line @typescript-eslint/no-unused-expressions
    i18n.global.locale
    return toBuilderIssues(getReadinessIssues({ questions: questions.value }))
  })
  const isReady = computed(
    () => !blockerIssues.value.length && !readinessIssues.value.length,
  )
  // Stopped until the host acts: another window, or a live game.
  const isStopped = computed(
    () => saveStatus.value === "conflict" || saveStatus.value === "live",
  )

  async function saveOnce() {
    if (blockerIssues.value.length) {
      saveStatus.value = "blocked"
      return
    }

    const input = buildInput()
    const body = serialize(input)
    if (body === savedSnapshot.value) {
      if (saveStatus.value !== "saved" && isCreated.value) {
        saveStatus.value = "saved"
      }
      return
    }

    isSaving.value = true
    saveStatus.value = "saving"
    try {
      const saved = await gameService.saveGame(input, {
        baseRevision: revision.value,
        editorId,
      })
      revision.value = saved.revision
      savedSnapshot.value = body
      lastSavedAt.value = Date.now()
      saveErrorMessage.value = null
      saveStatus.value = "saved"
      void releaseDiscardedMedia()
    } catch (error) {
      const key = error instanceof UserFacingError ? error.key : null
      saveStatus.value =
        key === "gameBuilderView.conflictError"
          ? "conflict"
          : key === "gameBuilderView.liveGameSaveError"
            ? "live"
            : "error"
      saveErrorMessage.value = getUserFacingError(
        error,
        "gameBuilderView.autosaveError",
      )
      throw error
    } finally {
      isSaving.value = false
    }
  }

  // Saves the quiz as it is now. Calls made while a save runs are merged
  // into one more save after it, so saves never overlap or arrive out of order.
  async function save(): Promise<void> {
    if (running) {
      rerun = true
      return running
    }

    running = (async () => {
      try {
        do {
          rerun = false
          await saveOnce()
        } while (rerun && !isStopped.value)
      } finally {
        running = null
      }
    })()
    return running
  }

  // Resumes after the host changed something in a live quiz's game.
  function clearStop() {
    if (saveStatus.value === "live") saveStatus.value = "idle"
  }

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
    revision,
    saveStatus,
    saveErrorMessage,
    lastSavedAt,
    snapshot,
    isDirty,
    isCreated,
    isStopped,
    blockerIssues,
    readinessIssues,
    isReady,
    reset,
    addQuestion,
    moveQuestion,
    removeQuestion,
    discardMedia,
    setDefaultQuestionPoints,
    setDefaultAnswerRevealSeconds,
    setManualQuestionAdvance,
    save,
    clearStop,
  }
})
