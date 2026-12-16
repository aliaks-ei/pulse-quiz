import { env } from "cloudflare:test"
import { describe, expect, it } from "vitest"

import {
  ALL_TARGETS,
  buildImportStatements,
  diffTable,
  expectedRows,
  isClean,
  normalizeD1Row,
  selectSql,
  tableHash,
} from "../../../scripts/d1-transfer"
import { fixtureExport, fixtureIds } from "../../../scripts/d1-transfer.fixture"

// The data copy run against a real D1 built from migrations/: every exported
// row lands, reads back unchanged, and keeps its foreign keys.

// Tests share one database, so every copy starts with the reset deletes.
// Statements run one by one, each in its own transaction: a remote
// `wrangler d1 execute --file` checks foreign keys per statement, even the
// DEFERRABLE ones, which a batch would let slide to its end.
async function importFixture() {
  const statements = buildImportStatements(expectedRows(fixtureExport()), {
    reset: true,
  })
  for (const statement of statements) await env.DB.prepare(statement).run()
}

describe("data copy into D1", () => {
  it("loads every table and reads back the exported rows", async () => {
    await importFixture()
    const expected = expectedRows(fixtureExport())

    for (const spec of ALL_TARGETS) {
      const { results } = await env.DB.prepare(selectSql(spec)).all()
      const actual = results.map((row) => normalizeD1Row(spec, row))
      const want = expected.get(spec.target) ?? []

      expect(isClean(diffTable(spec, want, actual)), spec.target).toBe(true)
      expect(await tableHash(actual), spec.target).toBe(await tableHash(want))
    }
  })

  it("leaves no dangling foreign key", async () => {
    await importFixture()
    const { results } = await env.DB.prepare("PRAGMA foreign_key_check").all()

    expect(results).toEqual([])
  })

  it("keeps quizzes attached to the same account id", async () => {
    await importFixture()
    const owner = await env.DB.prepare(
      'SELECT u.email FROM games g JOIN "user" u ON u.id = g.owner_id WHERE g.id = ?',
    )
      .bind(fixtureIds.GAME)
      .first<{ email: string }>()

    expect(owner?.email).toBe("host@gmail.com")
  })

  it("can be run again with reset on top of an earlier copy", async () => {
    await importFixture()
    await importFixture()
    const count = await env.DB.prepare(
      "SELECT count(*) AS n FROM question_options",
    ).first<{ n: number }>()

    expect(count?.n).toBe(2)
  })
})
