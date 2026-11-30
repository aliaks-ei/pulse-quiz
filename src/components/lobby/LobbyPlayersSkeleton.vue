<script setup lang="ts">
import { useI18n } from "vue-i18n"

import Skeleton from "@/components/ui/Skeleton.vue"

const { t } = useI18n()
const TILES = 4
</script>

<template>
  <div
    role="status"
    :aria-label="t('common.loading')"
    class="mt-4 flex flex-wrap gap-3"
  >
    <div
      v-for="(_, index) in TILES"
      :key="index"
      class="flex w-44 items-center gap-3 rounded-full border-2 border-warm-border bg-white p-1.5 pr-4"
    >
      <Skeleton rounded="full" width="2.75rem" height="2.75rem" />
      <Skeleton width="60%" height="1rem" />
    </div>
  </div>
</template>
