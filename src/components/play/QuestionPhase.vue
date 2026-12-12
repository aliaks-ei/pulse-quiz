<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { Check, Clock, Maximize2, Minimize2, Tv, X } from "lucide-vue-next"
import { useI18n } from "vue-i18n"

import AvatarPortrait from "@/components/avatars/AvatarPortrait.vue"
import MediaAsset from "@/components/media/MediaAsset.vue"
import AnswerOption from "@/components/play/AnswerOption.vue"
import SessionTimer from "@/components/play/SessionTimer.vue"
import { useMediaSource } from "@/composables/useMediaSource"
import { localizedText } from "@/i18n"
import { defaultAppLocale, type AppLocale } from "@/i18n/locale"
import { useSessionStore } from "@/stores/session"
import type {
  LiveQuizQuestion,
  QuestionMedia,
  QuizQuestion,
  SessionLeaderboardEntry,
} from "@/types/domain"

type MediaLayout = "stack" | "split" | "text"

// A picture at least this much wider than tall goes above the answers on the
// host screen; a narrower one goes beside them at full height.
const LANDSCAPE_MIN_RATIO = 1.2
// Longer answers need two columns, not one row of four.
const ROW_ANSWER_MAX_CHARS = 28
// Until a picture without stored dimensions loads, plan for a 16:9 one.
const FALLBACK_MEDIA_RATIO = 16 / 9

const props = defineProps<{
  isHost: boolean
  isQuestionActive: boolean
  isReveal: boolean
  isWaitingState: boolean
  answerLocked: boolean
  isSubmitting: boolean
  answerError?: string | null
  selectedOptionId: string | null
  submittedIsCorrect?: boolean | null
  submittedPoints?: number | null
  questionNumber: number
  questionTotal?: number | null
  roundNumber: number
  sectionTitle: string | null
  timerStartIso: string | null
  timerEndIso: string | null
  isPaused: boolean
  serverSyncedTimer?: boolean
  question?: QuizQuestion | LiveQuizQuestion | null
  primaryLocale?: AppLocale
  leaderboardEntries?: SessionLeaderboardEntry[]
  currentPlayerId?: string | null
}>()

const emit = defineEmits<{
  submit: [optionId: string]
}>()

const sessionStore = useSessionStore()
const { t } = useI18n()

const currentQuestion = computed(() =>
  props.question === undefined ? sessionStore.currentQuestion : props.question,
)
const primaryLocale = computed(
  () =>
    props.primaryLocale ?? sessionStore.game?.primaryLocale ?? defaultAppLocale,
)
const questionTotal = computed(
  () => props.questionTotal ?? sessionStore.game?.questionCount ?? null,
)
const leaderboard = computed(
  () => props.leaderboardEntries ?? sessionStore.leaderboard,
)
const myEntry = computed(() => {
  const playerId =
    props.currentPlayerId ?? sessionStore.snapshot?.currentPlayerId ?? null
  return leaderboard.value.find((entry) => entry.playerId === playerId) ?? null
})
const localizedQuestionPrompt = computed(() => {
  const question = currentQuestion.value
  if (!question) return ""
  return localizedText(
    question.prompt,
    question.promptI18n,
    primaryLocale.value,
  )
})
const localizedRevealText = computed(() => {
  const question = currentQuestion.value
  if (!question?.revealText) return ""
  return localizedText(
    question.revealText,
    question.revealTextI18n,
    primaryLocale.value,
  )
})
const localizedOptions = computed(
  () =>
    currentQuestion.value?.options.map((option, index) => ({
      ...option,
      index,
      localizedText: localizedText(
        option.text,
        option.textI18n,
        primaryLocale.value,
      ),
    })) ?? [],
)
const correctOption = computed(() =>
  localizedOptions.value.find(
    (option) => option.id === currentQuestion.value?.correctOptionId,
  ),
)
const selectedOption = computed(() =>
  localizedOptions.value.find((option) => option.id === props.selectedOptionId),
)
const revealStatus = computed(() => {
  if (props.selectedOptionId == null) return "noAnswer"
  return props.submittedIsCorrect ? "correct" : "incorrect"
})
const LETTERS = ["A", "B", "C", "D"]
const questionLabel = computed(() =>
  questionTotal.value
    ? t("questionPhase.questionCount", {
        current: props.questionNumber,
        total: questionTotal.value,
      })
    : t("questionPhase.questionNumber", { current: props.questionNumber }),
)
const questionMedia = computed(() => currentQuestion.value?.media ?? null)
const revealMedia = computed(() => currentQuestion.value?.revealMedia ?? null)

