import { describe, expect, it } from "vitest"

import type { SessionSnapshot } from "@/types/domain"

import {
  buildSnapshot,
  cancelSession,
  ensureHost,
  generateInviteCode,
  hostAdvance,
  joinPlayer,
  newSession,
  partitions,
  pauseFlow,
  resumeFlow,
  startGameplay,
  submitAnswer,
  syncPhase,
  type LiveGame,
  type LiveQuestion,
  type LiveState,
} from "@/lib/liveGame"

const T0 = Date.parse("2026-12-16T18:00:00.000Z")
const HOST = { id: "host-user", isAnonymous: false }
const ANNA = { id: "anna-user", isAnonymous: true }
const BORIS = { id: "boris-user", isAnonymous: true }

let ids = 0
const newId = () => `id-${(ids += 1)}`
const at = (ms: number) => ({ now: T0 + ms })

function question(id: string, section: string, position: number) {
  return {
    id,
    section_id: section,
    position,
    prompt: `Question ${id}`,
    duration_seconds: 20,
    points: 2,
    correct_option_id: `${id}-right`,
    media: { kind: "image", path: `assets/${id}.webp` },
    reveal_media: { kind: "image", path: `assets/${id}-reveal.webp` },
    reveal_text: "Because",
    options: [
      { id: `${id}-right`, text: "Right" },
      { id: `${id}-wrong`, text: "Wrong" },
    ],
  } satisfies LiveQuestion
}

// Two rounds: q1 and q2, then q3 after a 15 second leaderboard.
function game(): LiveGame {
  return {
    id: "game",
    owner_id: HOST.id,
    title: "Family quiz",
    default_answer_reveal_seconds: 5,
    default_section_intermission_seconds: 10,
    sections: [
      {
        id: "s2",
        position: 1,
        title: "Round 2",
        intermission_mode: "timer",
        intermission_seconds: 15,
      },
      { id: "s1", position: 0, title: "Round 1" },
      { id: "empty", position: 2, title: "Empty" },
    ],
    questions: [
      question("q3", "s2", 2),
      question("q1", "s1", 0),
      question("q2", "s1", 1),
    ],
  }
}

function lobby(): LiveState {
  const state: LiveState = {
    session: newSession({
      id: "session",
      game: game(),
      inviteCode: "ABCD2345",
      createdBy: HOST.id,
      now: T0,
    }),
    game: game(),
    players: [],
    answers: [],
  }
  ensureHost(state, HOST.id, at(0), newId)
  joinPlayer(state, ANNA, { displayName: " Anna " }, at(0), newId)
  joinPlayer(state, BORIS, { displayName: "Boris" }, at(1), newId)
  return state
}

const answer = (
  state: LiveState,
  viewer: typeof ANNA,
  option: string,
  ms: number,
) =>
  submitAnswer(
    state,
    viewer,
    { questionId: option.split("-")[0], optionId: option },
    at(ms),
    newId,
  )

const connected = () => true

describe("partitions", () => {
  it("makes one part per round with questions, in round order", () => {
    expect(partitions(game())).toMatchObject([
      { sectionId: "s1", partIndex: 0, start: 0, end: 1, partCount: 2 },
      {
        sectionId: "s2",
        partIndex: 1,
        start: 2,
        end: 2,
        intermissionMode: "timer",
        intermissionSeconds: 15,
      },
    ])
  })
})

