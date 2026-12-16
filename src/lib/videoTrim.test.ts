import { describe, expect, it } from "vitest"

import {
  MIN_CLIP_SECONDS,
  clipFileName,
  estimateClipBytes,
  formatClipTime,
  initialClipRange,
  isWholeVideo,
  moveClipEnd,
  moveClipStart,
} from "@/lib/videoTrim"

const MB = 1024 * 1024

describe("estimateClipBytes", () => {
  it("scales the file size by the share of the video", () => {
    expect(estimateClipBytes(100 * MB, 60, { start: 15, end: 45 })).toBe(
      50 * MB,
    )
  })

  it("falls back to the whole file when the length is unknown", () => {
    expect(estimateClipBytes(10 * MB, 0, { start: 0, end: 0 })).toBe(10 * MB)
  })
})

describe("initialClipRange", () => {
  it("selects the whole video when it fits", () => {
    expect(initialClipRange(30, 20 * MB, 25 * MB)).toEqual({
      start: 0,
      end: 30,
    })
  })

  it("selects a start that fits, with a margin, when it does not", () => {
    const range = initialClipRange(100, 100 * MB, 25 * MB)
    expect(range.start).toBe(0)
    expect(range.end).toBeCloseTo(22.5)
  })

  it("never selects less than the shortest clip", () => {
    expect(initialClipRange(600, 100_000 * MB, 25 * MB).end).toBe(
      MIN_CLIP_SECONDS,
    )
  })
})

describe("moveClipStart and moveClipEnd", () => {
  const range = { start: 10, end: 20 }

  it("keeps the shortest clip between the handles", () => {
    expect(moveClipStart(range, 19.8)).toEqual({
      start: 20 - MIN_CLIP_SECONDS,
      end: 20,
    })
    expect(moveClipEnd(range, 10.2, 60)).toEqual({
      start: 10,
      end: 10 + MIN_CLIP_SECONDS,
    })
  })

  it("keeps the handles inside the video", () => {
    expect(moveClipStart(range, -3).start).toBe(0)
    expect(moveClipEnd(range, 99, 60).end).toBe(60)
  })
})

describe("isWholeVideo", () => {
  it("ignores tiny gaps at the edges", () => {
    expect(isWholeVideo({ start: 0.01, end: 59.98 }, 60)).toBe(true)
    expect(isWholeVideo({ start: 0.5, end: 60 }, 60)).toBe(false)
  })
})

describe("formatClipTime", () => {
  it("shows minutes, seconds and tenths", () => {
    expect(formatClipTime(0)).toBe("0:00.0")
    expect(formatClipTime(65.34)).toBe("1:05.3")
    expect(formatClipTime(59.96)).toBe("1:00.0")
  })
})

describe("clipFileName", () => {
  it("names the clip as MP4", () => {
    expect(clipFileName("IMG_0042.MOV")).toBe("IMG_0042.mp4")
    expect(clipFileName(".webm")).toBe("video.mp4")
  })
})
