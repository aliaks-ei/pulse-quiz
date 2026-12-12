<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue"
import { useI18n } from "vue-i18n"

import { useMediaSource } from "@/composables/useMediaSource"
import type { QuestionMedia } from "@/types/domain"

const { t } = useI18n()

const props = withDefaults(
  defineProps<{
    media?: QuestionMedia | null
    alt?: string
    fit?: "cover" | "contain"
    controls?: boolean
    autoplay?: boolean
    /** "fill" takes the parent's whole box; the parent sets its shape. */
    presentation?: "default" | "editor" | "preview" | "fill"
    framed?: boolean
  }>(),
  {
    media: null,
    alt: undefined,
    fit: "cover",
    controls: true,
    autoplay: false,
    presentation: "default",
    framed: true,
  },
)

const emit = defineEmits<{
  measured: [width: number, height: number]
}>()

const { src: mediaSrc, onError: onMediaError } = useMediaSource(
  () => props.media,
)

const resolvedAlt = computed(() => props.alt ?? t("media.assetAlt"))
const isPreview = computed(() => props.presentation === "preview")
const isEditorPresentation = computed(() => props.presentation === "editor")
const isFill = computed(() => props.presentation === "fill")
const minHeightClass = computed(() => {
  if (isPreview.value || isFill.value) return null
  return isEditorPresentation.value
    ? "min-h-[16rem] md:min-h-[18rem]"
    : "min-h-56"
})
const mediaAspectRatio = computed(() => {
  if (isFill.value) return undefined
  const { width, height } = props.media ?? {}
  if (!width || !height || width <= 0 || height <= 0) return undefined

  return `${width} / ${height}`
})
const videoRef = ref<HTMLVideoElement | null>(null)
const autoplayBlocked = ref(false)

async function attemptVideoAutoplay() {
  autoplayBlocked.value = false

  if (!props.autoplay || props.media?.kind !== "video") return

  await nextTick()

  const video = videoRef.value
  if (!video) return

  video.muted = false
  video.playsInline = true

  try {
    await video.play()
  } catch {
    autoplayBlocked.value = true
  }
}

function onImageLoad(event: Event) {
  const image = event.target as HTMLImageElement
  if (image.naturalWidth && image.naturalHeight) {
    emit("measured", image.naturalWidth, image.naturalHeight)
  }
}

function onVideoMetadata() {
  const video = videoRef.value
  if (video?.videoWidth && video.videoHeight) {
    emit("measured", video.videoWidth, video.videoHeight)
  }
  void attemptVideoAutoplay()
}

function playVideo() {
  const video = videoRef.value
  if (!video) return

  autoplayBlocked.value = false
  video.muted = false
  void video.play().catch(() => {
    autoplayBlocked.value = true
  })
}

watch(
  () => [mediaSrc.value, props.media?.kind, props.autoplay],
  () => {
    void attemptVideoAutoplay()
  },
  { immediate: true },
)
</script>

<template>
  <div
    v-if="props.media?.publicUrl"
    class="relative overflow-hidden rounded-[1.5rem]"
    :class="[
      props.framed
        ? 'border border-warm-border-soft bg-white/80 shadow-[0_14px_28px_rgba(58,38,28,0.1)]'
        : 'bg-transparent',
      isPreview ? 'min-w-0 w-full' : 'h-full',
      isFill ? 'w-full' : null,
      isPreview && props.media.kind !== 'audio'
        ? 'aspect-[4/3] max-h-72'
        : null,
      isEditorPresentation && props.media.kind !== 'audio'
        ? 'aspect-[4/3] min-h-[16rem] md:min-h-[18rem]'
        : null,
    ]"
    :style="{ aspectRatio: isPreview ? undefined : mediaAspectRatio }"
  >
    <img
      v-if="props.media.kind === 'image'"
      :src="mediaSrc"
      :alt="resolvedAlt"
      loading="lazy"
      class="h-full w-full"
      :class="[
        minHeightClass,
        props.fit === 'cover' ? 'object-cover' : 'object-contain',
      ]"
      @load="onImageLoad"
      @error="onMediaError"
    />
    <audio
      v-else-if="props.media.kind === 'audio'"
      :aria-label="t('media.audioLabel')"
      :src="mediaSrc"
      class="w-full bg-white/70"
      :class="isPreview ? 'block p-2' : 'p-5'"
      :controls="props.controls"
      @error="onMediaError"
    />
    <video
      v-else
      ref="videoRef"
      :aria-label="t('media.videoLabel')"
      :src="mediaSrc"
      class="h-full w-full"
      :class="[
        isFill ? 'bg-foreground' : 'bg-white/70',
        minHeightClass,
        props.fit === 'cover' ? 'object-cover' : 'object-contain',
      ]"
      :controls="props.controls"
      :autoplay="props.autoplay"
      playsinline
      @loadedmetadata="onVideoMetadata"
      @error="onMediaError"
    />
    <div
      v-if="props.media.kind === 'video' && autoplayBlocked"
      class="absolute inset-x-0 bottom-0 flex justify-center bg-[linear-gradient(180deg,transparent,rgba(31,22,18,0.76))] px-4 pb-4 pt-12"
    >
      <button
        type="button"
        class="rounded-full border border-white/16 bg-white/92 px-5 py-2 text-sm font-semibold text-foreground shadow-[0_12px_28px_rgba(0,0,0,0.18)] transition hover:bg-white"
        @click="playVideo"
      >
        {{ t("media.playVideo") }}
      </button>
    </div>
  </div>
</template>
