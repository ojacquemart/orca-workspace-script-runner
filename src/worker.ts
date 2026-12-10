// The plugin's worker: answers the panel, scans the focused workspace and starts scripts in terminals.
// What must survive a restart (runs, usage counts, pins, typed Gradle commands) lives in orca.storage.
import type { OrcaWorkerApi } from 'orca/worker'
import { joinJson, splitJson } from './core/chunks'
import { trimForPanel } from './core/filter'
import { buildInfo, buildNodes, findGradleBuilds, gradleArgs, parseTasksOutput, type GradleBuildDef, type ModuleTasks } from './core/gradle'
import { fingerprint, isDirectory, isWindows, runGradle } from './core/gradle-runner'
import { nodeFs } from './core/node-fs'
import { buildGradleCommand, buildTerminalCommand, gradleLabel, gradleProgram, gradleTasksCommand, type GradleProgram } from './core/package-manager'
import { finishNotice, isFinished, withExitFile } from './core/run-status'
import { recordUsage, scriptKey, togglePin } from './core/runner-state'
import { statusItem } from './core/status-item'
import { scanProjects } from './core/scanner'
import type { GradleBuildInfo, RunEntry, RunInput, RunnerState, ScanResult, ScriptProject, UsageEntry } from './core/types'
import { cacheDir } from './services/cache-dir'
import { createCell } from './services/cell'
import { createExitFiles, isRunId } from './services/exit-files'
import { createRuns } from './services/runs'
import { readSettings, type Settings } from './services/settings'
import { closeQuietly, focusQuietly, resolveWorkspace } from './services/workspace'

const tasksKey = (buildId: string): string => `gradleTasks:${buildId}`

/** Runs that ended longer ago than this were missed while Orca was closed: they get no notification. */
const FRESH_MS = 30_000

/** Gradle is stopped when listing tasks takes longer than this. */
const LIST_TIMEOUT_MS = 5 * 60 * 1000

/** What Gradle last listed for a build. `tasks` survives a later failed refresh. */
type TaskCache = { fingerprint: string; listedAt: number; tasks: ModuleTasks | null; error: string | null }

/** How a TaskCache is saved: `tasks` as JSON pieces under `<key>#0`, `<key>#1`... (storage values max 256 KB). */
type SavedCache = Omit<TaskCache, 'tasks'> & { chunks: number }

type CustomCommands = Record<string, string[]>

const asList = <T>(raw: unknown): T[] => (Array.isArray(raw) ? raw : [])
const asRecord = (raw: unknown): CustomCommands => (raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as CustomCommands) : {})

/** What to start: a run without what only starting it gives. */
type RunTarget = Omit<RunEntry, 'id' | 'terminalId' | 'command' | 'startedAt' | 'finishedAt' | 'exitCode'>

let close: (() => Promise<unknown>) | undefined

