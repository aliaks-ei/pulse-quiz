<script setup lang="ts">
import { computed, ref, watch } from "vue"

import {
  getAvatarPresetLabel,
  avatarPresetSources,
} from "@/components/avatars/avatarPresets"
import { cn } from "@/lib/utils"
import { supabase } from "@/services/supabase"
import type { AvatarKey } from "@/types/domain"

const props = withDefaults(
  defineProps<{
    avatarKey: AvatarKey
    avatarAssetPath?: string | null
    alt?: string
    size?: "xs" | "sm" | "md" | "lg" | "xl"
    selected?: boolean
  }>(),
  {
    alt: "",
    avatarAssetPath: null,
    size: "md",
    selected: false,
  },
)

const source = ref(avatarPresetSources[props.avatarKey])
let sourceRequest = 0
const altText = computed(
  () => props.alt || getAvatarPresetLabel(props.avatarKey),
)

watch(
  () => [props.avatarKey, props.avatarAssetPath] as const,
  async ([avatarKey, avatarAssetPath]) => {
    const request = ++sourceRequest
    source.value = avatarPresetSources[avatarKey]
    if (!avatarAssetPath) return

    const { data, error } = await supabase.storage
      .from("player-avatars")
      .createSignedUrl(avatarAssetPath, 60 * 60)

    if (!error && data?.signedUrl && request === sourceRequest) {
      source.value = data.signedUrl
    }
  },
  { immediate: true },
)

const wrapClass = computed(() =>
  cn(
    "relative shrink-0 overflow-hidden rounded-full border-2 border-warm-border bg-muted",
    props.size === "xs" && "size-9",
    props.size === "sm" && "size-12",
    props.size === "md" && "size-16",
    props.size === "lg" && "size-20",
    props.size === "xl" && "size-24",
    props.selected &&
      "border-primary outline-3 outline-offset-1 outline-primary",
  ),
)
</script>

<template>
  <div :class="wrapClass">
    <img
      :src="source"
      :alt="altText"
      class="size-full object-cover object-top"
      loading="lazy"
      decoding="async"
    />
  </div>
</template>
