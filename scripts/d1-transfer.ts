// Shared rules for copying production data from Supabase Postgres to D1:
// which tables move, how each column converts, and how a row is compared after
// the copy. export-supabase.ts, import-d1.ts and verify-d1.ts all use this, so
// the import and the check can never disagree about a value.

export type ColumnKind =
  | "text"
  | "int"
  | "bool"
  | "json"
  | "timestamp"
  | "date"
  | "days"

export type Column = {
  name: string
  kind: ColumnKind
  // The Postgres column, when its name differs.
  source?: string
}

export type TableSpec = {
  source: string
  target: string
  key: string[]
  columns: Column[]
}

type Row = Record<string, unknown>

const text = (name: string): Column => ({ name, kind: "text" })
const int = (name: string): Column => ({ name, kind: "int" })
const bool = (name: string): Column => ({ name, kind: "bool" })
const json = (name: string): Column => ({ name, kind: "json" })
const ts = (name: string): Column => ({ name, kind: "timestamp" })

// In foreign-key order. The import also defers foreign keys, but this order
// keeps a partial run readable.
export const TABLES: TableSpec[] = [
  {
    source: "private.plan_definitions",
    target: "plan_definitions",
    key: ["plan_key"],
    columns: [
      text("plan_key"),
      int("max_active_rooms_per_account"),
      int("max_players_per_room"),
      bool("is_active"),
      ts("created_at"),
      int("max_storage_bytes"),
    ],
  },
  {
    source: "private.question_type_catalog",
    target: "question_type_catalog",
    key: ["type_key"],
    columns: [
      text("type_key"),
      text("label"),
      bool("is_enabled"),
      ts("created_at"),
    ],
  },
  {
    source: "private.game_mode_catalog",
    target: "game_mode_catalog",
    key: ["mode_key"],
    columns: [
      text("mode_key"),
      text("label"),
      bool("is_enabled"),
      ts("created_at"),
    ],
  },
  {
    source: "private.retention_settings",
    target: "retention_settings",
    key: ["job_key"],
    columns: [
      text("job_key"),
      bool("is_armed"),
      { name: "retain_days", kind: "days", source: "retain_interval" },
      ts("updated_at"),
    ],
  },
  {
    source: "private.retention_runs",
    target: "retention_runs",
    key: ["id"],
    columns: [
      text("id"),
      text("job_key"),
      ts("ran_at"),
      bool("was_armed"),
      int("matched_count"),
      json("sample"),
    ],
  },
  {
    source: "private.account_plan_assignments",
    target: "account_plan_assignments",
    key: ["account_id"],
    columns: [
      text("account_id"),
      text("plan_key"),
      ts("assigned_at"),
      ts("expires_at"),
    ],
  },
  {
    source: "private.usage_counters",
    target: "usage_counters",
    key: ["account_id", "period_start", "counter_key"],
    columns: [
      text("account_id"),
      { name: "period_start", kind: "date" },
      text("counter_key"),
      int("value"),
    ],
  },
  {
    source: "private.invite_lookup_attempts",
    target: "invite_lookup_attempts",
    key: ["user_id"],
    columns: [
      text("user_id"),
      ts("window_started_at"),
      int("attempts"),
      ts("updated_at"),
    ],
  },
  {
    source: "private.translation_quota_windows",
    target: "translation_quota_windows",
    key: ["user_id"],
    columns: [
      text("user_id"),
      ts("window_started_at"),
      int("requests"),
      ts("updated_at"),
    ],
  },
  {
    source: "public.games",
    target: "games",
    key: ["id"],
    columns: [
      text("id"),
      text("owner_id"),
      text("title"),
      ts("created_at"),
      ts("updated_at"),
      int("default_question_points"),
      int("default_section_intermission_seconds"),
      text("primary_locale"),
      json("title_i18n"),
      int("default_answer_reveal_seconds"),
      bool("manual_question_advance"),
      ts("deleted_at"),
      text("cover_key"),
      int("revision"),
      text("last_editor_id"),
    ],
  },
  {
    source: "public.game_sections",
    target: "game_sections",
    key: ["id"],
    columns: [
      text("id"),
      text("game_id"),
      int("position"),
      text("title"),
      ts("created_at"),
      ts("updated_at"),
      text("intermission_mode"),
      int("intermission_seconds"),
      json("title_i18n"),
    ],
  },
  {
    source: "public.questions",
    target: "questions",
    key: ["id"],
    columns: [
      text("id"),
      text("game_id"),
      int("position"),
      text("prompt"),
      int("duration_seconds"),
      text("correct_option_id"),
      json("media"),
      ts("created_at"),
      json("reveal_media"),
      text("reveal_text"),
      text("section_id"),
      int("points"),
      json("prompt_i18n"),
      json("reveal_text_i18n"),
    ],
  },
  {
    source: "public.question_options",
    target: "question_options",
    key: ["id"],
    columns: [
      text("id"),
      text("question_id"),
      int("position"),
      text("text"),
      json("text_i18n"),
    ],
  },
  {
    source: "public.game_versions",
    target: "game_versions",
    key: ["id"],
    columns: [
      text("id"),
      text("game_id"),
      int("revision"),
      text("state"),
      text("game_mode"),
      json("content"),
      ts("sealed_at"),
      ts("created_at"),
      ts("updated_at"),
    ],
  },
  {
    source: "public.media_assets",
    target: "media_assets",
    key: ["id"],
    columns: [
      text("id"),
      text("owner_id"),
      text("bucket_id"),
      text("object_path"),
      text("status"),
      ts("scheduled_for_deletion_at"),
      ts("created_at"),
      ts("updated_at"),
      int("size_bytes"),
    ],
  },
  {
    source: "public.live_sessions",
    target: "live_sessions",
    key: ["id"],
    columns: [
      text("id"),
      text("game_id"),
      text("title"),
      text("invite_code"),
      text("host_player_id"),
      text("phase"),
      int("current_question_index"),
      ts("question_started_at"),
      ts("question_ends_at"),
      text("created_by"),
      ts("created_at"),
      ts("updated_at"),
      int("part_index"),
      int("part_count"),
      ts("phase_started_at"),
      ts("phase_ends_at"),
      ts("paused_at"),
      int("pause_remaining_ms"),
      int("current_part_start_index"),
      int("current_part_end_index"),
      ts("finished_at"),
      text("game_version_id"),
      ts("deleted_at"),
      int("phase_revision"),
    ],
  },
  {
    source: "public.session_players",
    target: "session_players",
    key: ["id"],
    columns: [
      text("id"),
      text("session_id"),
      text("auth_user_id"),
      text("display_name"),
      text("role"),
      bool("is_connected"),
      ts("joined_at"),
      ts("last_seen_at"),
      int("score"),
      text("avatar_key"),
      text("avatar_asset_id"),
    ],
  },
  {
    source: "public.answer_submissions",
    target: "answer_submissions",
    key: ["id"],
    columns: [
      text("id"),
      text("session_id"),
      text("question_id"),
      text("player_id"),
      text("option_id"),
      ts("submitted_at"),
      bool("is_correct"),
      int("awarded_points"),
      int("part_index"),
    ],
  },
  {
    source: "public.session_results",
    target: "session_results",
    key: ["id"],
    columns: [
      text("id"),
      text("session_id"),
      json("leaderboard"),
      ts("created_at"),
    ],
  },
]

