// Package manager detection and run-command building. Pure logic over a tiny file port.
import type { PackageManager } from './types'

export type FileReader = { readText: (path: string) => string | null }

const MANAGERS: readonly PackageManager[] = ['npm', 'yarn', 'pnpm', 'bun']

/** Checked in order: the first lock file found wins. */
const LOCK_FILES: readonly [string, PackageManager][] = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm']
]

export const isPackageManager = (value: unknown): value is PackageManager =>
  typeof value === 'string' && (MANAGERS as readonly string[]).includes(value)

/** Reads package.json's `packageManager` field, e.g. "pnpm@9.1.0" -> "pnpm". */
export const parsePackageManagerField = (value: unknown): PackageManager | null => {
  if (typeof value !== 'string') return null
  const name = value.split('@')[0]
  return isPackageManager(name) ? name : null
}

const joinPath = (dir: string, name: string): string => (dir.endsWith('/') ? dir + name : `${dir}/${name}`)

const parentOf = (dir: string): string => {
  const index = dir.replace(/\/+$/, '').lastIndexOf('/')
  return index <= 0 ? '/' : dir.slice(0, index)
}

/**
 * Walks from the project folder up to the workspace root looking for a lock file, so a
 * package inside a pnpm/yarn monorepo uses the root's manager. Falls back to `fallback`.
 */
export const detectPackageManager = (
  files: FileReader,
  projectPath: string,
  rootPath: string,
  declared: PackageManager | null,
  fallback: PackageManager
): PackageManager => {
  if (declared) return declared
  let dir = projectPath
  for (;;) {
    for (const [lockFile, manager] of LOCK_FILES) {
      if (files.readText(joinPath(dir, lockFile)) !== null) return manager
    }
    if (dir === rootPath || !dir.startsWith(rootPath)) break
    const parent = parentOf(dir)
    if (parent === dir) break
    dir = parent
  }
  return fallback
}

/** Quotes a value for POSIX shells unless it is made only of safe characters. */
export const shellQuote = (value: string): string =>
  /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`

export const getRunCommand = (manager: PackageManager, script: string): string =>
  manager === 'yarn' ? `yarn ${shellQuote(script)}` : `${manager} run ${shellQuote(script)}`

/** The line typed into the new terminal: enter the project folder, then run the script. */
export const buildTerminalCommand = (projectPath: string, manager: PackageManager, script: string): string =>
  `cd ${shellQuote(projectPath)} && ${getRunCommand(manager, script)}`
