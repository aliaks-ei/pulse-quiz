import { describe, expect, it } from "vitest"
import { mountWithApp } from "@/test/pinia"
import QuestionTracker from "./QuestionTracker.vue"

describe("question tracker", () => {
  const questions = Array.from({ length: 50 }, (_, i) => ({
    id: String(i + 1),
    prompt: "Prompt " + (i + 1),
  }))
  it("highlights only the skipped question while its answer is missing", async () => {
    const view = mountWithApp(QuestionTracker, {
      props: { questions, activeId: "2", missing: new Set(["2", "50"]) },
    })
    expect(view.find(".question-reminder").exists()).toBe(false)
    await view.setProps({ activeId: "3", skippedId: "2" })
    expect(view.findAll(".question-reminder")).toHaveLength(1)
    expect(view.get(".question-reminder").text()).toContain("2")
    await view.setProps({ missing: new Set(["50"]) })
    expect(view.find(".question-reminder").exists()).toBe(false)
    view.unmount()
  })

  it("navigates by question ID and sends missing answers to the radio group", async () => {
    const view = mountWithApp(QuestionTracker, {
      props: { questions, activeId: "2", missing: new Set(["50"]) },
    })
    const buttons = view.findAll(".numbers button")
    expect(buttons).toHaveLength(50)
    expect(buttons[1].attributes("aria-current")).toBe("step")
    await buttons[0].trigger("click")
    await buttons[49].trigger("click")
    await view.get("[aria-expanded]").trigger("click")
    expect(view.get("#missing-answers").text()).toContain("Prompt 50")
    await view.get("#missing-answers button").trigger("click")
    expect(view.emitted("select")).toEqual([
      ["1", "question-heading"],
      ["50", "correct-answer"],
      ["50", "correct-answer"],
    ])
    await view.setProps({ missing: new Set<string>() })
    expect(view.get('[role="status"]').text()).toContain("50/50")
    expect(view.find("[aria-expanded]").exists()).toBe(false)
    await view.setProps({
      missing: new Set(["2"]),
      questions: questions.slice(1),
    })
    expect(view.get("[aria-expanded]").attributes("aria-expanded")).toBe(
      "false",
    )
    expect(view.get("[aria-current]").text()).toContain("1")
    expect(view.get('[role="status"]').text()).toContain("48/49")
    view.unmount()
  })
})
