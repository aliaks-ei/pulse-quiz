import { env } from "cloudflare:test"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { fixtureIds } from "../../../scripts/d1-transfer.fixture"
import {
  callJson,
  CookieJar,
  count,
  fakeExternalServices,
  signedInHost,
  signInAsGuest,
} from "./client"
import { importFixture } from "./seed"

// The quiz library routes against the imported fixture: the host owns one
// quiz with one round and one question, and one finished game.

// Response bodies are checked by value; their nested shape is the API's.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- see above
type Json = Record<string, any>

const { GAME, HOST, QUESTION } = fixtureIds
const OTHER_HOST = { sub: "200000000000000000001", email: "family@gmail.com" }

beforeEach(async () => {
  await importFixture()
  fakeExternalServices()
})

afterEach(() => {
  vi.restoreAllMocks()
})

function option(text: string) {
  return { id: crypto.randomUUID(), text, textI18n: {} }
}

function question(prompt: string, correct = 0) {
  const options = [option("A"), option("B"), option("C"), option("D")]
  return {
    id: crypto.randomUUID(),
    prompt,
    promptI18n: {},
    durationSeconds: 20,
    points: 1,
    correctOptionId: options[correct].id,
    media: null,
    revealMedia: null,
    revealText: null,
    revealTextI18n: {},
    options,
  }
}

function quiz(sections: Json[]) {
  return {
    title: "Family quiz",
    coverKey: "family",
    primaryLocale: "en",
    titleI18n: {},
    defaultQuestionPoints: 1,
    defaultSectionIntermissionSeconds: 10,
    defaultAnswerRevealSeconds: 5,
    manualQuestionAdvance: false,
    sections,
  }
}

function round(title: string, questions: Json[]) {
  return {
    id: crypto.randomUUID(),
    title,
    titleI18n: {},
    intermissionMode: "inherit",
    intermissionSeconds: null,
    questions,
  }
}

async function save(
  jar: CookieJar,
  gameId: string,
  game: Json,
  options: Json = {},
) {
  return callJson<Json>(`/api/games/${gameId}`, jar, "PUT", {
    game,
    ...options,
  })
}

describe("access", () => {
  it("needs a signed-in host", async () => {
    const nobody = await callJson<Json>("/api/games/status", new CookieJar())
    const guest = new CookieJar()
    await signInAsGuest(guest)
    const asGuest = await callJson<Json>("/api/games/status", guest)

    expect(nobody.status).toBe(401)
    expect(nobody.body.error.code).toBe("sign_in_required")
    expect(asGuest.status).toBe(403)
    expect(asGuest.body.error.code).toBe("host_sign_in_required")
  })

  it("shows a host only their own quizzes", async () => {
    const other = await signedInHost(OTHER_HOST)

    expect((await callJson<Json[]>("/api/games/status", other)).body).toEqual(
      [],
    )
    expect((await callJson(`/api/games/${GAME}`, other)).status).toBe(404)
    expect(
      (await callJson(`/api/games/${GAME}/trash`, other, "POST")).status,
    ).toBe(404)
  })
})

describe("reading the library", () => {
  it("lists quiz statuses as list_owned_games_with_status did", async () => {
    const host = await signedInHost()
    const { body } = await callJson<Json[]>("/api/games/status", host)

    expect(body).toEqual([
      {
        game_id: GAME,
        title: "Expansion X-mas quiz",
        updated_at: "2026-12-14T10:00:00.123Z",
        question_count: 1,
        active_session_id: null,
        active_invite_code: null,
        active_phase: null,
        active_player_count: 0,
        active_host_connected: null,
        active_session_updated_at: null,
        cover_key: "party",
        // Two answers, not four.
        is_ready: false,
      },
    ])
  })

  it("loads a quiz in the games_with_questions shape", async () => {
    const host = await signedInHost()
    const { body } = await callJson<Json>(`/api/games/${GAME}`, host)

    expect(body.owner_id).toBe(HOST)
    expect(body.manual_question_advance).toBe(true)
    expect(body.title_i18n).toEqual({
      en: "Expansion X-mas quiz",
      ru: "Рождественский квиз",
    })
    expect(body.questions).toHaveLength(1)
    expect(body.questions[0]).toMatchObject({
      id: QUESTION,
      prompt: "Who's on the\nphoto?",
      media: { path: "assets/photo.webp", kind: "image" },
      options: [{ text: "Grandma" }, { text: "Grandpa" }],
    })
    expect(body.sections[0].question_ids).toEqual([QUESTION])
  })

  it("lists finished games with their winner", async () => {
    const host = await signedInHost()
    const { body } = await callJson<Json[]>("/api/past-sessions", host)

    expect(body).toHaveLength(1)
    expect(body[0]).toMatchObject({
      session_id: fixtureIds.SESSION,
      game_id: GAME,
      invite_code: "ABC123",
      phase: "finished",
      player_count: 1,
    })
  })

  it("reports the plan and the storage in use", async () => {
    const host = await signedInHost()
    const { body } = await callJson<Json>("/api/me/entitlements", host)

    expect(body).toEqual({
      planKey: "free",
      maxActiveRoomsPerAccount: 1,
      maxPlayersPerRoom: 10,
      maxStorageBytes: 524288000,
      usedStorageBytes: 123456,
    })
  })
})

