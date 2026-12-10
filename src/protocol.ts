// The panel <-> worker contract, declared once: src/panel/store.ts and src/worker.ts both read it.
import type { ViewRequest } from './core/filter'
import type { RunInput, RunnerState, ScanResult } from './core/types'

export type KeyInput = { key: string }

declare module 'orca' {
  interface PluginRequests {
    /** Scans the focused workspace for package.json scripts and Gradle builds; `ViewRequest` says which module tasks to send. */
    'scripts.scan': { input: ViewRequest; output: ScanResult }
    /** Runs, pins and the sections of the Frequent and Running tabs; runs whose terminal was closed are dropped. */
    'runner.state': { output: RunnerState }
    /** Runs a script in a new terminal, or focuses its terminal when it already runs. Orca only goes to the terminal when the script runs in the focused worktree. */
    'script.run': { input: RunInput; output: RunnerState }
    'script.stop': { input: KeyInput; output: RunnerState }
    'script.restart': { input: KeyInput; output: RunnerState }
    'script.focus': { input: KeyInput; output: RunnerState }
    'script.pin': { input: KeyInput & { pinned: boolean }; output: RunnerState }
    /** Forgets every run count. */
    'usage.clear': { output: RunnerState }
    /** The tab a panel that just loaded must show: 'frequent' when a click on the status bar opened it. */
    'panel.tab': { output: { tab: 'frequent' | null } }
    /** Asks Gradle again for every task of a build, in the background; `gradle.changed` follows. */
    'gradle.refresh': { input: { buildId: string }; output: { listing: boolean } }
    /** Forgets a command typed with Run… for one Gradle node. */
    'custom.remove': { input: { projectPath: string; script: string }; output: { removed: boolean } }
  }
  interface PluginPanelEvents {
    /** The status bar item was clicked: a panel that is already loaded shows the Frequent tab. */
    'panel.show': { tab: 'frequent' }
    /** Posted to every open panel after any change to runs, pins or usage. */
    'runner.changed': RunnerState
    /** Posted when Gradle finished (or failed) listing a build's tasks. */
    'gradle.changed': { buildId: string }
  }
}
