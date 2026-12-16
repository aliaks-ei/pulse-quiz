<script setup lang="ts">
import QuizCover from "@/components/QuizCover.vue"
import { coverKeys, suggestCover } from "@/lib/quizCover"
import { useDebounceFn, useEventListener } from "@vueuse/core"
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue"
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  CircleAlert,
  LoaderCircle,
  Plus,
  X,
} from "lucide-vue-next"
import { useI18n } from "vue-i18n"
import { onBeforeRouteLeave, useRoute, useRouter } from "vue-router"

import ImageCropDialog from "@/components/gameBuilder/ImageCropDialog.vue"
import VideoTrimDialog from "@/components/gameBuilder/VideoTrimDialog.vue"
import QuestionTracker from "@/components/gameBuilder/QuestionTracker.vue"
import QuestionMediaField from "@/components/gameBuilder/QuestionMediaField.vue"
import PageShell from "@/components/layout/PageShell.vue"
import AnswerMark from "@/components/play/AnswerMark.vue"
import Button from "@/components/ui/Button.vue"
import ConfirmDialog from "@/components/ui/ConfirmDialog.vue"
import Input from "@/components/ui/Input.vue"
import SelectField from "@/components/ui/SelectField.vue"
import Skeleton from "@/components/ui/Skeleton.vue"
import StepProgress from "@/components/ui/StepProgress.vue"
import Textarea from "@/components/ui/Textarea.vue"
import { useMediaSource } from "@/composables/useMediaSource"
import { convertHeicToJpeg, isHeicFile } from "@/lib/heicImage"
import { isCroppableImage } from "@/lib/imageCrop"
import { detectMediaKind } from "@/lib/mediaKind"
import { readMediaDimensions } from "@/lib/mediaDimensions"
import {
  ANSWER_TEXT_MAX_LENGTH,
  QUESTION_PROMPT_MAX_LENGTH,
} from "@/lib/questionLimits"
import { getUserFacingError } from "@/lib/userFacingError"
import { gameService, validateQuestionMediaFile } from "@/services/gameService"
import { useGameBuilderStore } from "@/stores/gameBuilder"
import {
  MAX_ANSWER_REVEAL_SECONDS,
  MAX_QUESTION_POINTS,
  MIN_ANSWER_REVEAL_SECONDS,
  MIN_QUESTION_POINTS,
  type QuestionMedia,
} from "@/types/domain"

const store = useGameBuilderStore()
const route = useRoute()
const router = useRouter()
const isLoadingGame = ref(false)
const loadError = ref<string | null>(null)
const saveError = ref<string | null>(null)
const mediaError = ref<{ key: string; message: string } | null>(null)
const storageUsage = ref<{ usedBytes: number; limitBytes: number } | null>(null)
const activeQuestionId = ref("")
const questionHeading = ref<HTMLHeadingElement | null>(null)
const questionPrompt = ref<HTMLElement | null>(null)
const questionSettings = ref<HTMLDetailsElement | null>(null)
const answerLetters = ["A", "B", "C", "D"]
const pendingRemoval = ref<{ id: string; name: string } | null>(null)
const removedQuestion = ref<{ id: string; restore: () => void } | null>(null)
const mediaPending = ref(new Set<string>())
type MediaField = "media" | "revealMedia"
const localPreviews = ref<
  Record<string, Partial<Record<MediaField, QuestionMedia>>>
>({})
const { t } = useI18n()

const editingGameId = computed(
  () => (route.params.gameId as string | undefined) ?? "",
)
const coverPicker = ref<HTMLDialogElement>()
function chooseCover(key: typeof store.coverKey) {
  store.coverKey = key
  coverPicker.value?.close()
}
// True when the builder opened a saved quiz; a new quiz keeps its wording
// after its first autosave moves the address to /games/:id/edit.
const isEditing = ref(false)
// Set just before that move, so the builder keeps what is on screen.
let adoptedGameId: string | null = null
// A failed autosave tries again on its own, waiting longer each time.
let retryTimer: ReturnType<typeof setTimeout> | null = null
let retryAttempt = 0
// 1: name, 2: one question at a time, 3: check and save.
const step = ref<1 | 2 | 3>(1)
// Choices offered for "time to answer"; 300 is the longest the server allows,
// and the host can always press "Show the answer" sooner.
const TIME_CHOICES = [30, 45, 60, 300] as const
const RECOMMENDED_SECONDS = 45
const activeQuestionIndex = computed(() =>
  Math.max(
    0,
    store.questions.findIndex(
      (question) => question.id === activeQuestionId.value,
    ),
  ),
)
const activeQuestion = computed(
  () => store.questions[activeQuestionIndex.value] ?? null,
)
const missingCorrect = computed(
  () =>
    new Set(
      store.readinessIssues.flatMap((issue) =>
        issue.target === "correct-answer" && issue.questionId
          ? [issue.questionId]
          : [],
      ),
    ),
)
const skippedQuestionId = ref<string>()
watch(
  [activeQuestionId, step],
  ([current, phase], [previous, previousPhase]) => {
    skippedQuestionId.value =
      phase === 2 &&
      previousPhase === 2 &&
      current !== previous &&
      missingCorrect.value.has(previous)
        ? previous
        : undefined
  },
)

const visibleQuestionCount = 5
const firstVisibleQuestion = computed(() =>
  Math.max(
    0,
    Math.min(
      activeQuestionIndex.value - Math.floor(visibleQuestionCount / 2),
      store.questions.length - visibleQuestionCount,
    ),
  ),
)
const nearbyQuestions = computed(() =>
  store.questions.slice(
    firstVisibleQuestion.value,
    firstVisibleQuestion.value + visibleQuestionCount,
  ),
)

async function selectQuestion(id: string, focusId?: string) {
  activeQuestionId.value = id
  await nextTick()
  const heading = questionHeading.value
  if (!heading) return

  const headingTop = heading.getBoundingClientRect().top
  const promptBottom =
    questionPrompt.value?.getBoundingClientRect().bottom ?? headingTop
  const offset = parseFloat(getComputedStyle(heading).scrollMarginTop)
  if (headingTop < offset || promptBottom > window.innerHeight) {
    heading.scrollIntoView({ block: "start" })
  }
  if (!focusId) return
  if (
    (focusId === "question-timer" || focusId === "question-points") &&
    questionSettings.value
  ) {
    questionSettings.value.open = true
  }
  if (focusId === "empty-answer") {
    const option = activeQuestion.value?.options.find(
      ({ text }) => !text.trim(),
    )
    focusId = option ? `answer-${option.id}` : "answers-heading"
  }
  if (focusId === "correct-answer") {
    focusId = `correct-${activeQuestion.value?.options[0]?.id}`
  }
  const target = document.getElementById(focusId) ?? heading
  const bounds = target.getBoundingClientRect()
  if (bounds.top < offset || bounds.bottom > window.innerHeight) {
    target.scrollIntoView({ block: "center" })
  }
  target.focus({ preventScroll: true })
}

