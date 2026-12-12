import { computed, watch, type Ref } from "vue"

import { useSessionTimer } from "@/composables/useSessionTimer"
import { useSessionStore } from "@/stores/session"

// The host normally drives timed transitions. Stagger the backup requests so
// a missing host cannot stall a room or make everyone lock the same row at once.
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
        if (!cancelled && attempt < 5) {
          timeout = setTimeout(
            () => void refresh(attempt + 1),
            Math.min(125 * 2 ** attempt, 1000),
          )
        }
      }
      const backup =
        store.viewerRole === "player" && store.realtimeStatus === "connected"
      timeout = setTimeout(
        () => void refresh(),
        backup ? 150 + Math.random() * 150 : 0,
      )
    },
    { immediate: true },
  )
  return expired
}
