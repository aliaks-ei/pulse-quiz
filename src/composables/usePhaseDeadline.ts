import { computed, watch, type Ref } from "vue"

import { useSessionTimer } from "@/composables/useSessionTimer"
import { useSessionStore } from "@/stores/session"

// The session's Durable Object moves timed phases on its own alarm and pushes
// the result over the socket. This is the safety net: one socket resync when
// the push is late, or HTTP polling with backoff while the socket is down.
const LATE_PUSH_MS = 1_500

export function usePhaseDeadline(deadline: Ref<string | null>) {
  const store = useSessionStore()
  const { remainingMs } = useSessionTimer(deadline)
  const expired = computed(() => remainingMs.value === 0)
  watch(
    [
      deadline,
      expired,
      () => store.session?.isPaused,
      () => store.session?.phase,
    ],
    ([end, due, paused, phase], _, onCleanup) => {
      if (!end || !due || paused || !phase || phase === "finished") return
      let cancelled = false
      let timeout: ReturnType<typeof setTimeout>
      onCleanup(() => {
        cancelled = true
        clearTimeout(timeout)
      })
      const refresh = async (attempt = 0) => {
        try {
          await store.refreshSession()
        } catch {
          // The store surfaces sync failures.
        }
        if (!cancelled && attempt < 5 && store.realtimeStatus !== "connected") {
          timeout = setTimeout(
            () => void refresh(attempt + 1),
            Math.min(250 * 2 ** attempt, 2_000),
          )
        }
      }
      if (store.realtimeStatus === "connected") {
        timeout = setTimeout(() => void store.resyncSession(), LATE_PUSH_MS)
      } else {
        timeout = setTimeout(() => void refresh(), 0)
      }
    },
    { immediate: true },
  )
  return expired
}
