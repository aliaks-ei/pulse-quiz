<script setup lang="ts">
import { toDataURL } from "qrcode"
import { computed, ref, watch } from "vue"
import { useI18n } from "vue-i18n"

import { ChevronDown, Copy, LogOut, Play, Tv, Users } from "lucide-vue-next"

import AvatarPortrait from "@/components/avatars/AvatarPortrait.vue"
import AppLogo from "@/components/layout/AppLogo.vue"
import LobbyPlayersSkeleton from "@/components/lobby/LobbyPlayersSkeleton.vue"
import EndGameControl from "@/components/play/EndGameControl.vue"
import Button from "@/components/ui/Button.vue"
import LanguageSwitcher from "@/components/ui/LanguageSwitcher.vue"
import { useCopyToClipboard } from "@/composables/useCopyToClipboard"
import { useSessionLifecycle } from "@/composables/useSessionLifecycle"
import { localizedText } from "@/i18n"
import { resolveAppOrigin } from "@/lib/invite"
import { getUserFacingError } from "@/lib/userFacingError"
import { buildInviteUrl } from "@/lib/utils"
import { gameService } from "@/services/gameService"

const { sessionStore } = useSessionLifecycle()
const { copied: inviteCopied, copy: copyToClipboard } = useCopyToClipboard(1800)
const qrCodeDataUrl = ref("")
const { t } = useI18n()

const showRoster = ref(false)
const isHost = computed(() => sessionStore.viewerRole === "host")
const visiblePlayers = computed(() =>
  sessionStore.players.filter((player) => player.role === "player"),
)
const currentPlayer = computed(() =>
  sessionStore.players.find(
    (player) => player.id === sessionStore.snapshot?.currentPlayerId,
  ),
)
// What the TV tells people to type: the site without "https://".
const joinAddress = computed(
  () => `${resolveAppOrigin().replace(/^https?:\/\//, "")}/join`,
)
const spacedInviteCode = computed(() => {
  const code = sessionStore.session?.inviteCode ?? ""
  return code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code
})
const isStarting = ref(false)
const startError = ref<string | null>(null)
const localizedGameTitle = computed(() => {
  const game = sessionStore.game
  if (!game) return sessionStore.session?.title ?? ""
  return localizedText(game.title, game.titleI18n, game.primaryLocale)
})
const inviteUrl = computed(() => {
  if (!sessionStore.session) return ""
  return buildInviteUrl(sessionStore.session.inviteCode)
})

watch(
  inviteUrl,
  async (nextInviteUrl) => {
    if (!nextInviteUrl) {
      qrCodeDataUrl.value = ""
      return
    }

    try {
      qrCodeDataUrl.value = await toDataURL(nextInviteUrl, {
        margin: 3,
        width: 560,
        color: {
          dark: "#241A15",
          light: "#FFFFFF",
        },
      })
    } catch {
      qrCodeDataUrl.value = ""
    }
  },
  { immediate: true },
)

async function startGame() {
  if (!sessionStore.session || isStarting.value) return
  isStarting.value = true
  startError.value = null
  try {
    await gameService.startGameplay(sessionStore.session.id)
    if (sessionStore.session?.phase === "lobby")
      await sessionStore.syncAfterAction()
  } catch (error) {
    startError.value = getUserFacingError(error, "lobbyView.startError")
  } finally {
    isStarting.value = false
  }
}

async function copyInvite() {
  if (!inviteUrl.value) return
  await copyToClipboard(inviteUrl.value)
}
</script>