async function reviewQuestions() {
  step.value = 3
  await nextTick()
  const heading = document.getElementById("check-quiz-heading")
  heading?.focus({ preventScroll: true })
  heading?.scrollIntoView({ block: "start" })
}

function editQuestionIssue(id: string, target: string) {
  step.value = 2
  void selectQuestion(id, target)
}

const revealPreview = computed(() => previewMedia("revealMedia"))
const { src: revealPreviewSrc, onError: onRevealPreviewError } =
  useMediaSource(revealPreview)
const revealSummary = computed(() => {
  const hasMedia = Boolean(revealPreview.value)
  const hasNote = Boolean(activeQuestion.value?.revealText?.trim())
  if (hasMedia && hasNote) return t("gameBuilderView.revealMediaAndNote")
  if (hasMedia) return t("gameBuilderView.revealMediaAttached")
  if (hasNote) return t("gameBuilderView.revealNoteAdded")
  return t("gameBuilderView.revealOptional")
})

const STORAGE_WARNING_RATIO = 0.8

// Only surfaced once the account is close to its limit, so a host who is
// nowhere near the cap never sees a meter they do not need.
const storageWarning = computed(() => {
  const usage = storageUsage.value
  if (!usage || usage.limitBytes <= 0) return null
  if (usage.usedBytes < usage.limitBytes * STORAGE_WARNING_RATIO) return null

  return t("gameBuilderView.storageWarning", {
    used: formatMegabytes(usage.usedBytes),
    limit: formatMegabytes(usage.limitBytes),
  })
})

function formatMegabytes(bytes: number) {
  return Math.round(bytes / 1024 / 1024)
}

async function refreshStorageUsage() {
  try {
    const entitlements = await gameService.getMyEntitlements()
    storageUsage.value = entitlements.maxStorageBytes
      ? {
          usedBytes: entitlements.usedStorageBytes,
          limitBytes: entitlements.maxStorageBytes,
        }
      : null
  } catch {
    storageUsage.value = null
  }
}

onMounted(refreshStorageUsage)

watch(
  editingGameId,
  async (gameId) => {
    if (gameId && gameId === adoptedGameId) {
      adoptedGameId = null
      return
    }
    adoptedGameId = null
    clearRetry()
    loadError.value = null
    saveError.value = null
    localPreviews.value = {}
    mediaError.value = null
    pendingRemoval.value = null
    removedQuestion.value = null

    isEditing.value = Boolean(gameId)
    if (isEditing.value) {
      isLoadingGame.value = true

      try {
        const game = await gameService.getGame(editingGameId.value)
        store.reset(game)
        activeQuestionId.value = store.questions[0]?.id ?? ""
        step.value = 2
      } catch (error) {
        loadError.value = getUserFacingError(error, "gameBuilderView.loadError")
      } finally {
        isLoadingGame.value = false
      }

      return
    }

    store.reset()
    activeQuestionId.value = store.questions[0]?.id ?? ""
    step.value = 1
  },
  { immediate: true },
)

watch(
  () => store.questions.map((question) => question.id),
  (questionIds) => {
    if (!questionIds.length) {
      activeQuestionId.value = ""
      return
    }

    if (!questionIds.includes(activeQuestionId.value)) {
      activeQuestionId.value = questionIds[0]
    }
  },
  { immediate: true },
)

function mediaErrorFor(questionId: string, field: MediaField) {
  return mediaError.value?.key === `${questionId}:${field}`
    ? mediaError.value.message
    : undefined
}

function mediaBusy(questionId: string, field?: MediaField) {
  return field
    ? mediaPending.value.has(`${questionId}:${field}`)
    : mediaPending.value.has(`${questionId}:media`) ||
        mediaPending.value.has(`${questionId}:revealMedia`)
}

type MediaEditor = "crop" | "trim"
const mediaEdit = ref<{
  editor: MediaEditor
  file: File
  resolve: (file: File | null) => void
} | null>(null)

function editorFor(file: File): MediaEditor | null {
  if (isCroppableImage(file)) return "crop"
  if (detectMediaKind(file) === "video") return "trim"
  return null
}

/** Asks the author to crop or cut the file; null means they cancelled. */
function requestEdit(editor: MediaEditor, file: File) {
  return new Promise<File | null>((resolve) => {
    mediaEdit.value = { editor, file, resolve }
  })
}

function finishEdit(file: File | null) {
  mediaEdit.value?.resolve(file)
  mediaEdit.value = null
}

function fileFor(editor: MediaEditor) {
  return mediaEdit.value?.editor === editor ? mediaEdit.value.file : null
}

async function replaceMedia(
  questionId: string,
  field: MediaField,
  event: Event,
) {
  const input = event.target as HTMLInputElement
  const picked = input.files?.[0]
  input.value = ""
  if (!picked || mediaBusy(questionId, field)) return

  mediaError.value = null
  const key = `${questionId}:${field}`
  mediaPending.value.add(key)
  let file: File
  try {
    // Browsers other than Safari cannot show HEIC, so iPhone photos are
    // stored as JPEG.
    file = isHeicFile(picked) ? await convertHeicToJpeg(picked) : picked
    const editor = editorFor(file)
    if (editor) {
      const edited = await requestEdit(editor, file)
      if (!edited) {
        mediaPending.value.delete(key)
        return
      }
      file = edited
    }
    validateQuestionMediaFile(file)
  } catch (error) {
    mediaError.value = {
      key,
      message: getUserFacingError(error, "gameBuilderView.uploadError"),
    }
    mediaPending.value.delete(key)
    return
  }

  const previewUrl = URL.createObjectURL(file)
  try {
    const kind = detectMediaKind(file)
    const dimensions = await readMediaDimensions(file, { kind })
    localPreviews.value[questionId] = {
      ...localPreviews.value[questionId],
      [field]: { kind, path: "", publicUrl: previewUrl, ...(dimensions ?? {}) },
    }

    const media = await gameService.uploadQuestionMedia(file)
    const question = store.questions.find(({ id }) => id === questionId)
    if (!question) {
      void gameService.deleteUploadedMedia([media.path])
      return
    }
    const previousPath = question[field]?.path
    question[field] = media

    if (previousPath !== media.path) store.discardMedia(previousPath)
    void refreshStorageUsage()
  } catch (error) {
    mediaError.value = {
      key,
      message: getUserFacingError(error, "gameBuilderView.uploadError"),
    }
  } finally {
    delete localPreviews.value[questionId]?.[field]
    URL.revokeObjectURL(previewUrl)
    mediaPending.value.delete(key)
  }
}

