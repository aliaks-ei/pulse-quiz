<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  useId,
  useTemplateRef,
  watch,
} from "vue"
import { Pause, Play } from "lucide-vue-next"
import { useI18n } from "vue-i18n"

import Button from "@/components/ui/Button.vue"
import { getUserFacingError } from "@/lib/userFacingError"
import {
  drawFilmstrip,
  estimateClipBytes,
  formatClipTime,
  initialClipRange,
  isWholeVideo,
  moveClipEnd,
  moveClipStart,
  readVideoDuration,
  trimVideoFile,
  type ClipRange,
} from "@/lib/videoTrim"
import { MAX_QUESTION_MEDIA_BYTES } from "@/services/gameService"

const props = defineProps<{
  /** The picked video; the dialog is open while it is set. */
  file: File | null
}>()

const emit = defineEmits<{
  done: [file: File]
  cancel: []
}>()

const { t } = useI18n()
const titleId = useId()
const hintId = useId()
const dialog = useTemplateRef<HTMLDialogElement>("dialog")
const video = useTemplateRef<HTMLVideoElement>("video")
const strip = useTemplateRef<HTMLCanvasElement>("strip")

const sourceUrl = ref("")
const duration = ref(0)
const range = ref<ClipRange>({ start: 0, end: 0 })
const currentTime = ref(0)
const playing = ref(false)
const previewFailed = ref(false)
const progress = ref<number | null>(null)
const error = ref("")
let settled = false
let frameRequest = 0
// Separate, so stopping a cut does not stop the filmstrip, and back.
let filmstripWork: AbortController | null = null
let trimWork: AbortController | null = null

const ready = computed(() => duration.value > 0)
const saving = computed(() => progress.value !== null)
const limitMb = Math.round(MAX_QUESTION_MEDIA_BYTES / 1024 / 1024)
const estimatedBytes = computed(() =>
  props.file
    ? estimateClipBytes(props.file.size, duration.value, range.value)
    : 0,
)
const tooLarge = computed(() => estimatedBytes.value > MAX_QUESTION_MEDIA_BYTES)
const percentOf = (seconds: number) =>
  duration.value ? (seconds / duration.value) * 100 : 0
const timelineStyle = computed(() => ({
  "--clip-start": percentOf(range.value.start) / 100,
  "--clip-end": percentOf(range.value.end) / 100,
  "--clip-now": percentOf(currentTime.value) / 100,
}))

function stopTrim() {
  trimWork?.abort()
  trimWork = null
}

function pausePreview() {
  video.value?.pause()
}

function reset() {
  stopTrim()
  filmstripWork?.abort()
  filmstripWork = null
  cancelAnimationFrame(frameRequest)
  if (sourceUrl.value) URL.revokeObjectURL(sourceUrl.value)
  sourceUrl.value = ""
  duration.value = 0
  currentTime.value = 0
  playing.value = false
  previewFailed.value = false
  progress.value = null
  error.value = ""
}

watch(
  () => props.file,
  (file) => {
    reset()
    if (!file) {
      if (dialog.value?.open) dialog.value.close()
      return
    }
    settled = false
    filmstripWork = new AbortController()
    sourceUrl.value = URL.createObjectURL(file)
    dialog.value?.showModal()
  },
  { flush: "post" },
)

onBeforeUnmount(reset)

function setDuration(seconds: number) {
  if (!props.file || !(seconds > 0)) return
  duration.value = seconds
  range.value = initialClipRange(
    seconds,
    props.file.size,
    MAX_QUESTION_MEDIA_BYTES,
  )
  void nextTick(paintFilmstrip)
}

async function onLoadedMetadata() {
  const element = video.value
  const file = props.file
  if (!element || !file) return
  if (Number.isFinite(element.duration)) {
    setDuration(element.duration)
    return
  }
  // Recorded WebM files often do not say how long they are.
  try {
    const seconds = await readVideoDuration(file)
    if (props.file === file) setDuration(seconds)
  } catch {
    previewFailed.value = true
  }
}

function paintFilmstrip() {
  const canvas = strip.value
  const file = props.file
  if (!canvas || !file || !filmstripWork) return
  const scale = window.devicePixelRatio || 1
  canvas.width = Math.round(canvas.clientWidth * scale)
  canvas.height = Math.round(canvas.clientHeight * scale)
  void drawFilmstrip(file, canvas, filmstripWork.signal)
}

function seek(seconds: number) {
  const element = video.value
  if (!element) return
  element.currentTime = seconds
  currentTime.value = seconds
}

function followPlayback() {
  const element = video.value
  if (!element || element.paused) return
  currentTime.value = element.currentTime
  if (element.currentTime >= range.value.end) {
    element.pause()
    seek(range.value.start)
    return
  }
  frameRequest = requestAnimationFrame(followPlayback)
}

function togglePlay() {
  const element = video.value
  if (!element) return
  if (!element.paused) {
    element.pause()
    return
  }
  const { start, end } = range.value
  if (element.currentTime < start || element.currentTime >= end - 0.05) {
    seek(start)
  }
  void element.play().catch(() => {
    playing.value = false
  })
}

