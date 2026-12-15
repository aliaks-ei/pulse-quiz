<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import {
  Check,
  ChevronDown,
  CircleAlert,
  Ellipsis,
  Pencil,
  Play,
} from "lucide-vue-next"
import { useI18n } from "vue-i18n"
import { useRoute, useRouter } from "vue-router"

import GameManageSkeleton from "@/components/gameManage/GameManageSkeleton.vue"
import MediaAsset from "@/components/media/MediaAsset.vue"
import PageShell from "@/components/layout/PageShell.vue"
import PageHeader from "@/components/layout/PageHeader.vue"
import ConfirmDialog from "@/components/ui/ConfirmDialog.vue"
import AnswerMark from "@/components/play/AnswerMark.vue"
import Button from "@/components/ui/Button.vue"
import { useCopyToClipboard } from "@/composables/useCopyToClipboard"
import { localizedText, translate } from "@/i18n"
import { getReadinessIssues } from "@/lib/quizReadiness"
import { buildInviteUrl } from "@/lib/utils"
import { getCanonicalSessionRoute } from "@/lib/sessionHelpers"
import { getUserFacingError } from "@/lib/userFacingError"
import { getPhaseLabel } from "@/lib/uiCopy"
import { gameService } from "@/services/gameService"
import type {
  Game,
  GameStatusSummary,
  StartSessionResult,
} from "@/types/domain"

const route = useRoute()
const router = useRouter()
const game = ref<Game | null>(null)
const gameStatus = ref<GameStatusSummary | null>(null)
const session = ref<StartSessionResult | null>(null)
const isLaunching = ref(false)
const isLoading = ref(true)
const isDeleting = ref(false)
const isEndingSession = ref(false)
const error = ref<string | null>(null)
const { copied: inviteCopied, copy: copyToClipboard } = useCopyToClipboard(1800)
const isDeleteOpen = ref(false)
const isEndSessionOpen = ref(false)
const openQuestions = ref(new Set<string>())
const { t } = useI18n()

const currentSession = computed(() => {
  if (session.value) return session.value
  if (!gameStatus.value?.activeSessionId || !gameStatus.value.activeInviteCode)
    return null

  return {
    sessionId: gameStatus.value.activeSessionId,
    inviteCode: gameStatus.value.activeInviteCode,
    reusedExisting: true,
  } satisfies StartSessionResult
})

const inviteUrl = computed(() =>
  currentSession.value ? buildInviteUrl(currentSession.value.inviteCode) : "",
)
const activeSessionRoute = computed(() => {
  if (!gameStatus.value?.activeSessionId || !gameStatus.value.activePhase)
    return ""
  return getCanonicalSessionRoute(
    gameStatus.value.activeSessionId,
    gameStatus.value.activePhase,
  )
})
// Unfinished quizzes are saved as the host writes; a game needs them complete.
const readinessIssues = computed(() =>
  game.value
    ? getReadinessIssues(game.value).map(({ key, params }) =>
        translate(key, params),
      )
    : [],
)
const isReady = computed(() => !readinessIssues.value.length)

const localizedGameTitle = computed(() => {
  if (!game.value) return ""
  return localizedText(
    game.value.title,
    game.value.titleI18n,
    game.value.primaryLocale,
  )
})

function localizedQuestionPrompt(question: Game["questions"][number]) {
  if (!question.prompt.trim()) return t("gameBuilderView.untitledQuestion")
  if (!game.value) return question.prompt
  return localizedText(
    question.prompt,
    question.promptI18n,
    game.value.primaryLocale,
  )
}

function localizedOptionText(
  option: Game["questions"][number]["options"][number],
) {
  if (!game.value) return option.text
  return localizedText(option.text, option.textI18n, game.value.primaryLocale)
}

function updateQuestionDisclosure(event: Event, questionId: string) {
  const disclosure = event.target as HTMLDetailsElement
  if (disclosure.open) openQuestions.value.add(questionId)
  else openQuestions.value.delete(questionId)
}

function localizedRevealText(question: Game["questions"][number]) {
  if (!game.value || !question.revealText) return ""
  return localizedText(
    question.revealText,
    question.revealTextI18n,
    game.value.primaryLocale,
  )
}

