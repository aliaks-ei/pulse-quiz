<script setup lang="ts">
import { useI18n } from "vue-i18n"

import Skeleton from "@/components/ui/Skeleton.vue"

const { t } = useI18n()
</script>

<template>
  <div
    role="status"
    :aria-label="t('common.loading')"
    class="grid gap-6 sm:gap-8"
  >
    <div class="panel grid gap-5">
      <Skeleton width="65%" height="2.5rem" />
      <Skeleton width="78%" height="1.1rem" />
      <div class="flex gap-3">
        <Skeleton width="9rem" height="3rem" />
        <Skeleton width="5rem" height="3rem" />
      </div>
    </div>

    <div class="grid gap-4">
      <Skeleton width="45%" height="2rem" />
      <div class="rounded-xl border-2 border-warm-border bg-white">
        <div
          v-for="index in 3"
          :key="index"
          class="flex items-center gap-4 px-4 py-5 sm:px-6"
          :class="index > 1 ? 'border-t border-warm-border' : ''"
        >
          <Skeleton width="1.25rem" height="1.25rem" />
          <Skeleton width="65%" height="1.25rem" />
        </div>
      </div>
    </div>
  </div>
</template>
