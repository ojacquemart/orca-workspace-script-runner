// Pure helpers for runs, usage counts and pins. Used by the worker and the panel.
import type { ScriptProject, ScriptRef, UsageEntry } from './types'

export const scriptKey = (projectPath: string, script: string): string => `${projectPath}::${script}`

/** Adds one run to the usage list (new entry or count + 1). */
export const recordUsage = (usage: readonly UsageEntry[], ref: ScriptRef, now: number): UsageEntry[] => {
  const existing = usage.find((entry) => entry.key === ref.key)
  if (!existing) return [...usage, { ...ref, count: 1, lastRunAt: now }]
  return usage.map((entry) => (entry.key === ref.key ? { ...entry, count: entry.count + 1, lastRunAt: now } : entry))
}

export const togglePin = (pins: readonly string[], key: string, pinned: boolean): string[] => {
  const rest = pins.filter((pin) => pin !== key)
  return pinned ? [...rest, key] : rest
}

export type FrequentRow = { key: string; project: ScriptProject; script: string; command: string; count: number; pinned: boolean }

/**
 * Rows of the Frequent tab for the scanned projects: every pinned script first (pin order),
 * then the `limit` most-run others (count, then most recent).
 */
export const rankFrequent = (
  projects: readonly ScriptProject[],
  usage: readonly UsageEntry[],
  pins: readonly string[],
  limit: number
): FrequentRow[] => {
  const byKey = new Map<string, { project: ScriptProject; script: string; command: string }>()
  for (const project of projects) {
    for (const script of project.scripts) {
      byKey.set(scriptKey(project.path, script.name), { project, script: script.name, command: script.command })
    }
  }
  const countOf = new Map(usage.map((entry) => [entry.key, entry]))
  const toRow = (key: string, pinned: boolean): FrequentRow | null => {
    const found = byKey.get(key)
    return found ? { key, ...found, count: countOf.get(key)?.count ?? 0, pinned } : null
  }
  const pinnedRows = pins.map((key) => toRow(key, true)).filter((row): row is FrequentRow => row !== null)
  const pinSet = new Set(pins)
  const ranked = [...usage]
    .filter((entry) => !pinSet.has(entry.key) && byKey.has(entry.key))
    .sort((a, b) => b.count - a.count || b.lastRunAt - a.lastRunAt)
    .slice(0, Math.max(0, limit))
    .map((entry) => toRow(entry.key, false))
    .filter((row): row is FrequentRow => row !== null)
  return [...pinnedRows, ...ranked]
}