function onPlay() {
  playing.value = true
  cancelAnimationFrame(frameRequest)
  frameRequest = requestAnimationFrame(followPlayback)
}

function onPause() {
  playing.value = false
  cancelAnimationFrame(frameRequest)
}

function onStartInput(event: Event) {
  pausePreview()
  range.value = moveClipStart(
    range.value,
    Number((event.target as HTMLInputElement).value),
  )
  seek(range.value.start)
}

function onEndInput(event: Event) {
  pausePreview()
  range.value = moveClipEnd(
    range.value,
    Number((event.target as HTMLInputElement).value),
    duration.value,
  )
  seek(range.value.end)
}

function onTimelinePointer(event: PointerEvent) {
  if (!ready.value || saving.value) return
  const box = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
  pausePreview()
  seek(ratio * duration.value)
}

function close() {
  settled = true
  emit("cancel")
}

function cancel() {
  if (saving.value) {
    // Stops the cut and keeps the dialog open to choose again.
    stopTrim()
    return
  }
  close()
}

// Escape closes a native dialog before Vue hears about it.
function onClose() {
  if (!settled && props.file) emit("cancel")
}

async function confirm() {
  const file = props.file
  if (!file || saving.value) return
  pausePreview()
  error.value = ""

  if (previewFailed.value || isWholeVideo(range.value, duration.value)) {
    settled = true
    emit("done", file)
    return
  }

  stopTrim()
  trimWork = new AbortController()
  progress.value = 0
  try {
    const clip = await trimVideoFile(file, range.value, {
      signal: trimWork.signal,
      onProgress: (value) => {
        progress.value = value
      },
    })
    if (clip) {
      settled = true
      emit("done", clip)
    }
  } catch (cause) {
    error.value = getUserFacingError(cause, "gameBuilderView.trimError")
  } finally {
    progress.value = null
  }
}
</script>

<template>
  <dialog
    ref="dialog"
    :aria-labelledby="titleId"
    :aria-describedby="hintId"
    class="m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-2xl overflow-auto rounded-2xl border border-warm-border bg-card p-4 text-foreground backdrop:bg-foreground/65 sm:p-5"
    @cancel.prevent="cancel"
    @close="onClose"
  >
    <h2 :id="titleId" class="text-xl font-extrabold">
      {{ t("gameBuilderView.trimTitle") }}
    </h2>
    <p :id="hintId" class="field-hint mt-1">
      {{
        previewFailed
          ? t("gameBuilderView.trimNoPreview", { limit: limitMb })
          : t("gameBuilderView.trimHint")
      }}
    </p>

    <div
      v-show="!previewFailed"
      class="relative mt-3 overflow-hidden rounded-xl bg-foreground"
    >
      <video
        v-if="sourceUrl"
        ref="video"
        :src="sourceUrl"
        playsinline
        preload="auto"
        class="block h-[min(38dvh,20rem)] w-full object-contain"
        @loadedmetadata="onLoadedMetadata"
        @error="previewFailed = true"
        @play="onPlay"
        @pause="onPause"
      />
      <button
        type="button"
        class="absolute bottom-3 left-3 inline-flex min-h-11 items-center gap-2 rounded-xl bg-white/90 px-3 text-sm font-bold text-foreground hover:bg-white focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
        :disabled="!ready || saving"
        @click="togglePlay"
      >
        <Pause v-if="playing" class="size-4" aria-hidden="true" />
        <Play v-else class="size-4" aria-hidden="true" />
        {{
          playing
            ? t("gameBuilderView.trimPause")
            : t("gameBuilderView.trimPlay")
        }}
      </button>
    </div>

    <template v-if="!previewFailed">
      <div
        class="trim-timeline relative mt-4 h-14 rounded-lg bg-foreground"
        :style="timelineStyle"
        @pointerdown.self="onTimelinePointer"
      >
        <canvas
          ref="strip"
          class="pointer-events-none absolute inset-0 size-full rounded-lg"
          aria-hidden="true"
        />
        <div
          class="trim-shade trim-shade-before pointer-events-none"
          aria-hidden="true"
        />
        <div
          class="trim-shade trim-shade-after pointer-events-none"
          aria-hidden="true"
        />
        <div class="trim-window pointer-events-none" aria-hidden="true" />
        <div
          v-if="ready"
          class="trim-playhead pointer-events-none"
          aria-hidden="true"
        />
        <input
          type="range"
          class="trim-handle"
          min="0"
          :max="duration"
          step="0.1"
          :value="range.start"
          :disabled="!ready || saving"
          :aria-label="t('gameBuilderView.trimStart')"
          :aria-valuetext="formatClipTime(range.start)"
          @input="onStartInput"
        />
        <input
          type="range"
          class="trim-handle"
          min="0"
          :max="duration"
          step="0.1"
          :value="range.end"
          :disabled="!ready || saving"
          :aria-label="t('gameBuilderView.trimEnd')"
          :aria-valuetext="formatClipTime(range.end)"
          @input="onEndInput"
        />
      </div>

      <div
        class="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm"
      >
        <p class="font-bold tabular-nums">
          {{ formatClipTime(range.start) }} – {{ formatClipTime(range.end) }}
          <span class="font-normal text-muted-foreground">
            · {{ formatClipTime(range.end - range.start) }}
          </span>
        </p>
        <p
          class="tabular-nums"
          :class="
            tooLarge ? 'font-bold text-destructive' : 'text-muted-foreground'
          "
        >
          {{
            t("gameBuilderView.trimSize", {
              size: Math.max(1, Math.round(estimatedBytes / 1024 / 1024)),
              limit: limitMb,
            })
          }}
        </p>
      </div>
      <p v-if="tooLarge && ready" class="notice notice-error mt-2" role="alert">
        {{ t("gameBuilderView.trimTooLarge") }}
      </p>
    </template>

    <div v-if="saving" class="mt-4" role="status">
      <p class="text-sm font-bold">
        {{
          t("gameBuilderView.trimWorking", {
            percent: Math.round((progress ?? 0) * 100),
          })
        }}
      </p>
      <div class="mt-2 h-2 overflow-hidden rounded-full bg-muted">
        <div
          class="h-full rounded-full bg-primary transition-[width] duration-200"
          :style="{ width: `${Math.round((progress ?? 0) * 100)}%` }"
        />
      </div>
    </div>

    <p v-if="error" class="notice notice-error mt-3" role="alert">
      {{ error }}
    </p>

    <div
      class="sticky -bottom-4 -mx-4 -mb-4 mt-4 flex flex-wrap justify-end gap-2 border-t border-warm-border bg-card px-4 py-3 sm:-bottom-5 sm:-mx-5 sm:-mb-5 sm:px-5"
    >
      <Button variant="ghost" @click="cancel">
        {{ saving ? t("gameBuilderView.trimStop") : t("common.cancel") }}
      </Button>
      <Button
        :loading="saving"
        :disabled="(!ready && !previewFailed) || (tooLarge && !previewFailed)"
        @click="confirm"
      >
        {{
          previewFailed
            ? t("gameBuilderView.trimUseWhole")
            : t("gameBuilderView.trimConfirm")
        }}
      </Button>
    </div>
  </dialog>
