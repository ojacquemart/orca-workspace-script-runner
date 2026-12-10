// What the focused workspace holds: its package.json projects and Gradle builds, as the panel's nodes.
import type { OrcaWorkerApi } from 'orca/worker'
import { buildInfo, buildNodes, findGradleBuilds, type GradleBuildDef } from '../core/gradle'
import { fingerprint, isDirectory } from '../core/gradle-runner'
import { nodeFs } from '../core/node-fs'
import { gradleLabel, gradleProgram, type GradleProgram } from '../core/package-manager'
import { scanProjects } from '../core/scanner'
import type { GradleBuildInfo, ScanResult, ScriptProject } from '../core/types'
import type { TaskLists } from './gradle-tasks'
import { readSettings, type Settings } from './settings'
import { resolveWorkspace } from './workspace'

/** Commands typed with Run…, by Gradle node. */
export type CustomCommands = Record<string, string[]>

export const programFor = (wrapperDir: string | null, settings: Settings): GradleProgram =>
  gradleProgram(wrapperDir, settings.distribution, settings.localGradle, settings.localGradle !== '' && isDirectory(settings.localGradle))

export type Scanner = ReturnType<typeof createScanner>

export const createScanner = (orca: OrcaWorkerApi, lists: TaskLists, typedCommands: () => Promise<CustomCommands>) => {
  /** Builds seen so far, by id, so runs and refreshes find their folder and wrapper. */
  const builds = new Map<string, GradleBuildDef>()

  const scanGradle = async (root: string, settings: Settings): Promise<{ projects: ScriptProject[]; builds: GradleBuildInfo[] }> => {
    const projects: ScriptProject[] = []
    const infos: GradleBuildInfo[] = []
    if (!settings.gradle) return { projects, builds: infos }
    const typed = await typedCommands()
    for (const build of findGradleBuilds(nodeFs, root, settings.depth)) {
      builds.set(build.dir, build)
      const list = lists.get(build.dir)
      const listed = Boolean(list?.tasks)
      projects.push(...buildNodes(build, list?.tasks ?? build.fileTasks, gradleLabel(programFor(build.wrapperDir, settings)), typed, listed))
      infos.push(
        buildInfo(build, {
          tasks: lists.isListing(build.dir) ? 'loading' : list?.error ? 'error' : listed ? 'gradle' : 'files',
          stale: listed && list?.fingerprint !== fingerprint(build.watchFiles),
          error: list?.error ?? null,
          listedAt: list?.tasks ? list.listedAt : null
        })
      )
    }
    return { projects, builds: infos }
  }

  return {
    /** The build of a node the panel shows. */
    build: (buildId: string): GradleBuildDef => {
      const build = builds.get(buildId)
      if (!build) throw new Error('This Gradle build is no longer in the workspace. Refresh the panel.')
      return build
    },
    /** Every project with every script: see trimForPanel for what the panel gets. */
    scan: async (): Promise<ScanResult> => {
      const settings = await readSettings(orca)
      const { workspace, notice } = await resolveWorkspace(orca)
      const { frequentLimit } = settings
      if (!workspace || notice) return { workspace, projects: [], builds: [], notice, frequentLimit }
      const js = scanProjects(nodeFs, workspace.path, { depth: settings.depth, fallback: settings.fallback })
      const gradle = await scanGradle(workspace.path, settings)
      return { workspace, projects: [...js, ...gradle.projects], builds: gradle.builds, notice: null, frequentLimit }
    }
  }
}