const activate = (orca: OrcaWorkerApi): void => {
  const usage = createCell<UsageEntry[]>(orca, 'usage', asList)
  const pins = createCell<string[]>(orca, 'pins', asList)
  const custom = createCell<CustomCommands>(orca, 'customCommands', asRecord)
  /** The newest finished run: the status bar shows it until the next one starts. */
  const last = createCell<RunEntry | null>(orca, 'lastRun', (raw) => (isRunId((raw as RunEntry | null)?.id) ? (raw as RunEntry) : null))
  const exits = createExitFiles(cacheDir())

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
  close = async () => Promise.all([runs.close(), usage.flush(), pins.flush(), custom.flush(), last.flush()])

  const readState = async (): Promise<RunnerState> => ({ runs: await runs.list(), usage: await usage.get(), pins: await pins.get() })

  let shown = ''
  const showStatus = async (): Promise<void> => {
    const item = statusItem(await runs.list(), await last.get())
    const key = JSON.stringify(item)
    if (key === shown) return
    shown = key
    await orca.host.call('statusBar.update', { id: 'runs', ...item })
  }

  /** Answers with the state, and tells every open panel and the status bar. */
  const publish = async (): Promise<RunnerState> => {
    void showStatus().catch((error) => orca.log(`status bar failed: ${String(error)}`))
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

  /** Builds of the last scan, by id, so runs and refreshes find their folder and wrapper. */
  const builds = new Map<string, GradleBuildDef>()
  /** Builds whose tasks Gradle is listing right now. */
  const listing = new Map<string, Promise<void>>()

  const programFor = (wrapperDir: string | null, settings: Settings): GradleProgram =>
    gradleProgram(wrapperDir, settings.distribution, settings.localGradle, settings.localGradle !== '' && isDirectory(settings.localGradle))

  /** The command line of a run, with the settings of now: a restart follows a changed setting. */
  const commandFor = ({ tool, gradle, projectPath, script }: RunTarget, settings: Settings): string => {
    if (gradle) {
      return buildGradleCommand(gradle.buildId, programFor(gradle.wrapperDir, settings), gradleArgs(gradle.taskPrefix, script), settings.shell, settings.extraArgs)
    }
    if (tool === 'gradle') throw new Error(`No Gradle build found for ${script}. Refresh the panel.`)
    return buildTerminalCommand(projectPath, tool, script, settings.shell)
  }

  /** Opens a terminal running the script, follows the run and counts it. */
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
    const { key, projectPath, projectName, script } = target
    await usage.update((entries) => recordUsage(entries, { key, projectPath, projectName, script }, now))
    await focusQuietly(orca, terminalId)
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
    if (!gradle) return target
    const build = builds.get(gradle.buildId)
    if (!build) throw new Error('This Gradle build is no longer in the workspace. Refresh the panel.')
    return { ...target, gradle: { ...gradle, wrapperDir: build.wrapperDir } }
  }


  /** Task lists by build, read from storage once: a big build's list is close to a megabyte. */
  const caches = new Map<string, TaskCache | null>()

  const readCache = async (buildId: string): Promise<TaskCache | null> => {
    if (caches.has(buildId)) return caches.get(buildId) ?? null
    const key = tasksKey(buildId)
    const saved = (await orca.storage.get(key)) as SavedCache | null
    let cache: TaskCache | null = null
    if (saved && typeof saved === 'object' && typeof saved.chunks === 'number') {
      const parts = await Promise.all(Array.from({ length: saved.chunks }, (_, i) => orca.storage.get(`${key}#${i}`)))
      const tasks = saved.chunks > 0 ? joinJson<ModuleTasks>(parts) : null
      // Pieces missing or broken: treat as never listed, so Gradle is asked again.
      if (saved.chunks === 0 || tasks) cache = { fingerprint: saved.fingerprint, listedAt: saved.listedAt, error: saved.error, tasks }
    }
    caches.set(buildId, cache)
    return cache
  }

  /** Remembers the cache in memory first, so a storage failure never makes the plugin list again and again. */
  const writeCache = async (buildId: string, cache: TaskCache): Promise<void> => {
    caches.set(buildId, cache)
    const key = tasksKey(buildId)
    const previous = (await orca.storage.get(key)) as SavedCache | null
    const parts = cache.tasks ? splitJson(cache.tasks) : []
    for (const [i, part] of parts.entries()) await orca.storage.set(`${key}#${i}`, part)
    const { tasks: _tasks, ...meta } = cache
    await orca.storage.set(key, { ...meta, chunks: parts.length })
    for (let i = parts.length; i < (previous?.chunks ?? 0); i++) await orca.storage.delete(`${key}#${i}`)
  }

  /** Asks Gradle for every task of the build in the background; panels hear `gradle.changed` when done. */
  const listTasks = (build: GradleBuildDef, settings: Settings): void => {
    if (listing.has(build.dir)) return
    const job = (async () => {
      const stamp = fingerprint(build.watchFiles)
      const command = gradleTasksCommand(programFor(build.wrapperDir, settings), isWindows(), settings.extraArgs)
      orca.log(`listing Gradle tasks in ${build.dir}: ${command}`)
      const result = await runGradle(command, build.dir, LIST_TIMEOUT_MS)
      const tasks = result.ok ? parseTasksOutput(result.stdout) : null
      const found = tasks !== null && Object.keys(tasks).length > 0
      const previous = await readCache(build.dir)
      const cache: TaskCache = found
        ? { fingerprint: stamp, listedAt: Date.now(), tasks, error: null }
        : {
            fingerprint: previous?.fingerprint ?? stamp,
            listedAt: previous?.listedAt ?? Date.now(),
            tasks: previous?.tasks ?? null,
            error: result.ok ? 'Gradle listed no tasks.' : result.message
          }
      await writeCache(build.dir, cache)
      orca.log(found ? `listed Gradle tasks of ${build.name}` : `listing Gradle tasks of ${build.name} failed: ${cache.error}`)
    })()
      .catch((error) => {
        orca.log(`listing Gradle tasks failed: ${String(error)}`)
        // Keep what memory has (the listed tasks when only saving failed), so this is not retried on every scan.
        const kept = caches.get(build.dir)
        caches.set(build.dir, kept ?? { fingerprint: '', listedAt: Date.now(), tasks: null, error: `Could not list or save the tasks: ${String(error)}` })
      })
      .finally(() => {
        listing.delete(build.dir)
        orca.panels.post('gradle.changed', { buildId: build.dir })
      })
    listing.set(build.dir, job)
  }

  /** The Gradle nodes and build summaries of the workspace; starts the first listing of new builds. */
  const scanGradle = async (root: string, settings: Settings): Promise<{ projects: ScriptProject[]; builds: GradleBuildInfo[] }> => {
    if (!settings.gradle) return { projects: [], builds: [] }
    const typed = await custom.get()
    const projects: ScriptProject[] = []
    const infos: GradleBuildInfo[] = []
    for (const build of findGradleBuilds(nodeFs, root, settings.depth)) {
      builds.set(build.dir, build)
      const cache = await readCache(build.dir)
      if (!cache && !listing.has(build.dir)) listTasks(build, settings)
      const loading = listing.has(build.dir)
      const source = loading ? 'loading' : cache?.error ? 'error' : cache?.tasks ? 'gradle' : 'files'
      projects.push(...buildNodes(build, cache?.tasks ?? build.fileTasks, gradleLabel(programFor(build.wrapperDir, settings)), typed, Boolean(cache?.tasks)))
      infos.push(
        buildInfo(build, {
          tasks: source,
          stale: Boolean(cache?.tasks) && cache?.fingerprint !== fingerprint(build.watchFiles),
          error: cache?.error ?? null,
          listedAt: cache?.tasks ? cache.listedAt : null
        })
      )
    }
    return { projects, builds: infos }
  }

  orca.panels.handle('scripts.scan', async (view): Promise<ScanResult> => {
    const settings = await readSettings(orca)
    const { workspace, notice } = await resolveWorkspace(orca)
    if (!workspace || notice) return { workspace, projects: [], builds: [], notice, frequentLimit: settings.frequentLimit }
    const js = scanProjects(nodeFs, workspace.path, { depth: settings.depth, fallback: settings.fallback })
    const gradle = await scanGradle(workspace.path, settings)
    // Pinned and used scripts always go, so the Frequent tab can show them.
    const wanted = new Set([...(await pins.get()), ...(await usage.get()).map((entry) => entry.key)])
    const { projects, truncated } = trimForPanel([...js, ...gradle.projects], view ?? {}, wanted)
    return { workspace, projects, builds: gradle.builds, notice: null, frequentLimit: settings.frequentLimit, ...(truncated ? { truncated } : {}) }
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
      if (previous) await closeQuietly(orca, previous.terminalId)
      await start(target)
      if (input.custom) {
        await custom.update((all) => {
          const list = all[input.projectPath] ?? []
          return list.includes(script) ? all : { ...all, [input.projectPath]: [...list, script] }
        })
      }
    })
  })

  orca.panels.handle('script.stop', async ({ key }) => {
    const run = await runs.find(key)
    // Out of the list first: what the dying command saves must not be reported.
    await runs.remove(key)
    if (run) await closeQuietly(orca, run.terminalId)
    return publish()
  })

  orca.panels.handle('script.restart', ({ key }) =>
    once(key, async () => {
      const run = await runs.find(key)
      if (!run) return
      await runs.remove(key)
      await closeQuietly(orca, run.terminalId)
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
    await pins.update((list) => togglePin(list, key, pinned))
    return publish()
  })

  orca.panels.handle('usage.clear', async ({ key }) => {
    await usage.update((entries) => (key ? entries.filter((entry) => entry.key !== key) : []))
    return publish()
  })

  orca.panels.handle('gradle.refresh', async ({ buildId }) => {
    const build = builds.get(buildId)
    if (!build) throw new Error('This Gradle build is no longer in the workspace. Refresh the panel.')
    listTasks(build, await readSettings(orca))
    return { listing: true }
  })

  orca.panels.handle('custom.remove', async ({ projectPath, script }) => {
    await custom.update(({ [projectPath]: lines = [], ...others }) => {
      const left = lines.filter((line) => line !== script)
      return left.length > 0 ? { ...others, [projectPath]: left } : others
    })
    return { removed: true }
  })
}

/** Orca waits up to 2 seconds for this before it stops the worker. */
export const deactivate = (): Promise<unknown> | undefined => close?.()

export default activate
