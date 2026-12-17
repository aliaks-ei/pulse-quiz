// Copied from supabase/functions/upload-question-media/mediaSignature.ts, which
// goes away with the Edge Functions in phase 8.

export type MediaKind = "image" | "audio" | "video"

export type MediaSignature = {
  kind: MediaKind
  extension: string
}

const decoder = new TextDecoder()

function text(bytes: Uint8Array, start: number, end: number) {
  return decoder.decode(bytes.slice(start, end))
}

function startsWith(bytes: Uint8Array, prefix: number[]) {
  return (
    bytes.length >= prefix.length &&
    prefix.every((byte, index) => bytes[index] === byte)
  )
}

// ISO base media brands. The brand decides whether an `ftyp` container holds a
// video track, an audio-only track, or a still image.
const ISO_BRANDS: Record<string, MediaSignature> = {
  avif: { kind: "image", extension: "avif" },
  avis: { kind: "image", extension: "avif" },
  heic: { kind: "image", extension: "heic" },
  heix: { kind: "image", extension: "heic" },
  mif1: { kind: "image", extension: "heic" },
  "M4A ": { kind: "audio", extension: "m4a" },
  "M4B ": { kind: "audio", extension: "m4a" },
  isom: { kind: "video", extension: "mp4" },
  iso2: { kind: "video", extension: "mp4" },
  mp41: { kind: "video", extension: "mp4" },
  mp42: { kind: "video", extension: "mp4" },
  avc1: { kind: "video", extension: "mp4" },
  dash: { kind: "video", extension: "mp4" },
  "M4V ": { kind: "video", extension: "m4v" },
  "qt  ": { kind: "video", extension: "mov" },
}

function isoSignature(bytes: Uint8Array): MediaSignature | null {
  if (bytes.length < 12 || text(bytes, 4, 8) !== "ftyp") return null
  return ISO_BRANDS[text(bytes, 8, 12)] ?? null
}

function riffSignature(bytes: Uint8Array): MediaSignature | null {
  if (bytes.length < 12 || text(bytes, 0, 4) !== "RIFF") return null

  const form = text(bytes, 8, 12)
  if (form === "WEBP") return { kind: "image", extension: "webp" }
  if (form === "WAVE") return { kind: "audio", extension: "wav" }
  if (form === "AVI ") return { kind: "video", extension: "avi" }
  return null
}

function isMpegAudioFrame(bytes: Uint8Array) {
  return bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0
}

/**
 * Identify a media file by its leading bytes. Returns null when the content
 * does not match any format the quiz builder accepts, whatever the browser
 * declared its type to be.
 */
export function detectMediaSignature(bytes: Uint8Array): MediaSignature | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { kind: "image", extension: "png" }
  }

  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return { kind: "image", extension: "jpg" }
  }

  if (text(bytes, 0, 6) === "GIF87a" || text(bytes, 0, 6) === "GIF89a") {
    return { kind: "image", extension: "gif" }
  }

  const riff = riffSignature(bytes)
  if (riff) return riff

  const iso = isoSignature(bytes)
  if (iso) return iso

  if (text(bytes, 0, 4) === "OggS") {
    return { kind: "audio", extension: "ogg" }
  }

  if (text(bytes, 0, 4) === "fLaC") {
    return { kind: "audio", extension: "flac" }
  }

  if (text(bytes, 0, 3) === "ID3" || isMpegAudioFrame(bytes)) {
    return { kind: "audio", extension: "mp3" }
  }

  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    return { kind: "video", extension: "webm" }
  }

  return null
}

function readUint32LittleEndian(bytes: Uint8Array, offset: number) {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  )
}

/** Width and height from a WebP header, as upload-avatar read them. */
export function readWebpDimensions(bytes: Uint8Array) {
  if (riffSignature(bytes)?.extension !== "webp") return null

  for (let offset = 12; offset + 8 <= bytes.length; ) {
    const chunkType = text(bytes, offset, offset + 4)
    const chunkSize = readUint32LittleEndian(bytes, offset + 4)
    const dataOffset = offset + 8
    const nextOffset = dataOffset + chunkSize + (chunkSize % 2)
    if (nextOffset > bytes.length) return null

    if (chunkType === "VP8X" && chunkSize >= 10) {
      return {
        width:
          1 +
          bytes[dataOffset + 4] +
          (bytes[dataOffset + 5] << 8) +
          (bytes[dataOffset + 6] << 16),
        height:
          1 +
          bytes[dataOffset + 7] +
          (bytes[dataOffset + 8] << 8) +
          (bytes[dataOffset + 9] << 16),
      }
    }

    if (
      chunkType === "VP8 " &&
      chunkSize >= 10 &&
      bytes[dataOffset + 3] === 0x9d &&
      bytes[dataOffset + 4] === 0x01 &&
      bytes[dataOffset + 5] === 0x2a
    ) {
      return {
        width: (bytes[dataOffset + 6] | (bytes[dataOffset + 7] << 8)) & 0x3fff,
        height: (bytes[dataOffset + 8] | (bytes[dataOffset + 9] << 8)) & 0x3fff,
      }
    }

    if (chunkType === "VP8L" && chunkSize >= 5 && bytes[dataOffset] === 0x2f) {
      return {
        width:
          1 + bytes[dataOffset + 1] + ((bytes[dataOffset + 2] & 0x3f) << 8),
        height:
          1 +
          (bytes[dataOffset + 2] >> 6) +
          (bytes[dataOffset + 3] << 2) +
          ((bytes[dataOffset + 4] & 0x0f) << 10),
      }
    }

    offset = nextOffset
  }

  return null
}

// Start-of-frame markers carry the size. C4 (DHT), C8 (JPG) and CC (DAC) sit
// in the same range but are not frames.
function isStartOfFrame(marker: number) {
  return (
    marker >= 0xc0 &&
    marker <= 0xcf &&
    marker !== 0xc4 &&
    marker !== 0xc8 &&
    marker !== 0xcc
  )
}

/** Width and height from a JPEG's first start-of-frame segment. */
export function readJpegDimensions(bytes: Uint8Array) {
  if (!startsWith(bytes, [0xff, 0xd8, 0xff])) return null

  for (let offset = 2; offset + 4 <= bytes.length; ) {
    if (bytes[offset] !== 0xff) return null
    const marker = bytes[offset + 1]
    if (marker === 0xff) {
      offset += 1
      continue
    }
    // Image data starts here: a file with no frame header before it is broken.
    if (marker === 0xda || marker === 0xd9) return null

    const length = (bytes[offset + 2] << 8) | bytes[offset + 3]
    if (length < 2) return null
    if (isStartOfFrame(marker)) {
      if (offset + 9 > bytes.length) return null
      return {
        height: (bytes[offset + 5] << 8) | bytes[offset + 6],
        width: (bytes[offset + 7] << 8) | bytes[offset + 8],
      }
    }
    offset += 2 + length
  }

  return null
}
