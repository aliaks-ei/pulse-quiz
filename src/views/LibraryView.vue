<script setup lang="ts">
import { onMounted, ref } from "vue"
import {
  ArrowRight,
  ChevronRight,
  Ellipsis,
  Pencil,
  Play,
  Plus,
} from "lucide-vue-next"
import { useI18n } from "vue-i18n"
import { useRouter } from "vue-router"

import LibraryListSkeleton from "@/components/library/LibraryListSkeleton.vue"
import ConfirmDialog from "@/components/ui/ConfirmDialog.vue"
import PageShell from "@/components/layout/PageShell.vue"
import PageHeader from "@/components/layout/PageHeader.vue"
import Button from "@/components/ui/Button.vue"
import { getCanonicalSessionRoute } from "@/lib/sessionHelpers"
import { gameService } from "@/services/gameService"
import { useAuthStore } from "@/stores/auth"
import type { GameStatusSummary } from "@/types/domain"
const games = ref<GameStatusSummary[]>([])
const isLoading = ref(false)
const isDeleting = ref(false)
const isEndingSession = ref(false)
const error = ref<string | null>(null)
const pendingDelete = ref<GameStatusSummary | null>(null)
const pendingEndSession = ref<GameStatusSummary | null>(null)
const startingGameId = ref<string | null>(null)
const { t } = useI18n()
const router = useRouter()
const authStore = useAuthStore()

async function loadGames() {
  isLoading.value = true
  error.value = null

  try {
    games.value = await gameService.listOwnedGameStatuses()
  } catch (loadError) {
    error.value =
      loadError instanceof Error
        ? loadError.message
        : t("libraryView.loadError")
  } finally {
    isLoading.value = false
  }
}

async function confirmDelete() {
  if (!pendingDelete.value) return

  isDeleting.value = true
  error.value = null

  try {
    await gameService.deleteGame(pendingDelete.value.gameId)
    pendingDelete.value = null
    await loadGames()
  } catch (deleteError) {
    error.value =
      deleteError instanceof Error
        ? deleteError.message
        : t("libraryView.deleteError")
  } finally {
    isDeleting.value = false
  }
}

async function confirmEndSession() {
  const sessionId = pendingEndSession.value?.activeSessionId
  if (!sessionId) return

  isEndingSession.value = true
  error.value = null

  try {
    await gameService.cancelSession(sessionId)
    pendingEndSession.value = null
    await loadGames()
  } catch (endError) {
    error.value =
      endError instanceof Error
        ? endError.message
        : t("libraryView.endRoomError")
  } finally {
    isEndingSession.value = false
  }
}

async function startGame(gameId: string) {
  if (startingGameId.value) return
  startingGameId.value = gameId
  error.value = null

  try {
    const session = await gameService.startSession(gameId)
    await router.push(`/session/${session.sessionId}/lobby`)
  } catch (startError) {
    error.value =
      startError instanceof Error
        ? startError.message
        : t("gameManageView.launchError")
  } finally {
    startingGameId.value = null
  }
}

function spacedCode(code: string | null) {
  if (!code) return ""
  return code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code
}

onMounted(() => {
  void loadGames()
})
</script>

