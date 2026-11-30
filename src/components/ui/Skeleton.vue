<script setup lang="ts">
import { computed } from "vue"

type Rounded = "sm" | "md" | "lg" | "full"
type Tone = "light" | "dark"

const props = withDefaults(
  defineProps<{
    width?: string
    height?: string
    rounded?: Rounded
    tone?: Tone
  }>(),
  {
    width: "100%",
    height: "1rem",
    rounded: "md",
    tone: "light",
  },
)

const radiusClass = computed(
  () =>
    ({
      sm: "rounded-md",
      md: "rounded-lg",
      lg: "rounded-2xl",
      full: "rounded-full",
    })[props.rounded],
)

// Every screen is light now, so both tones share one fill.
const toneClass = "bg-black/8"
</script>

<template>
  <div
    aria-hidden="true"
    class="skeleton-block animate-pulse"
    :class="[radiusClass, toneClass]"
    :style="{ width, height }"
  />
</template>
