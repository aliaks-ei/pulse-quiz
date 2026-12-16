import { detectMediaKind } from "@/lib/mediaKind"

import type { MediaKind } from "@/types/domain"

// A picture at least this much wider than tall goes above the answers on the
// host screen; a narrower one goes beside them at full height.
export const LANDSCAPE_MIN_RATIO = 1.2

export interface MediaDimensions {
  width: number
  height: number
}

function isUsableDimension(value: number) {
  return Number.isFinite(value) && value > 0
}

function normalizeDimensions(width: number, height: number) {
  if (!isUsableDimension(width) || !isUsableDimension(height)) return null

  return {
    width: Math.round(width),
    height: Math.round(height),
  } satisfies MediaDimensions
}

function readImageDimensions(url: string) {
  return new Promise<MediaDimensions | null>((resolve) => {
    const image = new Image()

    image.onload = () => {
      resolve(normalizeDimensions(image.naturalWidth, image.naturalHeight))
    }
    image.onerror = () => {
      resolve(null)
    }
    image.src = url
  })
}

function readVideoDimensions(url: string) {
  return new Promise<MediaDimensions | null>((resolve) => {
    const video = document.createElement("video")

    video.preload = "metadata"
    video.onloadedmetadata = () => {
      resolve(normalizeDimensions(video.videoWidth, video.videoHeight))
    }
    video.onerror = () => {
      resolve(null)
    }
    video.src = url
  })
}

export async function readMediaDimensions(
  file: File,
  options: { kind?: MediaKind } = {},
) {
  const kind = options.kind ?? detectMediaKind(file)
  if (kind !== "image" && kind !== "video") return null

  const url = URL.createObjectURL(file)

  try {
    if (!url.startsWith("blob:") || /["'&<>]/.test(url)) return null

    return kind === "image"
      ? await readImageDimensions(url)
      : await readVideoDimensions(url)
  } finally {
    URL.revokeObjectURL(url)
  }
}