onMounted(async () => {
  isLoading.value = true
  error.value = null

  try {
    const gameId = route.params.gameId as string
    const [loadedGame, loadedStatus] = await Promise.all([
      gameService.getGame(gameId),
      gameService.getGameStatus(gameId),
    ])

    game.value = loadedGame
    gameStatus.value = loadedStatus
    if (!loadedGame) error.value = t("gameManageView.loadError")
  } catch (loadError) {
    error.value = getUserFacingError(loadError, "gameManageView.loadError")
  } finally {
    isLoading.value = false
  }
})

async function launchSession() {
  if (!game.value) return

  isLaunching.value = true
  error.value = null

  try {
    if (activeSessionRoute.value) {
      await router.push(activeSessionRoute.value)
      return
    }
    session.value = await gameService.startSession(game.value.id)
    gameStatus.value = await gameService.getGameStatus(game.value.id)
    const nextRoute =
      gameStatus.value?.activeSessionId && gameStatus.value.activePhase
        ? getCanonicalSessionRoute(
            gameStatus.value.activeSessionId,
            gameStatus.value.activePhase,
          )
        : `/session/${session.value.sessionId}/lobby`

    await router.push(nextRoute)
  } catch (launchError) {
    error.value = getUserFacingError(launchError, "gameManageView.launchError")
  } finally {
    isLaunching.value = false
  }
}

async function copyInvite() {
  if (!inviteUrl.value) return
  await copyToClipboard(inviteUrl.value)
}

async function endActiveSession() {
  const status = gameStatus.value
  if (!status?.activeSessionId) return

  isEndingSession.value = true
  error.value = null

  try {
    await gameService.cancelSession(status.activeSessionId)
    isEndSessionOpen.value = false
    session.value = null
    gameStatus.value = {
      ...status,
      activeSessionId: null,
      activeInviteCode: null,
      activePhase: null,
      activeSessionUpdatedAt: null,
      activePlayerCount: 0,
      activeHostConnected: false,
    }
  } catch (endError) {
    error.value = getUserFacingError(endError, "gameManageView.endRoomError")
  } finally {
    isEndingSession.value = false
  }
}

async function deleteTemplate() {
  if (!game.value) return

  isDeleting.value = true
  error.value = null

  try {
    await gameService.deleteGame(game.value.id)
    isDeleteOpen.value = false
    await router.push("/library")
  } catch (deleteError) {
    error.value = getUserFacingError(deleteError, "gameManageView.deleteError")
  } finally {
    isDeleting.value = false
  }
}
</script>