// Better Auth tables, built from auth.users and auth.identities.
export const USER_TABLE: TableSpec = {
  source: "auth.users",
  target: "user",
  key: ["id"],
  columns: [
    text("id"),
    text("name"),
    text("email"),
    bool("emailVerified"),
    text("image"),
    ts("createdAt"),
    ts("updatedAt"),
    bool("isAnonymous"),
  ],
}

export const ACCOUNT_TABLE: TableSpec = {
  source: "auth.identities",
  target: "account",
  key: ["id"],
  columns: [
    text("id"),
    text("accountId"),
    text("providerId"),
    text("userId"),
    ts("createdAt"),
    ts("updatedAt"),
  ],
}

// Session-scoped Better Auth tables: emptied on reset, never copied.
const AUTH_RUNTIME_TABLES = ["session", "verification"]

export const ALL_TARGETS: TableSpec[] = [
  TABLES[0],
  TABLES[1],
  TABLES[2],
  TABLES[3],
  TABLES[4],
  USER_TABLE,
  ACCOUNT_TABLE,
  ...TABLES.slice(5),
]

export type AuthUser = {
  id: string
  email: string | null
  is_anonymous: boolean
  email_confirmed_at: string | null
  raw_user_meta_data: Record<string, unknown> | null
  created_at: string
  updated_at: string | null
}

