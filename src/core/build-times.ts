// How long the Gradle builds of a project took, from the builds in Gradle's logs.
import type { Build } from './build-log'
import { worktreeOf, type Worktree } from './worktrees'

/** Milliseconds: builds the person started, and those Claude did. */
export type Spent = { you: number; claude: number }

export type BuildTimes = {
  today: Spent
  /** Today and the six days before. */
  week: Spent
  /** The week by worktree, longest first; `gone`: its folder was deleted. */
  worktrees: (Spent & { name: string; gone: boolean })[]
}

const startOfDay = (now: number, daysBefore = 0): number => {
  const day = new Date(now)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - daysBefore).getTime()
}

export const startOfWeek = (now: number): number => startOfDay(now, 6)

/** The time some build was going on since `since`: builds side by side count once, as the person waited once. */
const waited = (builds: readonly Build[], since: number): number => {
  let end = since
  let sum = 0
  for (const { from, to } of [...builds].sort((a, b) => a.from - b.from)) {
    sum += Math.max(0, to - Math.max(from, end))
    end = Math.max(end, to)
  }
  return sum
}

const spent = (builds: readonly Build[], since: number): Spent => ({
  you: waited(builds.filter((build) => !build.claude), since),
  claude: waited(builds.filter((build) => build.claude), since)
})

export type BuildTimesInput = {
  builds: readonly Build[]
  /** Every worktree Orca lists. */
  worktrees: readonly Worktree[]
  current: Worktree
  /** Where the Gradle builds of the project are in a worktree: "PrimeBuild". */
  buildPaths: readonly string[]
  now: number
  /** Whether a folder was deleted. */
  isGone: (dir: string) => boolean
  /** Windows: folders are the same whatever their case. */
  ignoreCase: boolean
}

export const sumBuildTimes = ({ builds, worktrees, current, buildPaths, now, isGone, ignoreCase }: BuildTimesInput): BuildTimes => {
  const fold = (path: string): string => (ignoreCase ? path.toLowerCase() : path)
  const folded = worktrees.map((one) => ({ ...one, path: fold(one.path) }))
  const tails = buildPaths.filter((path) => path !== '.').map((path) => fold(`/${path}`))
  const gone = new Map<string, boolean>()

  /** The worktree of the project a build ran in. A deleted one is known by where its build was: "<worktree>/PrimeBuild". */
  const rootOf = (dir: string): { path: string; name: string; gone: boolean } | null => {
    const owner = worktreeOf(fold(dir), folded)
    if (owner) return owner.project === current.project ? { path: owner.path, name: owner.name, gone: false } : null
    const tail = tails.find((one) => fold(dir).endsWith(one))
    if (!tail) return null
    const path = dir.slice(0, -tail.length)
    if (!gone.has(path)) gone.set(path, isGone(path))
    return gone.get(path) ? { path: fold(path), name: path.slice(path.lastIndexOf('/') + 1), gone: true } : null
  }

  const week = startOfWeek(now)
  const ours: Build[] = []
  const byRoot = new Map<string, { name: string; gone: boolean; builds: Build[] }>()
  for (const build of builds) {
    const root = build.to > week ? rootOf(build.dir) : null
    if (!root) continue
    ours.push(build)
    const row = byRoot.get(root.path) ?? { name: root.name, gone: root.gone, builds: [] }
    row.builds.push(build)
    byRoot.set(root.path, row)
  }
  return {
    today: spent(ours, startOfDay(now)),
    week: spent(ours, week),
    worktrees: [...byRoot.values()]
      .map((row) => ({ name: row.name, gone: row.gone, ...spent(row.builds, week) }))
      .sort((a, b) => b.you + b.claude - (a.you + a.claude))
  }
}

/** 0 -> "0m", 20 s -> "<1m", 18 min -> "18m", 78 min -> "1h 18m". */
export const formatSpent = (ms: number): string => {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return ms > 0 ? '<1m' : '0m'
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}
