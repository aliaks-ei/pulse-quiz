import { scaledSize } from "@/lib/heicImage"
import { UserFacingError } from "@/lib/userFacingError"

export interface Size {
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

export interface CropRect extends Size, Point {}

// Shapes that suit the play screens: 16:9 fills the host screen above the
// answers, the tall ones sit beside them.
export const CROP_PRESETS = [
  { id: "original", ratio: null },
  { id: "16:9", ratio: 16 / 9 },
  { id: "4:3", ratio: 4 / 3 },
  { id: "1:1", ratio: 1 },
  { id: "3:4", ratio: 3 / 4 },
  { id: "9:16", ratio: 9 / 16 },
] as const

export type CropPresetId = (typeof CROP_PRESETS)[number]["id"]

export const MAX_CROP_ZOOM = 4

const JPEG_QUALITY = 0.9
// Canvas cannot keep GIF animation, and SVG has no pixels to crop.
const CROPPABLE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
])
const OUTPUT_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

export function isCroppableImage(file: File) {
  return CROPPABLE_TYPES.has(file.type.toLowerCase())
}

export function clampZoom(zoom: number) {
  return clamp(zoom, 1, MAX_CROP_ZOOM)
}

/** The largest box of the given ratio that fits inside the image. */
export function fitCropSize(image: Size, ratio: number): Size {
  return image.width / image.height > ratio
    ? { width: image.height * ratio, height: image.height }
    : { width: image.width, height: image.width / ratio }
}

/**
 * The crop of the given ratio and zoom, centred on `center` where the image
 * edges allow it. Zoom 1 is the largest crop that fits.
 */
export function cropRect(
  image: Size,
  ratio: number,
  zoom: number,
  center: Point,
): CropRect {
  const fitted = fitCropSize(image, ratio)
  const scale = clampZoom(zoom)
  const width = fitted.width / scale
  const height = fitted.height / scale

  return {
    x: clamp(center.x - width / 2, 0, image.width - width),
    y: clamp(center.y - height / 2, 0, image.height - height),
    width,
    height,
  }
}

export function rectCenter(rect: CropRect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
}

export function coversWholeImage(image: Size, rect: CropRect) {
  // Sub-pixel differences come from the ratio arithmetic, not the user.
  return (
    Math.abs(rect.width - image.width) < 1 &&
    Math.abs(rect.height - image.height) < 1
  )
}

/** PNG and WebP keep their transparency; everything else becomes JPEG. */
export function croppedFileType(type: string) {
  const normalized = type.toLowerCase()
  return normalized === "image/png" || normalized === "image/webp"
    ? normalized
    : "image/jpeg"
}

export function croppedFileName(name: string, type: string) {
  const base = name.replace(/\.[^./\\]*$/, "") || "photo"
  return `${base}.${OUTPUT_EXTENSIONS[type] ?? "jpg"}`
}

function encode(canvas: HTMLCanvasElement, type: string) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob)
        else reject(new Error("Could not encode the picture."))
      },
      type,
      JPEG_QUALITY,
    )
  })
}

/** Draws the crop at the source resolution, with the long edge capped. */
export async function cropImageFile(file: File, rect: CropRect) {
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await createImageBitmap(file)
    const output = scaledSize(rect.width, rect.height)
    const canvas = document.createElement("canvas")
    canvas.width = output.width
    canvas.height = output.height
    const context = canvas.getContext("2d")
    if (!context) throw new Error("Canvas is not available.")
    context.imageSmoothingQuality = "high"
    context.drawImage(
      bitmap,
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      0,
      0,
      output.width,
      output.height,
    )

    const type = croppedFileType(file.type)
    const blob = await encode(canvas, type)
    return new File([blob], croppedFileName(file.name, blob.type || type), {
      type: blob.type || type,
      lastModified: file.lastModified,
    })
  } catch {
    throw new UserFacingError(
      "gameBuilderView.cropError",
      "We could not crop this picture.",
    )
  } finally {
    bitmap?.close()
  }
}
