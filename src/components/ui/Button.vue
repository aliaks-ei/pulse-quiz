<script setup lang="ts">
import { computed } from "vue"
import { RouterLink } from "vue-router"
import type { RouteLocationRaw } from "vue-router"

import Spinner from "@/components/ui/Spinner.vue"
import { cn } from "@/lib/utils"

defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    variant?: "primary" | "secondary" | "ghost" | "danger"
    size?: "sm" | "md" | "lg"
    type?: "button" | "submit" | "reset"
    disabled?: boolean
    /** Shows a spinner and blocks clicks while an action runs. */
    loading?: boolean
    block?: boolean
    /** Kept for existing callers; both tones now render the same. */
    tone?: "default" | "warm"
    to?: RouteLocationRaw
  }>(),
  {
    variant: "primary",
    size: "md",
    type: "button",
    disabled: false,
    loading: false,
    block: false,
    tone: "default",
    to: undefined,
  },
)

const classes = computed(() =>
  cn(
    "inline-flex max-w-full shrink-0 cursor-pointer items-center justify-center gap-2 rounded-[0.75rem] border-2 text-center font-bold leading-tight transition-colors duration-150 active:translate-y-px focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60",
    props.block && "w-full",
    props.size === "sm" && "min-h-11 px-4 py-1.5 text-base",
    props.size === "md" && "min-h-12 px-5 py-2 text-base",
    props.size === "lg" && "min-h-14 px-6 py-2.5 text-[1.1rem]",
    props.variant === "primary" &&
      "border-transparent bg-primary text-primary-foreground hover:bg-primary-hover",
    props.variant === "secondary" &&
      "border-field bg-white text-foreground hover:bg-secondary",
    props.variant === "ghost" &&
      "border-transparent bg-transparent text-foreground hover:bg-secondary",
    props.variant === "danger" &&
      "border-transparent bg-destructive text-white hover:bg-[#7f2020]",
  ),
)
</script>

<template>
  <RouterLink v-if="to" :to="to" :class="classes" v-bind="$attrs">
    <slot />
  </RouterLink>
  <button
    v-else
    :type="type"
    :disabled="disabled || loading"
    :aria-busy="loading || undefined"
    :class="classes"
    v-bind="$attrs"
  >
    <Spinner v-if="loading" size="sm" />
    <slot />
  </button>
</template>
