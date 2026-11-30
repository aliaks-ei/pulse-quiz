<script setup lang="ts">
import { computed } from "vue"

import { translate } from "@/i18n"
import { appLocaleOptions, type AppLocale } from "@/i18n/locale"

const props = defineProps<{
  primaryLocale: AppLocale
  locked: boolean
}>()

const emit = defineEmits<{ change: [locale: AppLocale] }>()

const tooltip = computed(() =>
  props.locked
    ? translate("builder.translations.primaryPickerLockedTooltip")
    : "",
)
</script>

<template>
  <label class="flex flex-col gap-1.5" :title="tooltip">
    <span class="field-label">
      {{ translate("builder.translations.primaryPicker") }}
    </span>
    <select
      class="min-h-13 rounded-[0.65rem] border-2 border-field bg-white px-4 text-[1.1rem] text-foreground disabled:opacity-60"
      :disabled="locked"
      :value="primaryLocale"
      @change="
        emit('change', ($event.target as HTMLSelectElement).value as AppLocale)
      "
    >
      <option
        v-for="option in appLocaleOptions"
        :key="option.code"
        :value="option.code"
      >
        {{ option.nativeLabel }}
      </option>
    </select>
  </label>
</template>