<template>
  <PageShell stack class="max-w-host">
    <div class="grid gap-6 sm:gap-8">
      <GameManageSkeleton v-if="isLoading" />

      <p v-if="error" role="alert" class="notice notice-error">{{ error }}</p>

      <template v-if="game">
        <section class="panel grid gap-5">
          <PageHeader
            :title="localizedGameTitle"
            class="[overflow-wrap:anywhere]"
          />

          <div v-if="currentSession" class="notice notice-ok flex-wrap">
            <span class="font-bold">{{
              t("gameManageView.liveRoomActive")
            }}</span>
            <span>{{
              t("gameManageView.roomCode", { code: currentSession.inviteCode })
            }}</span>
            <span v-if="gameStatus?.activePhase">{{
              getPhaseLabel(gameStatus.activePhase)
            }}</span>
          </div>
          <p
            v-else-if="isReady"
            class="max-w-[55ch] text-[color:var(--text-muted)]"
          >
            {{ t("gameManageView.liveRoomBody") }}
          </p>
          <div v-else class="notice notice-warn grid gap-2">
            <p class="flex items-center gap-2 font-bold">
              <CircleAlert class="size-5 shrink-0" aria-hidden="true" />
              {{ t("gameManageView.notReadyTitle") }}
            </p>
            <ul class="list-disc pl-5">
              <li v-for="issue in readinessIssues" :key="issue">
                {{ issue }}
              </li>
            </ul>
          </div>

          <div class="grid gap-3 sm:flex sm:items-start">
            <Button
              v-if="!isReady && !currentSession"
              :to="`/games/${game.id}/edit`"
              class="max-sm:w-full"
            >
              <Pencil class="size-5 shrink-0" aria-hidden="true" />
              {{ t("gameManageView.finishQuiz") }}
            </Button>
            <Button
              v-if="isReady || currentSession"
              :loading="isLaunching"
              class="max-sm:w-full"
              @click="launchSession"
            >
              <Play
                v-if="!currentSession && !isLaunching"
                class="size-5 shrink-0"
                aria-hidden="true"
              />
              {{
                isLaunching
                  ? t("common.opening")
                  : currentSession
                    ? t("common.openRoom")
                    : t("common.startRoom")
              }}
            </Button>

            <details data-menu class="relative">
              <summary
                class="flex min-h-12 cursor-pointer list-none items-center justify-center gap-2 rounded-[0.75rem] border-2 border-field bg-white px-4 font-bold text-foreground hover:bg-secondary [&::-webkit-details-marker]:hidden"
              >
                <Ellipsis class="size-5 shrink-0" aria-hidden="true" />
                {{ t("common.more") }}
              </summary>
              <div
                class="absolute left-0 z-10 mt-2 grid w-64 max-w-[calc(100vw-5rem)] gap-1 rounded-xl border-2 border-warm-border bg-white p-2 shadow-lg"
              >
                <RouterLink
                  v-if="isReady"
                  :to="`/games/${game.id}/walkthrough`"
                  class="flex min-h-12 items-center rounded-lg px-3 font-bold hover:bg-secondary"
                >
                  {{ t("gameManageView.walkthrough") }}
                </RouterLink>
                <template v-if="currentSession">
                  <button
                    type="button"
                    class="flex min-h-12 items-center rounded-lg px-3 text-left font-bold hover:bg-secondary"
                    aria-live="polite"
                    @click="copyInvite"
                  >
                    {{
                      inviteCopied
                        ? t("common.linkCopied")
                        : t("common.copyLink")
                    }}
                  </button>
                  <RouterLink
                    :to="`/join/${currentSession.inviteCode}`"
                    class="flex min-h-12 items-center rounded-lg px-3 font-bold hover:bg-secondary"
                  >
                    {{ t("common.openJoinPage") }}
                  </RouterLink>
                  <button
                    v-if="gameStatus?.activeSessionId"
                    type="button"
                    class="flex min-h-12 items-center rounded-lg px-3 text-left font-bold text-destructive hover:bg-danger-surface"
                    @click="isEndSessionOpen = true"
                  >
                    {{ t("common.endRoom") }}
                  </button>
                </template>
                <button
                  type="button"
                  class="flex min-h-12 items-center rounded-lg px-3 text-left font-bold text-destructive hover:bg-danger-surface"
                  @click="isDeleteOpen = true"
                >
                  {{ t("common.deleteQuiz") }}
                </button>
              </div>
            </details>
          </div>
        </section>

        <section aria-labelledby="quiz-questions" class="grid gap-4">
          <div
            class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2"
          >
            <div>
              <h2
                id="quiz-questions"
                class="text-2xl font-extrabold text-foreground"
              >
                {{ t("gameManageView.questions") }}
              </h2>
              <p
                v-if="game.questions.length"
                class="text-[color:var(--text-muted)]"
              >
                {{ t("gameManageView.questionsHint") }}
              </p>
            </div>
            <Button :to="`/games/${game.id}/edit`" variant="secondary">
              {{ t("libraryView.editQuiz") }}
            </Button>
          </div>

          <ol
            v-if="game.questions.length"
            class="overflow-hidden rounded-xl border-2 border-warm-border bg-white"
          >
            <li v-for="(question, index) in game.questions" :key="question.id">
              <details
                class="group"
                :class="index > 0 ? 'border-t border-warm-border' : ''"
                @toggle="updateQuestionDisclosure($event, question.id)"
              >
                <summary
                  class="grid min-h-16 cursor-pointer list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-4 text-foreground hover:bg-secondary/55 focus-visible:-outline-offset-4 group-open:bg-secondary/55 sm:gap-4 sm:px-6 [&::-webkit-details-marker]:hidden"
                >
                  <span
                    class="min-w-7 text-center text-lg leading-snug font-bold tabular-nums text-primary"
                    aria-hidden="true"
                    >{{ index + 1 }}</span
                  >
                  <span
                    class="text-lg leading-snug font-bold [overflow-wrap:anywhere]"
                  >
                    <span class="sr-only"
                      >{{
                        t("gameManageView.questionLabel", {
                          number: index + 1,
                        })
                      }}.
                    </span>
                    {{ localizedQuestionPrompt(question) }}
                  </span>
                  <ChevronDown
                    class="size-6 text-primary group-open:rotate-180"
                    aria-hidden="true"
                  />
                </summary>

                <div
                  v-if="openQuestions.has(question.id)"
                  class="grid min-w-0 gap-4 px-4 pt-4 pb-6 sm:px-6"
                >
                  <p
                    class="flex flex-wrap gap-x-5 gap-y-1 text-base text-[color:var(--text-muted)]"
                  >
                    <span>{{
                      t("gameManageView.seconds", question.durationSeconds)
                    }}</span>
                    <span>{{
                      t(
                        "gameManageView.points",
                        { score: question.points },
                        question.points,
                      )
                    }}</span>
                  </p>
                  <ul class="grid gap-2">
                    <li
                      v-for="(option, optionIndex) in question.options"
                      :key="option.id"
                      class="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1 rounded-lg border px-3 py-3 text-lg leading-snug text-foreground sm:px-4"
                      :class="
                        question.correctOptionId === option.id
                          ? 'border-success bg-success-surface'
                          : 'border-warm-border'
                      "
                    >
                      <span class="choice-control">
                        <AnswerMark :index="optionIndex" class="text-base" />
                      </span>
                      <span
                        class="whitespace-pre-line [overflow-wrap:anywhere]"
                        >{{ localizedOptionText(option) }}</span
                      >
                      <span
                        v-if="question.correctOptionId === option.id"
                        class="col-start-2 flex items-center gap-1.5 text-base font-bold text-success-text"
                      >
                        <Check class="size-5 shrink-0" aria-hidden="true" />
                        {{ t("gameManageView.correct") }}
                      </span>
                    </li>
                  </ul>

                  <div
                    v-if="question.media || question.revealMedia"
                    class="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 sm:grid-cols-2"
                  >
                    <figure v-if="question.media" class="min-w-0">
                      <figcaption class="mb-2 font-bold text-foreground">
                        {{ t("gameManageView.questionMedia") }}
                      </figcaption>
                      <MediaAsset
                        :media="question.media"
                        :alt="t('gameManageView.questionMediaAlt')"
                        fit="contain"
                        presentation="preview"
                      />
                    </figure>
                    <figure v-if="question.revealMedia" class="min-w-0">
                      <figcaption class="mb-2 font-bold text-foreground">
                        {{ t("gameManageView.revealMedia") }}
                      </figcaption>
                      <MediaAsset
                        :media="question.revealMedia"
                        :alt="t('gameManageView.revealMediaAlt')"
                        fit="contain"
                        presentation="preview"
                      />
                    </figure>
                  </div>
                  <div
                    v-if="localizedRevealText(question)"
                    class="rounded-lg bg-secondary/55 p-4 text-foreground"
                  >
                    <p class="font-bold">
                      {{ t("gameManageView.answerNote") }}
                    </p>
                    <p
                      class="mt-1 whitespace-pre-line [overflow-wrap:anywhere]"
                    >
                      {{ localizedRevealText(question) }}
                    </p>
                  </div>
                </div>
              </details>
            </li>
          </ol>
        </section>
      </template>
    </div>

    <ConfirmDialog
      :is-open="isDeleteOpen"
      :title="t('gameManageView.deleteQuizTitle')"
      :description="
        gameStatus?.activeSessionId
          ? t('gameManageView.deleteQuizDescriptionWithRoom')
          : t('gameManageView.deleteQuizDescription')
      "
      :confirm-label="t('common.deleteQuiz')"
      confirm-tone="danger"
      :is-confirming="isDeleting"
      @cancel="isDeleteOpen = false"
      @confirm="deleteTemplate"
    />

    <ConfirmDialog
      :is-open="isEndSessionOpen"
      :title="t('gameManageView.endRoomTitle')"
      :description="t('gameManageView.endRoomDescription')"
      :confirm-label="t('common.endRoom')"
      confirm-tone="danger"
      :is-confirming="isEndingSession"
      @cancel="isEndSessionOpen = false"
      @confirm="endActiveSession"
    />
  </PageShell>
</template>
