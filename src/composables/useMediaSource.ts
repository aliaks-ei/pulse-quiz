import { computed, ref, toValue, type MaybeRefOrGetter } from "vue"

import { refreshMediaUrl } from "@/lib/mediaUrl"
import type { QuestionMedia } from "@/types/domain"

// Media URLs are presigned and expire. A page left open past that, such as a
// builder tab or the TV between rounds, asks for a new URL when the old one
// fails to load. Each URL is retried once, so a missing object cannot loop.
export function useMediaSource(
  media: MaybeRefOrGetter<QuestionMedia | null | undefined>,
) {
  const refreshed = ref<{ path: string; url: string } | null>(null)
  const retried = new Set<string>()

  const src = computed(() => {
    const current = toValue(media)
    if (!current?.publicUrl) return undefined
    if (current.path && refreshed.value?.path === current.path) {
      return refreshed.value.url
    }
    return current.publicUrl
  })

  async function onError() {
    const current = toValue(media)
    const failedUrl = src.value
    if (!current?.path || !failedUrl || retried.has(failedUrl)) return

    retried.add(failedUrl)
    const url = await refreshMediaUrl(current.path)
    if (url && url !== failedUrl && toValue(media)?.path === current.path) {
      refreshed.value = { path: current.path, url }
    }
  }

  return { src, onError }
}
