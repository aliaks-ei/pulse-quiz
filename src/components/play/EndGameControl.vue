<script setup lang="ts">
import { ref } from "vue"
import { X } from "lucide-vue-next"
import { useI18n } from "vue-i18n"
import { useRouter } from "vue-router"

import Button from "@/components/ui/Button.vue"
import ConfirmDialog from "@/components/ui/ConfirmDialog.vue"
import { getUserFacingError } from "@/lib/userFacingError"
import { gameService } from "@/services/gameService"

const props = defineProps<{
  sessionId: string
  gameId: string | null
}>()

const emit = defineEmits<{
  error: [message: string]
}>()

const { t } = useI18n()
const router = useRouter()
const isConfirmOpen = ref(false)
const isEnding = ref(false)

async function endGame() {
  if (isEnding.value) return
  isEnding.value = true

  try {
    // The server ends the game for every player and removes the room.
    await gameService.cancelSession(props.sessionId)
    isConfirmOpen.value = false
    await router.replace(props.gameId ? `/games/${props.gameId}` : "/library")
  } catch (error) {
    isConfirmOpen.value = false
    emit("error", getUserFacingError(error, "gameManageView.endRoomError"))
  } finally {
    isEnding.value = false
  }
}
</script>

<template>
  <Button
    variant="secondary"
    class="!border-[#a8968a] !bg-transparent !text-[#f5ece3] hover:!bg-white/10"
    :disabled="isEnding"
    @click="isConfirmOpen = true"
  >
    <X class="size-5" aria-hidden="true" />
    {{ t("common.endRoom") }}
  </Button>

  <ConfirmDialog
    :is-open="isConfirmOpen"
    :title="t('gameManageView.endRoomTitle')"
    :description="t('gameManageView.endRoomDescription')"
    :confirm-label="t('common.endRoom')"
    confirm-tone="danger"
    :is-confirming="isEnding"
    @cancel="isConfirmOpen = false"
    @confirm="endGame"
  />
</template>
