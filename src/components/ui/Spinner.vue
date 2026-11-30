<script setup lang="ts">
withDefaults(defineProps<{ label?: string; size?: "sm" | "md" | "lg" }>(), {
  label: undefined,
  size: "md",
})
</script>

<template>
  <span
    class="inline-flex items-center gap-3"
    :role="label ? 'status' : undefined"
  >
    <svg
      viewBox="0 0 24 24"
      class="shrink-0 animate-spin motion-reduce:animate-[spin_2.4s_linear_infinite]"
      :class="size === 'lg' ? 'size-10' : size === 'sm' ? 'size-5' : 'size-7'"
      fill="none"
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="9.5"
        stroke="currentColor"
        stroke-opacity="0.2"
        stroke-width="3"
      />
      <path
        d="M21.5 12A9.5 9.5 0 0 0 12 2.5"
        stroke="currentColor"
        stroke-width="3"
        stroke-linecap="round"
      />
    </svg>
    <span v-if="label" class="font-bold">{{ label }}</span>
  </span>
</template>
