import { describe, expect, it } from "vitest"

import { getPastRoomLabel, getPhaseLabel, pageTitleKeys } from "@/lib/uiCopy"

describe("getPhaseLabel", () => {
  it("resolves a known phase to its localized label", () => {
    expect(getPhaseLabel("lobby")).toBe("Waiting for players")
    expect(getPhaseLabel("finished")).toBe("Final scores")
  })
})

describe("getPastRoomLabel", () => {
  it("resolves a past-room phase label", () => {
    expect(getPastRoomLabel("lobby")).toBe("Ended before it started")
  })
})

describe("pageTitleKeys", () => {
  it("maps route keys to titles.* translation keys", () => {
    expect(pageTitleKeys.library).toBe("titles.library")
    expect(pageTitleKeys.play).toBe("titles.play")
    expect(
      Object.values(pageTitleKeys).every((k) => k.startsWith("titles.")),
    ).toBe(true)
  })
})
