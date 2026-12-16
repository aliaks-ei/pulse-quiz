import { UserFacingError } from "@/lib/userFacingError"

export interface ClipRange {
  start: number
  end: number
}

export const MIN_CLIP_SECONDS = 1
// Bitrate is rarely even, so a clip that only just fits by estimate may not.
const SIZE_MARGIN = 0.9
// Closer than this to an edge counts as the edge itself.
const EDGE_TOLERANCE = 0.05

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

/** Bytes the clip needs if the bitrate is even across the video. */
export function estimateClipBytes(
  fileSize: number,
  duration: number,
  range: ClipRange,
) {
  if (!(duration > 0)) return fileSize
  return Math.round(fileSize * ((range.end - range.start) / duration))
}

/** The whole video, or as much of its start as can be uploaded. */
export function initialClipRange(
  duration: number,
  fileSize: number,
  maxBytes: number,
): ClipRange {
  if (fileSize <= maxBytes) return { start: 0, end: duration }
  const fitting = duration * (maxBytes / fileSize) * SIZE_MARGIN
  return {
    start: 0,
    end: clamp(fitting, Math.min(MIN_CLIP_SECONDS, duration), duration),
  }
}

export function moveClipStart(range: ClipRange, start: number): ClipRange {
  const latest = Math.max(0, range.end - MIN_CLIP_SECONDS)
  return { start: clamp(start, 0, latest), end: range.end }
}

export function moveClipEnd(
  range: ClipRange,
  end: number,
  duration: number,
): ClipRange {
  const earliest = Math.min(duration, range.start + MIN_CLIP_SECONDS)
  return { start: range.start, end: clamp(end, earliest, duration) }
}

export function isWholeVideo(range: ClipRange, duration: number) {
  return range.start < EDGE_TOLERANCE && duration - range.end < EDGE_TOLERANCE
}

/** 65.34 → "1:05.3" */
export function formatClipTime(seconds: number) {
  const tenths = Math.round(Math.max(0, seconds) * 10)
  const minutes = Math.floor(tenths / 600)
  const rest = tenths % 600
  const wholeSeconds = String(Math.floor(rest / 10)).padStart(2, "0")
  return `${minutes}:${wholeSeconds}.${rest % 10}`
}

export function clipFileName(name: string) {
  const base = name.replace(/\.[^./\\]*$/, "") || "video"
  return `${base}.mp4`
}

async function openInput(file: File) {
  const mediabunny = await import("mediabunny")
  const input = new mediabunny.Input({
    formats: mediabunny.ALL_FORMATS,
    source: new mediabunny.BlobSource(file),
  })
  return { mediabunny, input }
}

/** For files whose length the browser cannot tell, such as recorded WebM. */
export async function readVideoDuration(file: File) {
  const { input } = await openInput(file)
  try {
    return await input.computeDuration()
  } finally {
    input.dispose()
  }
}

/**
 * Cuts the range out of the video into an MP4. Encoded frames are copied, not
 * re-encoded, and the MP4 edit list hides the frames before the start that the
 * nearest key frame pulls in. Resolves to null when the signal stops it.
 */
export async function trimVideoFile(
  file: File,
  range: ClipRange,
  options: {
    onProgress?: (progress: number) => void
    signal?: AbortSignal
  } = {},
) {
  const { mediabunny, input } = await openInput(file)
  try {
    const output = new mediabunny.Output({
      // Puts the index first, so players can start before the whole file loads.
      format: new mediabunny.Mp4OutputFormat({ fastStart: "in-memory" }),
      target: new mediabunny.BufferTarget(),
    })
    const conversion = await mediabunny.Conversion.init({
      input,
      output,
      trim: { start: range.start, end: range.end },
    })
    if (!conversion.isValid) {
      throw new UserFacingError(
        "gameBuilderView.trimUnsupported",
        "This video cannot be cut in this browser.",
      )
    }

    if (options.signal?.aborted) return null
    options.signal?.addEventListener("abort", () => void conversion.cancel(), {
      once: true,
    })
    conversion.onProgress = (progress) => options.onProgress?.(progress)
    await conversion.execute()

    const buffer = output.target.buffer
    if (!buffer) throw new Error("The video has no output.")
    return new File([buffer], clipFileName(file.name), {
      type: "video/mp4",
      lastModified: file.lastModified,
    })
  } catch (error) {
    if (error instanceof mediabunny.ConversionCanceledError) return null
    if (error instanceof UserFacingError) throw error
    throw new UserFacingError(
      "gameBuilderView.trimError",
      "We could not cut this video.",
    )
  } finally {
    input.dispose()
  }
}

/** Fills the canvas with frames from across the video. Decoration only. */
export async function drawFilmstrip(
  file: File,
  target: HTMLCanvasElement,
  signal?: AbortSignal,
) {
  const context = target.getContext("2d")
  if (!context || !target.width || !target.height) return

  let input: { dispose(): void } | null = null
  try {
    const opened = await openInput(file)
    input = opened.input
    const track = await opened.input.getPrimaryVideoTrack()
    if (!track || !(await track.canDecode()) || signal?.aborted) return

    const frameHeight = target.height
    const frameWidth = frameHeight * (track.displayWidth / track.displayHeight)
    const count = Math.max(1, Math.ceil(target.width / frameWidth))
    const first = await track.getFirstTimestamp()
    const last = await track.computeDuration()
    const timestamps = Array.from(
      { length: count },
      (_, index) => first + ((index + 0.5) / count) * (last - first),
    )

    const sink = new opened.mediabunny.CanvasSink(track, {
      height: frameHeight,
    })
    let index = 0
    for await (const frame of sink.canvasesAtTimestamps(timestamps)) {
      if (signal?.aborted) return
      if (frame) {
        context.drawImage(
          frame.canvas,
          index * frameWidth,
          0,
          frameWidth,
          frameHeight,
        )
      }
      index += 1
    }
  } catch {
    // The timeline still works without pictures.
  } finally {
    input?.dispose()
  }
}
