import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { LiveState } from "../../../src/lib/liveGame"
import {
  call,
  callJson,
  CookieJar,
  count,
  fakeExternalServices,
  signedInHost,
  signInAsGuest,
} from "./client"
import { importFixture } from "./seed"

// Live games through the routes and the LiveSession object, with D1 checked
// for the rows the library and the history read.

// Response bodies are checked by value; their nested shape is the API's.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- see above
type Json = Record<string, any>

beforeEach(async () => {
  await importFixture()
  fakeExternalServices()
})

afterEach(() => {
  vi.restoreAllMocks()
})

function question(prompt: string) {
  const options = ["A", "B", "C", "D"].map((text) => ({
    id: crypto.randomUUID(),
    text,
    textI18n: {},
  }))
  return {
    id: crypto.randomUUID(),
    prompt,
    promptI18n: {},
    durationSeconds: 20,
    points: 3,
    correctOptionId: options[1].id,
    media: null,
    revealMedia: null,
    revealText: null,
    revealTextI18n: {},
    options,
  }
}

async function newQuiz(host: CookieJar, ready = true) {
  const gameId = crypto.randomUUID()
  const questions = [question("First?"), question("Second?")]
  if (!ready) questions[1].correctOptionId = null as unknown as string
  const saved = await callJson<Json>(`/api/games/${gameId}`, host, "PUT", {
    game: {
      title: "Family quiz",
      coverKey: "family",
      primaryLocale: "en",
      titleI18n: {},
      defaultQuestionPoints: 1,
      defaultSectionIntermissionSeconds: 10,
      defaultAnswerRevealSeconds: 5,
      manualQuestionAdvance: false,
      sections: [
        {
          id: crypto.randomUUID(),
          title: "Round 1",
          titleI18n: {},
          intermissionMode: "inherit",
          intermissionSeconds: null,
          questions,
        },
      ],
    },
  })
  expect(saved.status).toBe(200)
  return { gameId, questions }
}

async function openGame() {
  const host = await signedInHost()
  const quiz = await newQuiz(host)
  const created = await callJson<{
    sessionId: string
    inviteCode: string
    reusedExisting: boolean
  }>("/api/sessions", host, "POST", {
    gameId: quiz.gameId,
  })
  expect(created.status).toBe(200)
  return { host, ...quiz, ...created.body }
}

async function guestJoins(inviteCode: string, displayName = "Anna") {
  const guest = new CookieJar()
  await signInAsGuest(guest)
  const joined = await callJson<Json>("/api/sessions/join", guest, "POST", {
    inviteCode: inviteCode.toLowerCase(),
    displayName,
    avatarKey: "avatar-02",
  })
  expect(joined.status).toBe(200)
  return { guest, snapshot: joined.body }
}

const object = (sessionId: string) =>
  env.LIVE_SESSION.get(env.LIVE_SESSION.idFromName(sessionId))

/** Ends the current phase now, as its alarm would when its time is up. */
async function expirePhase(sessionId: string) {
  const stub = object(sessionId)
  await runInDurableObject(stub, async (instance) => {
    const state = (await (
      instance as unknown as { stored(): Promise<LiveState> }
    ).stored()) as LiveState
    state.session.phase_ends_at = new Date(Date.now() - 1).toISOString()
  })
  expect(await runDurableObjectAlarm(stub)).toBe(true)
}

const waitForQuestionStart = () =>
  new Promise((resolve) => setTimeout(resolve, 600))

