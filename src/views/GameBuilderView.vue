<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue"
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ImagePlus,
  Plus,
} from "lucide-vue-next"
import { useI18n } from "vue-i18n"
import { useRoute, useRouter } from "vue-router"

import LanguageTabStrip from "@/components/gameBuilder/LanguageTabStrip.vue"
import PrimaryLocalePicker from "@/components/gameBuilder/PrimaryLocalePicker.vue"
import TranslationModal from "@/components/gameBuilder/TranslationModal.vue"
import MediaAsset from "@/components/media/MediaAsset.vue"
import PageShell from "@/components/layout/PageShell.vue"
import AnswerMark from "@/components/play/AnswerMark.vue"
import Button from "@/components/ui/Button.vue"
import Input from "@/components/ui/Input.vue"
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
import { gameService, validateQuestionMediaFile } from "@/services/gameService"
import { useGameBuilderStore } from "@/stores/gameBuilder"
import {
  MAX_ANSWER_REVEAL_SECONDS,
  MAX_QUESTION_POINTS,
  MAX_SECTION_INTERMISSION_SECONDS,
  MIN_ANSWER_REVEAL_SECONDS,
  MIN_QUESTION_POINTS,
  MIN_SECTION_INTERMISSION_SECONDS,
  type GameSection,
  type LocalizedText,
  type QuestionMedia,
  type QuestionOption,
  type QuizQuestion,
  type SectionIntermissionMode,
} from "@/types/domain"