export type AuthIdentity = {
  id: string
  user_id: string
  provider: string
  provider_id: string
  created_at: string | null
  updated_at: string | null
}

export type ExportData = {
  exportedAt: string
  tables: Record<string, Row[]>
  authUsers: AuthUser[]
  authIdentities: AuthIdentity[]
}

const ANONYMOUS_EMAIL_DOMAIN = "anonymous.invalid"

function metaString(meta: Record<string, unknown> | null, key: string) {
  const value = meta?.[key]
  return typeof value === "string" && value.trim() ? value.trim() : null
}

// Every account keeps its Supabase id, so games.owner_id and every other
// reference stay valid. Guests get a placeholder email: Better Auth requires
// one, and they can never sign in with it.
export function toBetterAuthUser(user: AuthUser): Row {
  const meta = user.raw_user_meta_data
  const email = user.email?.trim().toLowerCase() || null
  const isAnonymous = user.is_anonymous || !email
  const name =
    metaString(meta, "full_name") ??
    metaString(meta, "name") ??
    (isAnonymous ? "Anonymous" : email!.split("@")[0])

  return {
    id: user.id,
    name,
    email: isAnonymous ? `anon-${user.id}@${ANONYMOUS_EMAIL_DOMAIN}` : email,
    emailVerified: !isAnonymous && user.email_confirmed_at !== null,
    image: metaString(meta, "avatar_url") ?? metaString(meta, "picture"),
    createdAt: user.created_at,
    updatedAt: user.updated_at ?? user.created_at,
    isAnonymous,
  }
}

// Only Google identities become accounts. `accountId` is the Google subject,
// which is what Better Auth looks up on a Google sign-in. Email identities need
// no row: those users sign in with Google and are linked by verified email.
export function toBetterAuthAccounts(identities: AuthIdentity[]): Row[] {
  return identities
    .filter((identity) => identity.provider === "google")
    .map((identity) => ({
      id: identity.id,
      accountId: identity.provider_id,
      providerId: "google",
      userId: identity.user_id,
      createdAt: identity.created_at ?? new Date(0).toISOString(),
      updatedAt:
        identity.updated_at ?? identity.created_at ?? new Date(0).toISOString(),
    }))
}

export function parseDays(value: unknown): number {
  if (typeof value !== "string") {
    throw new Error(`Expected an interval string, got ${JSON.stringify(value)}`)
  }
  const match = /^(\d+) days?$/.exec(value.trim())
  if (!match)
    throw new Error(`Interval "${value}" is not a whole number of days`)
  return Number(match[1])
}

// Postgres gives microseconds; D1 stores what toISOString() writes.
export function toIsoTimestamp(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error(`Expected a timestamp string, got ${JSON.stringify(value)}`)
  }
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw new Error(`Bad timestamp "${value}"`)
  return date.toISOString()
}

// Stable JSON: object keys sorted, so equal documents compare equal.
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value))
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys((value as Row)[key])]),
    )
  }
  return value
}

export type D1Value = string | number | null