function removeMedia(questionId: string, field: MediaField) {
  if (mediaBusy(questionId, field)) return
  const question = store.questions.find(({ id }) => id === questionId)
  const path = question?.[field]?.path
  if (!question || !path) return

  mediaError.value = null
  question[field] = null
  store.discardMedia(path)
}

function updateCorrectOption(questionIndex: number, optionId: string) {
  store.questions[questionIndex].correctOptionId = optionId
}

function previewMedia(field: MediaField) {
  const question = activeQuestion.value
  return question
    ? (localPreviews.value[question.id]?.[field] ?? question[field])
    : null
}

function updateDefaultQuestionPoints(event: Event) {
  const target = event.target as HTMLInputElement
  store.setDefaultQuestionPoints(Number(target.value))
}

function updateDefaultAnswerReveal(event: Event) {
  const target = event.target as HTMLInputElement
  store.setDefaultAnswerRevealSeconds(Number(target.value))
}

function updateManualQuestionAdvance(event: Event) {
  const target = event.target as HTMLInputElement
  store.setManualQuestionAdvance(target.checked)
}

function askToRemoveQuestion(id = activeQuestionId.value) {
  const question = store.questions.find((candidate) => candidate.id === id)
  if (!question) return
  pendingRemoval.value = {
    id: question.id,
    name: question.prompt.trim() || t("gameBuilderView.untitledQuestion"),
  }
}

function removeActiveQuestion() {
  const pending = pendingRemoval.value
  if (!pending) return
  pendingRemoval.value = null
  const index = store.questions.findIndex(({ id }) => id === pending.id)
  if (index < 0 || store.questions.length <= 1 || mediaBusy(pending.id)) return
  const neighbor = store.questions[index + 1] ?? store.questions[index - 1]
  const wasActive = pending.id === activeQuestionId.value
  const restore = store.removeQuestion(pending.id)
  if (restore) removedQuestion.value = { id: pending.id, restore }
  if (wasActive) void selectQuestion(neighbor.id, "question-heading")
}

function undoQuestionRemoval() {
  const removal = removedQuestion.value
  if (!removal) return
  removal.restore()
  removedQuestion.value = null
  void selectQuestion(removal.id, "question-heading")
}

// Autosave -------------------------------------------------------------------

// A save starts after a short pause in typing, and at least this often while
// the host keeps typing.
const AUTOSAVE_DELAY_MS = 1500
const AUTOSAVE_MAX_WAIT_MS = 10_000
const RETRY_DELAYS_MS = [3_000, 10_000, 30_000]

function clearRetry() {
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
}

function scheduleRetry() {
  clearRetry()
  if (store.saveStatus !== "error") return
  const delay =
    RETRY_DELAYS_MS[Math.min(retryAttempt, RETRY_DELAYS_MS.length - 1)]
  retryAttempt += 1
  retryTimer = setTimeout(() => void saveNow(), delay)
}

async function saveNow() {
  clearRetry()
  if (isLoadingGame.value || loadError.value) return
  if (store.saveStatus === "conflict") return
  try {
    await store.save()
    retryAttempt = 0
  } catch {
    scheduleRetry()
  }
  if (store.isCreated && !editingGameId.value) {
    // A reload now opens the saved quiz instead of an empty one.
    adoptedGameId = store.id
    await router.replace(`/games/${store.id}/edit`)
  }
}

const autosave = useDebounceFn(() => void saveNow(), AUTOSAVE_DELAY_MS, {
  maxWait: AUTOSAVE_MAX_WAIT_MS,
})

watch(
  () => store.snapshot,
  () => {
    if (isLoadingGame.value || !store.isDirty) return
    // A change may be the one that lets a live game's quiz save again.
    store.clearStop()
    void autosave()
  },
)

// Hidden tabs can be closed or frozen without notice, so save at once.
useEventListener(document, "visibilitychange", () => {
  if (document.visibilityState === "hidden" && store.isDirty) void saveNow()
})
useEventListener(window, "pagehide", () => {
  if (store.isDirty) void saveNow()
})
useEventListener(window, "online", () => {
  if (store.saveStatus === "error") void saveNow()
})

// Work that a reload or a closed tab would lose.
const hasUnsavedWork = computed(
  () => store.isDirty || store.isSaving || mediaPending.value.size > 0,
)

// Listening to beforeunload keeps the page out of the back/forward cache, so
// the listener is there only while there is work to lose.
function warnBeforeUnload(event: BeforeUnloadEvent) {
  if (store.isDirty) void saveNow()
  event.preventDefault()
  // Older browsers show the prompt only when returnValue is set.
  event.returnValue = ""
}
watch(
  hasUnsavedWork,
  (unsaved) => {
    if (unsaved) window.addEventListener("beforeunload", warnBeforeUnload)
    else window.removeEventListener("beforeunload", warnBeforeUnload)
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  window.removeEventListener("beforeunload", warnBeforeUnload)
  clearRetry()
})

const leaveRequest = ref<((leave: boolean) => void) | null>(null)

onBeforeRouteLeave(async (to) => {
  if (to.path === `/games/${store.id}/edit`) return true
  if (store.isDirty && !store.isStopped) await saveNow()
  if (!hasUnsavedWork.value) return true
  return new Promise<boolean>((resolve) => {
    leaveRequest.value = resolve
  })
})

function answerLeave(leave: boolean) {
  leaveRequest.value?.(leave)
  leaveRequest.value = null
}

const saveStatusText = computed(() => {
  if (store.saveStatus === "conflict") return t("gameBuilderView.conflictError")
  if (store.saveStatus === "live") return t("gameBuilderView.liveGameSaveError")
  if (store.blockerIssues.length && (store.isDirty || !store.isCreated)) {
    return store.isCreated || store.title.trim()
      ? t("gameBuilderView.autosaveBlocked", {
          reason: store.blockerIssues[0].message,
        })
      : t("gameBuilderView.autosaveNeedsName")
  }
  if (store.saveStatus === "error") {
    return store.saveErrorMessage ?? t("gameBuilderView.autosaveError")
  }
  if (store.isSaving || store.isDirty) return t("common.saving")
  return store.isCreated ? t("gameBuilderView.autosaveSaved") : ""
})
const saveStatusTone = computed(() => {
  if (store.saveStatus === "conflict" || store.saveStatus === "live")
    return "error"
  if (store.saveStatus === "error") return "error"
  if (store.blockerIssues.length && (store.isDirty || !store.isCreated))
    return "warn"
  if (store.isSaving || store.isDirty) return "busy"
  return "ok"
})

