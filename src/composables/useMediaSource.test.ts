import { beforeEach, describe, expect, it, vi } from "vitest"
import { ref } from "vue"

vi.mock("@/lib/mediaUrl", () => ({ refreshMediaUrl: vi.fn() }))

import { useMediaSource } from "@/composables/useMediaSource"
import { refreshMediaUrl } from "@/lib/mediaUrl"
import type { QuestionMedia } from "@/types/domain"

const refresh = vi.mocked(refreshMediaUrl)

describe("useMediaSource", () => {
  beforeEach(() => {
    refresh.mockReset()
  })

  it("swaps in a new URL when the current one fails to load", async () => {
    refresh.mockResolvedValue("https://r2.example/fresh")
    const media = ref<QuestionMedia>({
      kind: "image",
      path: "assets/a.webp",
      publicUrl: "https://r2.example/expired",
    })
    const { src, onError } = useMediaSource(media)

    expect(src.value).toBe("https://r2.example/expired")
    await onError()

    expect(refresh).toHaveBeenCalledWith("assets/a.webp")
    expect(src.value).toBe("https://r2.example/fresh")
  })

  it("asks once per failed URL", async () => {
    refresh.mockResolvedValue("https://r2.example/expired")
    const { onError } = useMediaSource({
      kind: "image",
      path: "assets/a.webp",
      publicUrl: "https://r2.example/expired",
    })

    await onError()
    await onError()

    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("leaves a local preview alone", async () => {
    const { src, onError } = useMediaSource({
      kind: "image",
      path: "",
      publicUrl: "blob:preview",
    })

    await onError()

    expect(refresh).not.toHaveBeenCalled()
    expect(src.value).toBe("blob:preview")
  })

  it("drops the refreshed URL when the media changes", async () => {
    refresh.mockResolvedValue("https://r2.example/fresh")
    const media = ref<QuestionMedia>({
      kind: "image",
      path: "assets/a.webp",
      publicUrl: "https://r2.example/expired",
    })
    const { src, onError } = useMediaSource(media)
    await onError()

    media.value = {
      kind: "image",
      path: "assets/b.webp",
      publicUrl: "https://r2.example/b",
    }

    expect(src.value).toBe("https://r2.example/b")
  })
})
