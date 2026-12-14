<script setup lang="ts">
import { computed, ref, watch } from "vue"
import { ArrowRight, QrCode } from "lucide-vue-next"
import { useI18n } from "vue-i18n"
import { useRouter } from "vue-router"

import PageShell from "@/components/layout/PageShell.vue"
import StepProgress from "@/components/ui/StepProgress.vue"
import Button from "@/components/ui/Button.vue"
import { gameService, isInvalidInviteError } from "@/services/gameService"

const router = useRouter()
const roomCode = ref("")
const isOpeningRoom = ref(false)
const error = ref<string | null>(null)
const { t } = useI18n()

const normalizedRoomCode = computed(() =>
  roomCode.value.replace(/[^a-z0-9]/gi, "").toUpperCase(),
)

// Show the code the way the TV shows it: two groups of four.
watch(roomCode, (value) => {
  error.value = null
  const compact = value
    .replace(/[^a-z0-9]/gi, "")
    .toUpperCase()
    .slice(0, 16)
  const formatted =
    compact.length > 4 && compact.length <= 8
      ? `${compact.slice(0, 4)} ${compact.slice(4)}`
      : compact
  if (formatted !== value) roomCode.value = formatted
})

async function openRoom() {
  if (!normalizedRoomCode.value) return

  isOpeningRoom.value = true
  error.value = null

  try {
    await gameService.getInviteSessionSummary(normalizedRoomCode.value)
    await router.push(`/join/${normalizedRoomCode.value}`)
  } catch (openRoomError) {
    error.value = isInvalidInviteError(openRoomError)
      ? t("joinLandingView.invalidCode", { code: roomCode.value })
      : t("joinView.openRoomError")
  } finally {
    isOpeningRoom.value = false
  }
}
</script>

<template>
  <PageShell>
    <div class="mx-auto max-w-[30rem]">
      <StepProgress :current="1" :total="2" />
      <h1 class="app-title mt-3 font-extrabold text-foreground">
        {{ t("joinLandingView.title") }}
      </h1>
      <p class="mt-3 text-[1.15rem]">{{ t("joinLandingView.body") }}</p>

      <form class="mt-6 grid gap-4" @submit.prevent="openRoom">
        <label for="room-code" class="field-label">
          {{ t("joinLandingView.codeLabel") }}
        </label>
        <input
          id="room-code"
          v-model="roomCode"
          type="text"
          inputmode="text"
          autocapitalize="characters"
          autocomplete="off"
          autocorrect="off"
          spellcheck="false"
          maxlength="17"
          :aria-invalid="error ? 'true' : undefined"
          aria-describedby="room-code-error"
          class="min-h-16 w-full rounded-[0.65rem] border-2 border-field bg-white px-4 text-center text-[1.8rem] font-extrabold uppercase tracking-[0.18em] text-foreground outline-none focus:outline-3 focus:outline-offset-2 focus:outline-ring aria-[invalid=true]:border-destructive"
        />

        <p
          v-if="error"
          id="room-code-error"
          role="alert"
          class="notice notice-error"
        >
          {{ error }}
        </p>

        <Button
          type="submit"
          size="lg"
          block
          :loading="isOpeningRoom"
          :disabled="!normalizedRoomCode"
        >
          {{
            isOpeningRoom
              ? t("joinLandingView.openingRoom")
              : t("joinLandingView.continueToRoom")
          }}
          <ArrowRight v-if="!isOpeningRoom" class="size-5" aria-hidden="true" />
        </Button>
      </form>

      <p
        class="mt-5 flex items-center justify-center gap-2 font-bold text-[color:var(--text-muted)]"
      >
        <QrCode class="size-5 shrink-0" aria-hidden="true" />
        {{ t("joinLandingView.qrHint") }}
      </p>
    </div>
  </PageShell>
</template>
