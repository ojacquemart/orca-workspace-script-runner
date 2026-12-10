// The plugin's worker: answers the panel, scans the worktrees and starts scripts in terminals.
// What must survive a restart (runs, usage counts, pins, typed Gradle commands) lives in orca.storage.
import type { OrcaWorkerApi } from 'orca/worker'
import { trimForPanel } from './core/filter'
import { gradleArgs } from './core/gradle'
import { isWindows } from './core/gradle-runner'
import { argQuote, buildGradleCommand, buildTerminalCommand, gradleTasksCommand } from './core/package-manager'
import { finishNotice, isFinished, withExitFile } from './core/run-status'
import { scriptKey } from './core/runner-state'
import { buildSections } from './core/sections'
import { statusItem } from './core/status-item'
import type { LastRun, RunEntry, RunInput, RunnerState, ScanResult } from './core/types'
import { expandKey, type Worktree } from './core/worktrees'
import { cacheDir } from './services/cache-dir'
import { createCell } from './services/cell'
import { createExitFiles, isRunId } from './services/exit-files'
import { createFavorites } from './services/favorites'
import { createTaskLists } from './services/gradle-tasks'
import { createPanelOpener } from './services/orca-cli'
import { createRuns } from './services/runs'
import { createScanner, programFor, type CustomCommands } from './services/scan'
import { readSettings, type Settings } from './services/settings'
import { closeTerminal, createWorkspaces, focusQuietly } from './services/workspace'

/** Runs that ended longer ago than this were missed while Orca was closed: they get no notification. */
const FRESH_MS = 30_000

/** A panel that loads this soon after a click on the status bar was opened by it. */
const CLICK_MS = 20_000

const asRecord = (raw: unknown): CustomCommands => (raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as CustomCommands) : {})

/** What to start: a run without what only starting it gives. */
type RunTarget = Omit<RunEntry, 'id' | 'terminalId' | 'command' | 'startedAt' | 'finishedAt' | 'exitCode'>

let close: (() => Promise<unknown>) | undefined

