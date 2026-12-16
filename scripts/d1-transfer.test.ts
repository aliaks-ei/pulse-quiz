import { describe, expect, it } from "vitest"

import {
  ALL_TARGETS,
  MAX_STATEMENT_BYTES,
  USER_TABLE,
  buildImportStatements,
  convertValue,
  diffTable,
  expectedRows,
  normalizeD1Row,
  parseDays,
  sqlLiteral,
  toBetterAuthAccounts,
  toBetterAuthUser,
} from "./d1-transfer"
import { fixtureExport, fixtureIds } from "./d1-transfer.fixture"

describe("account conversion", () => {
  it("keeps the Supabase id and the verified email of a Google host", () => {
    const [host] = fixtureExport().authUsers

    expect(toBetterAuthUser(host)).toEqual({
      id: fixtureIds.HOST,
      name: "Quiz Host",
      email: "host@gmail.com",
      emailVerified: true,
      image: "https://example.test/a.png",
      createdAt: "2026-08-17T07:52:30.479Z",
      updatedAt: "2026-12-16T14:59:29.102Z",
      isAnonymous: false,
    })
  })

  it("gives a guest a placeholder email it can never sign in with", () => {
    const guest = toBetterAuthUser(fixtureExport().authUsers[2])

    expect(guest.isAnonymous).toBe(true)
    expect(guest.emailVerified).toBe(false)
    expect(guest.email).toBe(`anon-${fixtureIds.GUEST}@anonymous.invalid`)
  })

  it("turns only Google identities into accounts, keyed by the Google subject", () => {
    expect(toBetterAuthAccounts(fixtureExport().authIdentities)).toEqual([
      expect.objectContaining({
        accountId: "109876543210987654321",
        providerId: "google",
        userId: fixtureIds.HOST,
      }),
    ])
  })
})

describe("value conversion", () => {
  it("cuts Postgres microseconds to the milliseconds D1 stores", () => {
    expect(
      convertValue(
        { name: "t", kind: "timestamp" },
        "2026-12-14T10:00:00.123456+03:00",
      ),
    ).toBe("2026-12-14T07:00:00.123Z")
  })

  it("stores booleans as 0/1 and JSON with sorted keys", () => {
    expect(convertValue({ name: "b", kind: "bool" }, true)).toBe(1)
    expect(
      convertValue({ name: "j", kind: "json" }, { b: 1, a: [{ d: 2, c: 1 }] }),
    ).toBe('{"a":[{"c":1,"d":2}],"b":1}')
  })

  it("accepts only whole-day intervals", () => {
    expect(parseDays("1 day")).toBe(1)
    expect(parseDays("30 days")).toBe(30)
    expect(() => parseDays("12:00:00")).toThrow(/whole number of days/)
  })

  it("rejects a value of the wrong type instead of guessing", () => {
    expect(() => convertValue({ name: "n", kind: "int" }, "1.5")).toThrow()
    expect(() => convertValue({ name: "b", kind: "bool" }, "true")).toThrow()
  })

  it("escapes quotes in SQL literals", () => {
    expect(sqlLiteral("It's")).toBe("'It''s'")
    expect(sqlLiteral(null)).toBe("NULL")
  })
})

describe("import statements", () => {
  it("empties children before parents on reset", () => {
    const statements = buildImportStatements(expectedRows(fixtureExport()), {
      reset: true,
    })
    const deletes = statements.filter((statement) =>
      statement.startsWith("DELETE"),
    )

    expect(statements.slice(0, 2)).toEqual([
      'UPDATE "questions" SET "correct_option_id" = NULL;',
      'UPDATE "live_sessions" SET "host_player_id" = NULL;',
    ])
    expect(deletes.indexOf('DELETE FROM "session_results";')).toBeLessThan(
      deletes.indexOf('DELETE FROM "games";'),
    )
    expect(deletes.indexOf('DELETE FROM "games";')).toBeLessThan(
      deletes.indexOf('DELETE FROM "user";'),
    )
  })

  it("writes one insert per exported row", () => {
    const expected = expectedRows(fixtureExport())
    const inserts = buildImportStatements(expected, { reset: false }).filter(
      (statement) => statement.startsWith("INSERT"),
    )
    const rowCount = [...expected.values()].reduce(
      (sum, rows) => sum + rows.length,
      0,
    )

    expect(inserts).toHaveLength(rowCount)
    expect(expected.get("user")).toHaveLength(3)
  })

  it("refuses a row too large for one D1 statement", () => {
    const data = fixtureExport()
    data.tables["public.game_versions"][0].content = {
      blob: "x".repeat(MAX_STATEMENT_BYTES),
    }

    expect(() =>
      buildImportStatements(expectedRows(data), { reset: false }),
    ).toThrow(/game_versions/)
  })

  it("stops when the export lacks a table", () => {
    const data = fixtureExport()
    delete data.tables["public.games"]

    expect(() => expectedRows(data)).toThrow(/public.games/)
  })
})

describe("verification", () => {
  it("reads back exactly what it wrote", () => {
    const expected = expectedRows(fixtureExport())

    for (const spec of ALL_TARGETS) {
      const rows = expected.get(spec.target) ?? []
      const readBack = rows.map((row) =>
        normalizeD1Row(
          spec,
          Object.fromEntries(
            spec.columns.map((column, index) => [column.name, row[index]]),
          ),
        ),
      )
      expect(readBack).toEqual(rows)
    }
  })

  it("reports missing, changed and unexpected rows by key", () => {
    const rows = expectedRows(fixtureExport()).get("user") ?? []
    const changed = rows.map((row) => [...row])
    changed[0][1] = "Someone else"

    const diff = diffTable(USER_TABLE, rows, [
      ...changed.slice(0, 2),
      ["extra", "x", "x@x", 0, null, "t", "t", 0],
    ])

    expect(diff.missing).toEqual([fixtureIds.GUEST])
    expect(diff.changed).toEqual([fixtureIds.HOST])
    expect(diff.unexpected).toEqual(["extra"])
  })
})
