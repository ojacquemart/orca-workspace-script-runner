// The panel <-> worker contract, declared once: src/panel-state.ts and src/worker.ts both read it.
import type { RunInput, RunnerState, ScanResult } from './core/types'

export type KeyInput = { key: string }

declare module 'orca' {
  interface PluginRequests {
    /** Scans the focused workspace for package.json scripts. */
    'scripts.scan': { output: ScanResult }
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
  }
  interface PluginPanelEvents {
    /** Posted to every open panel after any change to runs, pins or usage. */
    'runner.changed': RunnerState
  }
}
