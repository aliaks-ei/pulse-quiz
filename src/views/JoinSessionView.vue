<script setup lang="ts">
import { ArrowLeft, ArrowRight, Camera, ImagePlus, X } from "lucide-vue-next"
import { computed, onMounted, ref } from "vue"
import { useI18n } from "vue-i18n"
import { useRoute, useRouter } from "vue-router"

import AvatarPicker from "@/components/avatars/AvatarPicker.vue"
import AvatarPortrait from "@/components/avatars/AvatarPortrait.vue"
import PageShell from "@/components/layout/PageShell.vue"
import Button from "@/components/ui/Button.vue"
import Skeleton from "@/components/ui/Skeleton.vue"
import StepProgress from "@/components/ui/StepProgress.vue"
import { getCanonicalSessionRoute } from "@/lib/sessionHelpers"
import {
  gameService,
  isInvalidInviteError,
  type UploadedAvatarAsset,
} from "@/services/gameService"
import { useAuthStore } from "@/stores/auth"
import { usePlayerStore } from "@/stores/player"
import type { InviteSessionSummary } from "@/types/domain"

const route = useRoute()
const router = useRouter()
const authStore = useAuthStore()
const playerStore = usePlayerStore()
const isJoining = ref(false)
const isLoadingInvite = ref(true)
const error = ref<string | null>(null)
const isInviteUnavailable = ref(false)
const inviteSummary = ref<InviteSessionSummary | null>(null)
const avatarInput = ref<HTMLInputElement | null>(null)
const isUploadingAvatar = ref(false)
const avatarUploadError = ref<string | null>(null)
const uploadedAvatars = ref<UploadedAvatarAsset[]>([])
const showUpload = ref(false)
const { t } = useI18n()

const inviteCode = computed(() => route.params.inviteCode as string)
const canAttemptJoin = computed(() => {
  if (!playerStore.displayName.trim() || !inviteSummary.value) return false
  return inviteSummary.value.isJoinable || Boolean(playerStore.currentResume)
})
// Hide the resume hint once the user is joining: syncFromSnapshot populates
// currentResume before router.push completes, which would otherwise flash the
// "Previous connection found" pill on a brand-new join.
const showResumeHint = computed(
  () => Boolean(playerStore.currentResume) && !isJoining.value,
)

onMounted(async () => {
  await authStore.ensureIdentity()
  playerStore.hydrateForInvite(inviteCode.value)
  await loadPlayerAvatars()
  isLoadingInvite.value = true
  error.value = null
  isInviteUnavailable.value = false

  try {
    inviteSummary.value = await gameService.getInviteSessionSummary(
      inviteCode.value,
    )
  } catch (inviteError) {
    if (isInvalidInviteError(inviteError)) {
      inviteSummary.value = null
      isInviteUnavailable.value = true
      return
    }

    error.value =
      inviteError instanceof Error
        ? inviteError.message
        : t("joinView.openRoomError")
  } finally {
    isLoadingInvite.value = false
  }
})

async function joinSession() {
  if (!canAttemptJoin.value || isJoining.value || isLoadingInvite.value) return

  isJoining.value = true
  error.value = null

  try {
    const snapshot = await gameService.joinSession({
      inviteCode: inviteCode.value,
      displayName: playerStore.displayName || t("joinView.guestName"),
      avatarKey: playerStore.avatarKey,
      avatarAssetId: playerStore.avatarAssetId,
      resumePlayerId: playerStore.currentResume?.playerId,
    })

    playerStore.syncFromSnapshot(snapshot)

    await router.push(
      getCanonicalSessionRoute(snapshot.session.id, snapshot.session.phase),
    )
  } catch (joinError) {
    error.value =
      joinError instanceof Error
        ? joinError.message
        : t("joinView.joinRoomError")
  } finally {
    isJoining.value = false
  }
}

function openAvatarPicker() {
  avatarInput.value?.click()
}

function usePresetAvatar() {
  playerStore.clearAvatarUpload()
  avatarUploadError.value = null
}

async function loadPlayerAvatars() {
  try {
    uploadedAvatars.value = await gameService.listPlayerAvatars()
  } catch {
    // Avatar selection remains usable even when the optional library cannot load.
  }
}

function selectUploadedAvatar(asset: UploadedAvatarAsset) {
  playerStore.setAvatarUpload(asset, null)
  avatarUploadError.value = null
}

async function handleAvatarInput(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file || isUploadingAvatar.value) return

  isUploadingAvatar.value = true
  avatarUploadError.value = null
  const previewUrl = URL.createObjectURL(file)

  try {
    const asset = await gameService.uploadPlayerAvatar(file)
    playerStore.setAvatarUpload(asset, previewUrl)
    uploadedAvatars.value = [
      asset,
      ...uploadedAvatars.value.filter((existing) => existing.id !== asset.id),
    ].slice(0, 10)
  } catch (uploadError) {
    URL.revokeObjectURL(previewUrl)
    avatarUploadError.value =
      uploadError instanceof Error
        ? uploadError.message
        : t("avatars.uploadFailed")
  } finally {
    isUploadingAvatar.value = false
  }
}
</script>

