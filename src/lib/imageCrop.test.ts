import { describe, expect, it } from "vitest"

import {
  MAX_CROP_ZOOM,
  coversWholeImage,
  cropRect,
  croppedFileName,
  croppedFileType,
  fitCropSize,
  isCroppableImage,
} from "@/lib/imageCrop"

const landscape = { width: 4000, height: 3000 }

describe("fitCropSize", () => {
  it("uses the full height when the image is wider than the ratio", () => {
    expect(fitCropSize(landscape, 1)).toEqual({ width: 3000, height: 3000 })
  })

  it("uses the full width when the image is taller than the ratio", () => {
    expect(fitCropSize(landscape, 16 / 9)).toEqual({
      width: 4000,
      height: 2250,
    })
  })
})

describe("cropRect", () => {
  const center = { x: 2000, y: 1500 }

  it("centres the largest fitting crop at zoom 1", () => {
    expect(cropRect(landscape, 1, 1, center)).toEqual({
      x: 500,
      y: 0,
      width: 3000,
      height: 3000,
    })
  })

  it("shrinks the crop as the zoom grows, up to the limit", () => {
    expect(cropRect(landscape, 1, 2, center).width).toBe(1500)
    expect(cropRect(landscape, 1, 99, center).width).toBe(3000 / MAX_CROP_ZOOM)
  })

  it("keeps the crop inside the image when the centre is past an edge", () => {
    expect(cropRect(landscape, 1, 2, { x: -500, y: 9000 })).toEqual({
      x: 0,
      y: 1500,
      width: 1500,
      height: 1500,
    })
  })
})

describe("coversWholeImage", () => {
  it("is true only for a crop the size of the image", () => {
    const whole = cropRect(landscape, 4 / 3, 1, { x: 2000, y: 1500 })
    expect(coversWholeImage(landscape, whole)).toBe(true)
    expect(
      coversWholeImage(landscape, cropRect(landscape, 1, 1, { x: 0, y: 0 })),
    ).toBe(false)
  })
})

describe("isCroppableImage", () => {
  it("accepts still images a canvas can draw", () => {
    expect(
      isCroppableImage(new File(["x"], "a.jpg", { type: "image/jpeg" })),
    ).toBe(true)
    expect(
      isCroppableImage(new File(["x"], "a.png", { type: "image/png" })),
    ).toBe(true)
  })

  it("skips animated, vector and non-image files", () => {
    expect(
      isCroppableImage(new File(["x"], "a.gif", { type: "image/gif" })),
    ).toBe(false)
    expect(
      isCroppableImage(new File(["x"], "a.svg", { type: "image/svg+xml" })),
    ).toBe(false)
    expect(
      isCroppableImage(new File(["x"], "a.mp4", { type: "video/mp4" })),
    ).toBe(false)
  })
})

describe("croppedFileType", () => {
  it("keeps formats with transparency and turns the rest into JPEG", () => {
    expect(croppedFileType("image/png")).toBe("image/png")
    expect(croppedFileType("image/webp")).toBe("image/webp")
    expect(croppedFileType("image/avif")).toBe("image/jpeg")
    expect(croppedFileType("image/jpeg")).toBe("image/jpeg")
  })
})

describe("croppedFileName", () => {
  it("matches the extension to the output type", () => {
    expect(croppedFileName("trip.photo.avif", "image/jpeg")).toBe(
      "trip.photo.jpg",
    )
    expect(croppedFileName("logo.png", "image/png")).toBe("logo.png")
    expect(croppedFileName(".png", "image/webp")).toBe("photo.webp")
  })
})
