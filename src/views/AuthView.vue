<script setup lang="ts">
import { computed, nextTick, ref } from "vue"
import { ArrowLeft, Clock, Mail } from "lucide-vue-next"
import { useI18n } from "vue-i18n"
import { useRoute, useRouter } from "vue-router"

import GoogleSignInButton from "@/components/auth/GoogleSignInButton.vue"
import PageShell from "@/components/layout/PageShell.vue"
import Button from "@/components/ui/Button.vue"
import Input from "@/components/ui/Input.vue"
import { normalizeNextPath } from "@/lib/utils"
import { useAuthStore } from "@/stores/auth"

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const email = ref("")
const code = ref("")
const codeInput = ref<HTMLInputElement | null>(null)
const isSendingCode = ref(false)
const isVerifying = ref(false)
const isStartingGoogle = ref(false)
const pendingEmail = ref<string | null>(null)
const error = ref<string | null>(
  (route.query.error as string | undefined) ?? null,
)
const { t } = useI18n()

const nextPath = computed(() =>
  normalizeNextPath(
    route.query.next as string | string[] | undefined,
    "/library",
  ),
)
const codeDigits = computed(() => code.value.replace(/\D/g, ""))

async function sendCode() {
  if (!email.value.trim()) return

  isSendingCode.value = true
  error.value = null

  try {
    await authStore.signInWithMagicLink(email.value, nextPath.value)
    pendingEmail.value = email.value.trim().toLowerCase()
    code.value = ""
    await nextTick()
    codeInput.value?.focus()
  } catch {
    error.value = t("authView.sendLinkError")
  } finally {
    isSendingCode.value = false
  }
}

async function verifyCode() {
  if (!pendingEmail.value || codeDigits.value.length < 6) return

  isVerifying.value = true
  error.value = null

  try {
    await authStore.verifyEmailCode(pendingEmail.value, codeDigits.value)
    await router.replace(nextPath.value)
  } catch {
    error.value = t("authView.codeError")
  } finally {
    isVerifying.value = false
  }
}

function useDifferentEmail() {
  pendingEmail.value = null
  code.value = ""
  error.value = null
}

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
      <template v-if="!pendingEmail">
        <h1 class="app-title font-extrabold text-foreground">
          {{ t("authView.title") }}
        </h1>
        <p class="mt-3 text-[1.15rem]">{{ t("authView.body") }}</p>

        <form class="mt-6 grid gap-4" @submit.prevent="sendCode">
          <div class="grid gap-1.5">
            <label for="host-email" class="field-label">
              {{ t("authView.emailLabel") }}
            </label>
            <p id="host-email-hint" class="field-hint">
              {{ t("authView.emailHint") }}
            </p>
            <Input
              id="host-email"
              v-model="email"
              type="email"
              autocomplete="email"
              aria-describedby="host-email-hint"
            />
          </div>

          <p v-if="error" role="alert" class="notice notice-error">
            {{ error }}
          </p>

          <Button
            type="submit"
            size="lg"
            block
            :loading="isSendingCode"
            :disabled="!email.trim()"
          >
            <Mail v-if="!isSendingCode" class="size-5" aria-hidden="true" />
            {{
              isSendingCode
                ? t("authView.sendingLink")
                : t("authView.sendEmailLink")
            }}
          </Button>
          <p class="text-[color:var(--text-muted)]">
            {{ t("authView.noPassword") }}
          </p>
        </form>

        <div
          class="my-5 flex items-center gap-3 font-bold text-[color:var(--text-muted)] before:h-0.5 before:flex-1 before:bg-warm-border after:h-0.5 after:flex-1 after:bg-warm-border"
        >
          {{ t("authView.or") }}
        </div>

        <GoogleSignInButton
          :loading="isStartingGoogle"
          @click="continueWithGoogle"
        >
          {{
            isStartingGoogle
              ? t("authView.openingGoogle")
              : t("authView.continueWithGoogle")
          }}
        </GoogleSignInButton>
      </template>

      <template v-else>
        <button type="button" class="link-button" @click="useDifferentEmail">
          <ArrowLeft class="size-5" aria-hidden="true" />
          {{ t("authView.useDifferentEmail") }}
        </button>
        <h1 class="app-title mt-4 font-extrabold text-foreground">
          {{ t("authView.checkTitle") }}
        </h1>
        <i18n-t
          keypath="authView.checkBody"
          tag="p"
          class="mt-3 text-[1.15rem]"
          scope="global"
        >
          <template #email>
            <b class="break-all text-foreground">{{ pendingEmail }}</b>
          </template>
        </i18n-t>

        <form class="mt-6 grid gap-4" @submit.prevent="verifyCode">
          <div class="grid gap-1.5">
            <label for="host-code" class="field-label">
              {{ t("authView.codeLabel") }}
            </label>
            <input
              id="host-code"
              ref="codeInput"
              v-model="code"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="12"
              class="min-h-16 w-full rounded-[0.65rem] border-2 border-field bg-white px-4 text-center text-[1.8rem] font-extrabold tracking-[0.3em] text-foreground outline-none focus:outline-3 focus:outline-offset-2 focus:outline-ring"
            />
          </div>

          <p v-if="error" role="alert" class="notice notice-error">
            {{ error }}
          </p>

          <Button
            type="submit"
            size="lg"
            block
            :loading="isVerifying"
            :disabled="codeDigits.length < 6"
          >
            {{ isVerifying ? t("authView.signingIn") : t("authView.signIn") }}
          </Button>
        </form>

        <div class="notice notice-warn mt-5">
          <Clock class="mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <p>{{ t("authView.spamHint") }}</p>
        </div>
        <p class="mt-4 text-[color:var(--text-muted)]">
          {{ t("authView.linkAlternative") }}
        </p>
        <button
          type="button"
          class="link-button mt-2"
          :disabled="isSendingCode"
          @click="sendCode"
        >
          {{
            isSendingCode ? t("authView.sendingLink") : t("authView.sendAgain")
          }}
        </button>
      </template>
    </div>
  </PageShell>
</template>