<template>
  <PageShell>
    <div class="mx-auto max-w-[30rem]">
      <div v-if="isLoadingInvite" aria-busy="true" class="grid gap-4">
        <Skeleton width="10rem" height="1rem" />
        <Skeleton width="80%" height="2.5rem" />
        <Skeleton height="3.5rem" />
        <Skeleton height="8rem" rounded="lg" />
      </div>

      <section
        v-else-if="isInviteUnavailable"
        aria-labelledby="invite-unavailable-title"
      >
        <h1
          id="invite-unavailable-title"
          class="app-title font-extrabold text-foreground"
        >
          {{ t("joinView.unavailableTitle") }}
        </h1>
        <p class="mt-3 text-[1.15rem]">
          {{ t("joinView.unavailableBody", { code: inviteCode }) }}
        </p>
        <div class="mt-6 grid gap-3">
          <Button to="/join" size="lg" block>
            {{ t("joinView.tryAnotherCode") }}
          </Button>
          <Button to="/" size="lg" variant="secondary" block>
            {{ t("common.home") }}
          </Button>
        </div>
      </section>

      <form v-else class="grid gap-6" @submit.prevent="joinSession">
        <div>
          <RouterLink to="/join" class="link-button">
            <ArrowLeft class="size-5" aria-hidden="true" />
            {{ t("common.back") }}
          </RouterLink>
          <div class="mt-3">
            <StepProgress :current="2" :total="2" />
          </div>
          <h1 class="app-title mt-3 font-extrabold text-foreground">
            {{ t("joinView.title") }}
          </h1>
          <p v-if="inviteSummary" class="mt-2 text-[color:var(--text-muted)]">
            {{ t("joinView.joiningQuiz", { title: inviteSummary.title }) }}
          </p>
        </div>

        <p
          v-if="
            inviteSummary &&
            !inviteSummary.isJoinable &&
            !playerStore.currentResume
          "
          class="notice notice-warn"
        >
          {{ t("joinView.newPlayersLocked") }}
        </p>

        <p
          v-if="showResumeHint && playerStore.currentResume"
          class="notice notice-ok"
        >
          {{
            t("joinView.welcomeBackName", {
              name: playerStore.currentResume.displayName,
            })
          }}
        </p>

        <div class="grid gap-1.5">
          <label for="display-name" class="field-label">
            {{ t("joinView.nameLabel") }}
          </label>
          <p id="display-name-hint" class="field-hint">
            {{ t("joinView.nameHint") }}
          </p>
          <input
            id="display-name"
            v-model="playerStore.displayName"
            type="text"
            autocomplete="given-name"
            maxlength="40"
            aria-describedby="display-name-hint"
            class="min-h-14 w-full rounded-[0.65rem] border-2 border-field bg-white px-4 text-[1.2rem] text-foreground outline-none focus:outline-3 focus:outline-offset-2 focus:outline-ring"
          />
        </div>

        <fieldset class="grid gap-3">
          <legend class="field-label mb-3">
            {{ t("joinView.avatarTitle") }}
          </legend>
          <AvatarPicker
            v-model="playerStore.avatarKey"
            @update:model-value="usePresetAvatar"
          />

          <div
            v-if="playerStore.avatarAssetId"
            class="flex items-center gap-3 rounded-[0.85rem] border-2 border-warm-border bg-white p-3"
          >
            <img
              v-if="playerStore.avatarPreviewUrl"
              :src="playerStore.avatarPreviewUrl"
              :alt="t('avatars.uploadedPreview')"
              class="size-14 rounded-full object-cover"
            />
            <AvatarPortrait
              v-else
              :avatar-key="playerStore.avatarKey"
              :avatar-asset-path="playerStore.avatarAssetPath"
              size="sm"
              class="shrink-0"
            />
            <p class="min-w-0 flex-1 font-bold">{{ t("avatars.uploaded") }}</p>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              @click="usePresetAvatar"
            >
              <X class="size-5" aria-hidden="true" />
              {{ t("avatars.usePreset") }}
            </Button>
          </div>

          <button
            v-else-if="!showUpload"
            type="button"
            class="link-button justify-self-start"
            @click="showUpload = true"
          >
            <Camera class="size-5" aria-hidden="true" />
            {{ t("joinView.ownPhoto") }}
          </button>

          <div
            v-if="showUpload && !playerStore.avatarAssetId"
            class="grid gap-3 rounded-[0.85rem] border-2 border-warm-border bg-white p-4"
          >
            <p class="text-[color:var(--text-muted)]">
              {{ t("avatars.uploadHint") }}
            </p>
            <input
              ref="avatarInput"
              class="sr-only"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              @change="handleAvatarInput"
            />
            <Button
              type="button"
              variant="secondary"
              :loading="isUploadingAvatar"
              @click="openAvatarPicker"
            >
              <ImagePlus
                v-if="!isUploadingAvatar"
                class="size-5"
                aria-hidden="true"
              />
              {{
                isUploadingAvatar ? t("avatars.uploading") : t("avatars.upload")
              }}
            </Button>
            <div v-if="uploadedAvatars.length">
              <p class="font-bold">{{ t("avatars.savedUploads") }}</p>
              <div class="mt-2 flex flex-wrap gap-2">
                <button
                  v-for="asset in uploadedAvatars"
                  :key="asset.id"
                  type="button"
                  class="rounded-[1rem]"
                  :aria-label="t('avatars.selectSaved')"
                  @click="selectUploadedAvatar(asset)"
                >
                  <AvatarPortrait
                    :avatar-key="playerStore.avatarKey"
                    :avatar-asset-path="asset.objectPath"
                    size="sm"
                  />
                </button>
              </div>
            </div>
          </div>
          <p v-if="avatarUploadError" role="alert" class="notice notice-error">
            {{ avatarUploadError }}
          </p>
        </fieldset>

        <p v-if="error" role="alert" class="notice notice-error">
          {{ error }}
        </p>

        <Button
          :loading="isJoining"
          :disabled="!canAttemptJoin || isLoadingInvite"
          size="lg"
          block
          type="submit"
        >
          {{
            isJoining
              ? t("joinView.joining")
              : playerStore.currentResume
                ? t("joinView.rejoinRoom")
                : t("joinView.joinRoom")
          }}
          <ArrowRight v-if="!isJoining" class="size-5" aria-hidden="true" />
        </Button>
      </form>
    </div>
  </PageShell>
</template>
