// The plugin's worker: scans the focused workspace and drives the terminals that run scripts.
// Runs, usage counts and pins live in orca.storage, so a worker restart keeps them.
import type { OrcaWorkerApi } from 'orca/worker'
import { nodeFs } from './core/node-fs'
import { buildGradleCommand, buildTerminalCommand, isPackageManager, isShellSyntax } from './core/package-manager'
import { recordUsage, scriptKey, togglePin } from './core/runner-state'
import { scanProjects } from './core/scanner'
import type { RunEntry, RunnerState, ScanResult, UsageEntry, WorkspaceInfo } from './core/types'

const STORE = { runs: 'runs', usage: 'usage', pins: 'pins' } as const

const clampInt = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback

const readList = async <T>(orca: OrcaWorkerApi, key: string): Promise<T[]> => {
  const value = await orca.storage.get(key)
  return Array.isArray(value) ? (value as T[]) : []
}

const readSettings = async (orca: OrcaWorkerApi) => {
  const settings = await orca.settings.get()
  const fallback = settings.defaultPackageManager
  return {
    fallback: isPackageManager(fallback) ? fallback : 'npm',
    shell: isShellSyntax(settings.shellSyntax) ? settings.shellSyntax : 'posix',
    gradle: settings.scanGradle !== false,
    depth: clampInt(settings.scanDepth, 0, 4, 2),
    frequentLimit: clampInt(settings.frequentlyRunCount, 0, 20, 5)
  } as const
}

type Resolved = { workspace: WorkspaceInfo | null; notice: string | null }

/** The focused workspace with its folder path; only local folders can be scanned. */
const resolveWorkspace = async (orca: OrcaWorkerApi): Promise<Resolved> => {
  const context = await orca.host.call('workspace.readContext')
  const id = context?.workspaceId
  if (!context || !id) return { workspace: null, notice: 'Open a workspace to see its scripts.' }
  const { workspaces } = await orca.host.call('workspace.list')
  // Some ids embed the folder path after "::"; match by path when the id differs.
  const idPath = id.includes('::') ? id.slice(id.indexOf('::') + 2) : null
  const row = workspaces.find((item) => item.id === id) ?? workspaces.find((item) => item.path === idPath)
  if (!row) return { workspace: null, notice: 'Could not find the focused workspace folder.' }
  const workspace = { id, name: context.displayName || row.name, path: row.path }
  if (row.hostId && row.hostId !== 'local') {
    return { workspace, notice: 'Remote (SSH) workspaces are not supported yet.' }
  }
  return { workspace, notice: null }
}

/** Drops runs whose terminal is gone (closed by hand, or its workspace removed). */
const liveRuns = async (orca: OrcaWorkerApi): Promise<RunEntry[]> => {
  const runs = await readList<RunEntry>(orca, STORE.runs)
  const workspaceIds = [...new Set(runs.map((run) => run.workspaceId))]
  const alive = new Set<string>()
  await Promise.all(
    workspaceIds.map(async (workspaceId) => {
      try {
        const { terminals } = await orca.host.call('terminal.list', { workspaceId })
        for (const terminal of terminals) alive.add(terminal.id)
      } catch {
        // The workspace is gone: its runs are dropped below.
      }
    })
  )
  const kept = runs.filter((run) => alive.has(run.terminalId))
  if (kept.length !== runs.length) await orca.storage.set(STORE.runs, kept)
  return kept
}

const readState = async (orca: OrcaWorkerApi): Promise<RunnerState> => ({
  runs: await liveRuns(orca),
  usage: await readList<UsageEntry>(orca, STORE.usage),
  pins: await readList<string>(orca, STORE.pins)
})

/** Answers with the fresh state and tells every open panel. */
const publish = async (orca: OrcaWorkerApi): Promise<RunnerState> => {
  const state = await readState(orca)
  orca.panels.post('runner.changed', state)
  return state
}

const focusQuietly = async (orca: OrcaWorkerApi, terminalId: string): Promise<void> => {
  try {
    await orca.host.call('terminal.focus', { terminalId })
  } catch (error) {
    orca.log(`focus failed: ${String(error)}`)
  }
}

