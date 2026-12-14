<script setup lang="ts">
import { motion } from "motion-v"
import { computed } from "vue"

import AnswerMark from "@/components/play/AnswerMark.vue"
import { cn } from "@/lib/utils"

const props = withDefaults(
  defineProps<{
    state?: "default" | "muted" | "selected" | "success" | "danger"
    presentation?: "default" | "host"
    /** 0 to 3 for answers A to D. */
    index?: number | null
    disabled?: boolean
    interactive?: boolean
    motionProps?: Record<string, unknown>
  }>(),
  {
    state: "default",
    presentation: "default",
    index: null,
    disabled: false,
    interactive: false,
    motionProps: undefined,
  },
)

const COLORS = ["bg-answer-a", "bg-answer-b", "bg-answer-c", "bg-answer-d"]
const isColored = computed(
  () =>
    props.index != null &&
    (props.state === "default" || props.state === "selected"),
)

const classes = computed(() =>
  cn(
    "relative flex w-full min-h-16 items-center shadow-[0_3px_0_rgba(41,32,30,0.12)] gap-3 rounded-[0.85rem] border-2 px-3.5 py-2.5 text-left text-[1.18rem] font-bold leading-snug transition-colors focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-foreground disabled:cursor-default",
    props.presentation === "host" &&
      "min-h-[4.5rem] text-[clamp(1.15rem,1.9vw,1.9rem)]",
    isColored.value
      ? cn("border-transparent text-white", COLORS[props.index ?? 0])
      : "border-warm-border bg-white text-foreground",
    props.index == null &&
      props.state === "default" &&
      "border-warm-border bg-white text-foreground",
    props.interactive && isColored.value && "hover:brightness-110",
    props.state === "muted" && "text-[color:var(--text-muted)]",
    props.state === "selected" &&
      "outline-4 outline-offset-3 outline-foreground",
    props.state === "success" &&
      "border-success bg-success-surface text-success-text",
    props.state === "danger" &&
      "border-destructive bg-danger-surface text-[#7a1f1f]",
  ),
)

const isDisabled = computed(() => props.disabled || !props.interactive)
</script>

<template>
  <motion.button
    type="button"
    :disabled="isDisabled"
    :class="classes"
    v-bind="motionProps"
  >
    <AnswerMark
      v-if="index != null"
      :index="index"
      :tone="isColored ? 'onColor' : 'solid'"
    />
    <span class="min-w-0 flex-1 [overflow-wrap:anywhere] hyphens-auto">
      <slot />
    </span>
    <slot name="badge" />
  </motion.button>
</template>
