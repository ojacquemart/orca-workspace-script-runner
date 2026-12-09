// The plugin's worker: scans the focused workspace and drives the terminals that run scripts.
// Runs, usage counts, pins, typed Gradle commands and Gradle task lists live in orca.storage,
// so a worker restart keeps them.
import type { OrcaWorkerApi } from 'orca/worker'
import { joinJson, splitJson } from './core/chunks'
import { trimForPanel } from './core/filter'
import { buildInfo, buildNodes, findGradleBuilds, gradleArgs, parseTasksOutput, type GradleBuildDef, type ModuleTasks } from './core/gradle'
import { fingerprint, isDirectory, isWindows, runGradle } from './core/gradle-runner'
import { nodeFs } from './core/node-fs'
import {
  buildGradleCommand,
  buildTerminalCommand,
  gradleLabel,
  gradleProgram,
  gradleTasksCommand,
  isPackageManager,
  isShellSyntax,
  type GradleProgram
} from './core/package-manager'
import { finishNotice, findExitCode, isFinished, isNotifyWhen, withExitMarker } from './core/run-status'
import { recordUsage, scriptKey, togglePin } from './core/runner-state'
import { scanProjects } from './core/scanner'
import type { GradleBuildInfo, RunEntry, RunnerState, ScanResult, ScriptProject, UsageEntry, WorkspaceInfo } from './core/types'

const STORE = { runs: 'runs', usage: 'usage', pins: 'pins', custom: 'customCommands' } as const
const tasksKey = (buildId: string): string => `gradleTasks:${buildId}`

/** How often the terminals of unfinished runs are read for their end marker. */
const WATCH_INTERVAL_MS = 2500

/** Gradle is stopped when listing tasks takes longer than this. */
const LIST_TIMEOUT_MS = 5 * 60 * 1000

/** What Gradle last listed for a build. `tasks` survives a later failed refresh. */
type TaskCache = { fingerprint: string; listedAt: number; tasks: ModuleTasks | null; error: string | null }

/** How a TaskCache is saved: `tasks` as JSON pieces under `<key>#0`, `<key>#1`... (storage values max 256 KB). */
type SavedCache = Omit<TaskCache, 'tasks'> & { chunks: number }

type CustomCommands = Record<string, string[]>

const clampInt = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

const readList = async <T>(orca: OrcaWorkerApi, key: string): Promise<T[]> => {
  const value = await orca.storage.get(key)
  return Array.isArray(value) ? (value as T[]) : []
}

const readCustom = async (orca: OrcaWorkerApi): Promise<CustomCommands> => {
  const value = await orca.storage.get(STORE.custom)
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as CustomCommands) : {}
}

const readSettings = async (orca: OrcaWorkerApi) => {
  const settings = await orca.settings.get()
  const fallback = settings.defaultPackageManager
  return {
    fallback: isPackageManager(fallback) ? fallback : 'npm',
    shell: isShellSyntax(settings.shellSyntax) ? settings.shellSyntax : 'posix',
    notify: isNotifyWhen(settings.notifyOnFinish) ? settings.notifyOnFinish : 'always',
    gradle: settings.scanGradle !== false,
    distribution: settings.gradleDistribution === 'local' ? 'local' : 'wrapper',
    localGradle: text(settings.gradleLocalPath).trim(),
    extraArgs: text(settings.gradleArgs).trim(),
    depth: clampInt(settings.scanDepth, 0, 4, 2),
    frequentLimit: clampInt(settings.frequentlyRunCount, 0, 20, 5)
  } as const
}

type Settings = Awaited<ReturnType<typeof readSettings>>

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
  const workspace = { id, name: context.displayName || row.name, path: row.path.replace(/\\/g, '/') }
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

/**
 * Reads the last lines of every unfinished run's terminal every few seconds, only while there are
 * such runs. A run whose end marker shows up gets its exit code, a notification, and panels hear it.
 */
const createWatcher = (orca: OrcaWorkerApi) => {
  let timer: ReturnType<typeof setInterval> | undefined
  let busy = false

  const stop = (): void => {
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
  }

  const tick = async (): Promise<void> => {
    if (busy) return
    busy = true
    try {
      const runs = await liveRuns(orca)
      const pending = runs.filter((run) => !isFinished(run))
      if (pending.length === 0) return stop()
      const finished: RunEntry[] = []
      for (const run of pending) {
        try {
          const { lines } = await orca.host.call('terminal.read', { terminalId: run.terminalId, maxLines: 40 })
          const exitCode = findExitCode(lines)
          if (exitCode !== null) finished.push({ ...run, exitCode, finishedAt: Date.now() })
        } catch (error) {
          orca.log(`reading terminal ${run.terminalId} failed: ${String(error)}`)
        }
      }
      if (finished.length === 0) return
      // Re-read: a run may have been stopped or restarted while terminals were being read.
      const current = await readList<RunEntry>(orca, STORE.runs)
      const done = new Map(finished.map((run) => [run.terminalId, run]))
      await orca.storage.set(STORE.runs, current.map((run) => done.get(run.terminalId) ?? run))
      const { notify } = await readSettings(orca)
      for (const run of finished) {
        if (!current.some((item) => item.terminalId === run.terminalId)) continue
        const notice = finishNotice(run, notify)
        if (notice) await orca.host.call('notifications.show', notice).catch((error) => orca.log(`notification failed: ${String(error)}`))
      }
      await publish(orca)
    } finally {
      busy = false
    }
  }

  return {
    /** Starts watching if it is not already. */
    start: (): void => {
      if (timer !== undefined) return
      timer = setInterval(() => void tick().catch((error) => orca.log(`watch failed: ${String(error)}`)), WATCH_INTERVAL_MS)
      // Never keeps the worker process (or a test run) alive on its own.
      ;(timer as unknown as { unref?: () => void }).unref?.()
    }
  }
}

