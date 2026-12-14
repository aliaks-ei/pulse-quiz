<script setup lang="ts">
import { ArrowRight, Pause, Play } from "lucide-vue-next"
import { useI18n } from "vue-i18n"

import SessionTimer from "@/components/play/SessionTimer.vue"
import Button from "@/components/ui/Button.vue"

defineProps<{
  advanceLabel: string
  isQuestionActive: boolean
  canPause: boolean
  actionError: string | null
  isAdvancing: boolean
  isPausing: boolean
  isResuming: boolean
  timerStartIso: string | null
  timerEndIso: string | null
  isPaused: boolean
}>()

const emit = defineEmits<{
  advance: []
  pause: []
  resume: []
}>()

const { t } = useI18n()
</script>

<template>
  <!-- One dark bar at the bottom of the TV, always in the same place.
       Below `sm` the secondary buttons keep only their icons, so the bar
       stays one row and the main action gets the rest of the width. -->
  <aside
    class="host-bar fixed inset-x-0 bottom-0 z-40"
    :aria-label="t('hostControls.kicker')"
  >
    <div class="host-bar-row">
      <div
        v-if="timerEndIso && !isQuestionActive"
        class="host-bar-timer [&_.progress-track]:bg-white/20 [&_p]:text-[#f5ece3]"
      >
        <SessionTimer
          :start-iso="timerStartIso"
          :end-iso="timerEndIso"
          :is-paused="isPaused"
          size="sm"
        />
      </div>
      <span v-else-if="isPaused" class="host-bar-timer text-lg font-bold">
        {{ t("playView.pausedBanner") }}
      </span>

      <slot name="leading" />

      <template v-if="!isQuestionActive && canPause">
        <Button
          v-if="isPaused"
          :disabled="isResuming"
          class="host-bar-secondary"
          variant="secondary"
          @click="emit('resume')"
        >
          <Play class="size-5" aria-hidden="true" />
          <span class="host-bar-label">{{
            isResuming ? t("hostControls.starting") : t("hostControls.resume")
          }}</span>
        </Button>
        <Button
          v-else
          :disabled="isPausing"
          variant="secondary"
          class="host-bar-secondary"
          @click="emit('pause')"
        >
          <Pause class="size-5" aria-hidden="true" />
          <span class="host-bar-label">{{
            isPausing ? t("hostControls.pausing") : t("hostControls.pause")
          }}</span>
        </Button>
      </template>

      <Button
        :loading="isAdvancing"
        size="lg"
        class="host-bar-primary"
        @click="emit('advance')"
      >
        <span class="truncate">{{
          isAdvancing ? t("hostControls.moving") : advanceLabel
        }}</span>
        <ArrowRight class="size-5 shrink-0" aria-hidden="true" />
      </Button>
    </div>

    <p
      v-if="actionError"
      role="alert"
      class="mt-2 rounded-[0.5rem] bg-danger-surface px-3 py-2 text-[#7a1f1f]"
    >
      {{ actionError }}
    </p>
  </aside>
</template>
