import { ApiError, badRequest, notFound } from "../http"
import { canonicalJson, nowIso } from "../json"
import { isSupportedLocale } from "./read"

// The port of public.save_game(): saves the whole quiz, finished or not, and
// creates it on the first call with the id the builder chose.
//
// It differs in how it writes. It reads the stored quiz once and writes only
// the rows that changed, because autosave runs often and D1 on the free plan
// allows 100k row writes a day. All writes go in one batch, which D1 runs as
// one transaction.

type Row = Record<string, unknown>
type I18nMap = Record<string, unknown>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Rows that change position move through this range first: SQLite checks the
// UNIQUE (parent, position) indexes per statement and cannot defer them.
const PARKED = 1_000_000

export interface SaveGameRequest {
  game: unknown
  baseRevision?: number | null
  editorId?: string | null
}

interface SectionPlan {
  id: string
  position: number
  title: string
  title_i18n: string
  intermission_mode: string
  intermission_seconds: number | null
}

interface QuestionPlan {
  id: string
  section_id: string
  position: number
  prompt: string
  prompt_i18n: string
  duration_seconds: number
  points: number
  correct_option_id: string | null
  media: string | null
  reveal_media: string | null
  reveal_text: string | null
  reveal_text_i18n: string
}

interface OptionPlan {
  id: string
  question_id: string
  position: number
  text: string
  text_i18n: string
}

const invalid = (message: string) => new ApiError(400, "invalid_quiz", message)

function asObject(value: unknown, what: string): Row {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw invalid(`${what} must be a JSON object`)
  }
  return value as Row
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}

function id(value: unknown, what: string): string {
  if (value === undefined || value === null || value === "") {
    return crypto.randomUUID()
  }
  if (typeof value !== "string" || !UUID.test(value)) {
    throw invalid(`${what} id must be a uuid`)
  }
  return value.toLowerCase()
}

// `value ?? fallback`, but a value that is not a whole number is refused, as
// the Postgres ::integer cast refused it.
function integer(value: unknown, fallback: number, what: string): number {
  if (value === undefined || value === null || value === "") return fallback
  const parsed = typeof value === "string" ? Number(value) : value
  if (typeof parsed !== "number" || !Number.isInteger(parsed)) {
    throw invalid(`${what} must be a whole number`)
  }
  return parsed
}

function between(value: number, min: number, max: number, message: string) {
  if (value < min || value > max) throw invalid(message)
  return value
}

// public.validate_i18n_map(): translations keyed by the other locales, each
// null or { text, source_hash }.
function i18n(value: unknown, primaryLocale: string, field: string): string {
  if (value === undefined || value === null) return "{}"
  const map = asObject(value, `${field} translations`) as I18nMap
  for (const [locale, entry] of Object.entries(map)) {
    if (!isSupportedLocale(locale)) {
      throw invalid(`Unsupported translation locale for ${field}: ${locale}`)
    }
    if (locale === primaryLocale) {
      throw invalid(
        `${field} translations cannot include the primary locale: ${locale}`,
      )
    }
    if (entry === null) continue
    const item = entry as Row
    if (
      typeof entry !== "object" ||
      typeof item.text !== "string" ||
      typeof item.source_hash !== "string"
    ) {
      throw invalid(`${field} translation entries must be {text, source_hash}`)
    }
  }
  return canonicalJson(map)
}

// The playable URL is minted per viewer and expires; only the path is kept.
function media(value: unknown): string | null {
  if (value === undefined || value === null) return null
  if (typeof value === "object" && !Array.isArray(value)) {
    const stored = { ...(value as Row) }
    delete stored.publicUrl
    return canonicalJson(stored)
  }
  return canonicalJson(value)
}

// Stored JSON text in canonical form, so it compares with a planned value.
function storedJson(value: unknown): string | null {
  return value === null || value === undefined
    ? null
    : canonicalJson(JSON.parse(String(value)))
}

function changed<T extends object>(plan: T, existing: Row, json: string[]) {
  return Object.entries(plan).some(([key, value]) => {
    const stored = json.includes(key)
      ? storedJson(existing[key])
      : existing[key]
    return (stored ?? null) !== (value ?? null)
  })
}