const store = useGameBuilderStore()
const route = useRoute()
const router = useRouter()
const isLoadingGame = ref(false)
const loadError = ref<string | null>(null)
const uploadError = ref<string | null>(null)
const storageUsage = ref<{ usedBytes: number; limitBytes: number } | null>(null)
const activeQuestionId = ref("")
const translationModalOpen = ref(false)
const translationDisplayTotal = ref(0)
const translationItems = ref<Array<{ id: string; text: string }>>([])
const localPreviews = ref<
  Record<string, Partial<Record<"media" | "revealMedia", QuestionMedia>>>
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
const sectionQuestions = computed(() => {
  const byId = new Map(
    store.questions.map((question) => [question.id, question]),
  )

  return new Map(
    store.sections.map((section) => [
      section.id,
      section.questionIds
        .map((questionId) => byId.get(questionId))
        .filter((question): question is QuizQuestion => question != null),
    ]),
  )
})
const activeQuestionIndex = computed(() =>
  store.questions.findIndex(
    (question) => question.id === activeQuestionId.value,
  ),
)
const activeQuestion = computed(() => {
  const fallback = store.questions[0] ?? null
  if (activeQuestionIndex.value === -1) return fallback
  return store.questions[activeQuestionIndex.value] ?? fallback
})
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

  for (const section of store.sections) {
    consider(
      `section:${section.id}:title`,
      section.title,
      (locale) => section.titleI18n[locale],
    )
  }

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
    localPreviews.value = {}

    if (isEditing.value) {
      isLoadingGame.value = true

      try {
        const game = await gameService.getGame(editingGameId.value)
        store.reset(game)
        activeQuestionId.value = store.questions[0]?.id ?? ""
        step.value = 2
      } catch (error) {
        loadError.value =
          error instanceof Error
            ? error.message
            : t("gameBuilderView.loadError")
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

async function uploadMediaFile(
  questionIndex: number,
  field: "media" | "revealMedia",
  file: File,
) {
  uploadError.value = null
  try {
    validateQuestionMediaFile(file)
  } catch (error) {
    uploadError.value =
      error instanceof Error ? error.message : t("gameBuilderView.uploadError")
    return
  }

  const previewUrl = URL.createObjectURL(file)
  const previewKind = detectMediaKind(file)
  const previewDimensions = await readMediaDimensions(file, {
    kind: previewKind,
    url: previewUrl,
  })
  const questionId = store.questions[questionIndex].id

  localPreviews.value[questionId] = {
    ...localPreviews.value[questionId],
    [field]: {
      kind: previewKind,
      path: "",
      publicUrl: previewUrl,
      ...(previewDimensions ?? {}),
    },
  }

  try {
    const previousMedia = store.questions[questionIndex][field] ?? null
    const media = await gameService.uploadQuestionMedia(file)
    store.questions[questionIndex][field] = media
    delete localPreviews.value[questionId]?.[field]
    URL.revokeObjectURL(previewUrl)

    if (previousMedia?.path && previousMedia.path !== media.path) {
      void gameService.deleteUploadedMedia([previousMedia.path])
    }

    void refreshStorageUsage()
  } catch (error) {
    uploadError.value =
      error instanceof Error ? error.message : t("gameBuilderView.uploadError")
    delete localPreviews.value[questionId]?.[field]
    URL.revokeObjectURL(previewUrl)
  }
}

async function replaceMedia(
  questionIndex: number,
  field: "media" | "revealMedia",
  event: Event,
) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return

  try {
    await uploadMediaFile(questionIndex, field, file)
  } finally {
    target.value = ""
  }
}

async function removeMedia(
  questionIndex: number,
  field: "media" | "revealMedia",
) {
  const media = store.questions[questionIndex][field]
  const previewUrl =
    localPreviews.value[store.questions[questionIndex].id]?.[field]?.publicUrl
  if (!media?.path) {
    store.questions[questionIndex][field] = null
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    delete localPreviews.value[store.questions[questionIndex].id]?.[field]
    return
  }

  uploadError.value = null

  try {
    await gameService.deleteUploadedMedia([media.path])
    store.questions[questionIndex][field] = null
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    delete localPreviews.value[store.questions[questionIndex].id]?.[field]
  } catch (error) {
    uploadError.value =
      error instanceof Error
        ? error.message
        : t("gameBuilderView.removeMediaError")
  }
}

function updateCorrectOption(questionIndex: number, optionId: string) {
  store.questions[questionIndex].correctOptionId = optionId
}

function sectionTitle(section: GameSection) {
  if (isPrimaryLocaleActive.value) return section.title
  return section.titleI18n[store.activeLocale]?.text ?? ""
}

function updateSectionTitle(section: GameSection, value: string) {
  if (isPrimaryLocaleActive.value) {
    section.title = value
    return
  }

  section.titleI18n = {
    ...section.titleI18n,
    [store.activeLocale]: {
      text: value,
      sourceHash: section.titleI18n[store.activeLocale]?.sourceHash ?? "",
    },
  }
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

function previewMedia(questionIndex: number, field: "media" | "revealMedia") {
  const question = store.questions[questionIndex]
  return localPreviews.value[question.id]?.[field] ?? question[field]
}

function addQuestionToSection(sectionId: string) {
  store.addQuestion(sectionId)
  activeQuestionId.value =
    store.sections
      .find((section) => section.id === sectionId)
      ?.questionIds.at(-1) ??
    store.questions.at(-1)?.id ??
    ""
}

function updateDefaultQuestionPoints(event: Event) {
  const target = event.target as HTMLInputElement
  store.setDefaultQuestionPoints(Number(target.value))
}

function updateDefaultSectionIntermission(event: Event) {
  const target = event.target as HTMLInputElement
  store.setDefaultSectionIntermissionSeconds(Number(target.value))
}

function updateDefaultAnswerReveal(event: Event) {
  const target = event.target as HTMLInputElement
  store.setDefaultAnswerRevealSeconds(Number(target.value))
}

function updateManualQuestionAdvance(event: Event) {
  const target = event.target as HTMLInputElement
  store.setManualQuestionAdvance(target.checked)
}

function updateSectionIntermissionMode(sectionId: string, event: Event) {
  const target = event.target as HTMLSelectElement
  const mode = target.value as SectionIntermissionMode
  const section = store.sections.find((entry) => entry.id === sectionId)
  const fallbackSeconds =
    section?.intermissionSeconds ?? store.defaultSectionIntermissionSeconds
  store.setSectionIntermission(
    sectionId,
    mode,
    mode === "timer" ? fallbackSeconds : null,
  )
}

function updateSectionIntermissionSeconds(sectionId: string, event: Event) {
  const target = event.target as HTMLInputElement
  store.setSectionIntermission(sectionId, "timer", Number(target.value))
}

function moveSection(sectionId: string, direction: -1 | 1) {
  store.moveSection(sectionId, direction)
}

function removeSection(sectionId: string) {
  if (activeQuestion.value?.sectionId === sectionId) {
    const fallbackQuestionId = store.sections
      .filter((section) => section.id !== sectionId)
      .flatMap((section) => section.questionIds)[0]

    activeQuestionId.value = fallbackQuestionId ?? ""
  }

  store.removeSection(sectionId)
}

function removeActiveQuestion() {
  if (!activeQuestion.value) return
  store.removeQuestion(activeQuestion.value.id)
}

async function onSave() {
  if (store.validationErrors.length) {
    step.value = 3
    return
  }
  const gameId = await store.save()
  await router.push(`/games/${gameId}`)
}

const orderedQuestions = computed(() =>
  store.sections.flatMap(
    (section) => sectionQuestions.value.get(section.id) ?? [],
  ),
)
const activeOrderIndex = computed(() =>
  orderedQuestions.value.findIndex(
    (question) => question.id === activeQuestion.value?.id,
  ),
)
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
  const sectionId =
    activeQuestion.value?.sectionId ?? store.sections.at(-1)?.id ?? ""
  if (!sectionId) return
  const duration = commonDuration.value
  addQuestionToSection(sectionId)
  // A new question takes the time the host already chose for the others.
  if (duration && activeQuestion.value) {
    activeQuestion.value.durationSeconds = duration
  }
}

function moveActiveQuestion(direction: -1 | 1) {
  const question = activeQuestion.value
  if (!question) return
  const section = store.sections.find(
    (entry) => entry.id === question.sectionId,
  )
  if (!section) return
  const index = section.questionIds.indexOf(question.id)
  const target = index + direction
  if (target < 0 || target >= section.questionIds.length) return
  store.moveQuestion(
    question.id,
    section.id,
    target > index ? target + 1 : target,
  )
}

function moveActiveQuestionToSection(event: Event) {
  const question = activeQuestion.value
  const sectionId = (event.target as HTMLSelectElement).value
  const section = store.sections.find((entry) => entry.id === sectionId)
  if (!question || !section) return
  store.moveQuestion(question.id, section.id, section.questionIds.length)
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
  <PageShell>
    <div
      v-if="isLoadingGame"
      class="mx-auto grid max-w-[60rem] gap-5"
      role="status"
      :aria-label="t('common.loading')"
    >
      <Skeleton width="16rem" height="1.25rem" />
      <div class="grid gap-6 md:grid-cols-[15rem_minmax(0,1fr)]">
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

    <p
      v-else-if="loadError"
      role="alert"
      class="notice notice-error mx-auto max-w-[60rem]"
    >
      {{ loadError }}
    </p>

    <div v-else class="mx-auto max-w-[60rem]">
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
      <section v-if="step === 1" class="mt-4 grid max-w-[36rem] gap-5">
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

      <!-- Step 2: one question at a time -->
      <section
        v-else-if="step === 2"
        class="mt-4 grid gap-6 md:grid-cols-[15rem_minmax(0,1fr)] md:items-start"
      >
        <nav
          class="hidden md:block"
          :aria-label="t('gameBuilderView.questions')"
        >
          <p class="px-2 pb-2 font-extrabold text-foreground">
            {{ t("gameBuilderView.yourQuestions") }}
          </p>
          <ol class="grid gap-1">
            <li
              v-for="(question, index) in orderedQuestions"
              :key="question.id"
            >
              <button
                type="button"
                class="flex w-full items-baseline gap-2 rounded-[0.6rem] px-2 py-2 text-left font-bold leading-snug"
                :class="
                  question.id === activeQuestion?.id
                    ? 'bg-secondary text-foreground'
                    : 'hover:bg-muted'
                "
                :aria-current="
                  question.id === activeQuestion?.id ? 'step' : undefined
                "
                @click="activeQuestionId = question.id"
              >
                <span class="min-w-6 text-[color:var(--text-muted)]">{{
                  index + 1
                }}</span>
                <span class="line-clamp-2">
                  {{ question.prompt || t("gameBuilderView.untitledQuestion") }}
                </span>
              </button>
            </li>
          </ol>
          <button
            type="button"
            class="link-button mt-2 px-2"
            @click="addNextQuestion"
          >
            <Plus class="size-5" aria-hidden="true" />
            {{ t("common.addQuestion") }}
          </button>
        </nav>

        <div v-if="activeQuestion" class="grid gap-5">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h1 class="app-title font-extrabold text-foreground">
              {{
                t("gameBuilderView.questionOf", {
                  current: activeOrderIndex + 1,
                  total: orderedQuestions.length,
                })
              }}
            </h1>
            <label class="grid gap-1 md:hidden">
              <span class="sr-only">{{
                t("gameBuilderView.goToQuestion")
              }}</span>
              <select
                class="min-h-12 rounded-[0.65rem] border-2 border-field bg-white px-3 font-bold"
                :value="activeQuestion.id"
                @change="
                  activeQuestionId = ($event.target as HTMLSelectElement).value
                "
              >
                <option
                  v-for="(question, index) in orderedQuestions"
                  :key="question.id"
                  :value="question.id"
                >
                  {{ index + 1 }}.
                  {{ question.prompt || t("gameBuilderView.untitledQuestion") }}
                </option>
              </select>
            </label>
          </div>

          <div class="grid gap-1.5">
            <label for="question-prompt" class="field-label">
              {{ t("gameBuilderView.questionLabel") }}
            </label>
            <Textarea
              id="question-prompt"
              v-model="activeQuestionPrompt"
              :rows="2"
              :placeholder="isPrimaryLocaleActive ? '' : fallbackPlaceholder"
            />
          </div>

          <fieldset class="grid gap-3">
            <legend class="field-label mb-3">
              {{ t("gameBuilderView.answersLegend") }}
            </legend>
            <div class="grid gap-3 md:grid-cols-2">
              <div
                v-for="(option, optionIndex) in activeQuestion.options"
                :key="option.id"
                class="grid gap-2 rounded-[0.85rem] border-2 bg-white p-3"
                :class="
                  activeQuestion.correctOptionId === option.id
                    ? 'border-success-line bg-[#f4fbf6]'
                    : 'border-warm-border'
                "
              >
                <div class="flex items-center gap-2">
                  <AnswerMark :index="optionIndex" class="text-[1.05rem]" />
                  <label :for="`answer-${option.id}`" class="sr-only">
                    {{
                      t("gameBuilderView.answerLabel", {
                        number: optionIndex + 1,
                      })
                    }}
                  </label>
                  <Input
                    :id="`answer-${option.id}`"
                    :model-value="optionText(option)"
                    :placeholder="
                      isPrimaryLocaleActive ? '' : fallbackPlaceholder
                    "
                    @update:model-value="updateOptionText(option, $event)"
                  />
                </div>
                <label
                  class="flex min-h-11 cursor-pointer items-center gap-2.5 font-bold"
                  :class="
                    activeQuestion.correctOptionId === option.id
                      ? 'text-success'
                      : 'text-[color:var(--text-muted)]'
                  "
                >
                  <input
                    type="radio"
                    class="size-6 accent-[var(--color-success)]"
                    :name="`correct-${activeQuestion.id}`"
                    :checked="activeQuestion.correctOptionId === option.id"
                    @change="
                      updateCorrectOption(activeQuestionIndex, option.id)
                    "
                  />
                  {{ t("gameBuilderView.markCorrect") }}
                </label>
              </div>
            </div>
          </fieldset>

          <div class="grid gap-2">
            <MediaAsset
              v-if="previewMedia(activeQuestionIndex, 'media')"
              :media="previewMedia(activeQuestionIndex, 'media')!"
              :alt="t('gameBuilderView.questionMediaPreviewAlt')"
              class="max-h-64 w-auto max-w-full rounded-[0.85rem]"
            />
            <div class="flex flex-wrap gap-3">
              <label
                class="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-[0.75rem] border-2 border-field bg-white px-5 font-bold text-foreground hover:bg-secondary"
              >
                <ImagePlus class="size-5" aria-hidden="true" />
                {{
                  activeQuestion.media
                    ? t("gameBuilderView.replaceMedia")
                    : t("gameBuilderView.addMedia")
                }}
                <input
                  type="file"
                  class="sr-only"
                  accept="image/*,video/*,audio/*"
                  @change="replaceMedia(activeQuestionIndex, 'media', $event)"
                />
              </label>
              <Button
                v-if="activeQuestion.media"
                variant="ghost"
                @click="removeMedia(activeQuestionIndex, 'media')"
              >
                {{ t("common.remove") }}
              </Button>
            </div>
          </div>

          <details
            class="group rounded-[0.85rem] border-2 border-warm-border bg-white"
          >
            <summary
              class="flex min-h-13 cursor-pointer list-none items-center gap-2 px-4 font-bold text-foreground [&::-webkit-details-marker]:hidden"
            >
              {{ t("gameBuilderView.moreForQuestion") }}
              <ChevronDown
                class="ml-auto size-5 transition group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <div class="grid gap-5 px-4 pb-4">
              <div class="grid gap-1.5">
                <label for="reveal-text" class="field-label">
                  {{ t("gameBuilderView.answerNote") }}
                </label>
                <p class="field-hint">
                  {{ t("gameBuilderView.answerNotePlaceholder") }}
                </p>
                <Textarea
                  id="reveal-text"
                  v-model="activeQuestionRevealText"
                  :rows="2"
                  :placeholder="
                    isPrimaryLocaleActive ? '' : fallbackPlaceholder
                  "
                />
              </div>

              <div class="grid gap-2">
                <p class="field-label">
                  {{ t("gameBuilderView.revealMedia") }}
                </p>
                <p class="field-hint">
                  {{ t("gameBuilderView.revealMediaBody") }}
                </p>
                <MediaAsset
                  v-if="previewMedia(activeQuestionIndex, 'revealMedia')"
                  :media="previewMedia(activeQuestionIndex, 'revealMedia')!"
                  :alt="t('gameBuilderView.revealMediaPreviewAlt')"
                  class="max-h-48 w-auto max-w-full rounded-[0.85rem]"
                />
                <div class="flex flex-wrap gap-3">
                  <label
                    class="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-[0.75rem] border-2 border-field bg-white px-5 font-bold text-foreground hover:bg-secondary"
                  >
                    <ImagePlus class="size-5" aria-hidden="true" />
                    {{
                      activeQuestion.revealMedia
                        ? t("gameBuilderView.replaceMedia")
                        : t("gameBuilderView.addMedia")
                    }}
                    <input
                      type="file"
                      class="sr-only"
                      accept="image/*,video/*,audio/*"
                      @change="
                        replaceMedia(activeQuestionIndex, 'revealMedia', $event)
                      "
                    />
                  </label>
                  <Button
                    v-if="activeQuestion.revealMedia"
                    variant="ghost"
                    @click="removeMedia(activeQuestionIndex, 'revealMedia')"
                  >
                    {{ t("common.remove") }}
                  </Button>
                </div>
              </div>

              <div class="grid gap-4 sm:grid-cols-2">
                <label class="grid gap-1.5">
                  <span class="field-label">{{
                    t("gameBuilderView.timer")
                  }}</span>
                  <input
                    :value="activeQuestion.durationSeconds"
                    type="number"
                    min="5"
                    max="300"
                    class="min-h-13 rounded-[0.65rem] border-2 border-field bg-white px-4 text-[1.1rem]"
                    @input="updateQuestionDuration"
                  />
                </label>
                <label class="grid gap-1.5">
                  <span class="field-label">{{
                    t("gameBuilderView.questionPoints")
                  }}</span>
                  <input
                    :value="activeQuestion.points"
                    type="number"
                    :min="MIN_QUESTION_POINTS"
                    :max="MAX_QUESTION_POINTS"
                    class="min-h-13 rounded-[0.65rem] border-2 border-field bg-white px-4 text-[1.1rem]"
                    @input="updateQuestionPoints"
                  />
                </label>
              </div>

              <label v-if="store.sections.length > 1" class="grid gap-1.5">
                <span class="field-label">{{
                  t("gameBuilderView.questionRound")
                }}</span>
                <select
                  class="min-h-13 rounded-[0.65rem] border-2 border-field bg-white px-4 text-[1.1rem]"
                  :value="activeQuestion.sectionId"
                  @change="moveActiveQuestionToSection"
                >
                  <option
                    v-for="section in store.sections"
                    :key="section.id"
                    :value="section.id"
                  >
                    {{ sectionTitle(section) || section.title }}
                  </option>
                </select>
              </label>

              <div class="flex flex-wrap gap-3">
                <Button variant="secondary" @click="moveActiveQuestion(-1)">
                  <ArrowUp class="size-5" aria-hidden="true" />
                  {{ t("gameBuilderView.moveUp") }}
                </Button>
                <Button variant="secondary" @click="moveActiveQuestion(1)">
                  <ArrowDown class="size-5" aria-hidden="true" />
                  {{ t("gameBuilderView.moveDown") }}
                </Button>
                <Button
                  variant="ghost"
                  class="!text-destructive"
                  :disabled="store.questions.length <= 1"
                  @click="removeActiveQuestion"
                >
                  {{ t("common.removeQuestion") }}
                </Button>
              </div>
            </div>
          </details>

          <p v-if="uploadError" role="alert" class="notice notice-error">
            {{ uploadError }}
          </p>
          <p v-if="storageWarning" class="notice notice-warn">
            {{ storageWarning }}
          </p>

          <div
            class="flex flex-wrap items-center justify-between gap-3 border-t-2 border-warm-border pt-5"
          >
            <Button variant="secondary" @click="step = 1">
              <ArrowLeft class="size-5" aria-hidden="true" />
              {{ t("common.back") }}
            </Button>
            <div class="flex flex-wrap gap-3">
              <Button variant="secondary" @click="step = 3">
                {{ t("gameBuilderView.doneAdding") }}
              </Button>
              <Button @click="addNextQuestion">
                <Plus class="size-5" aria-hidden="true" />
                {{ t("gameBuilderView.addNext") }}
              </Button>
            </div>
          </div>
        </div>
      </section>

      <!-- Step 3: check and save -->
      <section v-else class="mt-4 grid max-w-[42rem] gap-5">
        <h1 class="app-title font-extrabold text-foreground">
          {{ t("gameBuilderView.checkTitle") }}
        </h1>

        <div
          v-if="store.validationErrors.length"
          class="notice notice-error grid gap-2"
          role="alert"
        >
          <p class="font-bold">{{ t("gameBuilderView.fixFirst") }}</p>
          <ul class="list-disc pl-5">
            <li v-for="issue in store.validationErrors" :key="issue">
              {{ issue }}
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
              <p class="field-label">{{ t("gameBuilderView.sections") }}</p>
              <p class="field-hint">{{ t("gameBuilderView.sectionsBody") }}</p>
              <div
                v-for="(section, sectionIndex) in store.sections"
                :key="section.id"
                class="grid gap-3 rounded-[0.85rem] border-2 border-warm-border p-3"
              >
                <label class="grid gap-1.5">
                  <span class="font-bold">
                    {{
                      t("gameBuilderView.sectionPlaceholder", {
                        number: sectionIndex + 1,
                      })
                    }}
                  </span>
                  <Input
                    :model-value="sectionTitle(section)"
                    :placeholder="
                      isPrimaryLocaleActive ? '' : fallbackPlaceholder
                    "
                    @update:model-value="updateSectionTitle(section, $event)"
                  />
                </label>
                <label v-if="sectionIndex > 0" class="grid gap-1.5">
                  <span class="font-bold">{{
                    t("gameBuilderView.sectionIntermission")
                  }}</span>
                  <select
                    class="min-h-12 rounded-[0.65rem] border-2 border-field bg-white px-3"
                    :value="section.intermissionMode"
                    @change="updateSectionIntermissionMode(section.id, $event)"
                  >
                    <option value="inherit">
                      {{
                        t("gameBuilderView.sectionIntermissionInherit", {
                          seconds: store.defaultSectionIntermissionSeconds,
                        })
                      }}
                    </option>
                    <option value="timer">
                      {{ t("gameBuilderView.sectionIntermissionTimer") }}
                    </option>
                    <option value="manual">
                      {{ t("gameBuilderView.sectionIntermissionManual") }}
                    </option>
                  </select>
                </label>
                <label
                  v-if="section.intermissionMode === 'timer'"
                  class="grid gap-1.5"
                >
                  <span class="font-bold">{{
                    t("gameBuilderView.secondsAbbr")
                  }}</span>
                  <input
                    :value="
                      section.intermissionSeconds ??
                      store.defaultSectionIntermissionSeconds
                    "
                    type="number"
                    :min="MIN_SECTION_INTERMISSION_SECONDS"
                    :max="MAX_SECTION_INTERMISSION_SECONDS"
                    class="min-h-12 max-w-40 rounded-[0.65rem] border-2 border-field bg-white px-3"
                    @input="
                      updateSectionIntermissionSeconds(section.id, $event)
                    "
                  />
                </label>
                <div class="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    :disabled="sectionIndex === 0"
                    @click="moveSection(section.id, -1)"
                  >
                    <ArrowUp class="size-5" aria-hidden="true" />
                    {{ t("gameBuilderView.moveUp") }}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    :disabled="sectionIndex === store.sections.length - 1"
                    @click="moveSection(section.id, 1)"
                  >
                    <ArrowDown class="size-5" aria-hidden="true" />
                    {{ t("gameBuilderView.moveDown") }}
                  </Button>
                  <Button
                    v-if="store.sections.length > 1"
                    size="sm"
                    variant="ghost"
                    class="!text-destructive"
                    @click="removeSection(section.id)"
                  >
                    {{ t("gameBuilderView.removeSection") }}
                  </Button>
                </div>
              </div>
              <Button
                variant="secondary"
                class="justify-self-start"
                @click="store.addSection()"
              >
                <Plus class="size-5" aria-hidden="true" />
                {{ t("gameBuilderView.addSection") }}
              </Button>

              <label class="grid gap-1.5">
                <span class="font-bold">{{
                  t("gameBuilderView.defaultSectionIntermission")
                }}</span>
                <span class="field-hint">{{
                  t("gameBuilderView.defaultSectionIntermissionBody")
                }}</span>
                <input
                  :value="store.defaultSectionIntermissionSeconds"
                  type="number"
                  :min="MIN_SECTION_INTERMISSION_SECONDS"
                  :max="MAX_SECTION_INTERMISSION_SECONDS"
                  class="min-h-13 max-w-40 rounded-[0.65rem] border-2 border-field bg-white px-4 text-[1.1rem]"
                  @input="updateDefaultSectionIntermission"
                />
              </label>
            </div>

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
            :disabled="store.validationErrors.length > 0"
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
