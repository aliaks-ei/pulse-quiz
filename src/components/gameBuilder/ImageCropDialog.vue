<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  ref,
  useId,
  useTemplateRef,
  watch,
} from "vue"
import { useElementSize } from "@vueuse/core"
import { ZoomIn, ZoomOut } from "lucide-vue-next"
import { useI18n } from "vue-i18n"

import Button from "@/components/ui/Button.vue"
import {
  CROP_PRESETS,
  MAX_CROP_ZOOM,
  clampZoom,
  coversWholeImage,
  cropImageFile,
  cropRect,
  rectCenter,
  type CropPresetId,
  type Point,
  type Size,
} from "@/lib/imageCrop"
import { LANDSCAPE_MIN_RATIO } from "@/lib/mediaDimensions"
import { getUserFacingError } from "@/lib/userFacingError"

const props = defineProps<{
  /** The picked picture; the dialog is open while it is set. */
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
const frame = useTemplateRef<HTMLDivElement>("frame")
const { width: frameWidth } = useElementSize(frame)

const sourceUrl = ref("")
const image = ref<Size | null>(null)
const presetId = ref<CropPresetId>("original")
const zoom = ref(1)
const center = ref<Point>({ x: 0, y: 0 })
const saving = ref(false)
const error = ref("")
let settled = false

const imageRatio = computed(() =>
  image.value ? image.value.width / image.value.height : 1,
)
const ratio = computed(
  () =>
    CROP_PRESETS.find(({ id }) => id === presetId.value)?.ratio ??
    imageRatio.value,
)
const rect = computed(() =>
  image.value
    ? cropRect(image.value, ratio.value, zoom.value, center.value)
    : null,
)
// Screen pixels per source pixel.
const scale = computed(() =>
  rect.value && frameWidth.value ? frameWidth.value / rect.value.width : 0,
)
const imageStyle = computed(() => {
  if (!image.value || !rect.value || !scale.value) return { opacity: 0 }
  const s = scale.value
  return {
    width: `${image.value.width * s}px`,
    height: `${image.value.height * s}px`,
    transform: `translate(${-rect.value.x * s}px, ${-rect.value.y * s}px)`,
  }
})
const placementHint = computed(() =>
  ratio.value >= LANDSCAPE_MIN_RATIO
    ? t("gameBuilderView.cropShowsAbove")
    : t("gameBuilderView.cropShowsBeside"),
)

function releaseSource() {
  if (sourceUrl.value) URL.revokeObjectURL(sourceUrl.value)
  sourceUrl.value = ""
}

watch(
  () => props.file,
  (file) => {
    releaseSource()
    image.value = null
    if (!file) {
      if (dialog.value?.open) dialog.value.close()
      return
    }
    settled = false
    presetId.value = "original"
    zoom.value = 1
    saving.value = false
    error.value = ""
    sourceUrl.value = URL.createObjectURL(file)
    dialog.value?.showModal()
  },
  { flush: "post" },
)

onBeforeUnmount(releaseSource)

function onImageLoad(event: Event) {
  const { naturalWidth: width, naturalHeight: height } =
    event.target as HTMLImageElement
  image.value = { width, height }
  center.value = { x: width / 2, y: height / 2 }
}

function onImageError() {
  error.value = t("gameBuilderView.cropError")
}

function choosePreset(id: CropPresetId) {
  presetId.value = id
  zoom.value = 1
}

function setZoom(next: number) {
  zoom.value = clampZoom(next)
}

/** Moves the crop by a distance in screen pixels. */
function panBy(dx: number, dy: number) {
  if (!image.value || !rect.value || !scale.value) return
  const current = rectCenter(rect.value)
  const moved = {
    x: current.x - dx / scale.value,
    y: current.y - dy / scale.value,
  }
  center.value = rectCenter(
    cropRect(image.value, ratio.value, zoom.value, moved),
  )
}

const pointers = new Map<number, Point>()

function pinchDistance() {
  const [a, b] = [...pointers.values()]
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
}

function onPointerDown(event: PointerEvent) {
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
}

function onPointerMove(event: PointerEvent) {
  const previous = pointers.get(event.pointerId)
  if (!previous) return

  if (pointers.size === 1) {
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    panBy(event.clientX - previous.x, event.clientY - previous.y)
    return
  }

  const before = pinchDistance()
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  const after = pinchDistance()
  if (before > 0 && after > 0) setZoom(zoom.value * (after / before))
}

function onPointerUp(event: PointerEvent) {
  pointers.delete(event.pointerId)
}

function onWheel(event: WheelEvent) {
  setZoom(zoom.value * Math.exp(-event.deltaY / 300))
}

function onKeydown(event: KeyboardEvent) {
  const step = frameWidth.value * 0.05
  const moves: Record<string, [number, number]> = {
    ArrowLeft: [-step, 0],
    ArrowRight: [step, 0],
    ArrowUp: [0, -step],
    ArrowDown: [0, step],
  }
  const move = moves[event.key]
  if (move) panBy(...move)
  else if (event.key === "+" || event.key === "=") setZoom(zoom.value * 1.1)
  else if (event.key === "-") setZoom(zoom.value / 1.1)
  else return
  event.preventDefault()
}

function cancel() {
  if (saving.value) return
  settled = true
  emit("cancel")
}

// Escape closes a native dialog before Vue hears about it.
function onClose() {
  if (!settled && props.file) emit("cancel")
}

async function confirm() {
  const file = props.file
  if (!file || !image.value || !rect.value || saving.value) return

  error.value = ""
  if (coversWholeImage(image.value, rect.value)) {
    settled = true
    emit("done", file)
    return
  }

  saving.value = true
  try {
    const cropped = await cropImageFile(file, rect.value)
    settled = true
    emit("done", cropped)
  } catch (cause) {
    error.value = getUserFacingError(cause, "gameBuilderView.cropError")
  } finally {
    saving.value = false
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
      {{ t("gameBuilderView.cropTitle") }}
    </h2>
    <p :id="hintId" class="field-hint mt-1">
      {{ t("gameBuilderView.cropHint") }}
    </p>

    <div
      class="relative mt-3 h-[min(42dvh,24rem)] touch-none overflow-hidden rounded-xl bg-foreground select-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring"
      :class="saving ? 'cursor-wait' : 'cursor-grab active:cursor-grabbing'"
      role="group"
      tabindex="0"
      :aria-label="t('gameBuilderView.cropArea')"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @wheel.prevent="onWheel"
      @keydown="onKeydown"
    >
      <div class="size-container absolute inset-4">
        <div
          ref="frame"
          class="media-fit-box absolute inset-0 m-auto"
          :style="{ '--media-ratio': String(ratio) }"
        >
          <img
            v-if="sourceUrl"
            :src="sourceUrl"
            alt=""
            draggable="false"
            class="absolute top-0 left-0 max-w-none origin-top-left"
            :style="imageStyle"
            @load="onImageLoad"
            @error="onImageError"
          />
          <div
            class="crop-frame pointer-events-none absolute inset-0 border-2 border-white"
            aria-hidden="true"
          >
            <span class="absolute inset-y-0 left-1/3 w-px bg-white/45" />
            <span class="absolute inset-y-0 left-2/3 w-px bg-white/45" />
            <span class="absolute inset-x-0 top-1/3 h-px bg-white/45" />
            <span class="absolute inset-x-0 top-2/3 h-px bg-white/45" />
          </div>
        </div>
      </div>
    </div>

    <div class="mt-3 flex items-center gap-3">
      <button
        type="button"
        class="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-secondary disabled:opacity-50"
        :aria-label="t('gameBuilderView.cropZoomOut')"
        :disabled="zoom <= 1 || saving"
        @click="setZoom(zoom / 1.25)"
      >
        <ZoomOut class="size-5" aria-hidden="true" />
      </button>
      <input
        type="range"
        class="min-w-0 flex-1 accent-primary"
        min="1"
        :max="MAX_CROP_ZOOM"
        step="0.01"
        :aria-label="t('gameBuilderView.cropZoom')"
        :value="zoom"
        :disabled="saving"
        @input="setZoom(Number(($event.target as HTMLInputElement).value))"
      />
      <button
        type="button"
        class="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-secondary disabled:opacity-50"
        :aria-label="t('gameBuilderView.cropZoomIn')"
        :disabled="zoom >= MAX_CROP_ZOOM || saving"
        @click="setZoom(zoom * 1.25)"
      >
        <ZoomIn class="size-5" aria-hidden="true" />
      </button>
    </div>

    <fieldset class="mt-3">
      <legend class="field-label">{{ t("gameBuilderView.cropShape") }}</legend>
      <div class="mt-2 flex flex-wrap gap-2">
        <button
          v-for="preset in CROP_PRESETS"
          :key="preset.id"
          type="button"
          class="inline-flex min-h-11 items-center gap-2 rounded-xl border-2 border-field bg-white px-3 text-sm font-bold hover:bg-secondary disabled:opacity-60 aria-pressed:border-primary aria-pressed:bg-primary-8 aria-pressed:text-primary"
          :aria-pressed="presetId === preset.id"
          :disabled="saving"
          @click="choosePreset(preset.id)"
        >
          <span
            class="inline-block h-4 rounded-[3px] border-2 border-current"
            :style="{ aspectRatio: String(preset.ratio ?? imageRatio) }"
            aria-hidden="true"
          />
          {{ preset.ratio ? preset.id : t("gameBuilderView.cropOriginal") }}
        </button>
      </div>
      <p class="field-hint mt-2">{{ placementHint }}</p>
    </fieldset>

    <p v-if="error" class="notice notice-error mt-3" role="alert">
      {{ error }}
    </p>

    <div
      class="sticky -bottom-4 -mx-4 -mb-4 mt-4 flex flex-wrap justify-end gap-2 border-t border-warm-border bg-card px-4 py-3 sm:-bottom-5 sm:-mx-5 sm:-mb-5 sm:px-5"
    >
      <Button variant="ghost" :disabled="saving" @click="cancel">
        {{ t("common.cancel") }}
      </Button>
      <Button :loading="saving" :disabled="!image" @click="confirm">
        {{ t("gameBuilderView.cropConfirm") }}
      </Button>
    </div>
  </dialog>
</template>

<style scoped>
/* Dims the part of the picture that the crop cuts away. */
.crop-frame {
  box-shadow: 0 0 0 100vmax rgb(0 0 0 / 0.55);
}
</style>
