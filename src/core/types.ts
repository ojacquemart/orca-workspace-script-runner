// Shared data shapes: the worker produces them, the panel renders them. All plain JSON.

export type PackageManager = 'npm' | 'yarn' | 'pnpm' | 'bun'

export type ScriptInfo = { name: string; command: string }

/** A folder holding a package.json with at least one script. */
export type ScriptProject = {
  name: string
  /** Absolute folder path. */
  path: string
  /** Path relative to the workspace root; '.' for the root itself. */
  relPath: string
  packageManager: PackageManager
  scripts: ScriptInfo[]
}

export type WorkspaceInfo = { id: string; name: string; path: string }

export type ScanResult = {
  workspace: WorkspaceInfo | null
  projects: ScriptProject[]
  /** Why there is nothing to show (no workspace, remote host...), or null. */
  notice: string | null
  frequentLimit: number
}

/** Identifies one script of one project; `key` is scriptKey(projectPath, script). */
export type ScriptRef = { key: string; projectPath: string; projectName: string; script: string }

export type RunEntry = ScriptRef & {
  terminalId: string
  workspaceId: string
  command: string
  startedAt: number
}

export type UsageEntry = ScriptRef & { count: number; lastRunAt: number }

export type RunnerState = { runs: RunEntry[]; usage: UsageEntry[]; pins: string[] }

export type RunInput = {
  workspaceId: string
  projectPath: string
  projectName: string
  packageManager: PackageManager
  script: string
}
