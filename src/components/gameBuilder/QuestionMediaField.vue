<script setup lang="ts">
import { ImagePlus } from "lucide-vue-next"
import { useI18n } from "vue-i18n"

import MediaAsset from "@/components/media/MediaAsset.vue"
import Button from "@/components/ui/Button.vue"
import type { QuestionMedia } from "@/types/domain"

const { t } = useI18n()

defineProps<{
  media: QuestionMedia | null
  hasMedia: boolean
  busy: boolean
  error?: string
  addLabel: string
  replaceLabel: string
  removeLabel: string
  previewAlt: string
}>()

defineEmits<{
  select: [event: Event]
  remove: []
}>()
</script>

<template>
  <div class="grid min-w-0 gap-2" :aria-busy="busy || undefined">
    <div class="flex flex-wrap items-start gap-3">
      <MediaAsset
        v-if="media"
        :media="media"
        :alt="previewAlt"
        fit="contain"
        presentation="preview"
        :class="media.kind === 'audio' ? 'max-w-sm' : 'max-w-xs'"
        class="rounded-[0.85rem]"
      />
      <div class="flex flex-wrap items-start gap-2">
        <label
          class="inline-flex min-h-12 max-w-full cursor-pointer items-center gap-2 rounded-[0.75rem] border-2 border-field bg-white px-4 py-2 font-bold text-foreground hover:bg-secondary focus-within:outline-3 focus-within:outline-offset-3 focus-within:outline-ring"
          :class="{ 'pointer-events-none opacity-60': busy }"
        >
          <ImagePlus class="size-5 shrink-0" aria-hidden="true" />
          {{ hasMedia ? replaceLabel : addLabel }}
          <input
            type="file"
            class="sr-only"
            accept="image/*,video/*,audio/*"
            :disabled="busy"
            @change="$emit('select', $event)"
          />
        </label>
        <Button
          v-if="hasMedia"
          variant="ghost"
          :disabled="busy"
          @click="$emit('remove')"
        >
          {{ removeLabel }}
        </Button>
      </div>
    </div>
    <p v-if="busy" class="field-hint" role="status">
      {{ t("common.working") }}
    </p>
    <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
  </div>
</template>