function insert(table: string, row: object) {
  const columns = Object.keys(row)
  return {
    sql: `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns
      .map((_, index) => `?${index + 1}`)
      .join(", ")})`,
    values: Object.values(row),
  }
}

function update(table: string, rowId: string, row: object) {
  const columns = Object.keys(row)
  return {
    sql: `UPDATE ${table} SET ${columns
      .map((column, index) => `${column} = ?${index + 1}`)
      .join(", ")} WHERE id = ?${columns.length + 1}`,
    values: [...Object.values(row), rowId],
  }
}

export async function saveGame(
  db: D1Database,
  ownerId: string,
  gameId: string,
  request: SaveGameRequest,
): Promise<{ id: string; revision: number }> {
  if (!UUID.test(gameId)) throw badRequest("Game id must be a uuid")
  gameId = gameId.toLowerCase()
  const input = asObject(request.game, "Game")
  const baseRevision = request.baseRevision ?? null
  const editorId =
    request.editorId === undefined || request.editorId === null
      ? null
      : id(request.editorId, "Editor")

  const title = text(input.title)
  if (!title) throw invalid("Game title is required")
  const sectionsInput = input.sections ?? []
  if (!Array.isArray(sectionsInput)) {
    throw invalid("Sections must be a JSON array")
  }

  // ------------------------------------------------------ read what exists
  const [gameRows, liveRows, sectionRows, questionRows, optionRows] =
    await db.batch<Row>([
      db.prepare("SELECT * FROM games WHERE id = ?1").bind(gameId),
      db
        .prepare(
          `SELECT 1 FROM live_sessions
           WHERE game_id = ?1 AND phase <> 'finished' LIMIT 1`,
        )
        .bind(gameId),
      db.prepare("SELECT * FROM game_sections WHERE game_id = ?1").bind(gameId),
      db.prepare("SELECT * FROM questions WHERE game_id = ?1").bind(gameId),
      db
        .prepare(
          `SELECT o.* FROM question_options o
           JOIN questions q ON q.id = o.question_id WHERE q.game_id = ?1`,
        )
        .bind(gameId),
    ])
  const existing = gameRows.results[0]

  if (existing) {
    if (existing.owner_id !== ownerId || existing.deleted_at !== null) {
      throw notFound("Game not found or not owned by current user")
    }
    if (
      baseRevision !== null &&
      baseRevision !== existing.revision &&
      (editorId === null || existing.last_editor_id !== editorId)
    ) {
      throw conflict()
    }
    if (liveRows.results.length) throw liveGame()
  } else if ((baseRevision ?? 0) !== 0) {
    // The builder saved it before, so it was deleted since.
    throw notFound("Game not found or not owned by current user")
  }

  // ------------------------------------------------- the game's own fields
  const primaryLocale =
    text(input.primaryLocale) || String(existing?.primary_locale ?? "en")
  if (!isSupportedLocale(primaryLocale)) {
    throw invalid(`Unsupported locale: ${primaryLocale}`)
  }
  const titleI18n =
    input.titleI18n === undefined
      ? (storedJson(existing?.title_i18n) ?? "{}")
      : i18n(input.titleI18n, primaryLocale, "game title")
  const coverKey =
    "coverKey" in input
      ? ((input.coverKey as string | null) ?? null)
      : ((existing?.cover_key as string | null) ?? null)
  const defaultPoints = between(
    integer(
      input.defaultQuestionPoints,
      Number(existing?.default_question_points ?? 1),
      "Default question points",
    ),
    1,
    10,
    "Default question points must be between 1 and 10",
  )
  const defaultIntermission = between(
    integer(
      input.defaultSectionIntermissionSeconds,
      Number(existing?.default_section_intermission_seconds ?? 10),
      "Default section intermission",
    ),
    0,
    300,
    "Default section intermission must be between 0 and 300 seconds",
  )
  const defaultReveal = between(
    integer(
      input.defaultAnswerRevealSeconds,
      Number(existing?.default_answer_reveal_seconds ?? 5),
      "Default answer reveal",
    ),
    1,
    300,
    "Default answer reveal must be between 1 and 300 seconds",
  )
  const manualAdvance =
    typeof input.manualQuestionAdvance === "boolean"
      ? input.manualQuestionAdvance
      : Boolean(existing?.manual_question_advance)

  // ------------------------------------------------- the planned contents
  const sections: SectionPlan[] = []
  const questions: QuestionPlan[] = []
  const options: OptionPlan[] = []

  for (const rawSection of sectionsInput) {
    const section = asObject(rawSection, "Section")
    // A round with no questions is not stored. The builder adds it again
    // with its first question.
    if (!Array.isArray(section.questions) || !section.questions.length) {
      continue
    }

    const sectionTitle = text(section.title)
    if (!sectionTitle) throw invalid("Section title is required")
    const mode = text(section.intermissionMode) || "inherit"
    if (!["inherit", "timer", "manual"].includes(mode)) {
      throw invalid(`Invalid section intermission mode: ${mode}`)
    }
    let seconds: number | null = null
    if (mode === "timer") {
      const value = integer(section.intermissionSeconds, -1, "Intermission")
      seconds = between(
        value,
        0,
        300,
        "Section intermission seconds must be between 0 and 300",
      )
    }

    const sectionId = id(section.id, "Section")
    sections.push({
      id: sectionId,
      position: sections.length,
      title: sectionTitle,
      title_i18n: i18n(section.titleI18n, primaryLocale, "section title"),
      intermission_mode: mode,
      intermission_seconds: seconds,
    })

    for (const rawQuestion of section.questions) {
      const question = asObject(rawQuestion, "Question")
      if (!Array.isArray(question.options) || question.options.length !== 4) {
        throw invalid("Each question must include exactly four options")
      }

      const questionId = id(question.id, "Question")
      const optionIds = question.options.map((option) =>
        id(asObject(option, "Option").id, "Option"),
      )
      question.options.forEach((option, index) => {
        options.push({
          id: optionIds[index],
          question_id: questionId,
          position: index,
          text: text((option as Row).text),
          text_i18n: i18n(
            (option as Row).textI18n,
            primaryLocale,
            "question option",
          ),
        })
      })

      // A right answer that is not one of this question's answers is none.
      const correct =
        typeof question.correctOptionId === "string"
          ? question.correctOptionId.toLowerCase()
          : null

      questions.push({
        id: questionId,
        section_id: sectionId,
        position: questions.length,
        prompt: text(question.prompt),
        prompt_i18n: i18n(
          question.promptI18n,
          primaryLocale,
          "question prompt",
        ),
        duration_seconds: between(
          integer(question.durationSeconds, 20, "Question time"),
          5,
          300,
          "Question time must be between 5 and 300 seconds",
        ),
        points: between(
          integer(question.points, defaultPoints, "Question points"),
          1,
          10,
          "Question points must be between 1 and 10",
        ),
        correct_option_id:
          correct && optionIds.includes(correct) ? correct : null,
        media: media(question.media),
        reveal_media: media(question.revealMedia),
        reveal_text: text(question.revealText) || null,
        reveal_text_i18n: i18n(
          question.revealTextI18n,
          primaryLocale,
          "question reveal text",
        ),
      })
    }
  }

  const unique = (ids: string[], what: string) => {
    if (new Set(ids).size !== ids.length) throw invalid(`Duplicate ${what} id`)
  }
  unique(
    sections.map((section) => section.id),
    "section",
  )
  unique(
    questions.map((question) => question.id),
    "question",
  )
  unique(
    options.map((option) => option.id),
    "option",
  )

  // Ids the request reuses from another quiz, or an option moved between
  // questions, are refused as Postgres refused them.
  const [foreignSections, foreignQuestions, foreignOptions] =
    await db.batch<Row>([
      db
        .prepare(
          `SELECT id FROM game_sections
           WHERE id IN (SELECT value FROM json_each(?1)) AND game_id <> ?2`,
        )
        .bind(JSON.stringify(sections.map((section) => section.id)), gameId),
      db
        .prepare(
          `SELECT id FROM questions
           WHERE id IN (SELECT value FROM json_each(?1)) AND game_id <> ?2`,
        )
        .bind(JSON.stringify(questions.map((question) => question.id)), gameId),
      db
        .prepare(
          `SELECT id, question_id FROM question_options
           WHERE id IN (SELECT value FROM json_each(?1))`,
        )
        .bind(JSON.stringify(options.map((option) => option.id))),
    ])
  if (foreignSections.results.length) {
    throw invalid("Section belongs to another quiz")
  }
  if (foreignQuestions.results.length) {
    throw invalid("Question belongs to another quiz")
  }
  const plannedQuestionOf = new Map(
    options.map((option) => [option.id, option.question_id]),
  )
  if (
    foreignOptions.results.some(
      (row) => plannedQuestionOf.get(String(row.id)) !== row.question_id,
    )
  ) {
    throw invalid("Option belongs to another question")
  }

  // ---------------------------------------------------- the write batch
  const now = nowIso()
  // Marks this save on the game row; the check below aborts the whole batch
  // if another save wrote the game after this one read it.
  const saveMark = crypto.randomUUID()
  const statements: { sql: string; values: unknown[] }[] = []
  const add = (sql: string, ...values: unknown[]) =>
    statements.push({ sql, values })

  const gameFields = {
    title,
    title_i18n: titleI18n,
    cover_key: coverKey,
    primary_locale: primaryLocale,
    default_question_points: defaultPoints,
    default_section_intermission_seconds: defaultIntermission,
    default_answer_reveal_seconds: defaultReveal,
    manual_question_advance: manualAdvance ? 1 : 0,
  }
  const revision = Number(existing?.revision ?? 0) + 1

  if (existing) {
    const write = update("games", gameId, {
      ...gameFields,
      revision,
      last_editor_id: saveMark,
      updated_at: now,
    })
    add(
      `${write.sql} AND revision = ?${write.values.length + 1}`,
      ...write.values,
      existing.revision,
    )
    // revision >= 0 is a CHECK: setting -1 makes D1 roll the batch back.
    add(
      `UPDATE games SET revision = -1
       WHERE id = ?1 AND last_editor_id IS NOT ?2`,
      gameId,
      saveMark,
    )
  } else {
    const write = insert("games", {
      id: gameId,
      owner_id: ownerId,
      ...gameFields,
      revision,
      last_editor_id: saveMark,
      created_at: now,
      updated_at: now,
    })
    add(write.sql, ...write.values)
  }

  const existingSections = new Map(
    sectionRows.results.map((row) => [String(row.id), row]),
  )
  const existingQuestions = new Map(
    questionRows.results.map((row) => [String(row.id), row]),
  )
  const existingOptions = new Map(
    optionRows.results.map((row) => [String(row.id), row]),
  )
  const keptSections = new Set(sections.map((section) => section.id))
  const keptQuestions = new Set(questions.map((question) => question.id))
  const keptOptions = new Set(options.map((option) => option.id))

  // 1. What the host removed. Answers to a removed question go with it.
  const removedQuestions = [...existingQuestions.keys()].filter(
    (questionId) => !keptQuestions.has(questionId),
  )
  const removedOptions = [...existingOptions.entries()]
    .filter(
      ([optionId, row]) =>
        !keptOptions.has(optionId) &&
        keptQuestions.has(String(row.question_id)),
    )
    .map(([optionId]) => optionId)
  const removedSections = [...existingSections.keys()].filter(
    (sectionId) => !keptSections.has(sectionId),
  )
  if (removedQuestions.length) {
    add(
      "DELETE FROM questions WHERE id IN (SELECT value FROM json_each(?1))",
      JSON.stringify(removedQuestions),
    )
  }
  if (removedOptions.length) {
    add(
      "DELETE FROM question_options WHERE id IN (SELECT value FROM json_each(?1))",
      JSON.stringify(removedOptions),
    )
  }

  // 2. Rows that move, and rounds about to go, step out of the way.
  const park = (table: string, ids: string[]) => {
    if (!ids.length) return
    add(
      `UPDATE ${table} SET position = position + ${PARKED}
       WHERE id IN (SELECT value FROM json_each(?1))`,
      JSON.stringify(ids),
    )
  }
  park("game_sections", [
    ...sections
      .filter((section) => {
        const row = existingSections.get(section.id)
        return row && row.position !== section.position
      })
      .map((section) => section.id),
    ...removedSections,
  ])
  park(
    "questions",
    questions
      .filter((question) => {
        const row = existingQuestions.get(question.id)
        return row && row.position !== question.position
      })
      .map((question) => question.id),
  )
  park(
    "question_options",
    options
      .filter((option) => {
        const row = existingOptions.get(option.id)
        return row && row.position !== option.position
      })
      .map((option) => option.id),
  )

  // 3. New and changed rows, parents first. The correct answer may point at
  //    an option written later in the batch: that key is checked at commit.
  for (const section of sections) {
    const row = existingSections.get(section.id)
    const { id: sectionId, ...fields } = section
    if (!row) {
      const write = insert("game_sections", {
        ...section,
        game_id: gameId,
        created_at: now,
        updated_at: now,
      })
      add(write.sql, ...write.values)
    } else if (changed(fields, row, ["title_i18n"])) {
      const write = update("game_sections", sectionId, {
        ...fields,
        updated_at: now,
      })
      add(write.sql, ...write.values)
    }
  }

  const questionJson = [
    "prompt_i18n",
    "media",
    "reveal_media",
    "reveal_text_i18n",
  ]
  for (const question of questions) {
    const row = existingQuestions.get(question.id)
    const { id: questionId, ...fields } = question
    if (!row) {
      const write = insert("questions", {
        ...question,
        game_id: gameId,
        created_at: now,
      })
      add(write.sql, ...write.values)
    } else if (changed(fields, row, questionJson)) {
      const write = update("questions", questionId, fields)
      add(write.sql, ...write.values)
    }
  }

  for (const option of options) {
    const row = existingOptions.get(option.id)
    const { id: optionId, ...fields } = option
    if (!row) {
      const write = insert("question_options", option)
      add(write.sql, ...write.values)
    } else if (changed(fields, row, ["text_i18n"])) {
      const write = update("question_options", optionId, fields)
      add(write.sql, ...write.values)
    }
  }

  // 4. Rounds left empty. Their questions were removed or moved above.
  if (removedSections.length) {
    add(
      "DELETE FROM game_sections WHERE id IN (SELECT value FROM json_each(?1))",
      JSON.stringify(removedSections),
    )
  }

  add("UPDATE games SET last_editor_id = ?1 WHERE id = ?2", editorId, gameId)

  try {
    await db.batch(
      statements.map(({ sql, values }) => db.prepare(sql).bind(...values)),
    )
  } catch (error) {
    throw await explainFailure(db, gameId, Boolean(existing), error)
  }

  return { id: gameId, revision }
}

const conflict = () =>
  new ApiError(409, "quiz_changed", "This quiz was changed in another window.")

const liveGame = () =>
  new ApiError(
    409,
    "quiz_in_live_game",
    "This quiz is in a live game. End the game before you save changes.",
  )

// The batch rolled back. Another save, or a game that started meanwhile, is
// the usual cause; anything else is a constraint the checks above missed.
async function explainFailure(
  db: D1Database,
  gameId: string,
  existed: boolean,
  error: unknown,
): Promise<Error> {
  const message = error instanceof Error ? error.message : String(error)
  const live = await db
    .prepare(
      `SELECT 1 FROM live_sessions
       WHERE game_id = ?1 AND phase <> 'finished' LIMIT 1`,
    )
    .bind(gameId)
    .first()
  if (live) return liveGame()
  if (
    /games\.revision|revision >= 0/.test(message) ||
    (!existed && /UNIQUE constraint failed: games\.id/.test(message))
  ) {
    return conflict()
  }
  if (/CHECK constraint failed/.test(message)) {
    return invalid(message.replace(/^.*CHECK constraint failed: ?/, ""))
  }
  return error instanceof Error ? error : new Error(message)
}