function reloadPage() {
  window.location.reload()
}

async function finish() {
  saveError.value = null
  if (store.blockerIssues.length || mediaPending.value.size) return
  await saveNow()
  if (store.isDirty || !store.isCreated) {
    saveError.value =
      store.saveErrorMessage ?? t("gameBuilderView.autosaveError")
    return
  }
  await router.push(`/games/${store.id}`)
}

const commonDuration = computed(() => {
  const durations = new Set(
    store.questions.map((question) => question.durationSeconds),
  )
  return durations.size === 1 ? [...durations][0] : null
})

function setAllDurations(seconds: number) {
  for (const question of store.questions) question.durationSeconds = seconds
}

function addNextQuestion() {
  const duration = commonDuration.value
  void selectQuestion(store.addQuestion(), "question-prompt")
  if (duration !== null && activeQuestion.value) {
    activeQuestion.value.durationSeconds = duration
  }
}

function moveActiveQuestion(direction: -1 | 1) {
  if (!activeQuestion.value) return
  store.moveQuestion(activeQuestion.value.id, direction)
}

function updateQuestionDuration(event: Event) {
  if (!activeQuestion.value) return
  activeQuestion.value.durationSeconds = Number(
    (event.target as HTMLInputElement).value,
  )
}

function updateQuestionPoints(event: Event) {
  if (!activeQuestion.value) return
  activeQuestion.value.points = Number((event.target as HTMLInputElement).value)
}
</script>