// Ratios of pictures uploaded before dimensions were stored, by URL.
const measuredRatios = ref<Record<string, number>>({})

function rememberRatio(
  media: QuestionMedia | null,
  width: number,
  height: number,
) {
  if (!media?.publicUrl || (media.width && media.height)) return
  measuredRatios.value = {
    ...measuredRatios.value,
    [media.publicUrl]: width / height,
  }
}

function visualMedia(media: QuestionMedia | null) {
  return media?.publicUrl && media.kind !== "audio" ? media : null
}

function audioMedia(media: QuestionMedia | null) {
  return media?.publicUrl && media.kind === "audio" ? media : null
}

function mediaRatio(media: QuestionMedia | null) {
  if (!media) return null
  if (media.width && media.height) return media.width / media.height
  return measuredRatios.value[media.publicUrl ?? ""] ?? FALLBACK_MEDIA_RATIO
}

function layoutFor(ratio: number | null): MediaLayout {
  if (ratio == null) return "text"
  return ratio >= LANDSCAPE_MIN_RATIO ? "stack" : "split"
}

const questionVisual = computed(() => visualMedia(questionMedia.value))
const questionAudio = computed(() => audioMedia(questionMedia.value))
const questionRatio = computed(() => mediaRatio(questionVisual.value))
const questionLayout = computed(() => layoutFor(questionRatio.value))
const revealVisual = computed(() => visualMedia(revealMedia.value))
const revealAudio = computed(() => audioMedia(revealMedia.value))
const revealRatio = computed(() => mediaRatio(revealVisual.value))

// Host only: the picture takes the whole stage and the answers step aside.
// Players still see the answers on their phones.
const isMediaFocused = ref(false)
const showMediaFocus = computed(
  () => isMediaFocused.value && questionVisual.value != null,
)
watch(
  () => currentQuestion.value?.id,
  () => {
    isMediaFocused.value = false
  },
)

const answersFitOneRow = computed(() =>
  localizedOptions.value.every(
    (option) => option.localizedText.length <= ROW_ANSWER_MAX_CHARS,
  ),
)

const hostStageClass = computed(() => {
  if (showMediaFocus.value) return "grid-rows-[auto_minmax(0,1fr)]"
  if (questionLayout.value === "stack")
    return "grid-rows-[auto_minmax(0,1fr)_auto]"
  if (questionLayout.value === "split")
    return "grid-rows-[auto_minmax(0,1fr)_auto] md:host-split-columns md:grid-rows-[auto_minmax(0,1fr)]"
  return "grid-rows-[auto_minmax(0,1fr)]"
})
const hostPromptClass = computed(() => {
  if (showMediaFocus.value) return "text-[clamp(1.3rem,2.2vw,2.4rem)]"
  if (questionLayout.value === "stack")
    return "text-[clamp(1.5rem,2.8vw,3.2rem)]"
  if (questionLayout.value === "split")
    return "text-[clamp(1.6rem,3.2vw,3.6rem)] md:col-start-2 md:row-start-1"
  return "text-[clamp(2rem,4.2vw,4.2rem)]"
})
const hostAnswersClass = computed(() => {
  if (questionLayout.value === "stack")
    return answersFitOneRow.value ? "md:grid-cols-4" : "md:grid-cols-2"
  if (questionLayout.value === "split")
    return "sm:grid-cols-2 md:col-start-2 md:row-start-2 md:grid-cols-1"
  return "md:grid-cols-2"
})
const hostAnswerClass = computed(() =>
  questionLayout.value === "text"
    ? "!min-h-[5.5rem] !text-[clamp(1.3rem,2.3vw,2.4rem)]"
    : "!min-h-[3.75rem] !text-[clamp(1.05rem,1.7vw,1.8rem)]",
)
// With media, the reveal has two zones: the picture on the left, and one
// column with the answer, the explanation and the top of the leaderboard.
const revealGridClass = computed(() =>
  revealVisual.value
    ? "lg:host-split-columns lg:grid-rows-[auto_minmax(0,1fr)] [--media-column-max:60%]"
    : "content-start lg:grid-cols-[minmax(0,1fr)_minmax(16rem,22rem)]",
)
const revealLeaderboard = computed(() =>
  leaderboard.value.slice(0, revealVisual.value ? 3 : 8),
)

