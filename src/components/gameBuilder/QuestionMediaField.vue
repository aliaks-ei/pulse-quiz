<script setup lang="ts">
import { ref, useId, useTemplateRef, watch } from "vue"
import { ImagePlus, Maximize2 } from "lucide-vue-next"
import { useI18n } from "vue-i18n"

import MediaAsset from "@/components/media/MediaAsset.vue"
import Button from "@/components/ui/Button.vue"
import type { QuestionMedia } from "@/types/domain"

const { t } = useI18n()
const titleId = useId()
const formatsId = useId()
const dialogTitleId = useId()
const fileInput = useTemplateRef<HTMLInputElement>("fileInput")
const dialog = useTemplateRef<HTMLDialogElement>("dialog")
const previewOpen = ref(false)

const props = defineProps<{
  title: string
  media: QuestionMedia | null
  hasMedia: boolean
  busy: boolean
  error?: string
  addLabel: string
  previewAlt: string
}>()

const emit = defineEmits<{
  select: [event: Event]
  remove: []
}>()

function activate() {
  if (props.busy) return
  if (!props.hasMedia) {
    fileInput.value?.click()
    return
  }
  dialog.value?.showModal()
  previewOpen.value = true
}

watch(
  () => props.hasMedia,
  (hasMedia) => {
    if (!hasMedia && previewOpen.value) dialog.value?.close()
  },
)
</script>

<template>
  <section class="grid min-w-0 content-start gap-2" :aria-labelledby="titleId">
    <h3 :id="titleId" :class="hasMedia ? 'field-label' : 'sr-only'">
      {{ title }}
    </h3>
    <button
      type="button"
      class="relative min-h-[48px] max-w-full rounded-xl border text-left text-sm font-bold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring aria-disabled:cursor-wait aria-disabled:opacity-70"
      :class="
        media?.publicUrl && media.kind !== 'audio'
          ? 'w-full overflow-hidden border-warm-border bg-secondary hover:border-field'
          : 'flex w-fit items-center gap-2 border-field bg-white px-3 py-2 hover:bg-secondary'
      "
      :aria-haspopup="hasMedia ? 'dialog' : undefined"
      :aria-disabled="busy || undefined"
      :aria-label="
        hasMedia
          ? `${t('gameBuilderView.viewOrChangeMedia')} · ${title}`
          : `${addLabel} · ${title}`
      "
      :aria-describedby="hasMedia ? undefined : formatsId"
      @click="activate"
    >
      <template v-if="media?.publicUrl && media.kind !== 'audio'">
        <MediaAsset
          :media="media"
          alt=""
          fit="contain"
          presentation="preview"
          :controls="false"
          :framed="false"
          aria-hidden="true"
          class="pointer-events-none h-[216px] max-h-none! rounded-none! sm:h-[234px]"
        />
        <span
          class="absolute right-1.5 bottom-1.5 inline-flex max-w-[calc(100%-0.75rem)] items-center gap-1.5 rounded-md bg-foreground px-2 py-1 text-xs text-white"
        >
          <Maximize2 class="size-3.5 shrink-0" aria-hidden="true" />
          {{ t("gameBuilderView.viewOrChangeMedia") }}
        </span>
      </template>
      <template v-else>
        <Maximize2 v-if="hasMedia" class="size-4 shrink-0" aria-hidden="true" />
        <ImagePlus v-else class="size-4 shrink-0" aria-hidden="true" />
        {{ hasMedia ? t("gameBuilderView.viewOrChangeMedia") : addLabel }}
      </template>
    </button>
    <p v-if="!hasMedia" :id="formatsId" class="field-hint">
      {{ t("gameBuilderView.mediaFormats") }}
    </p>
    <template v-if="!previewOpen">
      <p v-if="busy" class="field-hint" role="status">
        {{ t("common.working") }}
      </p>
      <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
    </template>

    <dialog
      ref="dialog"
      :aria-labelledby="dialogTitleId"
      class="m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-xl overflow-auto rounded-2xl border border-warm-border bg-card p-4 text-foreground backdrop:bg-foreground/65 sm:p-5"
      @close="previewOpen = false"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 :id="dialogTitleId" class="text-lg font-extrabold">{{ title }}</h3>
        <Button
          autofocus
          variant="ghost"
          class="min-h-[48px]! px-3!"
          @click="dialog?.close()"
        >
          {{ t("gameBuilderView.closeMediaPreview") }}
        </Button>
      </div>
      <MediaAsset
        v-if="previewOpen && media?.publicUrl"
        :media="media"
        :alt="previewAlt"
        fit="contain"
        presentation="preview"
        :framed="false"
        class="my-3 max-h-none! rounded-xl! bg-secondary!"
        :class="media.kind !== 'audio' && 'h-[min(420px,52dvh)]'"
      />
      <p v-if="busy" class="field-hint mt-2" role="status">
        {{ t("common.working") }}
      </p>
      <p v-if="error" class="notice notice-error mt-2" role="alert">
        {{ error }}
      </p>
      <input
        ref="fileInput"
        type="file"
        hidden
        accept="image/*,.heic,.heif,video/*,audio/*"
        :disabled="busy"
        @change="emit('select', $event)"
      />
      <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="secondary"
          class="min-h-[48px]! px-3!"
          :disabled="busy"
          @click="fileInput?.click()"
        >
          {{ t("gameBuilderView.replaceMedia") }}
        </Button>
        <Button
          variant="ghost"
          class="min-h-[48px]! px-3! text-destructive!"
          :disabled="busy"
          @click="emit('remove')"
        >
          {{ t("gameBuilderView.removeMedia") }}
        </Button>
      </div>
    </dialog>
  </section>
</template>