describe("opening a game", () => {
  it("creates the session and its host, then reuses the open one", async () => {
    const game = await openGame()
    expect(game.reusedExisting).toBe(false)
    expect(game.inviteCode).toMatch(/^[A-HJ-NP-Z2-9]{8}$/)
    expect(
      await count(
        "SELECT count(*) AS n FROM live_sessions WHERE id = ?1 AND phase = 'lobby'",
        game.sessionId,
      ),
    ).toBe(1)
    expect(
      await count(
        "SELECT count(*) AS n FROM session_players WHERE session_id = ?1 AND role = 'host'",
        game.sessionId,
      ),
    ).toBe(1)

    const again = await callJson<Json>("/api/sessions", game.host, "POST", {
      gameId: game.gameId,
    })
    expect(again.body).toEqual({
      sessionId: game.sessionId,
      inviteCode: game.inviteCode,
      reusedExisting: true,
    })
  })

  it("needs a finished quiz and a host account", async () => {
    const host = await signedInHost()
    const draft = await newQuiz(host, false)
    const unready = await callJson<Json>("/api/sessions", host, "POST", {
      gameId: draft.gameId,
    })
    expect(unready.status).toBe(409)
    expect(unready.body.error.code).toBe("quiz_not_ready")

    const guest = new CookieJar()
    await signInAsGuest(guest)
    const asGuest = await callJson<Json>("/api/sessions", guest, "POST", {
      gameId: draft.gameId,
    })
    expect(asGuest.status).toBe(403)
  })
})

describe("joining", () => {
  it("finds the game by invite code and adds the player", async () => {
    const game = await openGame()
    const guest = new CookieJar()
    await signInAsGuest(guest)

    const summary = await callJson<Json>(
      `/api/invites/${game.inviteCode}`,
      guest,
    )
    expect(summary.body).toMatchObject({
      sessionId: game.sessionId,
      phase: "lobby",
      isJoinable: true,
    })

    const { snapshot } = await guestJoins(game.inviteCode)
    expect(snapshot.viewerRole).toBe("player")
    expect(snapshot.players.map((p: Json) => p.displayName)).toEqual([
      "Host",
      "Anna",
    ])
    expect(
      await count(
        "SELECT count(*) AS n FROM session_players WHERE session_id = ?1 AND role = 'player'",
        game.sessionId,
      ),
    ).toBe(1)
  })

  it("limits invite lookups to 12 a minute", async () => {
    const guest = new CookieJar()
    await signInAsGuest(guest)
    const statuses = []
    for (let i = 0; i < 13; i += 1) {
      statuses.push(
        (await callJson<Json>("/api/invites/NOPE2345", guest)).status,
      )
    }
    expect(statuses.slice(0, 12).every((status) => status === 404)).toBe(true)
    expect(statuses[12]).toBe(429)
  })
})