</template>

<style scoped>
/* Handles are native range thumbs, so the window and shades use the same
   centre the browser gives a thumb: half a handle in from each end. */
.trim-timeline {
  --handle: 1rem;
  --span: calc(100% - var(--handle));
}

.trim-shade {
  position: absolute;
  inset-block: 0;
  background: rgb(0 0 0 / 0.6);
}

.trim-shade-before {
  left: 0;
  width: calc(var(--handle) / 2 + var(--span) * var(--clip-start));
  border-radius: 0.5rem 0 0 0.5rem;
}

.trim-shade-after {
  right: 0;
  width: calc(var(--handle) / 2 + var(--span) * (1 - var(--clip-end)));
  border-radius: 0 0.5rem 0.5rem 0;
}

.trim-window {
  position: absolute;
  inset-block: 0;
  left: calc(var(--handle) / 2 + var(--span) * var(--clip-start));
  right: calc(var(--handle) / 2 + var(--span) * (1 - var(--clip-end)));
  border-block: 4px solid var(--color-primary);
}

.trim-playhead {
  position: absolute;
  inset-block: -4px;
  left: calc(var(--handle) / 2 + var(--span) * var(--clip-now) - 1px);
  width: 2px;
  background: white;
  box-shadow: 0 0 0 1px rgb(0 0 0 / 0.4);
}

.trim-handle {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  appearance: none;
  background: transparent;
  pointer-events: none;
}

.trim-handle:focus-visible {
  outline: none;
}

.trim-handle::-webkit-slider-runnable-track {
  height: 100%;
  background: transparent;
}

.trim-handle::-webkit-slider-thumb {
  appearance: none;
  width: var(--handle);
  height: 3.5rem;
  border-radius: 0.4rem;
  background: var(--color-primary);
  box-shadow: inset 0 0 0 2px rgb(255 255 255 / 0.85);
  cursor: ew-resize;
  pointer-events: auto;
}

.trim-handle::-moz-range-track {
  height: 100%;
  background: transparent;
}

.trim-handle::-moz-range-thumb {
  width: var(--handle);
  height: 3.5rem;
  border: 0;
  border-radius: 0.4rem;
  background: var(--color-primary);
  box-shadow: inset 0 0 0 2px rgb(255 255 255 / 0.85);
  cursor: ew-resize;
  pointer-events: auto;
}

.trim-handle:focus-visible::-webkit-slider-thumb {
  outline: 3px solid var(--color-ring);
  outline-offset: 2px;
}

.trim-handle:focus-visible::-moz-range-thumb {
  outline: 3px solid var(--color-ring);
  outline-offset: 2px;
}

.trim-handle:disabled::-webkit-slider-thumb {
  cursor: default;
  opacity: 0.6;
}
</style>
