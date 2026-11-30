<script setup lang="ts">
import { computed, useId } from "vue"

import { cn } from "@/lib/utils"

const model = defineModel<string>({ required: true })

const props = withDefaults(
  defineProps<{
    id?: string
    placeholder?: string
    type?: string
    tone?: "default" | "warm"
  }>(),
  {
    id: undefined,
    placeholder: "",
    type: "text",
    tone: "default",
  },
)

const inputId = computed(() => props.id ?? useId())

const classes = computed(() =>
  cn(
    "flex min-h-13 w-full rounded-[0.65rem] border-2 border-field bg-white px-4 text-[1.1rem] text-foreground outline-none placeholder:text-[color:var(--text-muted)] focus:outline-3 focus:outline-offset-2 focus:outline-ring",
    props.tone === "warm" && "",
  ),
)
</script>

<template>
  <input
    :id="inputId"
    v-model="model"
    :type="type"
    :placeholder="placeholder"
    :class="classes"
  />
</template>
