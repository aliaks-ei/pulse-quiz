<script setup lang="ts">
import { computed } from "vue"

import SelectField from "@/components/ui/SelectField.vue"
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
    <SelectField
      :model-value="primaryLocale"
      :disabled="locked"
      @update:model-value="emit('change', $event as AppLocale)"
    >
      <option
        v-for="option in appLocaleOptions"
        :key="option.code"
        :value="option.code"
      >
        {{ option.nativeLabel }}
      </option>
    </SelectField>
  </label>
</template>
