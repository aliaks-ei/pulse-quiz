import { describe, expect, it, vi } from "vitest"

import {
  MAX_CONVERTED_EDGE,
  decodeHeic,
  isHeicFile,
  jpegFileName,
  scaledSize,
} from "@/lib/heicImage"

function file(name: string, type = ""): File {
  return new File(["x"], name, { type })
}

describe("isHeicFile", () => {
  it("accepts HEIC and HEIF types", () => {
    expect(isHeicFile(file("IMG_0001.HEIC", "image/heic"))).toBe(true)
    expect(isHeicFile(file("photo", "image/heif"))).toBe(true)
  })

  it("falls back to the extension when the browser sends no type", () => {
    expect(isHeicFile(file("IMG_0001.HEIC"))).toBe(true)
    expect(isHeicFile(file("IMG_0001.heif", "application/octet-stream"))).toBe(
      true,
    )
  })

  it("ignores other images, even with a HEIC-looking name", () => {
    expect(isHeicFile(file("photo.jpg", "image/jpeg"))).toBe(false)
    expect(isHeicFile(file("photo.heic", "image/png"))).toBe(false)
  })
})

describe("jpegFileName", () => {
  it("swaps the extension for .jpg", () => {
    expect(jpegFileName("IMG_0001.HEIC")).toBe("IMG_0001.jpg")
    expect(jpegFileName("trip.photo.heif")).toBe("trip.photo.jpg")
  })

  it("names an empty base", () => {
    expect(jpegFileName(".heic")).toBe("photo.jpg")
  })
})

describe("scaledSize", () => {
  it("keeps photos that already fit", () => {
    expect(scaledSize(4032, 3024)).toEqual({ width: 4032, height: 3024 })
  })

  it("shrinks the long edge to the limit and keeps the ratio", () => {
    expect(scaledSize(8064, 6048)).toEqual({
      width: MAX_CONVERTED_EDGE,
      height: 3072,
    })
    expect(scaledSize(6048, 8064)).toEqual({
      width: 3072,
      height: MAX_CONVERTED_EDGE,
    })
  })
})

describe("decodeHeic", () => {
  it("uses the first decoder that works", async () => {
    const bitmap = { width: 1, height: 1 } as ImageBitmap
    const native = vi.fn().mockRejectedValue(new Error("unsupported"))
    const library = vi.fn().mockResolvedValue(bitmap)

    await expect(decodeHeic(file("a.heic"), [native, library])).resolves.toBe(
      bitmap,
    )
    expect(native).toHaveBeenCalledOnce()
    expect(library).toHaveBeenCalledOnce()
  })

  it("skips the decoder when the browser can read the photo", async () => {
    const bitmap = { width: 1, height: 1 } as ImageBitmap
    const library = vi.fn()

    await decodeHeic(file("a.heic"), [async () => bitmap, library])
    expect(library).not.toHaveBeenCalled()
  })

  it("reports the last failure when nothing can read the photo", async () => {
    await expect(
      decodeHeic(file("a.heic"), [
        async () => Promise.reject(new Error("first")),
        async () => Promise.reject(new Error("last")),
      ]),
    ).rejects.toThrow("last")
  })
})
