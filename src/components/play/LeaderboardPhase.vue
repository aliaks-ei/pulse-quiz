<script setup lang="ts">
import { computed } from "vue"
import { motion } from "motion-v"
import { useI18n } from "vue-i18n"

import AvatarPortrait from "@/components/avatars/AvatarPortrait.vue"
import SessionTimer from "@/components/play/SessionTimer.vue"
import { useMotionPreferences } from "@/composables/useMotionPreferences"
import { useSessionStore } from "@/stores/session"
import type { SessionLeaderboardEntry } from "@/types/domain"

const props = defineProps<{
  presentation?: "host" | "player"
  currentPlayerId?: string | null
  roundNumber: number
  sectionTitle: string | null
  timerStartIso: string | null
  timerEndIso: string | null
  isPaused: boolean
  serverSyncedTimer?: boolean
  entries?: SessionLeaderboardEntry[]
}>()

const isManualHold = computed(() => props.timerEndIso == null)

const sessionStore = useSessionStore()
const entries = computed(() => props.entries ?? sessionStore.leaderboard)
const currentPlayerEntry = computed(
  () =>
    entries.value.find((entry) => entry.playerId === props.currentPlayerId) ??
    null,
)
const showPinnedPlayerStanding = computed(
  () =>
    props.presentation === "player" &&
    currentPlayerEntry.value != null &&
    currentPlayerEntry.value.rank > 3,
)
const motionPreferences = useMotionPreferences()
const { t } = useI18n()

function isCurrentPlayer(entry: SessionLeaderboardEntry) {
  return entry.playerId === props.currentPlayerId
}
</script>

<template>
  <div
    class="flex h-full min-h-0 flex-col"
    :class="presentation !== 'player' ? 'pb-28' : ''"
  >
    <motion.div
      class="shrink-0 text-center"
      v-bind="motionPreferences.enter(0, 8)"
    >
      <p class="text-[1.15rem] font-bold text-[color:var(--text-muted)]">
        {{ t("leaderboardPhase.kicker", { round: roundNumber })
        }}<template v-if="sectionTitle">: {{ sectionTitle }}</template>
      </p>
      <h1
        class="mt-2 font-extrabold text-foreground"
        :class="
          presentation !== 'player'
            ? 'text-[clamp(2rem,4vw,3.6rem)]'
            : 'text-[2rem]'
        "
      >
        {{ t("leaderboardPhase.title") }}
      </h1>
    </motion.div>

    <p
      v-if="showPinnedPlayerStanding && currentPlayerEntry"
      class="panel mx-auto mt-4 w-full max-w-2xl text-[1.1rem]"
      role="status"
      aria-live="polite"
    >
      <b class="text-foreground">{{
        t(
          "questionPhase.yourScore",
          { score: currentPlayerEntry.score },
          currentPlayerEntry.score,
        )
      }}</b>
      {{
        t("questionPhase.yourPlace", {
          rank: currentPlayerEntry.rank,
          total: entries.length,
        })
      }}
    </p>

    <ol
      class="mx-auto mt-5 min-h-0 w-full flex-1 space-y-2.5 overflow-y-auto pb-3"
      :class="presentation !== 'player' ? 'max-w-[76rem]' : 'max-w-2xl'"
      :aria-label="t('leaderboardPhase.title')"
    >
      <motion.li
        v-for="(entry, index) in entries"
        :key="entry.playerId"
        class="grid grid-cols-[2.5rem_auto_minmax(0,1fr)_auto] items-center gap-3 rounded-[0.85rem] border-2 bg-white px-3 py-2 font-extrabold text-foreground"
        :class="[
          isCurrentPlayer(entry)
            ? 'border-primary bg-[#fcf2eb]'
            : 'border-warm-border',
          presentation !== 'player'
            ? 'min-h-[4.5rem] text-[clamp(1.2rem,2vw,1.9rem)]'
            : 'min-h-16 text-[1.15rem]',
        ]"
        layout
        v-bind="
          motionPreferences.enter(
            motionPreferences.useGentleMotion.value ? 0 : index * 0.035,
            8,
          )
        "
      >
        <span class="text-center text-[color:var(--text-muted)]">
          {{ entry.rank }}
        </span>
        <AvatarPortrait
          v-if="entry.avatarKey"
          :avatar-key="entry.avatarKey"
          :avatar-asset-path="entry.avatarAssetPath"
          :alt="entry.displayName"
          size="sm"
          :selected="isCurrentPlayer(entry)"
        />
        <span v-else />
        <span class="flex min-w-0 items-center gap-2">
          <span class="truncate">{{ entry.displayName }}</span>
          <span
            v-if="isCurrentPlayer(entry)"
            class="shrink-0 rounded-[0.4rem] bg-secondary px-2 py-0.5 text-[0.85rem] text-primary"
          >
            {{ t("leaderboardPhase.you") }}
          </span>
        </span>
        <span class="pr-1">{{ entry.score }}</span>
      </motion.li>
    </ol>

    <div
      class="mx-auto w-full shrink-0 pt-3"
      :class="presentation !== 'player' ? 'max-w-[76rem]' : 'max-w-2xl'"
    >
      <p v-if="isManualHold" class="notice notice-info" role="status">
        {{ t("leaderboardPhase.waitingForHost") }}
      </p>
      <SessionTimer
        v-else
        mode="bar"
        :label="t('leaderboardPhase.nextQuestionTimer')"
        :start-iso="timerStartIso"
        :end-iso="timerEndIso"
        :is-paused="isPaused"
        :server-synced="serverSyncedTimer !== false"
      />
    </div>
  </div>
</template>
