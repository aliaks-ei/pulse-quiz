<script setup lang="ts">
defineProps<{ current: number; total: number; label?: string }>()
</script>

<template>
  <div class="flex items-center gap-2 font-bold text-[color:var(--text-muted)]">
    <span class="shrink-0">
      {{ $t("common.stepOf", { current, total })
      }}<template v-if="label">: {{ label }}</template>
    </span>
    <span
      v-for="index in total"
      :key="index"
      aria-hidden="true"
      class="h-2 max-w-24 flex-1 rounded-full"
      :class="index <= current ? 'bg-primary' : 'bg-warm-border'"
    />
  </div>
</template>
