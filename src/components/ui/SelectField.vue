<script setup lang="ts">
import { ChevronDown } from "lucide-vue-next"

defineOptions({ inheritAttrs: false })

const model = defineModel<string>({ required: true })
</script>

<template>
  <span class="relative block min-w-0">
    <select
      v-bind="$attrs"
      v-model="model"
      class="w-full min-w-0 min-h-12 cursor-pointer appearance-none rounded-[0.65rem] border-2 border-field bg-white py-2 pr-10 pl-3 text-ellipsis text-foreground hover:bg-secondary focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-default disabled:opacity-60"
    >
      <slot />
    </select>
    <ChevronDown
      class="pointer-events-none absolute top-1/2 right-3 size-5 -translate-y-1/2 text-foreground"
      aria-hidden="true"
    />
  </span>
</template>

<style scoped>
@supports (appearance: base-select) and selector(::picker(select)) {
  select,
  select::picker(select) {
    appearance: base-select;
  }

  select::picker-icon {
    display: none;
  }

  select::picker(select) {
    max-height: min(24rem, 60dvh);
    padding: 0.25rem;
    border: 2px solid var(--color-warm-border);
    border-radius: var(--radius-md);
    background: var(--color-card);
    color: var(--color-card-foreground);
    box-shadow: var(--paper-shadow);
  }

  select :slotted(option) {
    min-height: 48px;
    padding: 0.5rem 0.75rem;
    border-radius: var(--radius-xs);
    overflow-wrap: anywhere;
    white-space: normal;
  }

  select :slotted(option:hover),
  select :slotted(option:focus-visible),
  select :slotted(option:checked) {
    background: var(--color-secondary);
  }
}
</style>