// The phone shows a question picture between the prompt and the answers. It
// only takes the height the answers leave, so the answers never scroll away.
const playerPhoto = computed(() =>
  questionVisual.value?.kind === "image" ? questionVisual.value : null,
)
const { src: playerPhotoSrc, onError: onPlayerPhotoError } =
  useMediaSource(playerPhoto)
const playerPhotoStyle = computed(() => ({
  "--media-ratio": String(questionRatio.value ?? FALLBACK_MEDIA_RATIO),
  maxHeight: `calc((min(100vw, 36rem) - 2rem) / ${questionRatio.value ?? FALLBACK_MEDIA_RATIO})`,
}))
const photoDialog = ref<HTMLDialogElement | null>(null)

function openPhoto() {
  photoDialog.value?.showModal()
}

function closePhoto() {
  photoDialog.value?.close()
}

function playerOptionState(optionId: string) {
  if (!selectedOption.value) return "default"
  return optionId === selectedOption.value.id ? "selected" : "muted"
}
</script>

<template>
  <!-- TV / laptop that everyone looks at -->
  <section
    v-if="isHost"
    class="flex h-[100svh] max-h-[100svh] w-full min-w-0 flex-col overflow-y-auto pb-28"
  >
    <header
      class="flex items-center gap-4 border-b-2 border-warm-border bg-white px-[clamp(1rem,3vw,3rem)] py-3 text-[clamp(1.1rem,1.6vw,1.6rem)] font-extrabold text-foreground"
    >
      <span class="shrink-0">{{ questionLabel }}</span>
      <span
        v-if="sectionTitle"
        class="min-w-0 truncate text-[color:var(--text-muted)]"
      >
        {{ sectionTitle }}
      </span>
      <SessionTimer
        v-if="isQuestionActive"
        class="ml-auto"
        :start-iso="timerStartIso"
        :end-iso="timerEndIso"
        :is-paused="isPaused"
        :server-synced="serverSyncedTimer !== false"
        inline
      />
    </header>

    <div
      v-if="isQuestionActive"
      class="size-container mx-auto min-h-0 w-full max-w-[90rem] flex-1 px-[clamp(1rem,3vw,3rem)] py-[clamp(0.75rem,2.5vh,2rem)]"
      :style="
        questionRatio ? { '--media-ratio': String(questionRatio) } : undefined
      "
    >
      <div
        class="grid h-full grid-cols-1 gap-x-[clamp(1.25rem,3vw,3rem)] gap-y-[clamp(0.75rem,2.2vh,1.5rem)]"
        :class="hostStageClass"
      >
        <div class="grid min-w-0 content-start gap-3" :class="hostPromptClass">
          <h1 class="break-words font-extrabold leading-[1.12] text-foreground">
            {{ localizedQuestionPrompt }}
          </h1>
          <MediaAsset
            v-if="questionAudio"
            :media="questionAudio"
            :framed="false"
            class="!h-auto max-w-[40rem]"
          />
        </div>

        <div
          v-if="questionVisual"
          class="size-container relative min-h-0 min-w-0"
          :class="
            questionLayout === 'split' && !showMediaFocus
              ? 'md:col-start-1 md:row-span-2 md:row-start-1'
              : null
          "
        >
          <div
            class="media-fit-box absolute inset-0 m-auto overflow-hidden rounded-[1rem] bg-muted"
          >
            <MediaAsset
              :media="questionVisual"
              :alt="t('questionPhase.questionMediaAlt')"
              fit="contain"
              presentation="fill"
              :framed="false"
              class="!rounded-none"
              @measured="
                (width, height) => rememberRatio(questionVisual, width, height)
              "
            />
            <button
              type="button"
              class="absolute right-3 top-3 grid size-12 place-items-center rounded-full bg-white/92 text-foreground shadow-[0_6px_18px_rgba(55,37,26,0.18)] transition hover:bg-white"
              :aria-label="
                showMediaFocus
                  ? t('questionPhase.showAnswers')
                  : t('questionPhase.enlargeMedia')
              "
              :aria-pressed="showMediaFocus"
              @click="isMediaFocused = !isMediaFocused"
            >
              <Minimize2
                v-if="showMediaFocus"
                class="size-6"
                aria-hidden="true"
              />
              <Maximize2 v-else class="size-6" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div
          v-if="!showMediaFocus"
          class="grid gap-3 self-end"
          :class="hostAnswersClass"
        >
          <AnswerOption
            v-for="option in localizedOptions"
            :key="option.id"
            :index="option.index"
            presentation="host"
            :class="hostAnswerClass"
          >
            {{ option.localizedText }}
          </AnswerOption>
        </div>
      </div>
    </div>

    <div
      v-else
      class="size-container mx-auto min-h-0 w-full max-w-[90rem] flex-1 px-[clamp(1rem,3vw,3rem)] py-[clamp(0.75rem,2.5vh,2rem)]"
      :style="
        revealRatio ? { '--media-ratio': String(revealRatio) } : undefined
      "
      role="status"
      aria-live="polite"
    >
      <div
        class="grid h-full grid-cols-1 gap-x-[clamp(1.5rem,3vw,3rem)] gap-y-[clamp(1rem,2.5vh,2rem)]"
        :class="revealGridClass"
      >
        <div
          v-if="revealVisual"
          class="size-container relative h-[40svh] min-w-0 lg:row-span-2 lg:h-auto"
        >
          <div
            class="media-fit-box absolute inset-0 mx-auto mb-auto overflow-hidden rounded-[1rem] bg-muted"
          >
            <MediaAsset
              :media="revealVisual"
              :alt="t('questionPhase.revealMediaAlt')"
              fit="contain"
              presentation="fill"
              autoplay
              :framed="false"
              class="!rounded-none"
              @measured="
                (width, height) => rememberRatio(revealVisual, width, height)
              "
            />
          </div>
        </div>

        <div class="grid min-w-0 content-start gap-4">
          <div class="grid min-w-0 gap-3">
            <p
              class="text-[clamp(1.1rem,1.6vw,1.6rem)] font-bold text-[color:var(--text-muted)]"
            >
              {{ localizedQuestionPrompt }}
            </p>
            <h1
              class="text-[clamp(1.6rem,2.6vw,2.6rem)] font-extrabold text-foreground"
            >
              {{ t("questionPhase.correctAnswer") }}
            </h1>
            <AnswerOption
              v-if="correctOption"
              :index="correctOption.index"
              presentation="host"
              class="!min-h-[5.5rem] !text-[clamp(1.5rem,2.6vw,2.6rem)]"
            >
              {{ correctOption.localizedText }}
              <template #badge>
                <Check class="size-[1.2em] shrink-0" aria-hidden="true" />
              </template>
            </AnswerOption>
          </div>
          <MediaAsset
            v-if="revealAudio"
            :media="revealAudio"
            autoplay
            :framed="false"
            class="!h-auto"
          />
          <div v-if="localizedRevealText" class="panel">
            <h2 class="text-[1.3rem] font-extrabold text-foreground">
              {{ t("questionPhase.didYouKnow") }}
            </h2>
            <p class="mt-1 text-[clamp(1.1rem,1.5vw,1.5rem)]">
              {{ localizedRevealText }}
            </p>
          </div>
        </div>

        <div
          v-if="leaderboard.length"
          class="grid min-h-0 min-w-0 content-start gap-3"
          :class="revealVisual ? 'lg:col-start-2 lg:row-start-2' : null"
        >
          <h2
            class="font-extrabold text-foreground"
            :class="
              revealVisual
                ? 'text-[clamp(1.3rem,1.9vw,2rem)]'
                : 'text-[clamp(1.6rem,2.6vw,2.6rem)]'
            "
          >
            {{ t("leaderboardPhase.title") }}
          </h2>
          <ol class="grid gap-2">
            <li
              v-for="entry in revealLeaderboard"
              :key="entry.playerId"
              class="grid grid-cols-[2.5rem_auto_1fr_auto] items-center gap-3 rounded-[0.85rem] border-2 border-warm-border bg-white px-3 font-extrabold text-foreground"
              :class="
                revealVisual
                  ? 'py-1.5 text-[clamp(1rem,1.4vw,1.4rem)]'
                  : 'py-2 text-[clamp(1.1rem,1.6vw,1.6rem)]'
              "
            >
              <span class="text-center text-[color:var(--text-muted)]">
                {{ entry.rank }}
              </span>
              <AvatarPortrait
                :avatar-key="entry.avatarKey"
                :avatar-asset-path="entry.avatarAssetPath"
                :alt="entry.displayName"
                size="sm"
              />
              <span class="truncate">{{ entry.displayName }}</span>
              <span>{{ entry.score }}</span>
            </li>
          </ol>
        </div>
      </div>
    </div>
  </section>

  <!-- Each player's phone -->
  <section
    v-else
    class="mx-auto flex h-[100svh] max-h-[100svh] w-full min-w-0 max-w-xl flex-col overflow-y-auto"
  >
    <header
      class="flex items-center justify-between gap-3 border-b-2 border-warm-border bg-white px-4 py-3 font-extrabold text-foreground"
    >
      <span>{{ questionLabel }}</span>
      <span v-if="sectionTitle" class="truncate text-[color:var(--text-muted)]">
        {{ sectionTitle }}
      </span>
    </header>

    <div
      v-if="isQuestionActive"
      class="flex min-h-0 flex-1 flex-col gap-4 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4"
    >
      <SessionTimer
        :start-iso="timerStartIso"
        :end-iso="timerEndIso"
        :is-paused="isPaused"
        :server-synced="serverSyncedTimer !== false"
      />

      <p
        v-if="selectedOption"
        class="notice notice-ok"
        role="status"
        aria-live="polite"
      >
        <template v-if="isSubmitting">
          {{ t("common.saving") }}
        </template>
        <template v-else>
          <Check class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <span>
            <b>{{ t("questionPhase.lockedIn") }}</b>
            {{ t("questionPhase.waitingBody") }}
          </span>
        </template>
      </p>
      <p v-else-if="answerError" class="notice notice-error" role="alert">
        {{ answerError }}
      </p>

      <h1
        class="break-words text-[clamp(1.5rem,6.5vw,2.2rem)] font-extrabold leading-[1.15] text-foreground"
      >
        {{ localizedQuestionPrompt }}
      </h1>

      <div
        v-if="playerPhoto"
        class="size-container relative min-h-0 flex-1"
        :style="playerPhotoStyle"
      >
        <button
          type="button"
          class="phone-photo media-fit-box absolute inset-0 m-auto overflow-hidden rounded-[1rem] bg-muted"
          :aria-label="t('questionPhase.openPicture')"
          @click="openPhoto"
        >
          <MediaAsset
            :media="playerPhoto"
            :alt="t('questionPhase.questionMediaAlt')"
            fit="contain"
            presentation="fill"
            :framed="false"
            class="!rounded-none"
            @measured="
              (width, height) => rememberRatio(playerPhoto, width, height)
            "
          />
          <span
            class="absolute right-2 top-2 grid size-10 place-items-center rounded-full bg-white/92 text-foreground shadow-[0_4px_12px_rgba(55,37,26,0.18)]"
            aria-hidden="true"
          >
            <Maximize2 class="size-5" />
          </span>
        </button>
      </div>
      <p v-else-if="questionMedia?.publicUrl" class="notice notice-info">
        <Tv class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <span>{{ t("questionPhase.mediaOnTv") }}</span>
      </p>

      <p v-if="!selectedOption" class="text-[color:var(--text-muted)]">
        {{ t("questionPhase.tapAnswer") }}
      </p>

      <div class="grid shrink-0 gap-3">
        <AnswerOption
          v-for="option in localizedOptions"
          :key="option.id"
          :index="option.index"
          :state="playerOptionState(option.id)"
          :disabled="answerLocked || isSubmitting || Boolean(selectedOption)"
          :interactive="!answerLocked && !isSubmitting && !selectedOption"
          @click="emit('submit', option.id)"
        >
          {{ option.localizedText }}
          <template v-if="option.id === selectedOption?.id" #badge>
            <span
              class="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[0.9rem] text-foreground"
            >
              <Check class="size-4" aria-hidden="true" />
              {{ t("questionPhase.yourAnswer") }}
            </span>
          </template>
        </AnswerOption>
      </div>
    </div>

    <div
      v-else-if="isReveal"
      class="grid gap-4 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4"
      role="status"
      aria-live="polite"
    >
      <div
        class="grid gap-1 rounded-[1rem] p-5"
        :class="{
          'bg-success-surface text-success-text': revealStatus === 'correct',
          'bg-danger-surface text-[#7a1f1f]': revealStatus === 'incorrect',
          'bg-muted text-foreground': revealStatus === 'noAnswer',
        }"
      >
        <span
          class="mb-2 grid size-14 place-items-center rounded-full text-white"
          :class="{
            'bg-success': revealStatus === 'correct',
            'bg-destructive': revealStatus === 'incorrect',
            'bg-[color:var(--text-muted)]': revealStatus === 'noAnswer',
          }"
          aria-hidden="true"
        >
          <Check
            v-if="revealStatus === 'correct'"
            class="size-8"
            stroke-width="3"
          />
          <X
            v-else-if="revealStatus === 'incorrect'"
            class="size-8"
            stroke-width="3"
          />
          <Clock v-else class="size-8" stroke-width="3" />
        </span>
        <h1 class="text-[2rem] font-extrabold leading-tight">
          {{ t(`questionPhase.${revealStatus}`) }}
        </h1>
        <p class="text-[1.15rem]">
          <template v-if="revealStatus === 'correct'">
            {{
              t(
                "questionPhase.pointsEarned",
                { score: submittedPoints ?? 0 },
                submittedPoints ?? 0,
              )
            }}
          </template>
          <template v-else-if="revealStatus === 'incorrect' && selectedOption">
            {{
              t("questionPhase.youChose", {
                letter: LETTERS[selectedOption.index],
                answer: selectedOption.localizedText,
              })
            }}
          </template>
          <template v-else>{{ t("questionPhase.noPoints") }}</template>
        </p>
      </div>

      <template v-if="revealStatus !== 'correct' && correctOption">
        <p class="font-extrabold text-foreground">
          {{ t("questionPhase.rightAnswerWas") }}
        </p>
        <AnswerOption :index="correctOption.index">
          {{ correctOption.localizedText }}
        </AnswerOption>
      </template>
      <AnswerOption v-else-if="correctOption" :index="correctOption.index">
        {{ correctOption.localizedText }}
      </AnswerOption>

      <div v-if="myEntry" class="panel text-[1.1rem]">
        <p class="font-extrabold text-foreground">
          {{
            t(
              "questionPhase.yourScore",
              { score: myEntry.score },
              myEntry.score,
            )
          }}
        </p>
        <p>
          {{
            t("questionPhase.yourPlace", {
              rank: myEntry.rank,
              total: leaderboard.length,
            })
          }}
        </p>
      </div>

      <p
        class="flex items-center justify-center gap-2 text-center text-[color:var(--text-muted)]"
      >
        <Tv class="size-5" aria-hidden="true" />
        {{ t("questionPhase.watchTv") }}
      </p>
    </div>

    <dialog
      v-if="playerPhoto"
      ref="photoDialog"
      class="m-0 h-[100svh] max-h-none w-screen max-w-none items-center justify-center bg-black/90 p-4 open:flex backdrop:bg-black/60"
      :aria-label="t('questionPhase.questionMediaAlt')"
      @click.self="closePhoto"
    >
      <img
        :src="playerPhotoSrc"
        :alt="t('questionPhase.questionMediaAlt')"
        class="max-h-full max-w-full rounded-[0.75rem] object-contain"
        @error="onPlayerPhotoError"
      />
      <button
        type="button"
        class="absolute right-4 top-4 grid size-12 place-items-center rounded-full bg-white text-foreground"
        :aria-label="t('questionPhase.closePicture')"
        @click="closePhoto"
      >
        <X class="size-6" aria-hidden="true" />
      </button>
    </dialog>
  </section>
</template>
