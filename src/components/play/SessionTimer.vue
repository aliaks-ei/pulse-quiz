<script setup lang="ts">
import { computed } from "vue"
import { Clock } from "lucide-vue-next"
import { useI18n } from "vue-i18n"

import { useFrameTimer } from "@/composables/useFrameTimer"
import { serverNow } from "@/stores/serverClock"

const { t } = useI18n()

// "ring" now draws the same text and bar as "bar"; the name stays so callers
// keep working. "bar" adds a label in front of the seconds.
const props = withDefaults(
  defineProps<{
    startIso: string | null | undefined
    endIso: string | null | undefined
    isPaused: boolean
    mode?: "ring" | "bar"
    size?: "sm" | "md" | "lg"
    label?: string
    serverSynced?: boolean
    /** Hide the timer once it reaches 0 instead of showing "0 seconds left". */
    hideWhenDone?: boolean
    /** Put the bar beside the text, to fit in a header row. */
    inline?: boolean
  }>(),
  {
    mode: "ring",
    size: "md",
    label: undefined,
    serverSynced: true,
    hideWhenDone: false,
    inline: false,
  },
)

const { remainingMs } = useFrameTimer(
  () => props.endIso,
  () => props.isPaused,
  () => (props.serverSynced ? serverNow() : Date.now()),
)

const seconds = computed(() => Math.ceil(remainingMs.value / 1000))

const timerLabel = computed(() => {
  if (props.isPaused) return t("timer.paused")
  if (props.mode === "bar" && props.label) {
    return t(
      "timer.labelIn",
      { label: props.label, count: seconds.value },
      seconds.value,
    )
  }
  return t("timer.secondsLeft", seconds.value)
})

const timerProgress = computed(() => {
  if (props.isPaused) return 100
  if (!props.startIso || !props.endIso) return 100
  const total =
    new Date(props.endIso).getTime() - new Date(props.startIso).getTime()
  if (total <= 0) return 100
  return Math.max(0, Math.min(100, (remainingMs.value / total) * 100))
})
</script>

<template>
  <div
    v-if="!(hideWhenDone && !isPaused && seconds <= 0)"
    :class="
      inline
        ? 'flex items-center gap-3'
        : [
            'grid w-full gap-2',
            size === 'lg' ? 'max-w-[36rem]' : 'max-w-[28rem]',
          ]
    "
  >
    <p
      class="flex items-center gap-2 font-extrabold text-foreground"
      :class="[
        size === 'lg'
          ? 'text-[1.5rem]'
          : size === 'sm'
            ? 'text-base'
            : 'text-[1.15rem]',
        inline && 'whitespace-nowrap',
      ]"
      role="timer"
      :aria-label="t('timer.remainingAria', { label: timerLabel })"
    >
      <Clock class="size-[1.1em] shrink-0" aria-hidden="true" />
      {{ timerLabel }}
    </p>
    <div
      class="progress-track"
      :class="inline && 'w-[clamp(6rem,12vw,14rem)] shrink-0'"
      aria-hidden="true"
    >
      <div
        class="h-full w-full origin-left rounded-full bg-primary"
        :style="{ transform: `scaleX(${timerProgress / 100})` }"
      />
    </div>
  </div>
</template>
