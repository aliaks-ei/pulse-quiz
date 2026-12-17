import { beforeEach, describe, expect, it, vi } from "vitest"

import { router } from "@/router"
import { useAuthStore } from "@/stores/auth"
import { withTestPinia } from "@/test/pinia"

vi.mock("@/views/JoinRoomView.vue", () => ({ default: { render: () => null } }))

describe("join routes", () => {
  beforeEach(() => {
    withTestPinia()
  })

  it("opens the join page while the guest is still being created", async () => {
    const authStore = useAuthStore()
    // Turnstile has not answered yet.
    const ensureIdentity = vi
      .spyOn(authStore, "ensureIdentity")
      .mockReturnValue(new Promise(() => {}))

    await router.push("/join")

    expect(router.currentRoute.value.path).toBe("/join")
    expect(ensureIdentity).toHaveBeenCalledOnce()
  })
})
