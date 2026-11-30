<script setup lang="ts">
// Title first, the line that explains it right below, buttons on the right.
defineProps<{ title: string; subtitle?: string | null }>()
</script>

<template>
  <header class="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
    <div class="min-w-0 max-w-[44rem]">
      <h1 class="app-title font-extrabold text-foreground">{{ title }}</h1>
      <p
        v-if="subtitle || $slots.subtitle"
        class="mt-2 text-[1.15rem] text-[color:var(--text-body)]"
      >
        <slot name="subtitle">{{ subtitle }}</slot>
      </p>
    </div>
    <div v-if="$slots.actions" class="flex flex-wrap gap-3">
      <slot name="actions" />
    </div>
  </header>
</template>
