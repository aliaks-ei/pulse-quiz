<script setup lang="ts">
import { computed } from "vue"
import { motion } from "motion-v"
import { useI18n } from "vue-i18n"

import AvatarPortrait from "@/components/avatars/AvatarPortrait.vue"
import PageShell from "@/components/layout/PageShell.vue"
import { useLeaderboardBar } from "@/composables/useLeaderboardBar"
import { useMotionPreferences } from "@/composables/useMotionPreferences"
import type { SessionLeaderboardEntry } from "@/types/domain"

const props = defineProps<{
  title: string
  leaderboardEntries: SessionLeaderboardEntry[]
  currentPlayerId?: string | null
  viewerRole?: "host" | "player" | null
}>()

const { scoreFill } = useLeaderboardBar(
  () => props.leaderboardEntries,
  (entry) => entry.score,
  { minWidthPct: 16 },
)
const { t } = useI18n()
const motionPreferences = useMotionPreferences()
const currentPlayerEntry = computed(
  () =>
    props.leaderboardEntries.find(
      (entry) => entry.playerId === props.currentPlayerId,
    ) ?? null,
)
const isWinningPlayer = computed(
  () => props.viewerRole === "player" && currentPlayerEntry.value?.rank === 1,
)
const topEntries = computed(() =>
  props.leaderboardEntries.filter((entry) => entry.rank === 1),
)
const highlightedWinner = computed(() =>
  isWinningPlayer.value
    ? currentPlayerEntry.value
    : props.leaderboardEntries[0],
)

function rankBadgeClass(rank: number) {
  if (rank === 1) return "bg-secondary text-primary"
  return "bg-muted text-[color:var(--text-muted)]"
}
</script>

<template>
  <PageShell stack>
    <section class="py-8">
      <div class="mx-auto max-w-[42rem] text-center">
        <h1 class="app-title font-extrabold text-foreground">
          {{ title || t("resultsView.title") }}
        </h1>
        <p class="mt-2 text-[1.15rem]">
          {{
            leaderboardEntries.length
              ? t("resultsView.finished")
              : t("resultsView.noPlayers")
          }}
        </p>

        <motion.div
          v-if="highlightedWinner"
          class="relative mt-6 overflow-hidden rounded-[1rem] border-2 bg-white px-5 py-5"
          :class="
            isWinningPlayer
              ? 'border-primary bg-[#fcf2eb]'
              : 'border-warm-border'
          "
          :initial="isWinningPlayer ? { opacity: 0, scale: 0.97 } : undefined"
          :animate="isWinningPlayer ? { opacity: 1, scale: 1 } : undefined"
          :transition="{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }"
        >
          <template
            v-if="isWinningPlayer && motionPreferences.allowAmbientMotion.value"
          >
            <motion.span
              v-for="index in 8"
              :key="index"
              aria-hidden="true"
              class="absolute left-1/2 top-[42%] h-2.5 w-1.5 rounded-full bg-primary/70"
              :initial="{ opacity: 0, x: 0, y: 0, rotate: 0 }"
              :animate="{
                opacity: [0, 1, 0],
                x: Math.cos((index * Math.PI) / 4) * 112,
                y: Math.sin((index * Math.PI) / 4) * 64,
                rotate: index * 42,
              }"
              :transition="{ duration: 0.9, delay: 0.18, ease: 'easeOut' }"
            />
          </template>
          <div class="flex items-center justify-center gap-4">
            <motion.div
              :animate="
                isWinningPlayer && motionPreferences.allowAmbientMotion.value
                  ? { scale: [1, 1.1, 1] }
                  : undefined
              "
              :transition="{ duration: 0.65, delay: 0.15 }"
            >
              <AvatarPortrait
                :avatar-key="highlightedWinner.avatarKey"
                :avatar-asset-path="highlightedWinner.avatarAssetPath"
                :alt="highlightedWinner.displayName"
                size="xl"
                :selected="isWinningPlayer"
              />
            </motion.div>
            <div class="text-left">
              <p class="text-[1.1rem] font-bold text-[color:var(--text-muted)]">
                {{
                  isWinningPlayer
                    ? t(
                        topEntries.length > 1
                          ? "resultsView.youTied"
                          : "resultsView.youWon",
                      )
                    : topEntries.length > 1
                      ? t("resultsView.coWinner")
                      : t("resultsView.winner")
                }}
              </p>
              <p class="mt-1 text-[1.6rem] font-extrabold text-foreground">
                {{ highlightedWinner.displayName }}
              </p>
            </div>
          </div>
          <p class="metric-value mt-5 font-extrabold text-primary">
            {{
              t(
                "resultsView.points",
                { score: highlightedWinner.score },
                highlightedWinner.score,
              )
            }}
          </p>
        </motion.div>

        <div class="mt-8 space-y-3 text-left">
          <div
            v-for="entry in leaderboardEntries"
            :key="entry.playerId"
            class="score-row flex items-center justify-between gap-4"
            :style="{ '--score-fill': scoreFill(entry.score) }"
            layout
          >
            <div class="flex min-w-0 items-center gap-4">
              <span
                class="inline-flex min-w-9 justify-center rounded-[0.5rem] px-2 py-1 font-extrabold"
                :class="rankBadgeClass(entry.rank)"
              >
                {{ entry.rank }}
              </span>
              <AvatarPortrait
                :avatar-key="entry.avatarKey"
                :avatar-asset-path="entry.avatarAssetPath"
                :alt="entry.displayName"
                size="md"
              />
              <p class="truncate text-[1.2rem] font-extrabold text-foreground">
                {{ entry.displayName }}
              </p>
            </div>
            <p class="text-[1.6rem] font-extrabold text-foreground">
              {{ entry.score }}
            </p>
          </div>
        </div>

        <slot name="actions" />
        <slot />
      </div>
    </section>
  </PageShell>
</template>
