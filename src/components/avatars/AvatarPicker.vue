<script setup lang="ts">
import {
  getAvatarPresetLabel,
  avatarPresetSources,
} from "@/components/avatars/avatarPresets"
import { AVATAR_KEYS, type AvatarKey } from "@/types/domain"

defineProps<{ modelValue: AvatarKey | null }>()
const emit = defineEmits<{ "update:modelValue": [AvatarKey] }>()
</script>

<template>
  <div
    class="grid max-w-[22rem] grid-cols-3 gap-3"
    role="radiogroup"
    :aria-label="$t('avatars.choose')"
  >
    <button
      v-for="avatarKey in AVATAR_KEYS"
      :key="avatarKey"
      type="button"
      role="radio"
      :aria-checked="modelValue === avatarKey"
      class="relative aspect-square cursor-pointer rounded-full border-4 bg-muted transition"
      :class="
        modelValue === avatarKey
          ? 'border-foreground outline-3 outline-offset-2 outline-foreground'
          : 'border-transparent hover:border-warm-border-strong'
      "
      @click="emit('update:modelValue', avatarKey)"
    >
      <img
        :src="avatarPresetSources[avatarKey]"
        :alt="getAvatarPresetLabel(avatarKey)"
        class="size-full rounded-full object-cover object-top"
        loading="lazy"
        decoding="async"
      />
      <span
        v-if="modelValue === avatarKey"
        aria-hidden="true"
        class="absolute -bottom-1 -right-1 grid size-6 place-items-center rounded-full bg-primary font-bold text-white"
        >✓</span
      >
    </button>
  </div>
</template>
