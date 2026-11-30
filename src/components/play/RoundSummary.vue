<script setup lang="ts">
import { computed } from "vue"
import { motion } from "motion-v"
import { useI18n } from "vue-i18n"

import LeaderboardRow from "@/components/play/LeaderboardRow.vue"
import SessionTimer from "@/components/play/SessionTimer.vue"
import { useLeaderboardBar } from "@/composables/useLeaderboardBar"
import { useMotionPreferences } from "@/composables/useMotionPreferences"
import { useSessionStore } from "@/stores/session"
import type { SessionRoundSummaryEntry } from "@/types/domain"

const props = defineProps<{
  presentation?: "host" | "player"
  currentPlayerId?: string | null
  roundNumber: number
  roundTotal: number
  sectionTitle: string | null
  timerStartIso: string | null
  timerEndIso: string | null
  isPaused: boolean
  serverSyncedTimer?: boolean
  entries?: SessionRoundSummaryEntry[]
}>()

const sessionStore = useSessionStore()
const motionPreferences = useMotionPreferences()
const entries = computed(() => props.entries ?? sessionStore.roundSummary)
const currentPlayerEntry = computed(
  () =>
    entries.value.find((entry) => entry.playerId === props.currentPlayerId) ??
    null,
)
const { scoreFill, accent } = useLeaderboardBar(
  entries,
  (entry) => entry.totalScore,
)
const { t } = useI18n()
</script>

<template>
  <div v-if="presentation !== 'player'" class="flex flex-col gap-5 pb-28">
    <div class="text-center">
      <p class="text-[1.2rem] font-bold text-[color:var(--text-muted)]">
        {{
          t("roundSummary.kicker", { current: roundNumber, total: roundTotal })
        }}<template v-if="sectionTitle">: {{ sectionTitle }}</template>
      </p>
      <h1 class="gameplay-title mt-2 font-extrabold text-foreground">
        {{ t("roundSummary.title") }}
      </h1>
    </div>

    <div class="space-y-3">
      <motion.div
        v-for="(entry, index) in entries"
        :key="entry.playerId"
        class="rounded-[0.85rem] border-2 border-warm-border bg-white px-4 py-3.5"
        layout
        v-bind="motionPreferences.enter(index * 0.04, 14)"
      >
        <LeaderboardRow
          :name="entry.displayName"
          :avatar-key="entry.avatarKey"
          :avatar-asset-path="entry.avatarAssetPath"
          :primary="
            t(
              'roundSummary.pointsEarned',
              { score: entry.pointsGained },
              entry.pointsGained,
            )
          "
          :secondary="
            t(
              'roundSummary.totalPoints',
              { score: entry.totalScore },
              entry.totalScore,
            )
          "
          :fill-width="scoreFill(entry.totalScore)"
          :accent="accent(index)"
          primary-class="text-[1.8rem] font-extrabold text-primary"
        />
      </motion.div>
    </div>

    <div class="mx-auto w-full max-w-3xl">
      <SessionTimer
        mode="bar"
        :label="t('roundSummary.leaderboardTimer')"
        :start-iso="timerStartIso"
        :end-iso="timerEndIso"
        :is-paused="isPaused"
        :server-synced="serverSyncedTimer !== false"
      />
    </div>
  </div>

  <div v-else class="flex h-full flex-col overflow-y-auto">
    <div class="text-center">
      <p class="text-[1.1rem] font-bold text-[color:var(--text-muted)]">
        {{
          t("roundSummary.kicker", { current: roundNumber, total: roundTotal })
        }}
      </p>
      <h1 class="gameplay-title mt-2 font-extrabold text-foreground">
        {{ t("roundSummary.yourRound") }}
      </h1>
    </div>

    <motion.div
      v-if="currentPlayerEntry"
      class="panel mx-auto mt-6 w-full max-w-md text-center"
      role="status"
      aria-live="polite"
      v-bind="motionPreferences.enter(0, 10)"
    >
      <p class="font-bold text-[color:var(--text-muted)]">
        {{ t("roundSummary.pointsThisRound") }}
      </p>
      <p class="metric-value mt-2 font-extrabold text-primary">
        {{ currentPlayerEntry.pointsGained }}
      </p>
      <p class="mt-5 text-[1.15rem] font-extrabold text-foreground">
        {{
          t(
            "questionPhase.yourScore",
            { score: currentPlayerEntry.totalScore },
            currentPlayerEntry.totalScore,
          )
        }}
      </p>
      <p class="text-[1.1rem]">
        {{
          t("questionPhase.yourPlace", {
            rank: currentPlayerEntry.rank,
            total: entries.length,
          })
        }}
      </p>
    </motion.div>

    <p v-else class="notice notice-info mx-auto mt-6 max-w-md" role="status">
      {{ t("roundSummary.awaitingScore") }}
    </p>

    <div class="mx-auto mt-auto w-full max-w-md pt-8">
      <SessionTimer
        mode="bar"
        :label="t('roundSummary.leaderboardTimer')"
        :start-iso="timerStartIso"
        :end-iso="timerEndIso"
        :is-paused="isPaused"
        :server-synced="serverSyncedTimer !== false"
      />
    </div>
  </div>
</template>
