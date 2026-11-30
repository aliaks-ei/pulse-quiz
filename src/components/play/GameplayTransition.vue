<script setup lang="ts">
import SessionTimer from "@/components/play/SessionTimer.vue"
import Spinner from "@/components/ui/Spinner.vue"

defineProps<{
  kicker?: string
  title: string
  body: string
  timerStartIso?: string | null
  timerEndIso?: string | null
  showTimer?: boolean
  serverSyncedTimer?: boolean
}>()
</script>

<template>
  <section
    class="flex h-full max-h-full w-full items-center justify-center px-6 text-center"
    role="status"
    aria-live="polite"
  >
    <div class="flex max-w-xl flex-col items-center">
      <Spinner v-if="!showTimer" size="lg" class="mb-5 text-primary" />
      <h1 class="gameplay-title font-extrabold text-foreground">
        {{ title }}
      </h1>
      <p class="mt-3 max-w-md text-[1.15rem]">
        {{ body }}
      </p>
      <SessionTimer
        v-if="showTimer && timerEndIso"
        class="mt-6"
        :start-iso="timerStartIso ?? null"
        :end-iso="timerEndIso"
        :is-paused="false"
        :server-synced="serverSyncedTimer !== false"
        hide-when-done
      />
    </div>
  </section>
</template>
