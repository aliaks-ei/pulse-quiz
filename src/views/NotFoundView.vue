<script setup lang="ts">
import { useI18n } from "vue-i18n"

import PageShell from "@/components/layout/PageShell.vue"
import PageHeader from "@/components/layout/PageHeader.vue"
import Button from "@/components/ui/Button.vue"

const { t } = useI18n()
</script>

<template>
  <PageShell>
    <div class="mx-auto grid max-w-[40rem] gap-8">
      <PageHeader
        :title="t('notFoundView.title')"
        :subtitle="t('notFoundView.body')"
      />
      <div class="flex flex-col gap-3 sm:flex-row">
        <Button to="/" size="lg">{{ t("common.home") }}</Button>
        <Button to="/join" size="lg" variant="secondary">
          {{ t("notFoundView.joinAction") }}
        </Button>
      </div>
      <dl class="grid gap-4">
        <div class="panel">
          <dt class="text-[1.2rem] font-extrabold text-foreground">
            {{ t("notFoundView.libraryTitle") }}
          </dt>
          <dd class="mt-1">{{ t("notFoundView.libraryBody") }}</dd>
        </div>
        <div class="panel">
          <dt class="text-[1.2rem] font-extrabold text-foreground">
            {{ t("notFoundView.roomTitle") }}
          </dt>
          <dd class="mt-1">{{ t("notFoundView.roomBody") }}</dd>
        </div>
      </dl>
    </div>
  </PageShell>
</template>
