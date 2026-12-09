// The panel <-> worker contract, declared once: src/panel/store.ts and src/worker.ts both read it.
import type { ViewRequest } from './core/filter'
import type { RunInput, RunnerState, ScanResult } from './core/types'

export type KeyInput = { key: string }

declare module 'orca' {
  interface PluginRequests {
    /** Scans the focused workspace for package.json scripts and Gradle builds; `ViewRequest` says which module tasks to send. */
    'scripts.scan': { input: ViewRequest; output: ScanResult }
    /** Runs, pins and usage counts, with runs whose terminal closed dropped. */
    'runner.state': { output: RunnerState }
    /** Runs a script in a new terminal, or focuses its terminal when it already runs. */
    'script.run': { input: RunInput; output: RunnerState }
    'script.stop': { input: KeyInput; output: RunnerState }
    'script.restart': { input: KeyInput; output: RunnerState }
    'script.focus': { input: KeyInput; output: RunnerState }
    'script.pin': { input: KeyInput & { pinned: boolean }; output: RunnerState }
    /** Forgets one script's usage count, or every count when `key` is omitted. */
    'usage.clear': { input: { key?: string }; output: RunnerState }
    /** Asks Gradle again for every task of a build, in the background; `gradle.changed` follows. */
    'gradle.refresh': { input: { buildId: string }; output: { listing: boolean } }
    /** Forgets a command typed with Run… for one Gradle node. */
    'custom.remove': { input: { projectPath: string; script: string }; output: { removed: boolean } }
  }
  interface PluginPanelEvents {
    /** Posted to every open panel after any change to runs, pins or usage. */
    'runner.changed': RunnerState
    /** Posted when Gradle finished (or failed) listing a build's tasks. */
    'gradle.changed': { buildId: string }
  }
}
