import { UserFacingError } from "@/lib/userFacingError"

const HEIC_TYPES = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
])
const HEIC_EXTENSION = /\.(heic|heif)$/i
const UNTYPED = new Set(["", "application/octet-stream"])

// Keeps a 48 MP iPhone photo inside every browser's canvas limit and well
// under the upload limit, while staying sharp on a TV.
export const MAX_CONVERTED_EDGE = 4096
const JPEG_QUALITY = 0.9

type DecodeHeic = (file: File) => Promise<ImageBitmap>

/** iPhone photos are HEIC; some browsers send them with no type at all. */
export function isHeicFile(file: File) {
  const type = file.type.toLowerCase()
  if (HEIC_TYPES.has(type)) return true
  return UNTYPED.has(type) && HEIC_EXTENSION.test(file.name)
}

export function jpegFileName(name: string) {
  const base = name.replace(/\.[^./\\]*$/, "")
  return `${base || "photo"}.jpg`
}

export function scaledSize(width: number, height: number) {
  const scale = Math.min(1, MAX_CONVERTED_EDGE / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

// Safari decodes HEIC itself. Other browsers load a decoder, which is large,
// so it is fetched only when someone picks a HEIC file.
const decodeNatively: DecodeHeic = (file) => createImageBitmap(file)

const decodeWithLibrary: DecodeHeic = async (file) => {
  const { heicTo } = await import("heic-to/csp")
  return heicTo({ blob: file, type: "bitmap" })
}

export async function decodeHeic(
  file: File,
  decoders: DecodeHeic[] = [decodeNatively, decodeWithLibrary],
) {
  let lastError: unknown
  for (const decode of decoders) {
    try {
      return await decode(file)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

function encodeJpeg(bitmap: ImageBitmap) {
  const { width, height } = scaledSize(bitmap.width, bitmap.height)
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Canvas is not available.")
  context.drawImage(bitmap, 0, 0, width, height)

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob)
        else reject(new Error("Could not encode the photo."))
      },
      "image/jpeg",
      JPEG_QUALITY,
    )
  })
}

/** Turns a HEIC photo into a JPEG every browser can show. */
export async function convertHeicToJpeg(file: File) {
  let bitmap: ImageBitmap | null = null
  try {
    bitmap = await decodeHeic(file)
    const jpeg = await encodeJpeg(bitmap)
    return new File([jpeg], jpegFileName(file.name), {
      type: "image/jpeg",
      lastModified: file.lastModified,
    })
  } catch {
    throw new UserFacingError(
      "gameBuilderView.heicConvertError",
      "We could not read this HEIC photo.",
    )
  } finally {
    bitmap?.close()
  }
}