export function convertValue(column: Column, value: unknown): D1Value {
  if (value === null || value === undefined) return null

  switch (column.kind) {
    case "text":
      if (typeof value !== "string") {
        throw new Error(`${column.name}: expected text, got ${typeof value}`)
      }
      return value
    case "int":
      if (typeof value === "number" && Number.isInteger(value)) return value
      if (typeof value === "string" && /^-?\d+$/.test(value))
        return Number(value)
      throw new Error(
        `${column.name}: expected an integer, got ${JSON.stringify(value)}`,
      )
    case "bool":
      if (typeof value !== "boolean") {
        throw new Error(
          `${column.name}: expected a boolean, got ${JSON.stringify(value)}`,
        )
      }
      return value ? 1 : 0
    case "json":
      return canonicalJson(
        typeof value === "string" ? JSON.parse(value) : value,
      )
    case "timestamp":
      return toIsoTimestamp(value)
    case "date":
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new Error(
          `${column.name}: expected YYYY-MM-DD, got ${JSON.stringify(value)}`,
        )
      }
      return value
    case "days":
      return parseDays(value)
  }
}

export function convertRow(spec: TableSpec, row: Row): D1Value[] {
  return spec.columns.map((column) =>
    convertValue(column, row[column.source ?? column.name]),
  )
}

// The rows each D1 table must hold after the copy, keyed by table.
export function expectedRows(data: ExportData): Map<string, D1Value[][]> {
  const result = new Map<string, D1Value[][]>()

  for (const spec of ALL_TARGETS) {
    let rows: Row[]
    if (spec === USER_TABLE) rows = data.authUsers.map(toBetterAuthUser)
    else if (spec === ACCOUNT_TABLE)
      rows = toBetterAuthAccounts(data.authIdentities)
    else {
      const source = data.tables[spec.source]
      if (!source) throw new Error(`Export has no rows for ${spec.source}`)
      rows = source
    }

    result.set(
      spec.target,
      sortByKey(
        spec,
        rows.map((row) => convertRow(spec, row)),
      ),
    )
  }

  return result
}

function sortByKey(spec: TableSpec, rows: D1Value[][]): D1Value[][] {
  const keyIndexes = spec.key.map((name) =>
    spec.columns.findIndex((column) => column.name === name),
  )
  const keyOf = (row: D1Value[]) =>
    keyIndexes.map((index) => String(row[index])).join("\u0000")
  return [...rows].sort((a, b) =>
    keyOf(a) < keyOf(b) ? -1 : keyOf(a) > keyOf(b) ? 1 : 0,
  )
}

export function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}

export function sqlLiteral(value: D1Value): string {
  if (value === null) return "NULL"
  if (typeof value === "number") return String(value)
  return `'${value.replaceAll("'", "''")}'`
}

// D1 rejects a single statement longer than 100 KB.
export const MAX_STATEMENT_BYTES = 100_000

// Columns that close a foreign-key cycle. The schema declares them DEFERRABLE,
// but a remote `wrangler d1 execute --file` checks every statement at once,
// so they are inserted as NULL and set once the rows they point to exist.
export const CYCLE_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  questions: ["correct_option_id"],
  live_sessions: ["host_player_id"],
}

function cycleUpdates(spec: TableSpec, row: D1Value[]): string[] {
  const where = spec.key
    .map((name) => {
      const index = spec.columns.findIndex((column) => column.name === name)
      return `${quoteIdentifier(name)} = ${sqlLiteral(row[index])}`
    })
    .join(" AND ")
  return (CYCLE_COLUMNS[spec.target] ?? []).flatMap((name) => {
    const value = row[spec.columns.findIndex((column) => column.name === name)]
    return value === null
      ? []
      : [
          `UPDATE ${quoteIdentifier(spec.target)} SET ${quoteIdentifier(name)} = ${sqlLiteral(value)} WHERE ${where};`,
        ]
  })
}