<template>
  <div class="flex min-h-svh flex-col bg-background">
    <header
      class="flex items-center justify-between gap-3 border-b-2 border-warm-border bg-white px-4 py-2.5 md:px-8"
    >
      <AppLogo :title="localizedGameTitle || undefined" class="min-w-0" />
      <div class="flex shrink-0 items-center gap-3">
        <span
          v-if="isHost"
          class="hidden text-lg font-bold text-[color:var(--text-muted)] md:inline"
        >
          {{ t("lobbyView.waitingRoom") }}
        </span>
        <LanguageSwitcher compact />
        <Button v-if="!isHost" to="/" variant="ghost" size="sm">
          <LogOut class="size-5" aria-hidden="true" />
          {{ t("lobbyView.leave") }}
        </Button>
      </div>
    </header>

    <p
      v-if="sessionStore.error || startError"
      role="alert"
      class="notice notice-error mx-4 mt-4 md:mx-8"
    >
      {{ sessionStore.error || startError }}
    </p>

    <main
      v-if="isHost"
      class="mx-auto w-full max-w-[86rem] flex-1 px-4 py-[clamp(0.75rem,3vh,2rem)] md:px-8"
    >
      <section class="min-w-0">
        <h1 class="app-title text-center font-extrabold text-foreground">
          {{ t("lobbyView.joinTitle") }}
        </h1>
        <div
          class="mx-auto my-[clamp(0.8rem,3vh,2rem)] flex max-w-[64rem] flex-col-reverse items-center justify-center gap-4 md:flex-row md:gap-[4vw]"
        >
          <template v-if="qrCodeDataUrl">
            <div
              class="flex shrink-0 flex-col items-center gap-2 text-center font-bold"
            >
              <img
                :src="qrCodeDataUrl"
                :alt="t('lobbyView.qrAlt')"
                class="size-[min(60vw,36svh)] rounded-[0.75rem] bg-white p-2 md:size-[min(28vw,36svh,22rem)]"
              />
              <p class="max-w-[15rem]">{{ t("lobbyView.scan") }}</p>
            </div>
            <b>{{ t("lobbyView.alternative") }}</b></template
          >
          <ol class="steps min-w-0 gap-4">
            <li>
              <div>
                <p class="text-[1.15rem] font-bold text-foreground">
                  {{ t("lobbyView.stepWebsite") }}
                </p>
                <p
                  class="mt-1 text-[clamp(1.15rem,5.6vw,2.2rem)] font-extrabold text-foreground [overflow-wrap:anywhere] md:text-[clamp(1.4rem,2.6vw,2.2rem)]"
                >
                  {{ joinAddress }}
                </p>
              </div>
            </li>
            <li>
              <div>
                <p class="text-[1.15rem] font-bold text-foreground">
                  {{ t("lobbyView.stepCode") }}
                </p>
                <p
                  class="mt-2 inline-block max-w-full whitespace-nowrap rounded-[1rem] border-[3px] border-foreground bg-white px-[0.4em] py-2 text-[clamp(1.6rem,8.4.5vw,5rem)] font-extrabold leading-none tracking-[0.08em] text-foreground md:tracking-[0.08em] md:text-[4.2vw] lg:text-[clamp(2.4rem,4.5vw,5rem)]"
                  :aria-label="sessionStore.session?.inviteCode"
                >
                  {{ spacedInviteCode }}
                </p>
              </div>
            </li>
          </ol>
        </div>
      </section>
      <section class="border-t-2 border-warm-border pt-3">
        <div class="flex flex-wrap items-center gap-3">
          <h2
            class="flex items-center gap-2 text-xl font-extrabold text-foreground"
            aria-live="polite"
          >
            <Users class="size-6" aria-hidden="true" />{{
              t("lobbyView.playersHere", visiblePlayers.length)
            }}
          </h2>
          <div
            v-if="!showRoster"
            aria-hidden="true"
            class="hidden gap-2 lg:flex"
          >
            <AvatarPortrait
              v-for="player in visiblePlayers.slice(0, 8)"
              :key="player.id"
              :avatar-key="player.avatarKey"
              :avatar-asset-path="player.avatarAssetPath"
              size="sm"
              class="!rounded-full"
            />
          </div>
          <button
            v-if="visiblePlayers.length"
            class="link-button min-h-12 md:ml-auto"
            :aria-expanded="showRoster"
            @click="showRoster = !showRoster"
          >
            {{ t("lobbyView.roster")
            }}<ChevronDown
              class="size-5"
              :class="{ 'rotate-180': showRoster }"
              aria-hidden="true"
            />
          </button>
        </div>
        <LobbyPlayersSkeleton
          v-if="!sessionStore.session && !sessionStore.error"
        />
        <p
          v-else-if="!visiblePlayers.length"
          class="mt-4 text-[1.1rem] text-[color:var(--text-muted)]"
        >
          {{ t("lobbyView.noPlayers") }}
        </p>
        <ul
          v-else-if="showRoster"
          class="mt-4 flex flex-wrap gap-3"
          aria-live="polite"
        >
          <li
            v-for="player in visiblePlayers"
            :key="player.id"
            class="flex max-w-full min-w-0 items-center gap-3 rounded-full border-2 border-warm-border bg-white p-1.5 pr-5"
          >
            <AvatarPortrait
              :avatar-key="player.avatarKey"
              :avatar-asset-path="player.avatarAssetPath"
              :alt="player.displayName"
              size="sm"
              class="!rounded-full"
            />
            <span class="truncate text-[1.15rem] font-bold text-foreground">
              {{ player.displayName }}
            </span>
            <span
              v-if="!player.isConnected"
              class="text-[color:var(--text-muted)]"
            >
              {{ t("lobbyView.away") }}
            </span>
          </li>
        </ul>
      </section>
    </main>

    <main
      v-else
      class="mx-auto w-full max-w-[30rem] flex-1 px-4 py-8 text-center"
    >
      <AvatarPortrait
        v-if="currentPlayer"
        :avatar-key="currentPlayer.avatarKey"
        :avatar-asset-path="currentPlayer.avatarAssetPath"
        :alt="currentPlayer.displayName"
        size="xl"
        class="mx-auto !size-28 !rounded-full"
      />
      <h1 class="app-title mt-5 font-extrabold text-foreground">
        {{
          currentPlayer
            ? t("lobbyView.youAreIn", { name: currentPlayer.displayName })
            : t("lobbyView.youAreInNoName")
        }}
      </h1>
      <p class="mt-3 text-[1.15rem]">{{ t("lobbyView.waitBody") }}</p>
      <div class="notice notice-ok mt-6 text-left">
        <Tv class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <p>{{ t("lobbyView.watchTv") }}</p>
      </div>
      <p class="mt-6 text-[color:var(--text-muted)]">
        {{ t("lobbyView.playersHere", visiblePlayers.length) }}
      </p>
    </main>

    <footer v-if="isHost" class="host-bar sticky bottom-0 z-40">
      <div class="host-bar-row">
        <EndGameControl
          v-if="sessionStore.session"
          :session-id="sessionStore.session.id"
          :game-id="sessionStore.game?.id ?? null"
          @error="startError = $event"
        />
        <Button
          variant="secondary"
          class="host-bar-secondary"
          aria-live="polite"
          @click="copyInvite"
        >
          <Copy class="size-5" aria-hidden="true" />
          <span class="host-bar-label">{{
            inviteCopied ? t("common.linkCopied") : t("common.copyLink")
          }}</span>
        </Button>
        <Button
          size="lg"
          class="host-bar-primary"
          :loading="isStarting"
          :disabled="sessionStore.isSyncing"
          @click="startGame"
        >
          <Play v-if="!isStarting" class="size-5 shrink-0" aria-hidden="true" />
          <span class="truncate">{{ t("common.startGame") }}</span>
        </Button>
      </div>
    </footer>
  </div>
</template>