/** `openPanel` shows the plugin's panel in Orca's sidebar. */
export const activateWith = (openPanel: () => Promise<void>) => (orca: OrcaWorkerApi): void => {
  const workspaces = createWorkspaces(orca)
  const favorites = createFavorites(orca, workspaces.all)
  const custom = createCell<CustomCommands>(orca, 'customCommands', asRecord)
  const last = createCell<LastRun | null>(orca, 'lastRun', (raw) => (isRunId((raw as LastRun | null)?.id) ? (raw as LastRun) : null))
  const exits = createExitFiles(cacheDir())
  const lists = createTaskLists(orca, cacheDir(), (buildId) => orca.panels.post('gradle.changed', { buildId }))
  const scanner = createScanner(orca, workspaces, lists, custom.get)

  const notify = async (ended: RunEntry[]): Promise<void> => {
    const { notify: when } = await readSettings(orca)
    for (const run of ended) {
      const notice = Date.now() - (run.finishedAt ?? 0) < FRESH_MS ? finishNotice(run, when) : null
      if (!notice) continue
      try {
        const { delivered } = await orca.host.call('notifications.show', notice)
        if (!delivered) orca.log(`the system refused the notification for ${run.script}`)
      } catch (error) {
        orca.log(`notification for ${run.script} failed: ${String(error)}`)
      }
    }
  }

  const runs = createRuns(orca, exits, {
    finished: (ended) => {
      const newest = ended.reduce((a, b) => ((b.finishedAt ?? 0) > (a.finishedAt ?? 0) ? b : a))
      // At once, so that the status bar update that follows shows it.
      void last.update(() => newest).catch((error) => orca.log(`saving the last run failed: ${String(error)}`))
      void notify(ended).catch((error) => orca.log(`notification failed: ${String(error)}`))
    },
    changed: () => void publish().catch((error) => orca.log(`telling the panel failed: ${String(error)}`))
  })
  close = async () => Promise.all([runs.close(), favorites.flush(), custom.flush(), last.flush()])

  const readState = async (): Promise<RunnerState> => {
    // The panel asks for a scan and the state together: the sections use what that scan finds.
    await scanner.settled()
    const settings = await readSettings(orca)
    // Without Orca's list, the runs still show.
    const { all, current } = await workspaces.place().catch(() => ({ all: [] as Worktree[], current: null }))
    const { pins, usage } = await favorites.read()
    const list = await runs.list()
    const sections = buildSections({
      worktrees: all, current, runs: list, pins, usage, limit: settings.frequentLimit, nodesOf: ({ path }) => scanner.nodesOf(path, settings)
    })
    return { runs: list, pins: pins.flatMap((key) => expandKey(key, all)), sections }
  }

  let shown = ''
  const showStatus = async (): Promise<void> => {
    const { statusBar } = await readSettings(orca)
    const item = statusItem(await runs.list(), await last.get(), statusBar)
    const key = JSON.stringify(item)
    if (key === shown) return
    shown = key
    await orca.host.call('statusBar.update', { id: 'runs', ...item })
  }

  const updateStatus = (): void =>
    void showStatus().catch((error) => {
      shown = ''
      orca.log(`status bar failed: ${String(error)}`)
    })

  /** Answers with the state, and tells every open panel and the status bar. */
  const publish = async (): Promise<RunnerState> => {
    updateStatus()
    const state = await readState()
    orca.panels.post('runner.changed', state)
    return state
  }

  // Orca starts the worker with itself (it has a status bar item), so runs started before are followed
  // again even when the panel stays closed.
  void runs
    .refresh()
    .then(publish)
    .catch((error) => orca.log(`reading the runs failed: ${String(error)}`))
  runs.watch()
  orca.settings.onDidChange(() => {
    scanner.forget()
    void publish().catch((error) => orca.log(`applying the settings failed: ${String(error)}`))
  })
  void dropStoredTaskLists(orca).catch((error) => orca.log(`cleaning the storage failed: ${String(error)}`))

  /** The command line of a run, with the settings of now: a restart follows a changed setting. */
  const commandFor = ({ tool, gradle, projectPath, script }: RunTarget, settings: Settings): string => {
    if (gradle) {
      return buildGradleCommand(gradle.buildId, programFor(gradle.wrapperDir, settings), gradleArgs(gradle.taskPrefix, script, argQuote(settings.shell)), settings.shell, settings.extraArgs)
    }
    if (tool === 'gradle') throw new Error(`No Gradle build found for ${script}. Refresh the panel.`)
    return buildTerminalCommand(projectPath, tool, script, settings.shell)
  }

  /** Opens a terminal running the script, follows the run and counts it. Orca only goes there when it is in the focused worktree. */
  const start = async (target: RunTarget): Promise<void> => {
    const settings = await readSettings(orca)
    const command = commandFor(target, settings)
    const id = exits.create()
    const { terminalId } = await orca.host.call('terminal.create', {
      workspaceId: target.workspaceId,
      title: `${target.script} · ${target.projectName}`,
      command: withExitFile(command, exits.path(id), settings.shell)
    })
    const now = Date.now()
    await runs.add({ ...target, id, terminalId, command, startedAt: now })
    await favorites.count(target.key, now)
    if (await workspaces.isHere(target).catch(() => true)) await focusQuietly(orca, terminalId)
  }

  /** Scripts being started or restarted: opening a terminal takes up to a second, and a double click must not open two. */
  const starting = new Set<string>()

  const once = async (key: string, task: () => Promise<void>): Promise<RunnerState> => {
    if (!starting.has(key)) {
      starting.add(key)
      try {
        await task()
      } finally {
        starting.delete(key)
      }
    }
    return publish()
  }

  const targetOf = ({ workspaceId, projectPath, projectName, packageManager, gradle }: RunInput, script: string): RunTarget => {
    const target = { key: scriptKey(projectPath, script), workspaceId, projectPath, projectName, script, tool: packageManager }
    return gradle ? { ...target, gradle: { ...gradle, wrapperDir: scanner.build(gradle.buildId).wrapperDir } } : target
  }

  // A click on the status bar item, or "Show frequent scripts" in Orca's command palette.
  let clickedAt = 0
  orca.commands.register('show-frequent', async () => {
    clickedAt = Date.now()
    orca.panels.post('panel.show', { tab: 'frequent' })
    void last
      .update((run) => (run && !run.seen ? { ...run, seen: true } : run))
      .catch((error) => orca.log(`saving the last run failed: ${String(error)}`))
      .finally(updateStatus)
    try {
      await openPanel()
    } catch (error) {
      // Orca only says that the command failed.
      orca.log(String(error))
      throw error
    }
  })

  orca.panels.handle('panel.tab', async () => ({ tab: Date.now() - clickedAt < CLICK_MS ? ('frequent' as const) : null }))

  orca.panels.handle('scripts.scan', async (view): Promise<ScanResult> => {
    const { projects, ...scan } = scanner.lastScan(view?.sameScanOf) ?? (await scanner.scan())
    const trimmed = trimForPanel(projects, view ?? {})
    return { ...scan, projects: trimmed.projects, ...(trimmed.truncated ? { truncated: true } : {}) }
  })

  orca.panels.handle('runner.state', async () => {
    await runs.refresh()
    return readState()
  })

  orca.panels.handle('script.run', async (input) => {
    const script = input.script.trim()
    if (!script) return publish()
    const target = targetOf(input, script)
    return once(target.key, async () => {
      await runs.refresh()
      const previous = await runs.find(target.key)
      if (previous && !isFinished(previous)) return focusQuietly(orca, previous.terminalId)
      // Finished: run it again in a fresh terminal, replacing the old one.
      if (previous) await closeTerminal(orca, previous)
      await start(target)
      if (input.custom) {
        await custom.update((all) => {
          const list = all[input.projectPath] ?? []
          return list.includes(script) ? all : { ...all, [input.projectPath]: [...list, script] }
        })
      }
    })
  })

  /** Ends a run and closes its terminal. Throws, with the run still listed, when Orca leaves it open. */
  const end = async (run: RunEntry): Promise<void> => {
    // Out of the list first: what the dying command saves must not be reported.
    await runs.remove(run.key)
    if (await closeTerminal(orca, run)) return
    await runs.add(run)
    throw new Error(`Orca did not let the plugin close the terminal of ${run.script}. Go to that terminal to stop it.`)
  }

  orca.panels.handle('script.stop', async ({ key }) => {
    const run = await runs.find(key)
    if (run) await end(run)
    return publish()
  })

  orca.panels.handle('script.restart', ({ key }) =>
    once(key, async () => {
      const run = await runs.find(key)
      if (!run) return
      await end(run)
      const { id: _id, terminalId: _terminalId, command: _command, startedAt: _startedAt, finishedAt: _finishedAt, exitCode: _exitCode, ...target } = run
      await start(target)
    })
  )

  orca.panels.handle('script.focus', async ({ key }) => {
    const run = await runs.find(key)
    if (run) await focusQuietly(orca, run.terminalId)
    return publish()
  })

  orca.panels.handle('script.pin', async ({ key, pinned }) => {
    await favorites.pin(key, pinned)
    return publish()
  })

  orca.panels.handle('usage.clear', async () => {
    await favorites.clearCounts()
    return publish()
  })

  orca.panels.handle('gradle.refresh', async ({ buildId }) => {
    const build = scanner.build(buildId)
    const settings = await readSettings(orca)
    lists.request(build, gradleTasksCommand(programFor(build.wrapperDir, settings), isWindows(), settings.extraArgs))
    return { listing: true }
  })

  orca.panels.handle('custom.remove', async ({ projectPath, script }) => {
    await custom.update(({ [projectPath]: lines = [], ...others }) => {
      const left = lines.filter((line) => line !== script)
      return left.length > 0 ? { ...others, [projectPath]: left } : others
    })
    await favorites.forget(scriptKey(projectPath, script))
    void publish().catch((error) => orca.log(`telling the panel failed: ${String(error)}`))
    return { removed: true }
  })
}

/** Versions before 0.5 kept task lists in orca.storage: megabytes that saving a single pin wrote again. */
const dropStoredTaskLists = async (orca: OrcaWorkerApi): Promise<void> => {
  for (const key of await orca.storage.keys()) if (key.startsWith('gradleTasks:')) await orca.storage.delete(key)
}

/** Orca waits up to 2 seconds for this before it stops the worker. */
export const deactivate = (): Promise<unknown> | undefined => close?.()

export default activateWith(createPanelOpener())
