// Shared data shapes: the worker produces them, the panel renders them. All plain JSON.

export type PackageManager = 'npm' | 'yarn' | 'pnpm' | 'bun'

/** What runs a project's scripts: a JS package manager, or Gradle. */
export type Tool = PackageManager | 'gradle'

/** How the terminal command is written: POSIX shells (bash, zsh, Git Bash) or PowerShell. */
export type ShellSyntax = 'posix' | 'powershell'

/** Where and how a Gradle task row runs: from the build root, with tasks prefixed for its module. */
export type GradleTarget = {
  /** The folder holding settings.gradle(.kts) or the root build file. */
  rootPath: string
  /** '' for the root project, ':app:' for module :app. */
  taskPrefix: string
  /** True when the build has a Gradle wrapper (gradlew); false runs `gradle` from the PATH. */
  wrapper: boolean
}

export type ScriptInfo = { name: string; command: string }

/** A folder holding a package.json with at least one script, or a Gradle project or module. */
export type ScriptProject = {
  name: string
  /** Absolute folder path. */
  path: string
  /** Path relative to the workspace root; '.' for the root itself. */
  relPath: string
  packageManager: Tool
  scripts: ScriptInfo[]
  /** Set for Gradle projects only. */
  gradle?: GradleTarget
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
  packageManager: Tool
  script: string
  /** Set for Gradle projects only. */
  gradle?: GradleTarget
}
