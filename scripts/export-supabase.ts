import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"

import postgres from "postgres"

import {
  ALL_TARGETS,
  TABLES,
  expectedRows,
  tableHash,
  type AuthIdentity,
  type AuthUser,
  type ExportData,
} from "./d1-transfer"

// Reads every table the Cloudflare app needs from Supabase Postgres, read-only,
// and writes one JSON file per table plus a manifest of row counts and hashes.
// The output holds emails and must never be committed: migration-data/ is
// gitignored.
//
//   SUPABASE_DB_URL=postgresql://... npm run migrate:export
//
// Use the session pooler URI from the Supabase dashboard (Connect), because the
// direct connection is IPv6 only.

const OUTPUT_ROOT = "migration-data"

async function columnsOf(
  sql: postgres.Sql,
  qualified: string,
): Promise<string[]> {
  const [schema, table] = qualified.split(".")
  const rows = await sql<{ column_name: string }[]>`
    select column_name from information_schema.columns
    where table_schema = ${schema} and table_name = ${table}
    order by ordinal_position`
  return rows.map((row) => row.column_name)
}

// A column added in Postgres after this script was written must not be lost
// without anyone noticing, so an unknown column stops the export.
async function assertKnownColumns(sql: postgres.Sql): Promise<void> {
  const problems: string[] = []

  for (const spec of TABLES) {
    const actual = await columnsOf(sql, spec.source)
    if (actual.length === 0) problems.push(`${spec.source}: table not found`)
    const known = new Set(
      spec.columns.map((column) => column.source ?? column.name),
    )
    for (const column of actual) {
      if (!known.has(column))
        problems.push(`${spec.source}.${column}: not mapped`)
    }
  }

  if (problems.length > 0) {
    throw new Error(
      `The Postgres schema has changed:\n- ${problems.join("\n- ")}`,
    )
  }
}

async function main(): Promise<void> {
  const url = process.env.SUPABASE_DB_URL
  if (!url)
    throw new Error("Set SUPABASE_DB_URL to the Supabase session pooler URI.")

  const sql = postgres(url, { max: 1, prepare: false, idle_timeout: 5 })

  try {
    await sql`set default_transaction_read_only = on`
    await assertKnownColumns(sql)

    const data: ExportData = {
      exportedAt: new Date().toISOString(),
      tables: {},
      authUsers: [],
      authIdentities: [],
    }

    // One snapshot for every table, so rows cannot change between reads.
    await sql.begin("isolation level repeatable read read only", async (tx) => {
      for (const spec of TABLES) {
        const order = spec.key.map((name) => `"${name}"`).join(", ")
        const rows = await tx.unsafe<{ row: Record<string, unknown> }[]>(
          `select to_jsonb(t) as row from ${spec.source} t order by ${order}`,
        )
        data.tables[spec.source] = rows.map((entry) => entry.row)
      }

      data.authUsers = await tx<AuthUser[]>`
        select id, email, is_anonymous, email_confirmed_at, raw_user_meta_data,
               created_at, updated_at
        from auth.users order by id`
      data.authIdentities = await tx<AuthIdentity[]>`
        select id, user_id, provider, provider_id, created_at, updated_at
        from auth.identities order by id`
    })

    // postgres.js returns Date objects for auth timestamps; keep ISO strings.
    data.authUsers = JSON.parse(JSON.stringify(data.authUsers))
    data.authIdentities = JSON.parse(JSON.stringify(data.authIdentities))

    const expected = expectedRows(data)
    const directory = join(OUTPUT_ROOT, data.exportedAt.replaceAll(":", "-"))
    await mkdir(directory, { recursive: true })
    await writeFile(
      join(directory, "export.json"),
      `${JSON.stringify(data, null, 2)}\n`,
    )

    const manifest = await Promise.all(
      ALL_TARGETS.map(async (spec) => {
        const rows = expected.get(spec.target) ?? []
        return {
          table: spec.target,
          rows: rows.length,
          sha256: await tableHash(rows),
        }
      }),
    )
    await writeFile(
      join(directory, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
    )

    console.log(`Exported to ${directory}`)
    for (const entry of manifest)
      console.log(`${entry.table.padEnd(28)} ${entry.rows}`)
  } finally {
    await sql.end()
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
