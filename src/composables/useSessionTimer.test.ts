import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ref, nextTick } from "vue"
import { useSessionTimer } from "@/composables/useSessionTimer"
import { withSetup } from "@/test/pinia"

const iso = (ms: number) => new Date(ms).toISOString()

describe("useSessionTimer", () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it("returns 0 for a null target", () => {
    const { result } = withSetup(() => useSessionTimer(() => null))
    expect(result.remainingMs.value).toBe(0)
    expect(result.remainingSeconds.value).toBe(0)
  })

  it("derives remaining ms and ceil-rounded seconds from the server clock", () => {
    const { result } = withSetup(() => useSessionTimer(() => iso(6000)))
    expect(result.remainingMs.value).toBe(5000)
    expect(result.remainingSeconds.value).toBe(5)
  })

  it("expires on the exact shared deadline across different mount times", async () => {
    const first = withSetup(() => useSessionTimer(() => iso(3456)))
    await vi.advanceTimersByTimeAsync(425)
    const second = withSetup(() => useSessionTimer(() => iso(3456)))
    await vi.advanceTimersByTimeAsync(2030)
    expect(first.result.remainingMs.value).toBeGreaterThan(0)
    expect(second.result.remainingMs.value).toBeGreaterThan(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(first.result.remainingMs.value).toBe(0)
    expect(second.result.remainingMs.value).toBe(0)
    first.unmount()
    second.unmount()
  })

  it("cancels the old deadline on a phase change", async () => {
    const end = ref(iso(1300))
    const { result, unmount } = withSetup(() => useSessionTimer(end))
    end.value = iso(1800)
    await nextTick()
    await vi.advanceTimersByTimeAsync(300)
    expect(result.remainingMs.value).toBeGreaterThan(0)
    await vi.advanceTimersByTimeAsync(500)
    expect(result.remainingMs.value).toBe(0)
    unmount()
  })

  it("never reports negative remaining time", () => {
    const { result } = withSetup(() => useSessionTimer(() => iso(500)))
    expect(result.remainingMs.value).toBe(0)
  })
})