describe("saving a quiz", () => {
  it("creates a quiz with the id the builder chose", async () => {
    const host = await signedInHost()
    const gameId = crypto.randomUUID()
    const first = question("Capital of France?", 2)
    const saved = await save(host, gameId, quiz([round("Round 1", [first])]))
    const { body } = await callJson<Json>(`/api/games/${gameId}`, host)

    expect(saved).toEqual({ status: 200, body: { id: gameId, revision: 1 } })
    expect(body.questions[0]).toMatchObject({
      id: first.id,
      prompt: "Capital of France?",
      correct_option_id: first.options[2].id,
    })
    expect(body.questions[0].options.map((o: Json) => o.text)).toEqual([
      "A",
      "B",
      "C",
      "D",
    ])
  })

  it("reorders, moves and removes questions and rounds", async () => {
    const host = await signedInHost()
    const gameId = crypto.randomUUID()
    const [q1, q2, q3] = [question("One"), question("Two"), question("Three")]
    const r1 = round("Round 1", [q1, q2])
    const r2 = round("Round 2", [q3])
    await save(host, gameId, quiz([r1, r2]))

    // Round 2 first, its question joined by "One"; "Two" and Round 1 gone;
    // the answers of "Three" in reverse order.
    q3.options.reverse()
    const result = await save(
      host,
      gameId,
      quiz([{ ...r2, questions: [q3, q1] }]),
      { baseRevision: 1 },
    )
    const { body } = await callJson<Json>(`/api/games/${gameId}`, host)

    expect(result.body).toEqual({ id: gameId, revision: 2 })
    expect(body.sections.map((s: Json) => [s.title, s.question_ids])).toEqual([
      ["Round 2", [q3.id, q1.id]],
    ])
    expect(body.questions[0].options.map((o: Json) => o.text)).toEqual([
      "D",
      "C",
      "B",
      "A",
    ])
    expect(
      await count("SELECT count(*) AS n FROM questions WHERE id = ?", q2.id),
    ).toBe(0)
    expect(
      await count(
        "SELECT count(*) AS n FROM question_options WHERE question_id = ?",
        q2.id,
      ),
    ).toBe(0)
  })

  it("leaves unchanged rows untouched", async () => {
    const host = await signedInHost()
    const gameId = crypto.randomUUID()
    const game = quiz([round("Round 1", [question("One"), question("Two")])])
    await save(host, gameId, game)
    const before = await env.DB.prepare(
      "SELECT id, updated_at FROM game_sections WHERE game_id = ?",
    )
      .bind(gameId)
      .all()

    await new Promise((resolve) => setTimeout(resolve, 5))
    await save(host, gameId, game, { baseRevision: 1 })
    const after = await env.DB.prepare(
      "SELECT id, updated_at FROM game_sections WHERE game_id = ?",
    )
      .bind(gameId)
      .all()

    expect(after.results).toEqual(before.results)
  })

  it("refuses a save based on an older revision from another window", async () => {
    const host = await signedInHost()
    const gameId = crypto.randomUUID()
    const game = quiz([round("Round 1", [question("One")])])
    const editorA = crypto.randomUUID()
    const editorB = crypto.randomUUID()
    await save(host, gameId, game, { editorId: editorA })
    await save(host, gameId, game, { baseRevision: 1, editorId: editorA })

    const stale = await save(host, gameId, game, {
      baseRevision: 1,
      editorId: editorB,
    })
    const sameWindow = await save(host, gameId, game, {
      baseRevision: 1,
      editorId: editorA,
    })

    expect(stale.status).toBe(409)
    expect(stale.body.error.code).toBe("quiz_changed")
    expect(sameWindow.body).toEqual({ id: gameId, revision: 3 })
  })

  it("refuses changes while the quiz is in a live game", async () => {
    const host = await signedInHost()
    await env.DB.prepare(
      "UPDATE live_sessions SET phase = 'lobby' WHERE id = ?",
    )
      .bind(fixtureIds.SESSION)
      .run()
    const { body } = await callJson<Json>(`/api/games/${GAME}`, host)

    const result = await save(host, GAME, {
      title: body.title,
      sections: [],
    })

    expect(result.status).toBe(409)
    expect(result.body.error.code).toBe("quiz_in_live_game")
  })

  it("refuses ids that belong to another quiz", async () => {
    const host = await signedInHost()
    const stolen = { ...question("Mine?"), id: QUESTION }

    const result = await save(
      host,
      crypto.randomUUID(),
      quiz([round("Round 1", [stolen])]),
    )

    expect(result.status).toBe(400)
    expect(result.body.error.message).toBe("Question belongs to another quiz")
  })

  it("validates the quiz as save_game did", async () => {
    const host = await signedInHost()
    const threeAnswers = question("Short")
    threeAnswers.options.pop()

    const noTitle = await save(host, crypto.randomUUID(), {
      ...quiz([]),
      title: " ",
    })
    const badAnswers = await save(
      host,
      crypto.randomUUID(),
      quiz([round("Round 1", [threeAnswers])]),
    )

    expect(noTitle.body.error.message).toBe("Game title is required")
    expect(badAnswers.body.error.message).toBe(
      "Each question must include exactly four options",
    )
  })
})