const closeQuietly = async (orca: OrcaWorkerApi, terminalId: string): Promise<void> => {
  try {
    await orca.host.call('terminal.close', { terminalId })
  } catch (error) {
    // Already closed by hand: nothing left to stop.
    orca.log(`close failed: ${String(error)}`)
  }
}

/** Opens a terminal running the script, stores the run and counts it. */
const startRun = async (orca: OrcaWorkerApi, base: Omit<RunEntry, 'terminalId' | 'startedAt'>): Promise<void> => {
  const { terminalId } = await orca.host.call('terminal.create', {
    workspaceId: base.workspaceId,
    title: `${base.script} · ${base.projectName}`,
    command: base.command
  })
  const now = Date.now()
  const runs = (await readList<RunEntry>(orca, STORE.runs)).filter((run) => run.key !== base.key)
  await orca.storage.set(STORE.runs, [...runs, { ...base, terminalId, startedAt: now }])
  const usage = await readList<UsageEntry>(orca, STORE.usage)
  const { key, projectPath, projectName, script } = base
  await orca.storage.set(STORE.usage, recordUsage(usage, { key, projectPath, projectName, script }, now))
  await focusQuietly(orca, terminalId)
}

const findRun = async (orca: OrcaWorkerApi, key: string): Promise<RunEntry | undefined> =>
  (await liveRuns(orca)).find((run) => run.key === key)

const removeRun = async (orca: OrcaWorkerApi, key: string): Promise<void> => {
  const runs = await readList<RunEntry>(orca, STORE.runs)
  await orca.storage.set(STORE.runs, runs.filter((run) => run.key !== key))
}

const activate = (orca: OrcaWorkerApi): void => {
  orca.panels.handle('scripts.scan', async (): Promise<ScanResult> => {
    const settings = await readSettings(orca)
    const { workspace, notice } = await resolveWorkspace(orca)
    const projects =
      workspace && !notice ? scanProjects(nodeFs, workspace.path, { depth: settings.depth, fallback: settings.fallback, gradle: settings.gradle }) : []
    return { workspace, projects, notice, frequentLimit: settings.frequentLimit }
  })

  orca.panels.handle('runner.state', () => readState(orca))

  orca.panels.handle('script.run', async (input) => {
    const key = scriptKey(input.projectPath, input.script)
    const running = await findRun(orca, key)
    if (running) {
      await focusQuietly(orca, running.terminalId)
      return publish(orca)
    }
    const { shell } = await readSettings(orca)
    const command = input.gradle
      ? buildGradleCommand(input.gradle, input.script, shell)
      : input.packageManager === 'gradle'
        ? null
        : buildTerminalCommand(input.projectPath, input.packageManager, input.script, shell)
    if (!command) throw new Error(`No Gradle build found for ${input.projectName}.`)
    await startRun(orca, {
      key,
      workspaceId: input.workspaceId,
      projectPath: input.projectPath,
      projectName: input.projectName,
      script: input.script,
      command
    })
    return publish(orca)
  })

  orca.panels.handle('script.stop', async ({ key }) => {
    const run = await findRun(orca, key)
    if (run) await closeQuietly(orca, run.terminalId)
    await removeRun(orca, key)
    return publish(orca)
  })

  orca.panels.handle('script.restart', async ({ key }) => {
    const run = await findRun(orca, key)
    if (!run) return publish(orca)
    await closeQuietly(orca, run.terminalId)
    await startRun(orca, run)
    return publish(orca)
  })

  orca.panels.handle('script.focus', async ({ key }) => {
    const run = await findRun(orca, key)
    if (run) await focusQuietly(orca, run.terminalId)
    return publish(orca)
  })

  orca.panels.handle('script.pin', async ({ key, pinned }) => {
    await orca.storage.set(STORE.pins, togglePin(await readList<string>(orca, STORE.pins), key, pinned))
    return publish(orca)
  })

  orca.panels.handle('usage.clear', async ({ key }) => {
    const usage = key ? (await readList<UsageEntry>(orca, STORE.usage)).filter((entry) => entry.key !== key) : []
    await orca.storage.set(STORE.usage, usage)
    return publish(orca)
  })
}

export default activate
