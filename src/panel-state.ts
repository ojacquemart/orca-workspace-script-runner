// Panel state and actions. src/panel.tsx only renders what this file exposes.
import { atom, derived, on, plugin, read, set, type PanelContext } from 'orca'
import { rankFrequent, scriptKey, type FrequentRow } from './core/runner-state'
import type { RunEntry, RunnerState, ScanResult, ScriptProject } from './core/types'

export type ViewTab = 'scripts' | 'frequent' | 'running'

const EMPTY_STATE: RunnerState = { runs: [], usage: [], pins: [] }

export const scan = atom<ScanResult | null>(null)
export const runner = atom<RunnerState>(EMPTY_STATE)
export const error = atom<string | null>(null)
export const query = atom('query', '')
export const tab = atom<ViewTab>('tab', 'scripts', { persist: 'plugin' })
/** Project folders the person collapsed in the Scripts tab. */
export const collapsed = atom<string[]>('collapsed', [], { persist: 'workspace' })

const messageOf = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))

/** Runs a worker request, showing its failure in the panel instead of throwing. */
const guard = async (task: () => Promise<void>): Promise<void> => {
  try {
    await task()
    set(error, null)
  } catch (cause) {
    set(error, messageOf(cause))
  }
}

export const refresh = (): Promise<void> =>
  guard(async () => {
    const [scanned, state] = await Promise.all([plugin.request('scripts.scan'), plugin.request('runner.state')])
    set(scan, scanned)
    set(runner, state)
  })

const mutate = (request: () => Promise<RunnerState>): Promise<void> =>
  guard(async () => {
    set(runner, await request())
  })

export const runScript = (project: ScriptProject, script: string): Promise<void> => {
  const workspace = read(scan)?.workspace
  if (!workspace) return Promise.resolve()
  return mutate(() =>
    plugin.request('script.run', {
      workspaceId: workspace.id,
      projectPath: project.path,
      projectName: project.name,
      packageManager: project.packageManager,
      script
    })
  )
}

export const stopScript = (key: string) => mutate(() => plugin.request('script.stop', { key }))
export const restartScript = (key: string) => mutate(() => plugin.request('script.restart', { key }))
export const focusScript = (key: string) => mutate(() => plugin.request('script.focus', { key }))
export const setPinned = (key: string, pinned: boolean) => mutate(() => plugin.request('script.pin', { key, pinned }))
export const clearUsage = (key?: string) => mutate(() => plugin.request('usage.clear', key ? { key } : {}))

export const toggleProject = (path: string, open: boolean): void => {
  const rest = read(collapsed).filter((item) => item !== path)
  set(collapsed, open ? rest : [...rest, path])
}

const matches = (needle: string, ...values: string[]): boolean =>
  values.some((value) => value.toLowerCase().includes(needle))

/** Projects with only the scripts that match the search box (name, command or project). */
export const visibleProjects = derived((): ScriptProject[] => {
  const projects = read(scan)?.projects ?? []
  const needle = read(query).trim().toLowerCase()
  if (!needle) return projects
  return projects
    .map((project) => ({
      ...project,
      scripts: matches(needle, project.name, project.relPath)
        ? project.scripts
        : project.scripts.filter((script) => matches(needle, script.name, script.command))
    }))
    .filter((project) => project.scripts.length > 0)
})

export const runsByKey = derived((): Map<string, RunEntry> => new Map(read(runner).runs.map((run) => [run.key, run])))

export const pinSet = derived((): Set<string> => new Set(read(runner).pins))

export const frequentRows = derived((): FrequentRow[] => {
  const scanned = read(scan)
  const state = read(runner)
  return scanned ? rankFrequent(scanned.projects, state.usage, state.pins, scanned.frequentLimit) : []
})

export const keyOf = (project: ScriptProject, script: string): string => scriptKey(project.path, script)

/** Loads once, then follows focus and terminal changes and the worker's posts. */
export const setupPanel = (ctx: PanelContext): void => {
  ctx.subscriptions.push(plugin.on('runner.changed', (state) => set(runner, state)))
  // Fires once on subscribe with the current context, then on each focus or terminal change.
  ctx.subscriptions.push(on('workspace.changed', () => void refresh()))
}