describe("trash, language and media", () => {
  it("moves a quiz to the trash and back", async () => {
    const host = await signedInHost()

    const trashed = await callJson(`/api/games/${GAME}/trash`, host, "POST")
    const listed = await callJson<Json[]>("/api/games/status", host)
    const restored = await callJson(`/api/games/${GAME}/restore`, host, "POST")

    expect(trashed.body).toEqual({ trashed: true })
    expect(listed.body).toEqual([])
    expect(restored.body).toEqual({ restored: true })
  })

  it("changes the primary language only without translations", async () => {
    const host = await signedInHost()
    const gameId = crypto.randomUUID()
    await save(host, gameId, quiz([round("Round 1", [question("One")])]))

    const plain = await callJson(
      `/api/games/${gameId}/primary-locale`,
      host,
      "PUT",
      { locale: "pl" },
    )
    // The fixture quiz has a translated title.
    const translated = await callJson<Json>(
      `/api/games/${GAME}/primary-locale`,
      host,
      "PUT",
      { locale: "en" },
    )

    expect(plain.status).toBe(204)
    expect(translated.status).toBe(409)
    expect(translated.body.error.code).toBe("translations_present")
  })

  it("schedules unused media for deletion and keeps media in use", async () => {
    const host = await signedInHost()
    await env.DB.prepare(
      `INSERT INTO media_assets (id, owner_id, object_path, status, created_at, updated_at, size_bytes)
       VALUES (?1, ?2, 'assets/unused.webp', 'ready', '2026-12-16T00:00:00.000Z', '2026-12-16T00:00:00.000Z', 1000)`,
    )
      .bind(crypto.randomUUID(), HOST)
      .run()

    const result = await callJson<Json>(
      "/api/media/schedule-deletion",
      host,
      "POST",
      { paths: ["assets/unused.webp", "assets/photo.webp"] },
    )
    const { body } = await callJson<Json>("/api/me/entitlements", host)

    expect(result.body).toEqual({ scheduled: 1 })
    expect(body.usedStorageBytes).toBe(123456)
  })
})
