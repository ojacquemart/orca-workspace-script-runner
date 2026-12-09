// Gradle support: finds a Gradle build, its modules (from settings.gradle) and a static list of
// common tasks per module. Never runs Gradle: everything comes from reading the build files.
import type { FsPort } from './scanner'
import type { GradleTarget, ScriptInfo, ScriptProject } from './types'

const SETTINGS_FILES = ['settings.gradle.kts', 'settings.gradle'] as const
const BUILD_FILES = ['build.gradle.kts', 'build.gradle'] as const

/** Folders that are never Gradle modules when discovering them from the file tree. */
const SKIP_DIRS = new Set(['build', 'buildSrc', 'gradle', 'node_modules', 'out', 'target', 'bin', 'src'])

/** Tasks offered for the root project; `clean build` runs both in one Gradle call. */
const ROOT_TASKS = ['build', 'test', 'clean', 'check', 'assemble', 'clean build'] as const
const MODULE_TASKS = ['build', 'test', 'clean', 'check'] as const

type Found = { name: string; text: string } | null

const findFile = (fs: FsPort, dir: string, names: readonly string[]): Found => {
  for (const name of names) {
    const text = fs.readText(`${dir}/${name}`)
    if (text !== null) return { name, text }
  }
  return null
}

/** Drops comments so commented-out includes and plugins are ignored. Keeps `://` in URLs. */
export const stripComments = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

/**
 * Module paths from `include` statements, without the leading colon: `include 'a', ':b:c'`,
 * `include("a")`, `include(":a", ":b")` over several lines. `includeBuild` is not a module.
 */
export const parseIncludes = (settings: string): string[] => {
  const modules: string[] = []
  const statement = /\binclude(?!\w)\s*\(?((?:\s*['"][^'"\n]+['"]\s*,?)+)/g
  for (const match of stripComments(settings).matchAll(statement)) {
    for (const literal of match[1].matchAll(/['"]([^'"\n]+)['"]/g)) {
      const path = literal[1].trim().replace(/^:+/, '')
      if (path && !modules.includes(path)) modules.push(path)
    }
  }
  return modules
}

/** `rootProject.name = 'x'` or `rootProject.name = "x"`. */
export const parseRootName = (settings: string): string | null =>
  /rootProject\.name\s*=\s*['"]([^'"\n]+)['"]/.exec(stripComments(settings))?.[1] ?? null

/** Extra tasks a build file's plugins add: `bootRun` for Spring Boot, `run` for `application`. */
export const pluginTasks = (build: string | null): string[] => {
  if (!build) return []
  const text = stripComments(build)
  const tasks: string[] = []
  if (/org\.springframework\.boot/.test(text)) tasks.push('bootRun')
  if (/(?:\bid\s*\(?\s*['"]application['"]|^\s*application\s*$|apply\s*\(?\s*plugin\s*[:=]\s*['"]application['"])/m.test(text)) {
    tasks.push('run')
  }
  return tasks
}

/** Gradle arguments for a task row: `clean build` in `:app` becomes `:app:clean :app:build`. */
export const gradleArgs = (taskPrefix: string, script: string): string =>
  script
    .split(/\s+/)
    .filter(Boolean)
    .map((task) => `${taskPrefix}${task}`)
    .join(' ')

/** Module folders found from the file tree, for builds whose settings compute their includes. */
const discoverModules = (fs: FsPort, root: string, maxDepth = 2): string[] => {
  const modules: string[] = []
  const visit = (dir: string, rel: string, level: number): void => {
    if (level > 0 && findFile(fs, dir, BUILD_FILES)) modules.push(rel.split('/').join(':'))
    if (level >= maxDepth) return
    for (const name of fs.listDirs(dir)) {
      if (name.startsWith('.') || SKIP_DIRS.has(name)) continue
      visit(`${dir}/${name}`, rel ? `${rel}/${name}` : name, level + 1)
    }
  }
  visit(root, '', 0)
  return modules
}

const baseName = (path: string): string => path.replace(/\/+$/, '').split('/').pop() || path

const relativeTo = (root: string, path: string): string =>
  path === root ? '.' : path.slice(root.replace(/\/+$/, '').length + 1)

const scripts = (tasks: readonly string[], taskPrefix: string, launcher: string): ScriptInfo[] =>
  [...new Set(tasks)].map((name) => ({ name, command: `${launcher} ${gradleArgs(taskPrefix, name)}` }))

/**
 * The Gradle projects rooted at `dir`: the root project first, then one per module. Empty when
 * `dir` has neither a settings nor a build file. A project's `path` is the file that defines it,
 * so it never collides with a package.json project in the same folder.
 */
export const scanGradle = (fs: FsPort, dir: string, workspaceRoot: string): ScriptProject[] => {
  const settings = findFile(fs, dir, SETTINGS_FILES)
  const build = findFile(fs, dir, BUILD_FILES)
  if (!settings && !build) return []

  const wrapper = fs.readText(`${dir}/gradlew`) !== null || fs.readText(`${dir}/gradlew.bat`) !== null
  const launcher = wrapper ? 'gradlew' : 'gradle'
  const target = (taskPrefix: string): GradleTarget => ({ rootPath: dir, taskPrefix, wrapper })

  const root: ScriptProject = {
    name: (settings && parseRootName(settings.text)) || baseName(dir),
    path: `${dir}/${(settings ?? build)!.name}`,
    relPath: relativeTo(workspaceRoot, dir),
    packageManager: 'gradle',
    scripts: scripts([...ROOT_TASKS, ...pluginTasks(build?.text ?? null), 'tasks'], '', launcher),
    gradle: target('')
  }

  const included = settings ? parseIncludes(settings.text) : []
  const modulePaths = settings && included.length === 0 ? discoverModules(fs, dir) : included
  const modules = modulePaths.map((modulePath): ScriptProject => {
    const moduleDir = `${dir}/${modulePath.split(':').join('/')}`
    const moduleBuild = findFile(fs, moduleDir, BUILD_FILES)
    const taskPrefix = `:${modulePath}:`
    return {
      name: `:${modulePath}`,
      path: `${moduleDir}/${moduleBuild?.name ?? 'build.gradle.kts'}`,
      relPath: relativeTo(workspaceRoot, moduleDir),
      packageManager: 'gradle',
      scripts: scripts([...MODULE_TASKS, ...pluginTasks(moduleBuild?.text ?? null)], taskPrefix, launcher),
      gradle: target(taskPrefix)
    }
  })

  return [root, ...modules.sort((a, b) => a.name.localeCompare(b.name))]
}