describe("playing", () => {
  it("runs a game to the end and records it in D1", async () => {
    const game = await openGame()
    const { guest } = await guestJoins(game.inviteCode)
    const [first] = game.questions

    const notHost = await callJson<Json>(
      `/api/sessions/${game.sessionId}/start`,
      guest,
      "POST",
    )
    expect(notHost.status).toBe(403)
    expect(
      (
        await callJson(
          `/api/sessions/${game.sessionId}/start`,
          game.host,
          "POST",
        )
      ).status,
    ).toBe(204)

    const answer = (optionId: string) =>
      callJson<Json>(`/api/sessions/${game.sessionId}/answer`, guest, "POST", {
        questionId: first.id,
        optionId,
      })
    const early = await answer(first.correctOptionId)
    expect(early.status).toBe(409)
    expect(early.body.error.code).toBe("answers_closed")

    await waitForQuestionStart()
    expect((await answer(first.correctOptionId)).status).toBe(204)

    // The only player answered, so the question closed early.
    const closed = await callJson<Json>(
      `/api/sessions/${game.sessionId}`,
      guest,
    )
    expect(closed.body.session.phase).toBe("answer_transition")
    expect(closed.body.currentQuestion).toBeNull()

    await expirePhase(game.sessionId)
    const revealed = await callJson<Json>(
      `/api/sessions/${game.sessionId}`,
      guest,
    )
    expect(revealed.body.session.phase).toBe("answer_reveal")
    expect(revealed.body.submittedPoints).toBe(3)
    expect(revealed.body.currentQuestion.correctOptionId).toBe(
      first.correctOptionId,
    )
    expect(
      await count(
        "SELECT count(*) AS n FROM answer_submissions WHERE session_id = ?1 AND awarded_points = 3",
        game.sessionId,
      ),
    ).toBe(1)
    expect(
      await count(
        "SELECT score AS n FROM session_players WHERE session_id = ?1 AND role = 'player'",
        game.sessionId,
      ),
    ).toBe(3)

    // The host moves on: the second question, its close, its reveal, the end.
    const advance = (expectedPhase: string) =>
      callJson(`/api/sessions/${game.sessionId}/advance`, game.host, "POST", {
        expectedPhase,
      })
    await advance("answer_reveal")
    await advance("question_active")
    await expirePhase(game.sessionId)
    await advance("answer_reveal")

    const finished = await callJson<Json>(
      `/api/sessions/${game.sessionId}`,
      guest,
    )
    expect(finished.body.session.phase).toBe("finished")
    expect(finished.body.leaderboard).toMatchObject([
      { displayName: "Anna", score: 3, rank: 1 },
    ])
    expect(
      await count(
        "SELECT count(*) AS n FROM session_results WHERE session_id = ?1",
        game.sessionId,
      ),
    ).toBe(1)
    const past = await callJson<Json[]>("/api/past-sessions", game.host)
    expect(past.body.map((row) => row.session_id)).toContain(game.sessionId)
  })

  it("lets only the quiz owner cancel, and hides the game after", async () => {
    const game = await openGame()
    const { guest } = await guestJoins(game.inviteCode)
    expect(
      (await callJson(`/api/sessions/${game.sessionId}/cancel`, guest, "POST"))
        .status,
    ).toBe(403)

    const cancelled = await callJson<Json>(
      `/api/sessions/${game.sessionId}/cancel`,
      game.host,
      "POST",
    )
    expect(cancelled.body).toEqual({ cancelled: true })
    expect(
      (await callJson(`/api/sessions/${game.sessionId}`, guest)).status,
    ).toBe(404)
    expect(
      await count(
        "SELECT count(*) AS n FROM live_sessions WHERE id = ?1 AND phase = 'finished' AND deleted_at IS NOT NULL",
        game.sessionId,
      ),
    ).toBe(1)
  })
})

describe("the socket", () => {
  async function connect(jar: CookieJar, sessionId: string) {
    const response = await call(`/api/sessions/${sessionId}/socket`, jar, {
      headers: { Upgrade: "websocket" },
    })
    return response
  }

  it("pushes each change as the viewer's snapshot", async () => {
    const game = await openGame()
    const { guest } = await guestJoins(game.inviteCode)

    const response = await connect(guest, game.sessionId)
    expect(response.status).toBe(101)
    const socket = response.webSocket!
    const messages: Json[] = []
    let notify = () => {}
    socket.addEventListener("message", (event) => {
      messages.push(JSON.parse(String(event.data)))
      notify()
    })
    socket.accept()
    const next = (n: number) =>
      new Promise<void>((resolve) => {
        notify = () => messages.length >= n && resolve()
        notify()
      })

    await next(1)
    expect(messages[0]).toMatchObject({
      type: "snapshot",
      snapshot: { session: { phase: "lobby" }, viewerRole: "player" },
    })
    expect(messages[0].snapshot.players[1].isConnected).toBe(true)

    await callJson(`/api/sessions/${game.sessionId}/start`, game.host, "POST")
    await next(2)
    expect(messages[1].snapshot.session.phase).toBe("question_active")
    expect(messages[1].snapshot.currentQuestion.correctOptionId).toBeNull()
    socket.close()
  })

  it("refuses anyone outside the game", async () => {
    const game = await openGame()
    const stranger = new CookieJar()
    await signInAsGuest(stranger)
    expect((await connect(stranger, game.sessionId)).status).toBe(404)
    expect((await connect(new CookieJar(), game.sessionId)).status).toBe(401)
  })
})
