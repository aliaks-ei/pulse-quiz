<script setup lang="ts">
import { computed } from "vue"

import { cn } from "@/lib/utils"

const props = withDefaults(
  defineProps<{
    tone?: "default" | "accent" | "success"
  }>(),
  {
    tone: "default",
  },
)

const classes = computed(() =>
  cn(
    "inline-flex items-center rounded-[0.5rem] px-2.5 py-1 text-[0.9rem] font-bold",
    props.tone === "default" && "bg-muted text-[color:var(--text-muted)]",
    props.tone === "accent" && "bg-secondary text-primary",
    props.tone === "success" && "bg-success-surface text-success-text",
  ),
)
</script>

<template>
  <span :class="classes">
    <slot />
  </span>
</template>
