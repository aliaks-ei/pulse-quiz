import { describe, expect, it } from "vitest"
import { coverKeys, parseCover, suggestCover } from "@/lib/quizCover"
describe("quiz covers", () => {
  it.each([
    ["Space exploration", "space"],
    ["Музыка 90-х", "music"],
    ["Краіны Еўропы", "globe"],
    ["Książki dla dzieci", "books"],
  ])("matches %s", (title, key) => expect(suggestCover(title, "1")).toBe(key))
  it("keeps a neutral cover through unrelated renames", () => {
    expect(suggestCover("Thursday", "123")).toBe(suggestCover("Friday", "123"))
  })
  it("accepts only known covers", () => {
    expect(new Set(coverKeys).size).toBe(24)
    expect(parseCover("toString")).toBeNull()
    expect(parseCover("animals")).toBe("animals")
  })
})
