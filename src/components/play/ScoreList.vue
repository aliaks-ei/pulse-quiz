<script setup lang="ts">
import { computed } from "vue"
import { motion } from "motion-v"
import { useI18n } from "vue-i18n"

import AvatarPortrait from "@/components/avatars/AvatarPortrait.vue"
import { useMotionPreferences } from "@/composables/useMotionPreferences"
import type { AvatarKey } from "@/types/domain"

export interface ScoreListEntry {
  playerId: string
  displayName: string
  avatarKey: AvatarKey | null
  avatarAssetPath?: string | null
  rank: number
  score: number
  /** Points won in the last round, shown as a "+5" chip. */
  delta?: number | null
}

// One compact row per player, sized so a full room of 10 fits a phone or a
// TV without scrolling. The tinted background behind each row is its share of
// the top score; the first three places get a medal.
const props = withDefaults(
  defineProps<{
    entries: ScoreListEntry[]
    currentPlayerId?: string | null
    presentation?: "host" | "player"
    /** Delay before the first row animates in, in seconds. */
    delay?: number
  }>(),
  { currentPlayerId: null, presentation: "player", delay: 0 },
)

const { t } = useI18n()
const motionPreferences = useMotionPreferences()
const topScore = computed(() =>
  Math.max(1, ...props.entries.map((entry) => entry.score)),
)

function fill(score: number) {
  return `${Math.max(6, (score / topScore.value) * 100)}%`
}

const MEDALS = [
  "bg-[#e9b923] text-[#4a3300]",
  "bg-[#c3ccd4] text-[#2d3740]",
  "bg-[#d08b55] text-[#3d1f08]",
]
function medalClass(rank: number) {
  return MEDALS[rank - 1] ?? "bg-transparent text-[color:var(--text-muted)]"
}
</script>

<template>
  <ol
    class="score-list grid content-start"
    :class="presentation === 'host' ? 'score-list-host' : 'score-list-player'"
  >
    <motion.li
      v-for="(entry, index) in entries"
      :key="entry.playerId"
      class="score-list-row"
      :class="{ 'is-current': entry.playerId === currentPlayerId }"
      :style="{ '--score-fill': fill(entry.score) }"
      layout
      v-bind="
        motionPreferences.enter(
          delay + (motionPreferences.useGentleMotion.value ? 0 : index * 0.05),
          10,
        )
      "
    >
      <span
        class="score-list-rank"
        :class="medalClass(entry.rank)"
        :aria-label="t('leaderboardPhase.rank', { rank: entry.rank })"
      >
        {{ entry.rank }}
      </span>
      <AvatarPortrait
        v-if="entry.avatarKey"
        :avatar-key="entry.avatarKey"
        :avatar-asset-path="entry.avatarAssetPath ?? null"
        :alt="entry.displayName"
        size="xs"
        class="score-list-avatar"
      />
      <span v-else />
      <span class="flex min-w-0 items-center gap-2">
        <span class="truncate">{{ entry.displayName }}</span>
        <span
          v-if="entry.playerId === currentPlayerId"
          class="shrink-0 rounded-[0.4rem] bg-primary px-1.5 py-px text-[0.75em] text-white"
        >
          {{ t("leaderboardPhase.you") }}
        </span>
      </span>
      <span class="flex items-center gap-2">
        <span
          v-if="entry.delta != null"
          class="score-list-delta"
          :class="entry.delta > 0 ? 'is-positive' : null"
        >
          +{{ entry.delta }}
        </span>
        <span class="score-list-score">{{ entry.score }}</span>
      </span>
    </motion.li>
  </ol>
</template>
