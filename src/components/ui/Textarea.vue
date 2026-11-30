<script setup lang="ts">
import { computed, useId } from "vue"

import { cn } from "@/lib/utils"

const model = defineModel<string | null>({ required: true })

const props = withDefaults(
  defineProps<{
    id?: string
    placeholder?: string
    rows?: number
    tone?: "default" | "warm"
  }>(),
  {
    id: undefined,
    placeholder: "",
    rows: 4,
    tone: "default",
  },
)

const textareaId = computed(() => props.id ?? useId())

const classes = computed(() =>
  cn(
    "flex w-full rounded-[0.65rem] border-2 border-field bg-white px-4 py-3 text-[1.1rem] leading-snug text-foreground outline-none placeholder:text-[color:var(--text-muted)] focus:outline-3 focus:outline-offset-2 focus:outline-ring",
    props.tone === "warm" && "",
  ),
)
</script>

<template>
  <textarea
    :id="textareaId"
    v-model="model"
    :rows="rows"
    :placeholder="placeholder"
    :class="classes"
  />
</template>
