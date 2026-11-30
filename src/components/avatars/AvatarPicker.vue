<script setup lang="ts">
import {
  getAvatarPresetLabel,
  avatarPresetSources,
} from "@/components/avatars/avatarPresets"
import { AVATAR_KEYS, type AvatarKey } from "@/types/domain"

const model = defineModel<AvatarKey>({ required: true })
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
      :aria-checked="model === avatarKey"
      class="aspect-square overflow-hidden rounded-full border-4 bg-muted transition"
      :class="
        model === avatarKey
          ? 'border-foreground outline-3 outline-offset-2 outline-foreground'
          : 'border-transparent hover:border-warm-border-strong'
      "
      @click="model = avatarKey"
    >
      <img
        :src="avatarPresetSources[avatarKey]"
        :alt="getAvatarPresetLabel(avatarKey)"
        class="size-full object-cover object-top"
        loading="lazy"
        decoding="async"
      />
    </button>
  </div>
</template>
