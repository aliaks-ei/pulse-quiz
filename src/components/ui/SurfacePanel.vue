<script setup lang="ts">
import { computed } from "vue"

import { cn } from "@/lib/utils"

const props = withDefaults(
  defineProps<{
    strong?: boolean
    padded?: "none" | "sm" | "lg"
  }>(),
  {
    strong: false,
    padded: "sm",
  },
)

const classes = computed(() =>
  cn(
    "rounded-[var(--radius-2xl)] border-2 border-warm-border bg-white text-card-foreground",
    props.strong && "shadow-[0_10px_30px_rgba(55,37,26,0.08)]",
    props.padded === "sm" &&
      "p-[var(--space-surface-mobile)] md:p-[var(--space-surface-tablet)]",
    props.padded === "lg" &&
      "p-[var(--space-surface-tablet)] md:p-[var(--space-surface-large)]",
  ),
)
</script>

<template>
  <div :class="classes">
    <slot />
  </div>
</template>
