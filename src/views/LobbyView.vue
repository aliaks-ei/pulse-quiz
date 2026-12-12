<script setup lang="ts">
import { toDataURL } from "qrcode"
import { computed, ref, watch } from "vue"
import { useI18n } from "vue-i18n"

import { Copy, LogOut, Play, Tv, Users } from "lucide-vue-next"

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
        margin: 1,
        width: 360,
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
      await sessionStore.refreshSession()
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
      <AppLogo :title="localizedGameTitle || undefined" />
      <div class="flex items-center gap-3">
        <span
          v-if="isHost"
          class="hidden text-lg font-bold text-[color:var(--text-muted)] md:inline"
        >
          {{ t("lobbyView.waitingRoom") }}
        </span>
        <LanguageSwitcher />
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
      class="grid flex-1 gap-8 px-4 py-6 md:grid-cols-[1.2fr_1fr] md:gap-12 md:px-8 md:py-8 xl:px-14"
    >
      <section>
        <h1 class="app-title font-extrabold text-foreground">
          {{ t("lobbyView.joinTitle") }}
        </h1>
        <ol class="steps mt-6 gap-6">
          <li>
            <div>
              <p class="text-[1.15rem] font-bold text-foreground">
                {{ t("lobbyView.stepWebsite") }}
              </p>
              <p
                class="mt-1 break-all text-[clamp(1.4rem,2.6vw,2.2rem)] font-extrabold text-foreground"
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
                class="mt-2 inline-block whitespace-nowrap rounded-[1rem] border-[3px] border-foreground bg-white px-5 py-2 text-[clamp(2.4rem,6vw,5rem)] font-extrabold leading-none tracking-[0.12em] text-foreground"
                :aria-label="sessionStore.session?.inviteCode"
              >
                {{ spacedInviteCode }}
              </p>
            </div>
          </li>
        </ol>

        <div class="mt-6 flex items-center gap-5">
          <img
            v-if="qrCodeDataUrl"
            :src="qrCodeDataUrl"
            :alt="t('lobbyView.qrAlt')"
            class="size-36 shrink-0 rounded-[0.75rem] border-2 border-warm-border bg-white p-1.5 md:size-44"
          />
          <p class="max-w-[18rem] text-[1.1rem] font-bold">
            {{ t("lobbyView.qrHint") }}
          </p>
        </div>
      </section>

      <section>
        <h2
          class="flex items-center gap-2 text-[1.5rem] font-extrabold text-foreground"
        >
          <Users class="size-7" aria-hidden="true" />
          {{ t("lobbyView.playersHere", visiblePlayers.length) }}
        </h2>
        <LobbyPlayersSkeleton
          v-if="!sessionStore.session && !sessionStore.error"
        />
        <p
          v-else-if="!visiblePlayers.length"
          class="mt-4 text-[1.1rem] text-[color:var(--text-muted)]"
        >
          {{ t("lobbyView.noPlayers") }}
        </p>
        <ul v-else class="mt-4 flex flex-wrap gap-3" aria-live="polite">
          <li
            v-for="player in visiblePlayers"
            :key="player.id"
            class="flex items-center gap-3 rounded-full border-2 border-warm-border bg-white p-1.5 pr-5"
          >
            <AvatarPortrait
              :avatar-key="player.avatarKey"
              :avatar-asset-path="player.avatarAssetPath"
              :alt="player.displayName"
              size="sm"
              class="!rounded-full"
            />
            <span class="text-[1.15rem] font-bold text-foreground">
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

    <footer
      v-if="isHost"
      class="sticky bottom-0 flex flex-wrap items-center gap-3 bg-foreground px-4 py-3 text-[#f5ece3] md:gap-5 md:px-8"
    >
      <span class="hidden text-lg font-bold sm:inline">
        {{ t("lobbyView.whenReady") }}
      </span>
      <Button
        size="lg"
        class="!bg-[#e8885c] !text-foreground hover:!bg-[#f19a70]"
        :loading="isStarting"
        :disabled="sessionStore.isSyncing"
        @click="startGame"
      >
        <Play v-if="!isStarting" class="size-5" aria-hidden="true" />
        {{ t("common.startGame") }}
      </Button>
      <span class="flex-1" />
      <Button
        variant="secondary"
        class="!border-[#a8968a] !bg-transparent !text-[#f5ece3] hover:!bg-white/10"
        aria-live="polite"
        @click="copyInvite"
      >
        <Copy class="size-5" aria-hidden="true" />
        {{ inviteCopied ? t("common.linkCopied") : t("common.copyLink") }}
      </Button>
      <EndGameControl
        v-if="sessionStore.session"
        :session-id="sessionStore.session.id"
        :game-id="sessionStore.game?.id ?? null"
        @error="startError = $event"
      />
    </footer>
  </div>
</template>
