<script setup lang="ts">
import { computed } from "vue"
import { motion } from "motion-v"
import { Crown } from "lucide-vue-next"
import { useI18n } from "vue-i18n"

import AvatarPortrait from "@/components/avatars/AvatarPortrait.vue"
import PageShell from "@/components/layout/PageShell.vue"
import ConfettiBurst from "@/components/play/ConfettiBurst.vue"
import ScoreList from "@/components/play/ScoreList.vue"
import type { SessionLeaderboardEntry } from "@/types/domain"

const props = defineProps<{
  title: string
  leaderboardEntries: SessionLeaderboardEntry[]
  currentPlayerId?: string | null
  viewerRole?: "host" | "player" | null
}>()

const { t } = useI18n()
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
</script>

<template>
  <PageShell>
    <ConfettiBurst v-if="leaderboardEntries.length" />
    <section class="py-[clamp(1rem,4vh,2.5rem)]">
      <div class="mx-auto max-w-[44rem]">
        <header class="text-center">
          <p class="font-bold text-[color:var(--text-muted)]">
            {{
              leaderboardEntries.length
                ? t("resultsView.finished")
                : t("resultsView.noPlayers")
            }}
          </p>
          <h1
            class="app-title mt-1 font-extrabold text-foreground [overflow-wrap:anywhere]"
          >
            {{ title || t("resultsView.title") }}
          </h1>
        </header>

        <motion.div
          v-if="highlightedWinner"
          class="winner-banner relative mt-4 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 rounded-[1rem] border-2 px-3 py-2.5 sm:gap-x-4 sm:px-4"
          :class="isWinningPlayer ? 'border-primary' : 'border-[#e9b923]'"
          :initial="{ opacity: 0, scale: 0.96 }"
          :animate="{ opacity: 1, scale: 1 }"
          :transition="{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }"
        >
          <div class="relative">
            <AvatarPortrait
              :avatar-key="highlightedWinner.avatarKey"
              :avatar-asset-path="highlightedWinner.avatarAssetPath"
              :alt="highlightedWinner.displayName"
              size="md"
              :selected="isWinningPlayer"
            />
            <span
              class="absolute -right-1 -top-2 grid size-7 place-items-center rounded-full bg-[#e9b923] text-[#4a3300] shadow-[0_2px_6px_rgba(0,0,0,0.2)]"
              aria-hidden="true"
            >
              <Crown class="size-4" stroke-width="2.5" />
            </span>
          </div>
          <div class="min-w-0">
            <p
              class="text-[0.95rem] font-bold leading-tight text-[color:var(--text-muted)]"
            >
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
            <p
              class="truncate text-[clamp(1.2rem,3.5vw,1.6rem)] font-extrabold leading-tight text-foreground"
            >
              {{ highlightedWinner.displayName }}
            </p>
          </div>
          <p
            class="text-right text-[clamp(1.4rem,4.5vw,2.2rem)] font-extrabold leading-none text-primary"
          >
            {{ highlightedWinner.score
            }}<span class="ml-1 text-[0.5em] font-bold">{{
              t("resultsView.pointsShort")
            }}</span>
          </p>
        </motion.div>

        <ScoreList
          class="mt-4"
          :presentation="viewerRole === 'host' ? 'host' : 'player'"
          :entries="leaderboardEntries"
          :current-player-id="currentPlayerId ?? null"
          :delay="0.2"
        />

        <div class="text-center">
          <slot name="actions" />
          <slot />
        </div>
      </div>
    </section>
  </PageShell>
</template>
