<script setup lang="ts">
import { computed, ref } from "vue"
import { useI18n } from "vue-i18n"
import { useRoute } from "vue-router"

import GoogleSignInButton from "@/components/auth/GoogleSignInButton.vue"
import PageShell from "@/components/layout/PageShell.vue"
import { normalizeNextPath } from "@/lib/utils"
import { useAuthStore } from "@/stores/auth"

const route = useRoute()
const authStore = useAuthStore()
const isStartingGoogle = ref(false)
const { t } = useI18n()
// Better Auth comes back here with ?error= when Google sign-in fails.
const error = ref<string | null>(
  route.query.error ? t("authView.googleError") : null,
)

const nextPath = computed(() =>
  normalizeNextPath(
    route.query.next as string | string[] | undefined,
    "/library",
  ),
)

async function continueWithGoogle() {
  isStartingGoogle.value = true
  error.value = null

  try {
    await authStore.signInWithGoogle(nextPath.value)
  } catch {
    error.value = t("authView.googleError")
    isStartingGoogle.value = false
  }
}
</script>

<template>
  <PageShell>
    <div class="mx-auto max-w-[30rem]">
      <h1 class="app-title font-extrabold text-foreground">
        {{ t("authView.title") }}
      </h1>
      <p class="mt-3 text-[1.15rem]">{{ t("authView.body") }}</p>

      <p v-if="error" role="alert" class="notice notice-error mt-6">
        {{ error }}
      </p>

      <GoogleSignInButton
        class="mt-6"
        :loading="isStartingGoogle"
        @click="continueWithGoogle"
      >
        {{
          isStartingGoogle
            ? t("authView.openingGoogle")
            : t("authView.continueWithGoogle")
        }}
      </GoogleSignInButton>
    </div>
  </PageShell>
</template>
