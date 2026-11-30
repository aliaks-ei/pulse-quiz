<script setup lang="ts">
import { computed } from "vue"
import { useI18n } from "vue-i18n"
import { useRoute } from "vue-router"

import PageShell from "@/components/layout/PageShell.vue"
import PageHeader from "@/components/layout/PageHeader.vue"
import Button from "@/components/ui/Button.vue"

const route = useRoute()
const { t } = useI18n()

const reason = computed(() => {
  const rawReason = route.query.reason

  if (typeof rawReason !== "string" || !rawReason.trim()) {
    return t("sessionUnavailableView.fallbackReason")
  }

  return rawReason
})
</script>

<template>
  <PageShell>
    <div class="mx-auto grid max-w-[40rem] gap-6">
      <PageHeader
        :title="t('sessionUnavailableView.title')"
        :subtitle="t('sessionUnavailableView.body')"
      />
      <p class="notice notice-warn">{{ reason }}</p>
      <div class="flex flex-wrap gap-3">
        <Button to="/" size="lg">{{ t("common.home") }}</Button>
        <Button to="/join" size="lg" variant="secondary">
          {{ t("notFoundView.joinAction") }}
        </Button>
      </div>
    </div>
  </PageShell>
</template>