export function buildImportStatements(
  expected: Map<string, D1Value[][]>,
  options: { reset: boolean },
): string[] {
  const statements: string[] = []

  if (options.reset) {
    for (const [table, names] of Object.entries(CYCLE_COLUMNS)) {
      const sets = names
        .map((name) => `${quoteIdentifier(name)} = NULL`)
        .join(", ")
      statements.push(`UPDATE ${quoteIdentifier(table)} SET ${sets};`)
    }
    for (const table of AUTH_RUNTIME_TABLES) {
      statements.push(`DELETE FROM ${quoteIdentifier(table)};`)
    }
    for (const spec of [...ALL_TARGETS].reverse()) {
      statements.push(`DELETE FROM ${quoteIdentifier(spec.target)};`)
    }
  }

  const updates: string[] = []
  for (const spec of ALL_TARGETS) {
    const columns = spec.columns
      .map((column) => quoteIdentifier(column.name))
      .join(", ")
    const deferred = new Set(CYCLE_COLUMNS[spec.target] ?? [])
    for (const row of expected.get(spec.target) ?? []) {
      const values = row.map((value, index) =>
        deferred.has(spec.columns[index].name) ? "NULL" : sqlLiteral(value),
      )
      updates.push(...cycleUpdates(spec, row))
      const statement = `INSERT INTO ${quoteIdentifier(spec.target)} (${columns}) VALUES (${values.join(", ")});`
      const bytes = new TextEncoder().encode(statement).length
      if (bytes > MAX_STATEMENT_BYTES) {
        throw new Error(
          `A row of ${spec.target} needs a ${bytes}-byte statement; D1 allows ${MAX_STATEMENT_BYTES}.`,
        )
      }
      statements.push(statement)
    }
  }

  return [...statements, ...updates]
}

export function buildImportSql(
  expected: Map<string, D1Value[][]>,
  options: { reset: boolean },
): string {
  return `${buildImportStatements(expected, options).join("\n")}\n`
}

export function selectSql(spec: TableSpec): string {
  const columns = spec.columns
    .map((column) => quoteIdentifier(column.name))
    .join(", ")
  const order = spec.key.map(quoteIdentifier).join(", ")
  return `SELECT ${columns} FROM ${quoteIdentifier(spec.target)} ORDER BY ${order}`
}

// Normalises a row read back from D1 the same way convertValue() wrote it.
export function normalizeD1Row(spec: TableSpec, row: Row): D1Value[] {
  return spec.columns.map((column) => {
    const value = row[column.name]
    if (value === null || value === undefined) return null
    if (column.kind === "json") return canonicalJson(JSON.parse(String(value)))
    return value as D1Value
  })
}

// Web Crypto, so the same code runs in Node scripts and in workerd tests.
export async function tableHash(rows: D1Value[][]): Promise<string> {
  const text = rows.map((row) => `${JSON.stringify(row)}\n`).join("")
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  )
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
}

export type TableDiff = {
  table: string
  expected: number
  actual: number
  missing: string[]
  unexpected: string[]
  changed: string[]
}

export function diffTable(
  spec: TableSpec,
  expected: D1Value[][],
  actual: D1Value[][],
): TableDiff {
  const keyIndexes = spec.key.map((name) =>
    spec.columns.findIndex((column) => column.name === name),
  )
  const keyOf = (row: D1Value[]) =>
    keyIndexes.map((index) => String(row[index])).join("/")
  const actualByKey = new Map(actual.map((row) => [keyOf(row), row]))
  const expectedKeys = new Set(expected.map(keyOf))
  const diff: TableDiff = {
    table: spec.target,
    expected: expected.length,
    actual: actual.length,
    missing: [],
    unexpected: [],
    changed: [],
  }

  for (const row of expected) {
    const key = keyOf(row)
    const found = actualByKey.get(key)
    if (!found) diff.missing.push(key)
    else if (JSON.stringify(found) !== JSON.stringify(row))
      diff.changed.push(key)
  }
  for (const key of actualByKey.keys()) {
    if (!expectedKeys.has(key)) diff.unexpected.push(key)
  }

  return diff
}

export function isClean(diff: TableDiff): boolean {
  return (
    diff.missing.length === 0 &&
    diff.unexpected.length === 0 &&
    diff.changed.length === 0
  )
}