describe("a whole game", () => {
  it("runs every phase on its timers and scores at the reveal", () => {
    const state = lobby()
    expect(state.players.map((p) => [p.display_name, p.role])).toEqual([
      ["Host", "host"],
      ["Anna", "player"],
      ["Boris", "player"],
    ])

    startGameplay(state, HOST, at(1000))
    expect(state.session).toMatchObject({
      phase: "question_active",
      current_question_index: 0,
      question_started_at: new Date(T0 + 1500).toISOString(),
      question_ends_at: new Date(T0 + 21_500).toISOString(),
    })

    expect(() => answer(state, ANNA, "q1-right", 1200)).toThrow(
      "no longer accepting answers",
    )
    answer(state, ANNA, "q1-right", 3000)
    expect(answer(state, ANNA, "q1-wrong", 3100)).toBeNull()
    expect(state.session.phase).toBe("question_active")

    // Boris answering ends the question early.
    answer(state, BORIS, "q1-wrong", 4000)
    expect(state.session.phase).toBe("answer_transition")
    expect(state.players[1].score).toBe(0)

    syncPhase(state, at(6000))
    expect(state.session.phase).toBe("answer_reveal")
    expect(state.players.map((p) => p.score)).toEqual([0, 2, 0])

    syncPhase(state, at(11_000))
    expect(state.session).toMatchObject({
      phase: "question_active",
      current_question_index: 1,
    })

    // Nobody answers q2: the timer closes it, then the round ends.
    syncPhase(state, at(11_500 + 20_000))
    expect(state.session.phase).toBe("answer_transition")
    syncPhase(state, at(33_500))
    expect(state.session.phase).toBe("answer_reveal")
    syncPhase(state, at(38_500))
    expect(state.session.phase).toBe("round_summary")
    syncPhase(state, at(42_500))
    expect(state.session.phase).toBe("round_leaderboard")
    // The next round's own intermission: 15 seconds.
    expect(state.session.phase_ends_at).toBe(
      new Date(T0 + 57_500).toISOString(),
    )
    syncPhase(state, at(57_500))
    expect(state.session).toMatchObject({
      phase: "question_active",
      current_question_index: 2,
      part_index: 1,
    })

    // The last reveal finishes the game.
    hostAdvance(state, HOST, "question_active", at(60_000))
    syncPhase(state, at(62_000))
    hostAdvance(state, HOST, null, at(63_000))
    expect(state.session.phase).toBe("finished")
    expect(state.session.finished_at).toBe(new Date(T0 + 63_000).toISOString())
  })

  it("starts the next phase from now when a sync comes late", () => {
    const state = lobby()
    startGameplay(state, HOST, at(0))
    syncPhase(state, at(10 * 60_000))
    expect(state.session).toMatchObject({
      phase: "answer_transition",
      phase_ends_at: new Date(T0 + 10 * 60_000 + 2000).toISOString(),
    })
  })
})

describe("snapshots", () => {
  it("hide the answer until the reveal and reveal material from players", () => {
    const state = lobby()
    startGameplay(state, HOST, at(0))
    answer(state, ANNA, "q1-right", 1000)

    const asked = buildSnapshot(state, ANNA.id, connected)
    expect(asked.currentQuestion).toMatchObject({
      correctOptionId: null,
      media: { kind: "image", path: "assets/q1.webp" },
      revealMedia: null,
    })
    expect(asked.submittedOptionId).toBe("q1-right")
    expect(asked.submittedIsCorrect).toBeNull()
    // The answer's points stay out of the round summary until the reveal.
    expect(asked.roundSummary[0].pointsGained).toBe(0)

    answer(state, BORIS, "q1-wrong", 2000)
    expect(buildSnapshot(state, ANNA.id, connected).currentQuestion).toBeNull()
    expect(
      buildSnapshot(state, HOST.id, connected).currentQuestion,
    ).toMatchObject({ correctOptionId: null, revealText: "Because" })

    syncPhase(state, at(4000))
    const revealed = buildSnapshot(state, ANNA.id, connected)
    expect(revealed.currentQuestion).toMatchObject({
      correctOptionId: "q1-right",
      media: null,
      revealText: null,
    })
    expect(revealed.submittedIsCorrect).toBe(true)
    expect(revealed.submittedPoints).toBe(2)
    expect(revealed.roundSummary[0]).toMatchObject({
      displayName: "Anna",
      pointsGained: 2,
      rank: 1,
    })
    expect(
      buildSnapshot(state, HOST.id, connected).currentQuestion?.revealMedia,
    ).toEqual({ kind: "image", path: "assets/q1-reveal.webp" })
  })

  it("matches the app's SessionSnapshot type", () => {
    const snapshot: SessionSnapshot = buildSnapshot(lobby(), HOST.id, connected)
    expect(snapshot.viewerRole).toBe("host")
    expect(snapshot.players.map((p) => p.displayName)).toEqual([
      "Host",
      "Anna",
      "Boris",
    ])
    expect(snapshot.game.sections.map((s) => s.questionIds)).toEqual([
      ["q1", "q2"],
      ["q3"],
      [],
    ])
  })
})

