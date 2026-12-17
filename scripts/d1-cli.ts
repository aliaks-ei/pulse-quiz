import { spawnSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { join, resolve } from "node:path"

import type { ExportData } from "./d1-transfer"

// Runs wrangler from workers/api against the D1 database of one environment.

export type D1Target = "staging" | "production"

export const WORKER_DIR = resolve("workers/api")

export function parseTarget(argv: string[]): D1Target {
  const index = argv.indexOf("--env")
  const value = index >= 0 ? argv[index + 1] : undefined
  if (value !== "staging" && value !== "production") {
    throw new Error("Pass --env staging or --env production.")
  }
  return value
}

export function exportDirectory(argv: string[]): string {
  const directory = argv.find(
    (arg, index) =>
      index > 1 && !arg.startsWith("--") && argv[index - 1] !== "--env",
  )
  if (!directory)
    throw new Error(
      "Pass the export directory, e.g. migration-data/2026-12-16T...",
    )
  return directory
}

export async function readExport(directory: string): Promise<ExportData> {
  return JSON.parse(
    await readFile(join(directory, "export.json"), "utf8"),
  ) as ExportData
}

function wrangler(target: D1Target, args: string[]): string {
  const envArgs = target === "staging" ? ["--env", "staging"] : []
  const result = spawnSync(
    "npx",
    ["wrangler", "d1", ...args, ...envArgs, "--remote"],
    {
      cwd: WORKER_DIR,
      encoding: "utf8",
      env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
      maxBuffer: 64 * 1024 * 1024,
    },
  )
  if (result.status !== 0) {
    throw new Error(
      `wrangler d1 ${args[0]} failed:\n${result.stderr || result.stdout}`,
    )
  }
  return result.stdout
}

export function executeFile(target: D1Target, file: string): void {
  wrangler(target, ["execute", "DB", "--file", resolve(file), "--yes"])
}

export function query(
  target: D1Target,
  sql: string,
): Record<string, unknown>[] {
  const output = wrangler(target, ["execute", "DB", "--json", "--command", sql])
  const parsed = JSON.parse(output.slice(output.indexOf("["))) as {
    results: Record<string, unknown>[]
    success: boolean
  }[]
  if (!parsed[0]?.success) throw new Error(`Query failed: ${sql}`)
  return parsed[0].results
}
