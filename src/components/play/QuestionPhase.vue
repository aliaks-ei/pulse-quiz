<script setup lang="ts">
import { computed } from "vue"
import { Check, Clock, Tv, X } from "lucide-vue-next"
import { useI18n } from "vue-i18n"

import AvatarPortrait from "@/components/avatars/AvatarPortrait.vue"
import MediaAsset from "@/components/media/MediaAsset.vue"
import AnswerOption from "@/components/play/AnswerOption.vue"
import SessionTimer from "@/components/play/SessionTimer.vue"
import { localizedText } from "@/i18n"
import { defaultAppLocale, type AppLocale } from "@/i18n/locale"
import { useSessionStore } from "@/stores/session"
import type {
  LiveQuizQuestion,
  QuizQuestion,
  SessionLeaderboardEntry,
} from "@/types/domain"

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
      class="flex items-center justify-between gap-4 border-b-2 border-warm-border bg-white px-[clamp(1rem,3vw,3rem)] py-3 text-[clamp(1.1rem,1.6vw,1.6rem)] font-extrabold text-foreground"
    >
      <span>{{ questionLabel }}</span>
      <span v-if="sectionTitle" class="truncate text-[color:var(--text-muted)]">
        {{ sectionTitle }}
      </span>
    </header>

    <div
      v-if="isQuestionActive"
      class="mx-auto flex w-full max-w-[90rem] flex-1 flex-col gap-[clamp(1rem,2.5vh,2rem)] px-[clamp(1rem,3vw,3rem)] pt-[clamp(1rem,3vh,2.5rem)]"
    >
      <SessionTimer
        :start-iso="timerStartIso"
        :end-iso="timerEndIso"
        :is-paused="isPaused"
        :server-synced="serverSyncedTimer !== false"
        size="lg"
      />
      <h1
        class="break-words text-[clamp(2rem,4.2vw,4.2rem)] font-extrabold leading-[1.1] text-foreground"
      >
        {{ localizedQuestionPrompt }}
      </h1>
      <MediaAsset
        v-if="questionMedia"
        :media="questionMedia"
        :alt="t('questionPhase.questionMediaAlt')"
        fit="contain"
        :framed="false"
        class="mx-auto max-h-[38svh] w-auto max-w-full rounded-[1rem] [&_img]:max-h-[38svh] [&_img]:rounded-[1rem] [&_video]:max-h-[38svh] [&_video]:rounded-[1rem]"
      />
      <div class="mt-auto grid gap-3 md:grid-cols-2">
        <AnswerOption
          v-for="option in localizedOptions"
          :key="option.id"
          :index="option.index"
          presentation="host"
        >
          {{ option.localizedText }}
        </AnswerOption>
      </div>
    </div>

    <div
      v-else
      class="mx-auto grid w-full max-w-[90rem] flex-1 gap-[clamp(1.5rem,3vw,3rem)] px-[clamp(1rem,3vw,3rem)] pt-[clamp(1rem,3vh,2.5rem)] lg:grid-cols-[1.2fr_1fr]"
      role="status"
      aria-live="polite"
    >
      <div class="grid content-start gap-4">
        <p
          class="text-[clamp(1.2rem,1.8vw,1.8rem)] font-bold text-[color:var(--text-muted)]"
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
        <MediaAsset
          v-if="revealMedia"
          :media="revealMedia"
          :alt="t('questionPhase.revealMediaAlt')"
          fit="contain"
          autoplay
          :framed="false"
          class="max-h-[34svh] w-auto max-w-full rounded-[1rem] [&_img]:max-h-[34svh] [&_img]:rounded-[1rem] [&_video]:max-h-[34svh] [&_video]:rounded-[1rem]"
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

      <div v-if="leaderboard.length" class="grid content-start gap-3">
        <h2
          class="text-[clamp(1.6rem,2.6vw,2.6rem)] font-extrabold text-foreground"
        >
          {{ t("leaderboardPhase.title") }}
        </h2>
        <ol class="grid gap-2">
          <li
            v-for="entry in leaderboard.slice(0, 8)"
            :key="entry.playerId"
            class="grid grid-cols-[2.5rem_auto_1fr_auto] items-center gap-3 rounded-[0.85rem] border-2 border-warm-border bg-white px-3 py-2 text-[clamp(1.1rem,1.6vw,1.6rem)] font-extrabold text-foreground"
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
      class="grid gap-4 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4"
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
      <p v-if="!selectedOption" class="text-[color:var(--text-muted)]">
        {{ t("questionPhase.tapAnswer") }}
      </p>

      <div class="grid gap-3">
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
  </section>
</template>
