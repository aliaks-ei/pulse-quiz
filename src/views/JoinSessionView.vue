<script setup lang="ts">
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Pencil,
  ChevronRight,
} from "lucide-vue-next"
import { computed, onMounted, onUnmounted, ref } from "vue"
import { useI18n } from "vue-i18n"
import { useRoute, useRouter } from "vue-router"

import { getUserFacingError } from "@/lib/userFacingError"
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
const picker = ref<HTMLDialogElement>()
const draftKey = ref(playerStore.avatarKey)
const draftAsset = ref<{ id: string; objectPath: string } | null>(null)
const photo = ref<File>()
const preview = ref("")
function clearPhoto() {
  if (preview.value) URL.revokeObjectURL(preview.value)
  preview.value = ""
  photo.value = undefined
}
onUnmounted(clearPhoto)
function openPicker() {
  draftKey.value = playerStore.avatarKey
  draftAsset.value =
    playerStore.avatarAssetId && playerStore.avatarAssetPath
      ? {
          id: playerStore.avatarAssetId,
          objectPath: playerStore.avatarAssetPath,
        }
      : null
  avatarUploadError.value = null
  picker.value?.showModal()
}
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
  playerStore.hydrateForInvite(inviteCode.value)
  isLoadingInvite.value = true
  error.value = null
  isInviteUnavailable.value = false

  try {
    await authStore.ensureIdentity()
    await loadPlayerAvatars()
    inviteSummary.value = await gameService.getInviteSessionSummary(
      inviteCode.value,
    )
  } catch (inviteError) {
    if (isInvalidInviteError(inviteError)) {
      inviteSummary.value = null
      isInviteUnavailable.value = true
      return
    }

    error.value = getUserFacingError(inviteError, "joinView.openRoomError")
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
    error.value = getUserFacingError(joinError, "joinView.joinRoomError")
  } finally {
    isJoining.value = false
  }
}

function openAvatarPicker() {
  avatarInput.value?.click()
}

function usePresetAvatar() {
  clearPhoto()
  draftAsset.value = null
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
  clearPhoto()
  draftAsset.value = asset
  avatarUploadError.value = null
}

function handleAvatarInput(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ""
  if (!file || isUploadingAvatar.value) return

  usePresetAvatar()
  photo.value = file
  preview.value = URL.createObjectURL(file)
}
async function confirmAvatar() {
  const file = photo.value
  if (!file) {
    if (draftAsset.value) {
      if (draftAsset.value.id !== playerStore.avatarAssetId)
        playerStore.setAvatarUpload(draftAsset.value, null)
    } else {
      playerStore.avatarKey = draftKey.value
      playerStore.clearAvatarUpload()
    }
    picker.value?.close()
    return
  }
  isUploadingAvatar.value = true
  avatarUploadError.value = null

  try {
    await authStore.ensureIdentity()
    const asset = await gameService.uploadPlayerAvatar(file)
    playerStore.setAvatarUpload(asset, preview.value)
    preview.value = ""
    picker.value?.close()
    uploadedAvatars.value = [
      asset,
      ...uploadedAvatars.value.filter((existing) => existing.id !== asset.id),
    ].slice(0, 10)
  } catch (uploadError) {
    avatarUploadError.value = getUserFacingError(
      uploadError,
      "avatars.uploadFailed",
    )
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

      <form v-else class="grid gap-4" @submit.prevent="joinSession">
        <div>
          <div class="flex items-center justify-between">
            <RouterLink to="/join" class="link-button">
              <ArrowLeft class="size-5" aria-hidden="true" />
              {{ t("common.back") }}
            </RouterLink>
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
          <input
            id="display-name"
            v-model="playerStore.displayName"
            type="text"
            autocomplete="given-name"
            maxlength="40"
            class="min-h-14 w-full rounded-[0.65rem] border-2 border-field bg-white px-4 text-[1.2rem] text-foreground outline-none focus:outline-3 focus:outline-offset-2 focus:outline-ring"
          />
        </div>

        <div>
          <p class="field-label mb-2">{{ t("joinView.picture") }}</p>
          <button
            type="button"
            class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[0.85rem] border-2 border-primary bg-white p-3 font-bold text-primary hover:bg-secondary"
            aria-haspopup="dialog"
            @click="openPicker"
          >
            <img
              v-if="playerStore.avatarPreviewUrl"
              :src="playerStore.avatarPreviewUrl"
              :alt="t('avatars.uploadedPreview')"
              class="size-12 rounded-full object-cover"
            />
            <AvatarPortrait
              v-else
              :avatar-key="playerStore.avatarKey"
              :avatar-asset-path="playerStore.avatarAssetPath"
              size="sm"
              class="!size-12 shrink-0 !rounded-full"
            />
            <span class="flex items-center gap-2"
              ><Pencil class="size-5 shrink-0" aria-hidden="true" />{{
                t("joinView.change")
              }}</span
            ><ChevronRight aria-hidden="true" class="size-5 shrink-0" />
          </button>
        </div>
        <dialog
          ref="picker"
          class="m-auto max-h-[92svh] w-[min(92vw,21rem)] rounded-[1.25rem] bg-background p-4 text-foreground backdrop:bg-black/50"
          aria-labelledby="picture-heading"
          @close="clearPhoto"
          @cancel="isUploadingAvatar && $event.preventDefault()"
        >
          <fieldset :disabled="isUploadingAvatar" class="grid min-w-0 gap-3">
            <legend id="picture-heading" class="field-label mb-4 text-xl">
              {{ t("joinView.avatarTitle") }}
            </legend>
            <AvatarPicker
              :model-value="draftAsset || photo ? null : draftKey"
              @update:model-value="
                (key) => {
                  draftKey = key
                  usePresetAvatar()
                }
              "
            />
            <input
              ref="avatarInput"
              hidden
              type="file"
              accept="image/png,image/jpeg,image/webp"
              @change="handleAvatarInput"
            />
            <Button variant="secondary" block @click="openAvatarPicker"
              ><Camera class="size-5" aria-hidden="true" />{{
                t("joinView.ownPhoto")
              }}</Button
            >
            <img
              v-if="preview"
              :src="preview"
              :alt="t('avatars.uploadedPreview')"
              class="mx-auto size-16 rounded-full object-cover"
            />
            <div v-if="uploadedAvatars.length">
              <p class="font-bold">{{ t("avatars.savedUploads") }}</p>
              <div class="mt-2 flex flex-wrap gap-2">
                <button
                  v-for="asset in uploadedAvatars"
                  :key="asset.id"
                  type="button"
                  class="rounded-full aria-pressed:outline-3 aria-pressed:outline-primary"
                  :aria-pressed="draftAsset?.id === asset.id"
                  :aria-label="t('avatars.selectSaved')"
                  @click="selectUploadedAvatar(asset)"
                >
                  <AvatarPortrait
                    :avatar-key="draftKey"
                    :avatar-asset-path="asset.objectPath"
                    size="sm"
                    class="!rounded-full"
                  />
                </button>
              </div>
            </div>
            <p
              v-if="avatarUploadError"
              role="alert"
              class="notice notice-error"
            >
              {{ avatarUploadError }}
            </p>
            <Button block :loading="isUploadingAvatar" @click="confirmAvatar">{{
              t("common.done")
            }}</Button>
            <Button variant="ghost" block @click="picker?.close()">{{
              t("common.cancel")
            }}</Button>
          </fieldset>
        </dialog>

        <p v-if="error" role="alert" class="notice notice-error">
          {{ error }}
        </p>

        <Button
          class="disabled:bg-warm-border disabled:text-foreground disabled:opacity-100"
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
