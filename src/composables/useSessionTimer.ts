import { computed, ref, toValue, watchEffect, type MaybeRefOrGetter } from "vue"

import { serverNow } from "@/stores/serverClock"

// Schedule the exact deadline, including the fractional first second.
// Reading serverNow in the effect also re-arms the timeout on clock correction.
export function useSessionTimer(targetIso: MaybeRefOrGetter<string | null>) {
  const remainingMs = ref(0)
  watchEffect((onCleanup) => {
    const target = toValue(targetIso)
    const deadline = target ? Date.parse(target) : NaN
    let timeout: ReturnType<typeof setTimeout>
    const update = () => {
      const ms = Number.isFinite(deadline)
        ? Math.max(0, deadline - serverNow())
        : 0
      remainingMs.value = ms
      if (ms > 0) timeout = setTimeout(update, ms % 1000 || 1000)
    }
    update()
    onCleanup(() => clearTimeout(timeout))
  })
  return {
    remainingMs,
    remainingSeconds: computed(() => Math.ceil(remainingMs.value / 1000)),
  }
}
