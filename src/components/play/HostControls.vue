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
  <!-- One dark bar at the bottom of the TV, always in the same place. -->
  <aside
    class="fixed inset-x-0 bottom-0 z-40 bg-foreground px-4 py-3 text-[#f5ece3] md:px-8"
    :aria-label="t('hostControls.kicker')"
  >
    <div class="flex flex-wrap items-center gap-3 md:gap-5">
      <slot name="leading" />
      <div
        v-if="timerEndIso && !isQuestionActive"
        class="min-w-48 flex-1 [&_.progress-track]:bg-white/20 [&_p]:text-[#f5ece3]"
      >
        <SessionTimer
          :start-iso="timerStartIso"
          :end-iso="timerEndIso"
          :is-paused="isPaused"
          size="sm"
        />
      </div>
      <span v-else class="flex-1 text-lg font-bold">
        {{ isPaused ? t("playView.pausedBanner") : t("hostControls.body") }}
      </span>

      <template v-if="!isQuestionActive && canPause">
        <Button
          v-if="isPaused"
          :disabled="isResuming"
          class="!border-[#a8968a] !bg-transparent !text-[#f5ece3] hover:!bg-white/10"
          variant="secondary"
          @click="emit('resume')"
        >
          <Play class="size-5" aria-hidden="true" />
          {{
            isResuming ? t("hostControls.starting") : t("hostControls.resume")
          }}
        </Button>
        <Button
          v-else
          :disabled="isPausing"
          variant="secondary"
          class="!border-[#a8968a] !bg-transparent !text-[#f5ece3] hover:!bg-white/10"
          @click="emit('pause')"
        >
          <Pause class="size-5" aria-hidden="true" />
          {{ isPausing ? t("hostControls.pausing") : t("hostControls.pause") }}
        </Button>
      </template>

      <Button
        :loading="isAdvancing"
        size="lg"
        class="!bg-[#e8885c] !text-foreground hover:!bg-[#f19a70]"
        @click="emit('advance')"
      >
        {{ isAdvancing ? t("hostControls.moving") : advanceLabel }}
        <ArrowRight class="size-5" aria-hidden="true" />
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