<template>
  <PageShell class="max-w-host">
    <div>
      <PageHeader
        :title="t('libraryView.title')"
        :subtitle="
          authStore.userEmail
            ? t('libraryView.signedInAs', { email: authStore.userEmail })
            : null
        "
      >
        <template v-if="games.length" #actions>
          <Button to="/games/new" variant="secondary">
            <Plus class="size-5" aria-hidden="true" />
            {{ t("common.newQuiz") }}
          </Button>
        </template>
      </PageHeader>

      <p v-if="error" role="alert" class="notice notice-error mt-5">
        {{ error }}
      </p>

      <LibraryListSkeleton
        v-if="isLoading && games.length === 0"
        class="mt-6"
      />

      <section v-else-if="!games.length && !error" class="mt-6 max-w-[34rem]">
        <p class="text-[1.15rem]">{{ t("libraryView.emptyBody") }}</p>
        <ol class="steps my-6">
          <li>
            <p>
              <b class="text-foreground">{{
                t("libraryView.emptyStep1Title")
              }}</b>
              {{ t("libraryView.emptyStep1Body") }}
            </p>
          </li>
          <li>
            <p>
              <b class="text-foreground">{{
                t("libraryView.emptyStep2Title")
              }}</b>
              {{ t("libraryView.emptyStep2Body") }}
            </p>
          </li>
          <li>
            <p>
              <b class="text-foreground">{{
                t("libraryView.emptyStep3Title")
              }}</b>
              {{ t("libraryView.emptyStep3Body") }}
            </p>
          </li>
        </ol>
        <Button to="/games/new" size="lg" block>
          <Plus class="size-5" aria-hidden="true" />
          {{ t("common.createQuiz") }}
        </Button>
      </section>

      <ul v-else class="mt-6 grid gap-4">
        <li
          v-for="game in games"
          :key="game.gameId"
          class="panel relative grid gap-4 transition-colors hover:border-primary focus-within:border-primary md:grid-cols-[minmax(0,1fr)_auto] md:items-center"
        >
          <p
            v-if="game.activeSessionId"
            class="notice notice-ok font-bold md:col-span-2"
          >
            <span
              class="mt-1.5 size-3 shrink-0 rounded-full bg-success"
              aria-hidden="true"
            />
            {{
              t("libraryView.liveNow", {
                code: spacedCode(game.activeInviteCode),
              })
            }}
          </p>

          <div class="min-w-0">
            <h2 class="text-[1.3rem] font-extrabold text-foreground">
              <RouterLink
                :to="`/games/${game.gameId}`"
                class="inline-flex items-center gap-2 [overflow-wrap:anywhere] hover:text-primary after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:outline-3 focus-visible:after:outline-offset-3 focus-visible:after:outline-ring"
              >
                <span class="min-w-0">{{ game.title }}</span>
                <ChevronRight
                  class="size-5 shrink-0 text-primary"
                  aria-hidden="true"
                />
              </RouterLink>
            </h2>
            <p class="text-[color:var(--text-muted)]">
              {{ t("libraryView.questionsCount", game.questionCount) }}
            </p>
          </div>

          <div
            class="flex flex-wrap gap-2.5 [&_a]:relative [&_button]:relative [&_summary]:relative"
          >
            <template v-if="game.activeSessionId && game.activePhase">
              <Button
                :to="
                  getCanonicalSessionRoute(
                    game.activeSessionId,
                    game.activePhase,
                  )
                "
                class="max-md:w-full"
              >
                {{ t("common.openRoom") }}
                <ArrowRight class="size-5" aria-hidden="true" />
              </Button>
              <Button variant="secondary" @click="pendingEndSession = game">
                {{ t("common.endRoom") }}
              </Button>
            </template>
            <template v-else>
              <Button
                class="max-md:w-full"
                :loading="startingGameId === game.gameId"
                :disabled="startingGameId !== null"
                @click="startGame(game.gameId)"
              >
                <Play
                  v-if="startingGameId !== game.gameId"
                  class="size-5"
                  aria-hidden="true"
                />
                {{ t("common.startRoom") }}
              </Button>
              <Button :to="`/games/${game.gameId}/edit`" variant="secondary">
                <Pencil class="size-5" aria-hidden="true" />
                {{ t("libraryView.editQuiz") }}
              </Button>
            </template>

            <details class="group md:relative">
              <summary
                class="inline-flex min-h-12 cursor-pointer list-none items-center gap-2 rounded-[0.75rem] border-2 border-field bg-white px-5 font-bold text-foreground hover:bg-secondary [&::-webkit-details-marker]:hidden"
              >
                <Ellipsis class="size-5" aria-hidden="true" />
                {{ t("common.more") }}
              </summary>
              <div
                class="absolute right-4 z-20 mt-2 grid w-56 max-w-[calc(100%-2rem)] md:right-0 md:max-w-none gap-1 rounded-[0.85rem] border-2 border-warm-border bg-white p-2 shadow-[0_14px_36px_rgba(36,24,18,0.16)]"
              >
                <RouterLink
                  :to="`/games/${game.gameId}/walkthrough`"
                  class="flex min-h-12 items-center rounded-[0.5rem] px-3 font-bold hover:bg-muted"
                >
                  {{ t("gameManageView.walkthrough") }}
                </RouterLink>
                <RouterLink
                  v-if="game.activeSessionId"
                  :to="`/games/${game.gameId}/edit`"
                  class="flex min-h-12 items-center rounded-[0.5rem] px-3 font-bold hover:bg-muted"
                >
                  {{ t("libraryView.editQuiz") }}
                </RouterLink>
                <button
                  type="button"
                  class="flex min-h-12 items-center rounded-[0.5rem] px-3 text-left font-bold text-destructive hover:bg-danger-surface"
                  @click="pendingDelete = game"
                >
                  {{ t("common.deleteQuiz") }}
                </button>
              </div>
            </details>
          </div>
        </li>
      </ul>
    </div>

    <ConfirmDialog
      :is-open="Boolean(pendingDelete)"
      :title="t('libraryView.deleteQuizTitle')"
      :description="
        pendingDelete?.activeSessionId
          ? t('libraryView.deleteQuizDescriptionWithRoom')
          : t('libraryView.deleteQuizDescription')
      "
      :confirm-label="t('common.deleteQuiz')"
      confirm-tone="danger"
      :is-confirming="isDeleting"
      @cancel="pendingDelete = null"
      @confirm="confirmDelete"
    />

    <ConfirmDialog
      :is-open="Boolean(pendingEndSession)"
      :title="t('libraryView.endRoomTitle')"
      :description="t('libraryView.endRoomDescription')"
      :confirm-label="t('common.endRoom')"
      confirm-tone="danger"
      :is-confirming="isEndingSession"
      @cancel="pendingEndSession = null"
      @confirm="confirmEndSession"
    />
  </PageShell>
</template>
