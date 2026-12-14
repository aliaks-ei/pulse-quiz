<script setup lang="ts">
// `markOnly` keeps the name for screen readers and shows just the mark.
withDefaults(defineProps<{ title?: string; markOnly?: boolean }>(), {
  title: undefined,
  markOnly: false,
})
</script>

<template>
  <span class="flex min-w-0 items-center gap-2.5">
    <span
      class="grid size-9 shrink-0 place-items-center rounded-full bg-primary"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 24 24"
        class="size-5 fill-none stroke-white"
        stroke-width="2.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M3 12h4l2.5-6 5 12L17 12h4" />
      </svg>
    </span>
    <span
      :class="
        markOnly
          ? 'sr-only'
          : 'truncate text-[1.15rem] font-extrabold text-foreground'
      "
    >
      {{ title ?? $t("app.name") }}
    </span>
  </span>
</template>
