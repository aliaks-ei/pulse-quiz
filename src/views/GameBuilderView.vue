<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue"
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  Plus,
} from "lucide-vue-next"
import { useI18n } from "vue-i18n"
import { useRoute, useRouter } from "vue-router"

import LanguageTabStrip from "@/components/gameBuilder/LanguageTabStrip.vue"
import QuestionMediaField from "@/components/gameBuilder/QuestionMediaField.vue"
import PrimaryLocalePicker from "@/components/gameBuilder/PrimaryLocalePicker.vue"
import TranslationModal from "@/components/gameBuilder/TranslationModal.vue"
import PageShell from "@/components/layout/PageShell.vue"
import AnswerMark from "@/components/play/AnswerMark.vue"
import Button from "@/components/ui/Button.vue"
import ConfirmDialog from "@/components/ui/ConfirmDialog.vue"
import Input from "@/components/ui/Input.vue"
import SelectField from "@/components/ui/SelectField.vue"
import Skeleton from "@/components/ui/Skeleton.vue"
import StepProgress from "@/components/ui/StepProgress.vue"
import Textarea from "@/components/ui/Textarea.vue"
import {
  appLocaleOptions,
  getAppLocaleOption,
  type AppLocale,
} from "@/i18n/locale"
import { computeSourceHash } from "@/lib/localized"
import { detectMediaKind } from "@/lib/mediaKind"
import { readMediaDimensions } from "@/lib/mediaDimensions"
import { getUserFacingError } from "@/lib/userFacingError"
import { gameService, validateQuestionMediaFile } from "@/services/gameService"
import { useGameBuilderStore } from "@/stores/gameBuilder"
import {
  MAX_ANSWER_REVEAL_SECONDS,
  MAX_QUESTION_POINTS,
  MIN_ANSWER_REVEAL_SECONDS,
  MIN_QUESTION_POINTS,
  type LocalizedText,
  type QuestionMedia,
  type QuestionOption,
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
const activeQuestionNeedsWork = computed(() =>
  store.validationIssues.some(
    ({ questionId }) => questionId === activeQuestionId.value,
  ),
)
const pendingRemoval = ref<{ id: string; name: string } | null>(null)
const removedQuestion = ref<{ id: string; restore: () => void } | null>(null)
const mediaPending = ref(new Set<string>())
type MediaField = "media" | "revealMedia"
const translationModalOpen = ref(false)
const translationDisplayTotal = ref(0)
const translationItems = ref<Array<{ id: string; text: string }>>([])
const localPreviews = ref<
  Record<string, Partial<Record<MediaField, QuestionMedia>>>
>({})
const { t } = useI18n()

const editingGameId = computed(
  () => (route.params.gameId as string | undefined) ?? "",
)
const isEditing = computed(() => Boolean(editingGameId.value))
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

const isPrimaryLocaleActive = computed(
  () => store.activeLocale === store.primaryLocale,
)
const activeLocaleLabel = computed(
  () => getAppLocaleOption(store.activeLocale).shortLabel,
)
const primaryLocaleLabel = computed(
  () => getAppLocaleOption(store.primaryLocale).shortLabel,
)
const fallbackPlaceholder = computed(() =>
  t("builder.translations.placeholderFallback", {
    primaryLabel: primaryLocaleLabel.value,
  }),
)
const localizedGameTitle = computed({
  get() {
    if (isPrimaryLocaleActive.value) return store.title
    return store.titleI18n[store.activeLocale]?.text ?? ""
  },
  set(value: string) {
    if (isPrimaryLocaleActive.value) {
      store.title = value
      return
    }

    store.titleI18n = {
      ...store.titleI18n,
      [store.activeLocale]: {
        text: value,
        sourceHash: store.titleI18n[store.activeLocale]?.sourceHash ?? "",
      },
    }
  },
})
const activeQuestionPrompt = computed({
  get() {
    if (!activeQuestion.value) return ""
    if (isPrimaryLocaleActive.value) return activeQuestion.value.prompt
    return activeQuestion.value.promptI18n[store.activeLocale]?.text ?? ""
  },
  set(value: string) {
    if (!activeQuestion.value) return
    if (isPrimaryLocaleActive.value) {
      activeQuestion.value.prompt = value
      return
    }

    activeQuestion.value.promptI18n = {
      ...activeQuestion.value.promptI18n,
      [store.activeLocale]: {
        text: value,
        sourceHash:
          activeQuestion.value.promptI18n[store.activeLocale]?.sourceHash ?? "",
      },
    }
  },
})
const activeQuestionRevealText = computed({
  get() {
    if (!activeQuestion.value) return ""
    if (isPrimaryLocaleActive.value)
      return activeQuestion.value.revealText ?? ""
    return activeQuestion.value.revealTextI18n[store.activeLocale]?.text ?? ""
  },
  set(value: string) {
    if (!activeQuestion.value) return
    if (isPrimaryLocaleActive.value) {
      activeQuestion.value.revealText = value
      return
    }

    activeQuestion.value.revealTextI18n = {
      ...activeQuestion.value.revealTextI18n,
      [store.activeLocale]: {
        text: value,
        sourceHash:
          activeQuestion.value.revealTextI18n[store.activeLocale]?.sourceHash ??
          "",
      },
    }
  },
})

const revealPreview = computed(() => previewMedia("revealMedia"))
const revealSummary = computed(() => {
  const hasMedia = Boolean(revealPreview.value)
  const hasNote = Boolean(activeQuestionRevealText.value.trim())
  if (hasMedia && hasNote) return t("gameBuilderView.revealMediaAndNote")
  if (hasMedia) return t("gameBuilderView.revealMediaAttached")
  if (hasNote) return t("gameBuilderView.revealNoteAdded")
  return t("gameBuilderView.revealOptional")
})

type LocaleStat = {
  emptyQuestions: number
  staleCount: number
  pendingItems: Array<{ id: string; text: string }>
}

const localeStats = computed(() => {
  const primary = store.primaryLocale
  const locales = appLocaleOptions
    .map((option) => option.code)
    .filter((code) => code !== primary)

  const stats = Object.fromEntries(
    locales.map((locale) => [
      locale,
      {
        emptyQuestions: 0,
        staleCount: 0,
        pendingItems: [] as Array<{ id: string; text: string }>,
      },
    ]),
  ) as Record<AppLocale, LocaleStat>
  const emptyTracker = Object.fromEntries(
    locales.map((locale) => [locale, new Set<string>()]),
  ) as Record<AppLocale, Set<string>>

  function consider(
    fieldId: string,
    text: string,
    pickEntry: (locale: AppLocale) => LocalizedText | null | undefined,
    questionId?: string,
  ) {
    if (!text.trim()) return
    const currentHash = computeSourceHash(text)

    for (const locale of locales) {
      const entry = pickEntry(locale)
      if (!entry?.text) {
        stats[locale].pendingItems.push({ id: fieldId, text })
        if (questionId) emptyTracker[locale].add(questionId)
      } else if (entry.sourceHash && entry.sourceHash !== currentHash) {
        stats[locale].pendingItems.push({ id: fieldId, text })
        stats[locale].staleCount += 1
      }
    }
  }

  consider("game:title", store.title, (locale) => store.titleI18n[locale])

  for (const question of store.questions) {
    consider(
      `question:${question.id}:prompt`,
      question.prompt,
      (locale) => question.promptI18n[locale],
      question.id,
    )
    consider(
      `question:${question.id}:reveal`,
      question.revealText ?? "",
      (locale) => question.revealTextI18n[locale],
      question.id,
    )
    for (const option of question.options) {
      consider(
        `option:${question.id}:${option.id}`,
        option.text,
        (locale) => option.textI18n[locale],
        question.id,
      )
    }
  }

  for (const locale of locales) {
    stats[locale].emptyQuestions = emptyTracker[locale].size
  }

  return stats
})

function localeRecord<T>(map: (stat: LocaleStat) => T, fallback: T) {
  return Object.fromEntries(
    appLocaleOptions.map((option) => [
      option.code,
      localeStats.value[option.code]
        ? map(localeStats.value[option.code])
        : fallback,
    ]),
  ) as Record<AppLocale, T>
}

const pendingItemByLocale = computed(() =>
  localeRecord((stat) => stat.pendingItems.length, 0),
)
const emptyByLocale = computed(() =>
  localeRecord((stat) => stat.emptyQuestions, 0),
)
const staleCountByLocale = computed(() =>
  localeRecord((stat) => stat.staleCount, 0),
)
const staleByLocale = computed(() =>
  localeRecord((stat) => stat.staleCount > 0, false),
)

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
  async () => {
    loadError.value = null
    saveError.value = null
    localPreviews.value = {}
    mediaError.value = null
    pendingRemoval.value = null
    removedQuestion.value = null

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

async function replaceMedia(
  questionId: string,
  field: MediaField,
  event: Event,
) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file || mediaBusy(questionId, field)) return

  mediaError.value = null
  const key = `${questionId}:${field}`
  try {
    validateQuestionMediaFile(file)
  } catch (error) {
    mediaError.value = {
      key,
      message: getUserFacingError(error, "gameBuilderView.uploadError"),
    }
    return
  }

  mediaPending.value.add(key)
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

    if (previousPath && previousPath !== media.path) {
      void gameService.deleteUploadedMedia([previousPath])
    }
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

async function removeMedia(questionId: string, field: MediaField) {
  if (mediaBusy(questionId, field)) return
  const path = store.questions.find(({ id }) => id === questionId)?.[field]
    ?.path
  if (!path) return

  mediaError.value = null
  const key = `${questionId}:${field}`
  mediaPending.value.add(key)
  try {
    await gameService.deleteUploadedMedia([path])
    const question = store.questions.find(({ id }) => id === questionId)
    if (question) question[field] = null
    void refreshStorageUsage()
  } catch (error) {
    mediaError.value = {
      key,
      message: getUserFacingError(error, "gameBuilderView.removeMediaError"),
    }
  } finally {
    mediaPending.value.delete(key)
  }
}

function updateCorrectOption(questionIndex: number, optionId: string) {
  store.questions[questionIndex].correctOptionId = optionId
}

function optionText(option: QuestionOption) {
  if (isPrimaryLocaleActive.value) return option.text
  return option.textI18n[store.activeLocale]?.text ?? ""
}

function updateOptionText(option: QuestionOption, value: string) {
  if (isPrimaryLocaleActive.value) {
    option.text = value
    return
  }

  option.textI18n = {
    ...option.textI18n,
    [store.activeLocale]: {
      text: value,
      sourceHash: option.textI18n[store.activeLocale]?.sourceHash ?? "",
    },
  }
}

function startTranslation() {
  if (!store.id) return
  const stats = localeStats.value[store.activeLocale]
  const pending = stats?.pendingItems ?? []
  if (!pending.length) return
  translationDisplayTotal.value =
    stats?.staleCount || stats?.emptyQuestions || 0
  translationItems.value = pending
  translationModalOpen.value = true
}

function clearActiveLocale() {
  const label = activeLocaleLabel.value
  if (
    window.confirm(
      t("builder.translations.clearLocaleConfirm", {
        label,
      }),
    )
  ) {
    store.clearTranslation(store.activeLocale)
  }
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

function askToRemoveQuestion() {
  const question = activeQuestion.value
  if (!question) return
  pendingRemoval.value = {
    id: question.id,
    name:
      activeQuestionPrompt.value.trim() ||
      question.prompt.trim() ||
      t("gameBuilderView.untitledQuestion"),
  }
}

function removeActiveQuestion() {
  const pending = pendingRemoval.value
  if (!pending) return
  pendingRemoval.value = null
  const index = store.questions.findIndex(({ id }) => id === pending.id)
  if (index < 0 || store.questions.length <= 1 || mediaBusy(pending.id)) return
  const neighbor = store.questions[index + 1] ?? store.questions[index - 1]
  const restore = store.removeQuestion(pending.id)
  if (restore) removedQuestion.value = { id: pending.id, restore }
  void selectQuestion(neighbor.id, "question-heading")
}

function undoQuestionRemoval() {
  const removal = removedQuestion.value
  if (!removal) return
  removal.restore()
  removedQuestion.value = null
  void selectQuestion(removal.id, "question-heading")
}

async function onSave() {
  if (store.isSaving || mediaPending.value.size) return
  saveError.value = null
  if (store.validationErrors.length) {
    step.value = 3
    return
  }
  try {
    const gameId = await store.save()
    await router.push(`/games/${gameId}`)
  } catch (error) {
    saveError.value = getUserFacingError(error, "gameBuilderView.saveError")
  }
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
        v-if="!isPrimaryLocaleActive"
        class="notice notice-info mt-4 flex-wrap items-center"
      >
        <span class="flex-1">
          {{
            t("gameBuilderView.translatingBanner", {
              language: activeLocaleLabel,
            })
          }}
        </span>
        <Button
          size="sm"
          variant="secondary"
          @click="store.activeLocale = store.primaryLocale"
        >
          {{
            t("gameBuilderView.backToPrimary", { language: primaryLocaleLabel })
          }}
        </Button>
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
            v-model="localizedGameTitle"
            aria-describedby="quiz-title-hint"
            :placeholder="isPrimaryLocaleActive ? '' : fallbackPlaceholder"
          />
        </div>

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
          <div class="px-4 pb-4">
            <PrimaryLocalePicker
              :primary-locale="store.primaryLocale"
              :locked="store.hasAnyTranslation"
              @change="store.setPrimaryLocale"
            />
          </div>
        </details>

        <div
          class="flex flex-wrap justify-end gap-3 border-t-2 border-warm-border pt-5"
        >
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
          <div class="flex flex-wrap gap-2">
            <Button variant="secondary" @click="reviewQuestions">
              {{ t("gameBuilderView.reviewQuestions") }}
            </Button>
            <Button @click="addNextQuestion">
              <Plus class="size-5 shrink-0" aria-hidden="true" />
              {{ t("common.addQuestion") }}
            </Button>
          </div>
        </header>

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
              >
                <button
                  type="button"
                  class="flex min-h-12 w-full items-start gap-2 rounded-[0.6rem] border-2 px-2 py-2 text-left font-bold leading-snug focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  :class="
                    question.id === activeQuestion.id
                      ? 'border-primary bg-secondary'
                      : 'border-transparent hover:bg-muted'
                  "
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
                  <span class="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">
                    {{
                      question.prompt || t("gameBuilderView.untitledQuestion")
                    }}
                  </span>
                </button>
              </li>
            </ol>
          </nav>

          <article
            v-if="activeQuestion"
            aria-labelledby="question-heading"
            class="question-editor panel grid min-w-0 content-start gap-5 px-4 sm:px-5 md:px-6"
          >
            <div class="flex flex-wrap items-start justify-between gap-2">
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
              <span
                class="text-sm font-bold"
                role="status"
                :class="
                  activeQuestionNeedsWork
                    ? 'text-warning-text'
                    : 'text-success-text'
                "
              >
                {{
                  t(
                    activeQuestionNeedsWork
                      ? "gameBuilderView.questionInProgress"
                      : "gameBuilderView.questionReady",
                  )
                }}
              </span>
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
                  v-model="activeQuestionPrompt"
                  :rows="2"
                  :placeholder="
                    isPrimaryLocaleActive
                      ? t('gameBuilderView.questionPlaceholder')
                      : fallbackPlaceholder
                  "
                />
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
                  {{ t("gameBuilderView.answersLegend") }}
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
                      class="min-h-[48px] w-full flex-col justify-center gap-1! px-1!"
                      aria-hidden="true"
                    />
                  </label>
                  <div
                    class="answer-text grid min-w-0"
                    :data-answer="optionText(option)"
                  >
                    <Textarea
                      :id="`answer-${option.id}`"
                      class="answer-textarea min-h-[48px] resize-none overflow-hidden px-2.5! py-2!"
                      :rows="1"
                      :model-value="optionText(option)"
                      :placeholder="
                        isPrimaryLocaleActive
                          ? t('gameBuilderView.answerPlaceholder', {
                              letter: answerLetters[optionIndex],
                            })
                          : fallbackPlaceholder
                      "
                      @update:model-value="
                        updateOptionText(option, $event ?? '')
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

            <details
              :key="activeQuestion.id"
              class="group border-t border-warm-border"
            >
              <summary
                class="flex min-h-[52px] cursor-pointer list-none items-center gap-2 rounded-md py-2 font-extrabold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden"
              >
                <span>{{ t("gameBuilderView.afterAnswer") }}</span>
                <span
                  class="ml-auto flex min-w-0 items-center gap-2 text-sm font-semibold leading-tight text-muted-foreground"
                >
                  <img
                    v-if="
                      revealPreview?.kind === 'image' && revealPreview.publicUrl
                    "
                    :src="revealPreview.publicUrl"
                    alt=""
                    loading="lazy"
                    class="hidden h-8 w-6 shrink-0 rounded object-cover min-[360px]:block group-open:hidden"
                  />
                  {{ revealSummary }}
                </span>
                <ChevronDown
                  class="size-5 shrink-0 group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <div class="reveal-fields grid min-w-0 items-start gap-4 pt-2">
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
                    v-model="activeQuestionRevealText"
                    :rows="2"
                    :placeholder="
                      isPrimaryLocaleActive
                        ? t('gameBuilderView.revealNotePlaceholder')
                        : fallbackPlaceholder
                    "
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
                    @click="askToRemoveQuestion"
                  >
                    {{ t("common.removeQuestion") }}
                  </Button>
                </div>
              </div>
            </details>

            <p v-if="storageWarning" role="status" class="notice notice-warn">
              {{ storageWarning }}
            </p>

            <footer class="flex justify-end">
              <Button class="min-h-[48px]! px-3!" @click="addNextQuestion">
                <Plus class="size-5 shrink-0" aria-hidden="true" />
                {{ t("common.addQuestion") }}
              </Button>
            </footer>
          </article>
        </div>
        <Button
          variant="secondary"
          class="justify-self-start"
          @click="step = 1"
        >
          <ArrowLeft class="size-5 shrink-0" aria-hidden="true" />
          {{ t("gameBuilderView.backToQuizName") }}
        </Button>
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
          v-if="store.validationErrors.length"
          class="notice notice-error grid gap-2"
          role="alert"
        >
          <p class="font-bold">{{ t("gameBuilderView.fixFirst") }}</p>
          <ul class="list-disc pl-5">
            <li v-for="issue in store.validationIssues" :key="issue.message">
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
          <button
            type="button"
            class="link-button justify-self-start !text-[#7a1f1f]"
            @click="step = 2"
          >
            {{ t("gameBuilderView.backToQuestions") }}
          </button>
        </div>
        <p v-else class="notice notice-ok">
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
            <input
              type="radio"
              name="time-to-answer"
              class="mt-1 size-6 shrink-0"
              :checked="commonDuration === seconds"
              @change="setAllDurations(seconds)"
            />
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
              <input
                type="checkbox"
                class="mt-1 size-6 shrink-0"
                :checked="store.manualQuestionAdvance"
                @change="updateManualQuestionAdvance"
              />
              <span>
                <b class="text-foreground">{{
                  t("gameBuilderView.manualQuestionAdvance")
                }}</b>
                <span class="block text-[color:var(--text-muted)]">
                  {{ t("gameBuilderView.manualQuestionAdvanceBody") }}
                </span>
              </span>
            </label>

            <div class="grid gap-3">
              <p class="field-label">
                {{ t("gameBuilderView.languagesTitle") }}
              </p>
              <p class="field-hint">{{ t("gameBuilderView.languagesBody") }}</p>
              <LanguageTabStrip
                :active-locale="store.activeLocale"
                :primary-locale="store.primaryLocale"
                :stale-by-locale="staleByLocale"
                :empty-by-locale="emptyByLocale"
                :pending-item-by-locale="pendingItemByLocale"
                :stale-count-by-locale="staleCountByLocale"
                @select="store.activeLocale = $event"
                @translate="startTranslation"
                @clear="clearActiveLocale"
              />
            </div>
          </div>
        </details>

        <p v-if="saveError" class="notice notice-error" role="alert">
          {{ saveError }}
        </p>
        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t-2 border-warm-border pt-5"
        >
          <Button variant="secondary" @click="step = 2">
            <ArrowLeft class="size-5" aria-hidden="true" />
            {{ t("gameBuilderView.backToQuestions") }}
          </Button>
          <Button
            size="lg"
            :loading="store.isSaving"
            :disabled="
              store.validationErrors.length > 0 || mediaPending.size > 0
            "
            @click="onSave"
          >
            <Check v-if="!store.isSaving" class="size-5" aria-hidden="true" />
            {{
              store.isSaving
                ? t("common.saving")
                : isEditing
                  ? t("common.saveChanges")
                  : t("common.saveQuiz")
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
    <TranslationModal
      :open="translationModalOpen"
      :game-id="store.id"
      :source-locale="store.primaryLocale"
      :target-locale="store.activeLocale"
      :items="translationItems"
      :display-total="translationDisplayTotal"
      @close="translationModalOpen = false"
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
  grid-template-columns: 36px minmax(0, 1fr) var(--correct-width);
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

  .answer-row {
    grid-template-columns: 40px minmax(0, 1fr) var(--correct-width);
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
