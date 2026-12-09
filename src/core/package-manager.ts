// Package manager detection and run-command building. Pure logic over a tiny file port.
import { gradleArgs } from './gradle'
import type { GradleTarget, PackageManager, ShellSyntax } from './types'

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

/** Quotes a value for PowerShell: single quotes, with embedded ones doubled. */
export const powershellQuote = (value: string): string => `'${value.replace(/'/g, "''")}'`

export const isShellSyntax = (value: unknown): value is ShellSyntax => value === 'posix' || value === 'powershell'

/** Enters a folder, then runs `run`, in the syntax of the terminal's shell. */
const inFolder = (path: string, run: string, shell: ShellSyntax): string =>
  shell === 'powershell' ? `Set-Location -LiteralPath ${powershellQuote(path)}; ${run}` : `cd ${shellQuote(path)} && ${run}`

/** The Gradle launcher as typed in the build root: the wrapper when there is one, else `gradle`. */
export const gradleLauncher = (target: GradleTarget, shell: ShellSyntax): string =>
  !target.wrapper ? 'gradle' : shell === 'powershell' ? '.\\gradlew.bat' : './gradlew'

/** The line typed into the new terminal: enter the project folder, then run the script. */
export const buildTerminalCommand = (projectPath: string, manager: PackageManager, script: string, shell: ShellSyntax = 'posix'): string =>
  inFolder(projectPath, getRunCommand(manager, script), shell)

/** The line for a Gradle task row: enter the build root, then run the module's tasks. */
export const buildGradleCommand = (target: GradleTarget, script: string, shell: ShellSyntax = 'posix'): string =>
  inFolder(target.rootPath, `${gradleLauncher(target, shell)} ${gradleArgs(target.taskPrefix, script)}`, shell)