<template>
  <PageShell class="max-w-host">
    <div
      v-if="isLoadingGame"
      class="grid gap-5"
      role="status"
      :aria-label="t('common.loading')"
    >
      <Skeleton width="16rem" height="1.25rem" />
      <div
        class="grid gap-6 md:grid-cols-[15rem_minmax(0,1fr)] xl:grid-cols-[minmax(15rem,1fr)_minmax(0,3fr)] xl:gap-8"
      >
        <div class="hidden gap-2 md:grid">
          <Skeleton v-for="index in 5" :key="index" height="2.75rem" />
        </div>
        <div class="grid gap-4">
          <Skeleton width="60%" height="2.5rem" />
          <Skeleton height="5rem" rounded="lg" />
          <div class="grid gap-3 md:grid-cols-2">
            <Skeleton
              v-for="index in 4"
              :key="index"
              height="6rem"
              rounded="lg"
            />
          </div>
        </div>
      </div>
    </div>

    <p v-else-if="loadError" role="alert" class="notice notice-error">
      {{ loadError }}
    </p>

    <div v-else>
      <StepProgress
        :current="step"
        :total="3"
        :label="t(`gameBuilderView.step${step}Name`)"
      />
      <p
        class="mt-2 flex min-h-6 flex-wrap items-center gap-x-2 gap-y-1 text-[0.95rem] font-bold"
        :class="{
          'text-success-text': saveStatusTone === 'ok',
          'text-muted-foreground': saveStatusTone === 'busy',
          'text-warning-text': saveStatusTone === 'warn',
          'text-destructive': saveStatusTone === 'error',
        }"
        role="status"
      >
        <template v-if="saveStatusText">
          <LoaderCircle
            v-if="saveStatusTone === 'busy'"
            class="size-4 shrink-0 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
          <Check
            v-else-if="saveStatusTone === 'ok'"
            class="size-4 shrink-0"
            aria-hidden="true"
          />
          <CircleAlert v-else class="size-4 shrink-0" aria-hidden="true" />
          <span>{{ saveStatusText }}</span>
          <button
            v-if="store.saveStatus === 'error'"
            type="button"
            class="link-button"
            @click="saveNow"
          >
            {{ t("gameBuilderView.autosaveRetry") }}
          </button>
          <button
            v-if="store.saveStatus === 'conflict'"
            type="button"
            class="link-button"
            @click="reloadPage"
          >
            {{ t("gameBuilderView.reload") }}
          </button>
        </template>
      </p>

      <!-- Step 1: name -->
      <section
        v-if="step === 1"
        class="mt-4 grid max-w-[36rem] gap-5 xl:max-w-[44rem]"
      >
        <h1 class="app-title font-extrabold text-foreground">
          {{
            isEditing
              ? t("gameBuilderView.editTitle")
              : t("gameBuilderView.newTitle")
          }}
        </h1>
        <div class="grid gap-1.5">
          <label for="quiz-title" class="field-label">
            {{ t("gameBuilderView.quizTitle") }}
          </label>
          <p id="quiz-title-hint" class="field-hint">
            {{ t("gameBuilderView.quizTitleHint") }}
          </p>
          <Input
            id="quiz-title"
            v-model="store.title"
            aria-describedby="quiz-title-hint"
          />
        </div>

        <button
          type="button"
          aria-haspopup="dialog"
          class="flex items-center gap-4 rounded-xl border-2 border-field bg-white p-3 text-left"
          @click="coverPicker?.showModal()"
        >
          <QuizCover
            :cover="store.coverKey ?? suggestCover(store.title, store.id)"
            class="size-16"
          />
          <span
            ><b>{{ t("gameBuilderView.cover") }}</b
            ><br /><span class="font-bold text-primary underline">{{
              t("joinView.change")
            }}</span></span
          >
        </button>
        <dialog
          ref="coverPicker"
          class="m-auto w-[min(94vw,34rem)] max-h-[90svh] rounded-2xl bg-background p-4 text-foreground backdrop:bg-black/50"
          aria-labelledby="cover-title"
        >
          <h2 id="cover-title" class="mb-3 text-xl font-bold">
            {{ t("gameBuilderView.cover") }}
          </h2>
          <Button
            block
            variant="secondary"
            :aria-pressed="!store.coverKey"
            @click="chooseCover(null)"
            >{{ t("gameBuilderView.autoCover") }}</Button
          >
          <div class="my-4 grid grid-cols-4 gap-3 sm:grid-cols-6">
            <button
              v-for="key in coverKeys"
              :key="key"
              type="button"
              class="rounded-xl aria-pressed:outline-3 aria-pressed:outline-primary"
              :aria-pressed="key === store.coverKey"
              :aria-label="t('covers.' + key)"
              :title="t('covers.' + key)"
              @click="chooseCover(key)"
            >
              <QuizCover class="w-full" :cover="key" />
            </button>
          </div>
          <Button block variant="ghost" @click="coverPicker?.close()">{{
            t("common.cancel")
          }}</Button>
        </dialog>
        <div class="grid gap-3 sm:flex sm:flex-wrap sm:justify-end">
          <Button size="lg" @click="step = 2">
            {{ t("gameBuilderView.toQuestions") }}
            <ArrowRight class="size-5" aria-hidden="true" />
          </Button>
        </div>
      </section>

      <section v-else-if="step === 2" class="mt-4 grid gap-4">
        <header
          class="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-b-2 border-warm-border pb-4"
        >
          <div>
            <h1 class="app-title">{{ t("gameBuilderView.yourQuestions") }}</h1>
            <p class="field-hint mt-1">
              {{ t("gameBuilderView.questionCount", store.questions.length) }}
            </p>
          </div>
          <div class="grid w-full gap-2 sm:flex sm:w-auto sm:flex-wrap">
            <Button variant="secondary" @click="reviewQuestions">
              {{ t("gameBuilderView.reviewQuestions") }}
            </Button>
            <Button @click="addNextQuestion">
              <Plus class="size-5 shrink-0" aria-hidden="true" />
              {{ t("common.addQuestion") }}
            </Button>
          </div>
        </header>

        <QuestionTracker
          v-if="activeQuestion && store.questions.length > 1"
          :questions="store.questions"
          :active-id="activeQuestion.id"
          :missing="missingCorrect"
          :skipped-id="skippedQuestionId"
          @select="selectQuestion"
        />

        <div class="question-panes grid min-w-0 gap-4 xl:gap-6">
          <nav
            v-if="activeQuestion"
            class="question-rail sticky top-[var(--app-header-height)] z-10 grid min-w-0 gap-3 bg-background py-2"
            :aria-label="t('gameBuilderView.questions')"
          >
            <label class="grid min-w-0 gap-1 font-bold">
              {{ t("gameBuilderView.goToQuestion") }}
              <SelectField
                :model-value="activeQuestion.id"
                @update:model-value="selectQuestion($event, 'question-heading')"
              >
                <option
                  v-for="(question, index) in store.questions"
                  :key="question.id"
                  :value="question.id"
                >
                  {{ index + 1 }}.
                  {{ missingCorrect.has(question.id) ? "⚠" : "" }}
                  {{ question.prompt || t("gameBuilderView.untitledQuestion") }}
                </option>
              </SelectField>
            </label>

            <ol
              class="nearby-questions hidden gap-1"
              :start="firstVisibleQuestion + 1"
            >
              <li
                v-for="(question, index) in nearbyQuestions"
                :key="question.id"
                class="group/item relative flex items-stretch rounded-[0.6rem] border-2"
                :class="
                  question.id === activeQuestion.id
                    ? 'border-primary bg-secondary'
                    : 'border-transparent hover:bg-muted'
                "
              >
                <button
                  type="button"
                  class="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-[0.45rem] py-2 pr-1 pl-2 text-left font-bold leading-snug focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  :aria-current="
                    question.id === activeQuestion.id ? 'step' : undefined
                  "
                  @click="
                    selectQuestion(
                      question.id,
                      $event.detail === 0 ? 'question-heading' : undefined,
                    )
                  "
                >
                  <span
                    class="min-w-[2ch] shrink-0 tabular-nums text-[color:var(--text-muted)]"
                  >
                    {{ firstVisibleQuestion + index + 1 }}
                  </span>
                  <span class="min-w-0"
                    ><span class="line-clamp-2 [overflow-wrap:anywhere]">
                      {{
                        question.prompt || t("gameBuilderView.untitledQuestion")
                      }}
                    </span>
                    <span
                      v-if="missingCorrect.has(question.id)"
                      :class="{
                        'question-reminder': question.id === skippedQuestionId,
                      }"
                      class="mt-1 flex items-center gap-1 text-sm text-warning-text"
                      ><CircleAlert
                        class="size-4 shrink-0"
                        aria-hidden="true"
                      />{{ t("gameBuilderView.noCorrect") }}</span
                    ></span
                  >
                </button>
                <button
                  v-if="store.questions.length > 1"
                  type="button"
                  class="m-1 grid size-10 shrink-0 place-items-center self-center rounded-md text-[color:var(--text-muted)] hover:bg-danger-surface hover:text-destructive focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-40"
                  :disabled="mediaBusy(question.id)"
                  :aria-label="
                    t('gameBuilderView.removeQuestionNumber', {
                      number: firstVisibleQuestion + index + 1,
                    })
                  "
                  @click="askToRemoveQuestion(question.id)"
                >
                  <X class="size-5" aria-hidden="true" />
                </button>
              </li>
            </ol>
          </nav>

          <article
            v-if="activeQuestion"
            aria-labelledby="question-heading"
            class="question-editor panel grid min-w-0 content-start gap-5 px-4 sm:px-5 md:px-6"
          >
            <div>
              <h2
                id="question-heading"
                ref="questionHeading"
                tabindex="-1"
                class="question-heading scroll-mt-[calc(var(--app-header-height)+7rem)] text-[1.65rem] leading-tight font-extrabold focus:outline-none"
              >
                {{
                  t("gameBuilderView.questionOf", {
                    current: activeQuestionIndex + 1,
                    total: store.questions.length,
                  })
                }}
              </h2>
            </div>

            <div
              v-if="removedQuestion"
              class="notice notice-ok flex-wrap items-center justify-between"
            >
              <span role="status">{{
                t("gameBuilderView.questionRemoved")
              }}</span>
              <Button variant="secondary" @click="undoQuestionRemoval">
                {{ t("gameBuilderView.undoRemoval") }}
              </Button>
            </div>

            <div
              class="question-fields grid min-w-0 items-start gap-4"
              :class="{
                'question-fields-with-preview':
                  previewMedia('media')?.publicUrl &&
                  previewMedia('media')?.kind !== 'audio',
              }"
            >
              <div ref="questionPrompt" class="grid min-w-0 gap-2">
                <label for="question-prompt" class="field-label">
                  {{ t("gameBuilderView.questionLabel") }}
                </label>
                <Textarea
                  id="question-prompt"
                  v-model="activeQuestion.prompt"
                  :rows="2"
                  :maxlength="QUESTION_PROMPT_MAX_LENGTH"
                  :placeholder="t('gameBuilderView.questionPlaceholder')"
                />
                <p
                  v-if="
                    activeQuestion.prompt.length >
                    QUESTION_PROMPT_MAX_LENGTH * 0.8
                  "
                  class="field-hint text-right tabular-nums"
                  aria-live="polite"
                >
                  {{ activeQuestion.prompt.length }} /
                  {{ QUESTION_PROMPT_MAX_LENGTH }}
                </p>
              </div>
              <QuestionMediaField
                :key="activeQuestion.id"
                :title="t('gameBuilderView.questionMediaTitle')"
                :media="previewMedia('media')"
                :has-media="Boolean(activeQuestion.media)"
                :busy="mediaBusy(activeQuestion.id, 'media')"
                :error="mediaErrorFor(activeQuestion.id, 'media')"
                :add-label="t('gameBuilderView.addQuestionMedia')"
                :preview-alt="t('gameBuilderView.questionMediaPreviewAlt')"
                @select="replaceMedia(activeQuestion.id, 'media', $event)"
                @remove="removeMedia(activeQuestion.id, 'media')"
              />
            </div>

            <fieldset
              class="question-answers min-w-0"
              aria-describedby="answers-hint"
            >
              <legend
                id="answers-heading"
                tabindex="-1"
                class="text-[1.25rem] font-extrabold"
              >
                {{ t("gameBuilderView.answersTitle") }}
              </legend>
              <div class="answer-guide mb-2 grid items-end gap-2 text-sm">
                <p id="answers-hint" class="field-hint">
                  <span
                    v-if="
                      missingCorrect.has(activeQuestion.id) &&
                      activeQuestion.options.every((option) =>
                        option.text.trim(),
                      )
                    "
                    class="inline-flex items-center gap-1 rounded-md bg-warning-surface px-2 py-1 font-bold text-warning-text"
                    ><CircleAlert
                      class="size-4 shrink-0"
                      aria-hidden="true"
                    />{{ t("gameBuilderView.pickAnswer") }}</span
                  >
                  <template v-else>{{
                    t("gameBuilderView.answersLegend")
                  }}</template>
                </p>
                <span
                  aria-hidden="true"
                  class="text-center font-bold text-muted-foreground"
                >
                  {{ t("gameBuilderView.correctAnswer") }}
                </span>
              </div>
              <div class="grid gap-1.5">
                <div
                  v-for="(option, optionIndex) in activeQuestion.options"
                  :key="option.id"
                  class="answer-row grid min-w-0 items-center gap-2 rounded-xl border py-1 pl-1.5"
                  :class="
                    activeQuestion.correctOptionId === option.id
                      ? 'border-success-line bg-success-surface'
                      : 'border-transparent'
                  "
                >
                  <label
                    :for="`answer-${option.id}`"
                    class="grid justify-items-center"
                  >
                    <span class="sr-only">
                      {{
                        t("gameBuilderView.answerLabel", {
                          letter: answerLetters[optionIndex],
                        })
                      }}
                    </span>
                    <AnswerMark
                      :index="optionIndex"
                      class="min-h-[48px] justify-center"
                      aria-hidden="true"
                    />
                  </label>
                  <div
                    class="answer-text grid min-w-0"
                    :data-answer="option.text"
                  >
                    <Textarea
                      :id="`answer-${option.id}`"
                      v-model="option.text"
                      class="answer-textarea min-h-[48px] resize-none overflow-hidden px-2.5! py-2!"
                      :rows="1"
                      :maxlength="ANSWER_TEXT_MAX_LENGTH"
                      :placeholder="
                        t('gameBuilderView.answerPlaceholder', {
                          letter: answerLetters[optionIndex],
                        })
                      "
                    />
                  </div>
                  <label
                    class="grid min-h-[48px] cursor-pointer place-items-center rounded-md hover:bg-secondary has-[:focus-visible]:outline-3 has-[:focus-visible]:-outline-offset-3 has-[:focus-visible]:outline-ring"
                  >
                    <input
                      :id="`correct-${option.id}`"
                      type="radio"
                      class="size-6 cursor-pointer accent-success focus-visible:outline-none"
                      :name="`correct-${activeQuestion.id}`"
                      :checked="activeQuestion.correctOptionId === option.id"
                      :aria-label="
                        t('gameBuilderView.markCorrect', {
                          letter: answerLetters[optionIndex],
                        })
                      "
                      @change="
                        updateCorrectOption(activeQuestionIndex, option.id)
                      "
                    />
                  </label>
                </div>
              </div>
            </fieldset>

            <div class="grid">
              <details
                :key="activeQuestion.id"
                class="group border-t-2 border-warm-border"
              >
                <summary
                  class="flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-md py-2 font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
                >
                  <span>{{ t("gameBuilderView.afterAnswer") }}</span>
                  <span
                    class="ml-auto flex min-w-0 items-center gap-2 text-sm font-semibold leading-tight text-muted-foreground"
                  >
                    <img
                      v-if="
                        revealPreview?.kind === 'image' &&
                        revealPreview.publicUrl
                      "
                      :src="revealPreviewSrc"
                      alt=""
                      loading="lazy"
                      class="hidden h-8 w-6 shrink-0 rounded object-cover min-[360px]:block group-open:hidden"
                      @error="onRevealPreviewError"
                    />
                    {{ revealSummary }}
                  </span>
                  <ChevronDown
                    class="size-5 shrink-0 group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <div class="reveal-fields grid min-w-0 items-start gap-4 pb-4">
                  <QuestionMediaField
                    :title="t('gameBuilderView.revealMediaTitle')"
                    :media="revealPreview"
                    :has-media="Boolean(activeQuestion.revealMedia)"
                    :busy="mediaBusy(activeQuestion.id, 'revealMedia')"
                    :error="mediaErrorFor(activeQuestion.id, 'revealMedia')"
                    :add-label="t('gameBuilderView.addRevealMedia')"
                    :preview-alt="t('gameBuilderView.revealMediaPreviewAlt')"
                    @select="
                      replaceMedia(activeQuestion.id, 'revealMedia', $event)
                    "
                    @remove="removeMedia(activeQuestion.id, 'revealMedia')"
                  />
                  <div class="grid min-w-0 gap-2">
                    <label for="reveal-text" class="field-label">
                      {{ t("gameBuilderView.answerNote") }}
                    </label>
                    <Textarea
                      id="reveal-text"
                      v-model="activeQuestion.revealText"
                      :rows="2"
                      :placeholder="t('gameBuilderView.revealNotePlaceholder')"
                    />
                  </div>
                </div>
              </details>

              <details
                ref="questionSettings"
                :key="activeQuestion.id"
                class="group border-y-2 border-warm-border"
              >
                <summary
                  class="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 rounded-md py-2 font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
                >
                  {{ t("gameBuilderView.questionSettings") }}
                  <ChevronDown
                    class="size-5 shrink-0 group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>
                <div class="grid gap-4 pb-4">
                  <div class="grid gap-4 sm:grid-cols-2">
                    <label class="grid gap-1.5">
                      <span class="field-label">{{
                        t("gameBuilderView.timer")
                      }}</span>
                      <input
                        id="question-timer"
                        :value="activeQuestion.durationSeconds"
                        type="number"
                        min="5"
                        max="300"
                        class="min-h-13 min-w-0 rounded-[0.65rem] border-2 border-field bg-white px-4 text-[1.1rem]"
                        @input="updateQuestionDuration"
                      />
                    </label>
                    <label class="grid gap-1.5">
                      <span class="field-label">{{
                        t("gameBuilderView.questionPoints")
                      }}</span>
                      <input
                        id="question-points"
                        :value="activeQuestion.points"
                        type="number"
                        :min="MIN_QUESTION_POINTS"
                        :max="MAX_QUESTION_POINTS"
                        class="min-h-13 min-w-0 rounded-[0.65rem] border-2 border-field bg-white px-4 text-[1.1rem]"
                        @input="updateQuestionPoints"
                      />
                    </label>
                  </div>
                  <div class="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      :disabled="activeQuestionIndex <= 0"
                      @click="moveActiveQuestion(-1)"
                    >
                      <ArrowUp class="size-5 shrink-0" aria-hidden="true" />
                      {{ t("gameBuilderView.moveUp") }}
                    </Button>
                    <Button
                      variant="secondary"
                      :disabled="
                        activeQuestionIndex >= store.questions.length - 1
                      "
                      @click="moveActiveQuestion(1)"
                    >
                      <ArrowDown class="size-5 shrink-0" aria-hidden="true" />
                      {{ t("gameBuilderView.moveDown") }}
                    </Button>
                    <Button
                      variant="ghost"
                      class="!text-destructive"
                      :disabled="
                        store.questions.length <= 1 ||
                        mediaBusy(activeQuestion.id)
                      "
                      @click="askToRemoveQuestion()"
                    >
                      {{ t("common.removeQuestion") }}
                    </Button>
                  </div>
                </div>
              </details>
            </div>

            <p v-if="storageWarning" role="status" class="notice notice-warn">
              {{ storageWarning }}
            </p>

            <footer class="grid sm:flex sm:justify-end">
              <Button class="min-h-[48px]! px-3!" @click="addNextQuestion">
                <Plus class="size-5 shrink-0" aria-hidden="true" />
                {{ t("common.addQuestion") }}
              </Button>
            </footer>
          </article>
        </div>
        <div
          class="grid gap-3 border-t-2 border-warm-border pt-5 sm:flex sm:flex-wrap sm:items-center sm:justify-between"
        >
          <Button variant="secondary" @click="step = 1">
            <ArrowLeft class="size-5 shrink-0" aria-hidden="true" />
            {{ t("gameBuilderView.backToQuizName") }}
          </Button>
          <Button size="lg" @click="reviewQuestions">
            {{ t("gameBuilderView.reviewQuestions") }}
            <ArrowRight class="size-5 shrink-0" aria-hidden="true" />
          </Button>
        </div>
      </section>

      <!-- Step 3: check and save -->
      <section v-else class="mt-4 grid max-w-[42rem] gap-5 xl:max-w-[54rem]">
        <h1
          id="check-quiz-heading"
          tabindex="-1"
          class="app-title scroll-mt-[calc(var(--app-header-height)+1rem)] font-extrabold text-foreground focus:outline-none"
        >
          {{ t("gameBuilderView.checkTitle") }}
        </h1>

        <div
          v-if="store.blockerIssues.length"
          class="notice notice-error grid gap-2"
          role="alert"
        >
          <p class="font-bold">{{ t("gameBuilderView.blockersTitle") }}</p>
          <ul class="list-disc pl-5">
            <li v-for="issue in store.blockerIssues" :key="issue.message">
              <button
                v-if="issue.questionId && issue.target"
                type="button"
                class="link-button text-left !text-[#7a1f1f]"
                @click="editQuestionIssue(issue.questionId, issue.target)"
              >
                {{ issue.message }}
              </button>
              <span v-else>{{ issue.message }}</span>
            </li>
          </ul>
        </div>
        <div
          v-if="store.readinessIssues.length"
          class="notice notice-warn grid gap-2"
        >
          <p class="font-bold">{{ t("gameBuilderView.readyFirst") }}</p>
          <ul class="list-disc pl-5">
            <li v-for="issue in store.readinessIssues" :key="issue.message">
              <button
                v-if="issue.questionId && issue.target"
                type="button"
                class="link-button text-left !text-warning-text"
                @click="editQuestionIssue(issue.questionId, issue.target)"
              >
                {{ issue.message }}
              </button>
              <span v-else>{{ issue.message }}</span>
            </li>
          </ul>
          <button
            type="button"
            class="link-button justify-self-start !text-warning-text"
            @click="step = 2"
          >
            {{ t("gameBuilderView.backToQuestions") }}
          </button>
        </div>
        <p v-else-if="!store.blockerIssues.length" class="notice notice-ok">
          <Check class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <span>
            {{
              t(
                "gameBuilderView.readyBody",
                {
                  title: store.title,
                  count: store.questions.length,
                },
                store.questions.length,
              )
            }}
          </span>
        </p>

        <fieldset class="grid gap-3">
          <legend class="field-label mb-3">
            {{ t("gameBuilderView.timeQuestion") }}
          </legend>
          <label
            v-for="seconds in TIME_CHOICES"
            :key="seconds"
            class="flex cursor-pointer items-start gap-3 rounded-[0.85rem] border-2 bg-white px-4 py-3.5"
            :class="
              commonDuration === seconds
                ? 'border-primary bg-[#fcf2eb]'
                : 'border-warm-border'
            "
          >
            <span class="choice-control">
              <input
                type="radio"
                name="time-to-answer"
                class="size-6"
                :checked="commonDuration === seconds"
                @change="setAllDurations(seconds)"
              />
            </span>
            <span>
              <b class="text-foreground">
                {{
                  seconds === 300
                    ? t("gameBuilderView.timeLong")
                    : t(
                        "gameBuilderView.timeSeconds",
                        { count: seconds },
                        seconds,
                      )
                }}
              </b>
              <span
                v-if="seconds === RECOMMENDED_SECONDS"
                class="ml-2 rounded-[0.4rem] bg-success-surface px-2 py-0.5 text-[0.9rem] font-bold text-success-text"
              >
                {{ t("gameBuilderView.recommended") }}
              </span>
              <span
                v-if="seconds === RECOMMENDED_SECONDS"
                class="block text-[color:var(--text-muted)]"
              >
                {{ t("gameBuilderView.timeRecommendedBody") }}
              </span>
              <span
                v-if="seconds === 300"
                class="block text-[color:var(--text-muted)]"
              >
                {{ t("gameBuilderView.timeLongBody") }}
              </span>
            </span>
          </label>
          <p v-if="commonDuration === null" class="field-hint">
            {{ t("gameBuilderView.timeMixed") }}
          </p>
        </fieldset>

        <details
          class="group rounded-[0.85rem] border-2 border-warm-border bg-white"
        >
          <summary
            class="flex min-h-13 cursor-pointer list-none items-center gap-2 px-4 font-bold text-foreground [&::-webkit-details-marker]:hidden"
          >
            {{ t("gameBuilderView.moreSettings") }}
            <ChevronDown
              class="ml-auto size-5 transition group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          <div class="grid gap-6 px-4 pb-5">
            <label class="grid gap-1.5">
              <span class="field-label">{{
                t("gameBuilderView.defaultQuestionPoints")
              }}</span>
              <span class="field-hint">{{
                t("gameBuilderView.defaultQuestionPointsBody")
              }}</span>
              <input
                :value="store.defaultQuestionPoints"
                type="number"
                :min="MIN_QUESTION_POINTS"
                :max="MAX_QUESTION_POINTS"
                class="min-h-13 max-w-40 rounded-[0.65rem] border-2 border-field bg-white px-4 text-[1.1rem]"
                @input="updateDefaultQuestionPoints"
              />
            </label>

            <label class="grid gap-1.5">
              <span class="field-label">{{
                t("gameBuilderView.defaultAnswerReveal")
              }}</span>
              <span class="field-hint">{{
                t("gameBuilderView.defaultAnswerRevealBody")
              }}</span>
              <input
                :value="store.defaultAnswerRevealSeconds"
                type="number"
                :min="MIN_ANSWER_REVEAL_SECONDS"
                :max="MAX_ANSWER_REVEAL_SECONDS"
                class="min-h-13 max-w-40 rounded-[0.65rem] border-2 border-field bg-white px-4 text-[1.1rem]"
                @input="updateDefaultAnswerReveal"
              />
            </label>

            <label class="flex cursor-pointer items-start gap-3">
              <span class="choice-control">
                <input
                  type="checkbox"
                  class="size-6"
                  :checked="store.manualQuestionAdvance"
                  @change="updateManualQuestionAdvance"
                />
              </span>
              <span>
                <b class="text-foreground">{{
                  t("gameBuilderView.manualQuestionAdvance")
                }}</b>
                <span class="block text-[color:var(--text-muted)]">
                  {{ t("gameBuilderView.manualQuestionAdvanceBody") }}
                </span>
              </span>
            </label>
          </div>
        </details>

        <p v-if="saveError" class="notice notice-error" role="alert">
          {{ saveError }}
        </p>
        <div
          class="grid gap-3 border-t-2 border-warm-border pt-5 sm:flex sm:flex-wrap sm:items-center sm:justify-between"
        >
          <Button variant="secondary" @click="step = 2">
            <ArrowLeft class="size-5" aria-hidden="true" />
            {{ t("gameBuilderView.backToQuestions") }}
          </Button>
          <Button
            size="lg"
            :loading="store.isSaving"
            :disabled="store.blockerIssues.length > 0 || mediaPending.size > 0"
            @click="finish"
          >
            <Check v-if="!store.isSaving" class="size-5" aria-hidden="true" />
            {{
              store.isSaving ? t("common.saving") : t("gameBuilderView.done")
            }}
          </Button>
        </div>
        <p class="text-[color:var(--text-muted)]">
          {{ t("gameBuilderView.afterSave") }}
        </p>
      </section>
    </div>

    <ConfirmDialog
      :is-open="Boolean(pendingRemoval)"
      :title="t('gameBuilderView.removeQuestionTitle')"
      :description="pendingRemoval?.name ?? ''"
      :confirm-label="t('common.removeQuestion')"
      :cancel-label="t('gameBuilderView.keepQuestion')"
      confirm-tone="danger"
      @cancel="pendingRemoval = null"
      @confirm="removeActiveQuestion"
    />

    <ConfirmDialog
      :is-open="Boolean(leaveRequest)"
      :title="t('gameBuilderView.leaveTitle')"
      :description="
        mediaPending.size
          ? t('gameBuilderView.leaveUploadingBody')
          : t('gameBuilderView.leaveBody')
      "
      :confirm-label="t('gameBuilderView.leaveConfirm')"
      :cancel-label="t('gameBuilderView.leaveCancel')"
      confirm-tone="danger"
      @cancel="answerLeave(false)"
      @confirm="answerLeave(true)"
    />

    <ImageCropDialog
      :file="fileFor('crop')"
      @done="finishEdit"
      @cancel="finishEdit(null)"
    />
    <VideoTrimDialog
      :file="fileFor('trim')"
      @done="finishEdit"
      @cancel="finishEdit(null)"
    />
  </PageShell>
