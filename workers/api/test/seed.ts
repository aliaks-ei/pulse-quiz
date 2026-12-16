import { env } from "cloudflare:test"

import {
  buildImportStatements,
  expectedRows,
} from "../../../scripts/d1-transfer"
import { fixtureExport } from "../../../scripts/d1-transfer.fixture"

// Tests share one database, so every copy starts with the reset deletes.
// Statements run one by one, each in its own transaction: a remote
// `wrangler d1 execute --file` checks foreign keys per statement, even the
// DEFERRABLE ones, which a batch would let slide to its end.
export async function importFixture() {
  const statements = buildImportStatements(expectedRows(fixtureExport()), {
    reset: true,
  })
  for (const statement of statements) await env.DB.prepare(statement).run()
}
