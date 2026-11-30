<script setup lang="ts">
import { computed, onMounted, ref } from "vue"
import { useI18n } from "vue-i18n"
import { useRoute, useRouter } from "vue-router"

import PageShell from "@/components/layout/PageShell.vue"
import PageHeader from "@/components/layout/PageHeader.vue"
import Spinner from "@/components/ui/Spinner.vue"
import Button from "@/components/ui/Button.vue"
import { setAppLocale } from "@/i18n"
import { getUserFacingError } from "@/lib/userFacingError"
import { normalizeNextPath } from "@/lib/utils"
import { useAuthStore } from "@/stores/auth"

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const error = ref<string | null>(null)
const { t } = useI18n()

const nextPath = computed(() =>
  normalizeNextPath(
    route.query.next as string | string[] | undefined,
    "/library",
  ),
)

if (route.query.locale === "ru") setAppLocale("ru")

onMounted(() => {
  void finishSignIn()
})

async function finishSignIn() {
  error.value = null

  try {
    await authStore.restoreSession()
    await authStore.waitForHostSession(8000)
    await router.replace(nextPath.value)
  } catch (authError) {
    error.value = getUserFacingError(
      authError,
      "authCallbackView.fallbackError",
    )
  }
}
</script>

<template>
  <PageShell>
    <div class="mx-auto grid max-w-[36rem] gap-6">
      <div v-if="!error" class="text-primary">
        <Spinner size="lg" />
      </div>
      <PageHeader
        :title="
          error
            ? t('authCallbackView.errorTitle')
            : t('authCallbackView.pendingTitle')
        "
        :subtitle="error ? error : t('authCallbackView.pendingBody')"
      />
      <div v-if="error" class="flex flex-wrap gap-3">
        <Button size="lg" :to="{ path: '/auth', query: { next: nextPath } }">
          {{ t("common.backToSignIn") }}
        </Button>
        <Button size="lg" variant="secondary" @click="finishSignIn">
          {{ t("common.tryAgain") }}
        </Button>
      </div>
    </div>
  </PageShell>
</template>