const activate = (orca: OrcaWorkerApi): void => {
  const watcher = createWatcher(orca)
  // Runs started before a worker restart are still watched.
  watcher.start()

  /** Builds of the last scan, by id, so runs and refreshes find their folder and wrapper. */
  const builds = new Map<string, GradleBuildDef>()
  /** Builds whose tasks Gradle is listing right now. */
  const listing = new Map<string, Promise<void>>()

  const programFor = (build: GradleBuildDef, settings: Settings): GradleProgram =>
    gradleProgram(build.wrapperDir, settings.distribution, settings.localGradle, settings.localGradle !== '' && isDirectory(settings.localGradle))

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
      const command = gradleTasksCommand(programFor(build, settings), isWindows(), settings.extraArgs)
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
    const custom = await readCustom(orca)
    const projects: ScriptProject[] = []
    const infos: GradleBuildInfo[] = []
    for (const build of findGradleBuilds(nodeFs, root, settings.depth)) {
      builds.set(build.dir, build)
      const cache = await readCache(build.dir)
      if (!cache && !listing.has(build.dir)) listTasks(build, settings)
      const loading = listing.has(build.dir)
      const source = loading ? 'loading' : cache?.error ? 'error' : cache?.tasks ? 'gradle' : 'files'
      projects.push(...buildNodes(build, cache?.tasks ?? build.fileTasks, gradleLabel(programFor(build, settings)), custom, Boolean(cache?.tasks)))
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
    const wanted = new Set([...(await readList<string>(orca, STORE.pins)), ...(await readList<UsageEntry>(orca, STORE.usage)).map((u) => u.key)])
    const { projects, truncated } = trimForPanel([...js, ...gradle.projects], view ?? {}, wanted)
    return { workspace, projects, builds: gradle.builds, notice: null, frequentLimit: settings.frequentLimit, ...(truncated ? { truncated } : {}) }
  })

  orca.panels.handle('runner.state', () => readState(orca))

  orca.panels.handle('script.run', async (input) => {
    const script = input.script.trim()
    if (!script) return publish(orca)
    const key = scriptKey(input.projectPath, script)
    const previous = await findRun(orca, key)
    if (previous && !isFinished(previous)) {
      await focusQuietly(orca, previous.terminalId)
      return publish(orca)
    }
    // Finished: run it again in a fresh terminal, replacing the old one.
    if (previous) await closeQuietly(orca, previous.terminalId)
    const settings = await readSettings(orca)
    let command: string
    if (input.gradle) {
      const build = builds.get(input.gradle.buildId)
      if (!build) throw new Error('This Gradle build is no longer in the workspace. Refresh the panel.')
      command = buildGradleCommand(build.dir, programFor(build, settings), gradleArgs(input.gradle.taskPrefix, script), settings.shell, settings.extraArgs)
      if (input.custom) {
        const custom = await readCustom(orca)
        const list = custom[input.projectPath] ?? []
        if (!list.includes(script)) await orca.storage.set(STORE.custom, { ...custom, [input.projectPath]: [...list, script] })
      }
    } else if (input.packageManager === 'gradle') {
      throw new Error(`No Gradle build found for ${input.projectName}.`)
    } else {
      command = buildTerminalCommand(input.projectPath, input.packageManager, script, settings.shell)
    }
    await startRun(orca, {
      key,
      workspaceId: input.workspaceId,
      projectPath: input.projectPath,
      projectName: input.projectName,
      script,
      command: withExitMarker(command, settings.shell)
    })
    watcher.start()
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
    const { finishedAt: _finishedAt, exitCode: _exitCode, ...again } = run
    await startRun(orca, again)
    watcher.start()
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

  orca.panels.handle('gradle.refresh', async ({ buildId }) => {
    const build = builds.get(buildId)
    if (!build) throw new Error('This Gradle build is no longer in the workspace. Refresh the panel.')
    listTasks(build, await readSettings(orca))
    return { listing: true }
  })

  orca.panels.handle('custom.remove', async ({ projectPath, script }) => {
    const custom = await readCustom(orca)
    const list = (custom[projectPath] ?? []).filter((line) => line !== script)
    const next = { ...custom }
    if (list.length > 0) next[projectPath] = list
    else delete next[projectPath]
    await orca.storage.set(STORE.custom, next)
    return { removed: true }
  })
}

export default activate
