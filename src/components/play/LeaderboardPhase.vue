<script setup lang="ts">
import { computed } from "vue"
import { motion } from "motion-v"
import { useI18n } from "vue-i18n"

import ScoreList from "@/components/play/ScoreList.vue"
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
</script>

<template>
  <div
    class="flex h-full min-h-0 flex-col"
    :class="presentation !== 'player' ? 'pb-32 sm:pb-28' : ''"
  >
    <motion.div
      class="shrink-0 text-center"
      v-bind="motionPreferences.enter(0, 8)"
    >
      <p
        class="font-bold text-[color:var(--text-muted)]"
        :class="
          presentation !== 'player'
            ? 'text-[clamp(1rem,1.4vw,1.3rem)]'
            : 'text-[1rem]'
        "
      >
        {{ t("leaderboardPhase.kicker", { round: roundNumber })
        }}<template v-if="sectionTitle">: {{ sectionTitle }}</template>
      </p>
      <h1
        class="mt-1 font-extrabold text-foreground"
        :class="
          presentation !== 'player'
            ? 'text-[clamp(1.75rem,3.4vw,3.2rem)]'
            : 'text-[1.75rem]'
        "
      >
        {{ t("leaderboardPhase.title") }}
      </h1>
    </motion.div>

    <p
      v-if="showPinnedPlayerStanding && currentPlayerEntry"
      class="mx-auto mt-3 w-full max-w-2xl rounded-[0.85rem] border-2 border-primary bg-[#fcf2eb] px-4 py-2.5"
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

    <div
      class="mx-auto mt-[clamp(0.75rem,2vh,1.25rem)] min-h-0 w-full flex-1 overflow-y-auto"
      :class="presentation !== 'player' ? 'max-w-[60rem]' : 'max-w-2xl'"
    >
      <ScoreList
        :presentation="presentation === 'player' ? 'player' : 'host'"
        :entries="entries"
        :current-player-id="currentPlayerId ?? null"
        :aria-label="t('leaderboardPhase.title')"
      />
    </div>

    <div
      v-if="presentation === 'player'"
      class="mx-auto w-full max-w-2xl shrink-0 pt-5"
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
