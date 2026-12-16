import { writeFile } from "node:fs/promises"
import { join } from "node:path"

import { buildImportSql, expectedRows } from "./d1-transfer"
import {
  executeFile,
  exportDirectory,
  parseTarget,
  query,
  readExport,
} from "./d1-cli"

// Loads an export from export-supabase.ts into the D1 database of one
// environment, keeping every id. It refuses a database that already holds
// quizzes unless --reset is given, which empties every copied table first
// (meant for rehearsals on staging).
//
//   npm run migrate:import -- migration-data/<stamp> --env staging [--reset]

async function main(): Promise<void> {
  const argv = process.argv
  const target = parseTarget(argv)
  const directory = exportDirectory(argv)
  const reset = argv.includes("--reset")

  if (
    reset &&
    target === "production" &&
    !argv.includes("--i-mean-production")
  ) {
    throw new Error("Resetting production also needs --i-mean-production.")
  }

  const [{ count }] = query(target, "SELECT count(*) AS count FROM games") as {
    count: number
  }[]
  if (count > 0 && !reset) {
    throw new Error(
      `${target} D1 already holds ${count} quizzes. Re-run with --reset to replace them.`,
    )
  }

  const data = await readExport(directory)
  const sql = buildImportSql(expectedRows(data), { reset })
  const file = join(directory, `import-${target}.sql`)
  await writeFile(file, sql)

  executeFile(target, file)
  console.log(`Imported ${directory} into ${target}. Run migrate:verify next.`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