</template>

<style scoped>
.question-editor {
  container-type: inline-size;
}

.question-answers {
  --correct-width: 64px;
}

.answer-guide {
  grid-template-columns: minmax(0, 1fr) var(--correct-width);
}

.answer-row {
  grid-template-columns: auto minmax(0, 1fr) var(--correct-width);
}

.answer-text::after,
.answer-textarea {
  grid-area: 1 / 1;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 1.05rem;
  line-height: 1.35;
}

.answer-text::after {
  content: attr(data-answer) " ";
  visibility: hidden;
  padding: calc(0.5rem + 2px) calc(0.625rem + 2px);
}

@container (min-width: 520px) {
  .question-fields-with-preview {
    grid-template-columns: minmax(0, 1fr) minmax(195px, 34%);
  }

  .reveal-fields {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  }
}

@media (min-width: 56rem) and (min-height: 44rem) {
  .question-panes {
    grid-template-columns: minmax(13rem, 1fr) minmax(0, 3fr);
    align-items: start;
  }

  .question-rail {
    top: calc(var(--app-header-height) + 1rem);
    padding: 0.75rem;
    border: 2px solid var(--color-warm-border);
    border-radius: var(--radius-lg);
    background: var(--color-card);
  }

  .nearby-questions {
    display: grid;
  }

  .question-heading {
    scroll-margin-top: calc(var(--app-header-height) + 1rem);
  }
}
</style>
