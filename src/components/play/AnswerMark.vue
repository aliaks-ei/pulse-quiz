<script setup lang="ts">
import { computed } from "vue"

// Letter + shape for answer A to D. The shape repeats the letter for people
// who cannot tell the colours apart, so it is decorative to screen readers.
const props = defineProps<{ index: number; tone?: "solid" | "onColor" }>()

const LETTERS = ["A", "B", "C", "D"]
const BACKGROUNDS = ["bg-answer-a", "bg-answer-b", "bg-answer-c", "bg-answer-d"]

const letter = computed(() => LETTERS[props.index] ?? "")
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center gap-1.5 rounded-[0.5rem] px-2 py-1 font-extrabold leading-none text-white"
    :class="tone === 'onColor' ? 'bg-white/20' : BACKGROUNDS[index]"
  >
    <span>{{ letter }}</span>
    <svg
      viewBox="0 0 24 24"
      class="size-[0.85em] fill-current"
      aria-hidden="true"
    >
      <path v-if="index === 0" d="M12 3l10 18H2z" />
      <path v-else-if="index === 1" d="M12 2l10 10-10 10L2 12z" />
      <circle v-else-if="index === 2" cx="12" cy="12" r="10" />
      <rect v-else x="3" y="3" width="18" height="18" rx="1.5" />
    </svg>
  </span>
</template>