describe("answers", () => {
  it("close when the question's time is up", () => {
    const state = lobby()
    startGameplay(state, HOST, at(0))
    expect(answer(state, ANNA, "q1-right", 20_499)).toMatchObject({
      is_correct: true,
    })
    expect(() => answer(state, BORIS, "q1-right", 20_500)).toThrow(
      "no longer accepting",
    )
  })

  it("refuse the host, strangers, other questions and other options", () => {
    const state = lobby()
    startGameplay(state, HOST, at(0))

    expect(() => answer(state, HOST, "q1-right", 1000)).toThrow(
      "The host cannot submit answers",
    )
    expect(() =>
      answer(state, { id: "stranger", isAnonymous: true }, "q1-right", 1000),
    ).toThrow("not part of this session")
    expect(() => answer(state, ANNA, "q2-right", 1000)).toThrow(
      "not active for this session",
    )
    expect(() =>
      submitAnswer(
        state,
        ANNA,
        { questionId: "q1", optionId: "q2-right" },
        at(1000),
        newId,
      ),
    ).toThrow("does not belong to the active question")
  })
})

describe("host controls", () => {
  it("pause and resume a timed phase with the time it had left", () => {
    const state = lobby()
    startGameplay(state, HOST, at(0))
    expect(() => pauseFlow(state, HOST, at(1000))).toThrow("cannot be paused")
    hostAdvance(state, HOST, null, at(1000))
    syncPhase(state, at(3000))
    expect(state.session.phase).toBe("answer_reveal")

    pauseFlow(state, HOST, at(4000))
    expect(state.session.pause_remaining_ms).toBe(4000)
    syncPhase(state, at(60_000))
    expect(state.session.phase).toBe("answer_reveal")

    resumeFlow(state, HOST, at(60_000))
    expect(state.session.phase_ends_at).toBe(
      new Date(T0 + 64_000).toISOString(),
    )
  })

  it("belong to the host", () => {
    const state = lobby()
    expect(() => startGameplay(state, ANNA, at(0))).toThrow(
      "Only the host can start gameplay",
    )
    expect(() => hostAdvance(state, ANNA, null, at(0))).toThrow(
      "Host sign in required",
    )
    expect(() => cancelSession(state, ANNA, at(0))).toThrow("not owned")
  })

  it("ignore an advance meant for a phase that already passed", () => {
    const state = lobby()
    startGameplay(state, HOST, at(0))
    const revision = state.session.phase_revision
    hostAdvance(state, HOST, "answer_reveal", at(1000))
    expect(state.session.phase_revision).toBe(revision)
  })

  it("cancel ends the game and hides it", () => {
    const state = lobby()
    cancelSession(state, HOST, at(5000))
    expect(state.session.phase).toBe("finished")
    expect(state.session.deleted_at).toBe(new Date(T0 + 5000).toISOString())
  })
})

describe("joining", () => {
  it("lets players back in after the lobby closes, but nobody new", () => {
    const state = lobby()
    startGameplay(state, HOST, at(0))
    const anna = state.players[1]

    const back = joinPlayer(
      state,
      ANNA,
      {
        displayName: "Anna B",
        avatarKey: "avatar-03",
        resumePlayerId: anna.id,
      },
      at(1000),
      newId,
    )
    expect(back).toMatchObject({ created: false, player: { id: anna.id } })
    expect(anna).toMatchObject({
      display_name: "Anna B",
      avatar_key: "avatar-03",
    })
    expect(() =>
      joinPlayer(
        state,
        { id: "late", isAnonymous: true },
        { displayName: "Late" },
        at(1000),
        newId,
      ),
    ).toThrow("only join while the lobby is open")
  })

  it("checks the name and avatar", () => {
    const state = lobby()
    const join = (input: Parameters<typeof joinPlayer>[2]) => () =>
      joinPlayer(state, { id: "new", isAnonymous: true }, input, at(0), newId)
    expect(join({ displayName: "  " })).toThrow("Display name is required")
    expect(join({ displayName: "x".repeat(33) })).toThrow("too long")
    expect(join({ displayName: "Ok", avatarKey: "avatar-99" })).toThrow(
      "Avatar selection is invalid",
    )
  })
})

it("generates invite codes from the unambiguous alphabet", () => {
  const code = generateInviteCode((bytes) => bytes.map((_, i) => i * 37))
  expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/)
  expect(code).toBe("AFLRW38D")
})
