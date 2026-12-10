// Shared data shapes: the worker produces them, the panel renders them. All plain JSON.

export type PackageManager = 'npm' | 'yarn' | 'pnpm' | 'bun'

/** What runs a project's scripts: a JS package manager, or Gradle. */
export type Tool = PackageManager | 'gradle'

/** How the terminal command is written: POSIX shells (bash, zsh, Git Bash) or PowerShell. */
export type ShellSyntax = 'posix' | 'powershell'

/** Where the Gradle launcher comes from: the build's wrapper (gradlew), or a local installation. */
export type GradleDistribution = 'wrapper' | 'local'

export type ScriptInfo = {
  name: string
  /** What the row shows: the script's command, or the Gradle command line. */
  command: string
  /** Gradle task group ("build", "verification"...), shown as the row's grey text. */
  group?: string
  /** Gradle task description, shown in the tooltip. */
  description?: string
  /** For a build-wide Gradle row: how many modules have this task. */
  modules?: number
  /** Typed by the person with Run…, remembered for this project. */
  custom?: boolean
}

/** Where and how a Gradle row runs: from the build root, with tasks prefixed for its module. */
export type GradleTarget = {
  /** Id of the build: the folder holding settings.gradle(.kts) or the lone build file. */
  buildId: string
  /** '' for build-wide rows (run in every module that has the task), ':app:' for module :app. */
  taskPrefix: string
}

/** A folder holding a package.json with at least one script, or one node of a Gradle build. */
export type ScriptProject = {
  name: string
  /** Absolute folder path for package.json projects; a unique id for Gradle nodes. */
  path: string
  /** Path relative to the workspace root; '.' for the root itself. */
  relPath: string
  packageManager: Tool
  scripts: ScriptInfo[]
  /** Set for Gradle nodes only. */
  gradle?: GradleTarget
  /** Gradle modules: how many tasks the module has; `scripts` may carry only some (see core/filter.ts). */
  taskCount?: number
}

/** Where a Gradle build's task list comes from; 'files' until the person asks Gradle for the first time. */
export type GradleTaskSource = 'files' | 'loading' | 'gradle' | 'error'

/** One Gradle build of the workspace; its nodes are the ScriptProjects whose gradle.buildId is `id`. */
export type GradleBuildInfo = {
  id: string
  name: string
  relPath: string
  /** The folder holding the gradlew that runs it, or null when there is none (the local installation is used). */
  wrapperDir: string | null
  moduleCount: number
  tasks: GradleTaskSource
  /** The build files changed since Gradle last listed the tasks. */
  stale: boolean
  /** Why the last task listing failed: message and the end of Gradle's output. */
  error: string | null
  /** When Gradle last listed the tasks (ms), or null. */
  listedAt: number | null
}

export type WorkspaceInfo = { id: string; name: string; path: string }

export type ScanResult = {
  workspace: WorkspaceInfo | null
  /** package.json projects, then every Gradle node (build-wide row set first, then modules). */
  projects: ScriptProject[]
  builds: GradleBuildInfo[]
  /** Why there is nothing to show (no workspace, remote host...), or null. */
  notice: string | null
  /** Some Gradle module tasks were left out to keep the answer small (a very broad search). */
  truncated?: boolean
}

/** Identifies one script of one project; `key` is scriptKey(projectPath, script). */
export type ScriptRef = { key: string; projectPath: string; projectName: string; script: string }

export type RunEntry = ScriptRef & {
  /** Names the file the run's exit code is written to (services/exit-files.ts). */
  id: string
  terminalId: string
  workspaceId: string
  tool: Tool
  /** Gradle runs: what a restart needs to build the command again with the settings of that moment. */
  gradle?: GradleTarget & { wrapperDir: string | null }
  /** The command, without the part that saves its exit code. */
  command: string
  startedAt: number
  /** When the exit code was written; unset while it runs. */
  finishedAt?: number
  exitCode?: number
}

/** The newest finished run; `seen` once the person clicked the status bar item that shows it. */
export type LastRun = RunEntry & { seen?: boolean }

/** How often a script was run in all the worktrees of its project: `key` is a shared key (core/worktrees.ts). */
export type UsageEntry = { key: string; count: number; lastRunAt: number }

/** One row of a section: what running the script takes, and what the row shows. */
export type SectionRow = RunInput & { key: string; command: string; place: string; count: number; pinned: boolean }

/** The scripts of one worktree in the Frequent and Running tabs. */
export type WorktreeSection = { name: string; path: string; hint: string; current: boolean; rows: SectionRow[] }

/** `pins` holds script keys: a pin counts for every worktree of its project. */
export type RunnerState = { runs: RunEntry[]; pins: string[]; sections: WorktreeSection[] }

export type RunInput = {
  workspaceId: string
  projectPath: string
  projectName: string
  packageManager: Tool
  script: string
  /** Set for Gradle nodes only. */
  gradle?: GradleTarget
  /** A command line typed with Run…: remembered for this node. */
  custom?: boolean
}
