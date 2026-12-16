import { readFile } from "node:fs/promises"
import { join } from "node:path"

import { AwsClient } from "aws4fetch"

import {
  ALL_TARGETS,
  diffTable,
  expectedRows,
  isClean,
  normalizeD1Row,
  selectSql,
  tableHash,
} from "./d1-transfer"
import { exportDirectory, parseTarget, query, readExport } from "./d1-cli"

// Proves a copy is complete: every D1 table holds exactly the rows of the
// export (same keys, same values, same hash as the export manifest), and every
// media file a quiz references is in R2. Any difference exits non-zero.
//
//   npm run migrate:verify -- migration-data/<stamp> --env staging
//
// The R2 check needs R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY.

const BUCKET = "pulse-quiz-question-media"
const HEAD_CONCURRENCY = 8

async function missingMediaKeys(keys: string[]): Promise<string[] | null> {
  const accountId = process.env.R2_ACCOUNT_ID
  const accessKeyId = process.env.R2_ACCESS_KEY_ID
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY
  if (!accountId || !accessKeyId || !secretAccessKey) return null

  const client = new AwsClient({
    accessKeyId,
    secretAccessKey,
    service: "s3",
    region: "auto",
  })
  const base = `https://${accountId}.r2.cloudflarestorage.com/${BUCKET}`
  const missing: string[] = []
  const queue = [...keys]

  async function worker() {
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) {
      const path = key.split("/").map(encodeURIComponent).join("/")
      const response = await client.fetch(`${base}/${path}`, { method: "HEAD" })
      if (response.status === 404) missing.push(key)
      else if (!response.ok)
        throw new Error(`HEAD ${key} returned ${response.status}`)
    }
  }

  await Promise.all(Array.from({ length: HEAD_CONCURRENCY }, worker))
  return missing.sort()
}

async function main(): Promise<void> {
  const argv = process.argv
  const target = parseTarget(argv)
  const directory = exportDirectory(argv)
  const data = await readExport(directory)
  const expected = expectedRows(data)
  const manifest = JSON.parse(
    await readFile(join(directory, "manifest.json"), "utf8"),
  ) as {
    table: string
    sha256: string
  }[]
  let failed = false

  for (const spec of ALL_TARGETS) {
    const want = expected.get(spec.target) ?? []
    const got = query(target, selectSql(spec)).map((row) =>
      normalizeD1Row(spec, row),
    )
    const diff = diffTable(spec, want, got)
    const hashMatches =
      (await tableHash(got)) ===
      manifest.find((entry) => entry.table === spec.target)?.sha256
    const ok = isClean(diff) && hashMatches
    failed ||= !ok

    console.log(
      `${ok ? "ok  " : "FAIL"} ${spec.target.padEnd(28)} ${diff.actual}/${diff.expected}`,
    )
    if (!ok) {
      for (const [label, keys] of [
        ["missing", diff.missing],
        ["unexpected", diff.unexpected],
        ["changed", diff.changed],
      ] as const) {
        if (keys.length)
          console.log(`     ${label}: ${keys.slice(0, 10).join(", ")}`)
      }
      if (isClean(diff) && !hashMatches)
        console.log("     hash differs from the export manifest")
    }
  }

  const mediaKeys = (data.tables["public.media_assets"] ?? []).map((row) =>
    String(row.object_path),
  )
  const missing = await missingMediaKeys(mediaKeys)
  if (missing === null) {
    console.log(
      "skip R2 check: set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY",
    )
  } else {
    console.log(
      `${missing.length ? "FAIL" : "ok  "} R2 media ${mediaKeys.length - missing.length}/${mediaKeys.length}`,
    )
    for (const key of missing.slice(0, 10)) console.log(`     missing: ${key}`)
    failed ||= missing.length > 0
  }

  if (failed) throw new Error(`${target} D1 does not match ${directory}.`)
  console.log(`\n${target} D1 matches ${directory}.`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
