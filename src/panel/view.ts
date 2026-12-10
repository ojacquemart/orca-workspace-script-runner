// Pure render functions: state in, HTML string out. Every value from package.json and Gradle is escaped.
import { filterProjects } from '../core/filter'
import { durationOf, outcomeOf } from '../core/run-status'
import { rankFrequent, scriptKey } from '../core/runner-state'
import type { GradleBuildInfo, RunEntry, ScriptInfo, ScriptProject } from '../core/types'
import { ICONS, PACKAGE_MANAGER_ICONS, type IconName } from './icons'
import type { PanelState, ViewTab } from './store'

/** A build with more modules than this starts collapsed. */
const OPEN_BUILD_MAX_MODULES = 10

const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)

const iconButton = (icon: IconName, action: string, label: string, data: string, extra = ''): string =>
  `<button class="c-row_btn ${extra}" data-action="${action}" ${data} title="${esc(label)}" aria-label="${esc(label)}">${ICONS[icon]}</button>`

/** The grey text of a row: the command for package.json scripts, the task group for Gradle tasks. */
const describe = (project: ScriptProject, script: ScriptInfo): string => {
  if (project.packageManager !== 'gradle') return script.command
  if (script.custom) return 'typed command'
  const where = script.modules === undefined ? '' : script.modules === 0 ? 'root project' : script.modules === 1 ? '1 module' : `${script.modules} modules`
  return [script.group, where].filter(Boolean).join(' · ')
}

const tooltip = (project: ScriptProject, script: ScriptInfo): string => {
  const lines = [script.name, script.description, script.command]
  if (project.gradle && !project.gradle.taskPrefix && !script.custom) lines.push('Runs in every module that has this task.')
  return lines.filter(Boolean).join('\n')
}

type RowOptions = { project: ScriptProject; script: ScriptInfo; run?: RunEntry; pinned: boolean; meta?: string }

/** How a finished run ended, for the row: "✓ 2m 13s", "✗ exit 1 · 2m 13s" or "stopped · 12s". */
const endText = (run: RunEntry): string => {
  const outcome = outcomeOf(run)
  return `${outcome === 'success' ? '✓' : outcome === 'stopped' ? 'stopped ·' : `✗ exit ${run.exitCode} ·`} ${durationOf(run)}`
}

const scriptRow = ({ project, script, run, pinned, meta }: RowOptions): string => {
  const key = scriptKey(project.path, script.name)
  const data = `data-key="${esc(key)}" data-project="${esc(project.path)}" data-script="${esc(script.name)}"`
  const label = `${script.name} (${project.name})`
  const outcome = run ? outcomeOf(run) : null
  const finished = outcome !== null
  const runControls = run
    ? iconButton('terminal', 'focus', `Focus terminal: ${label}`, data) +
      iconButton('reload', 'restart', finished ? `Run ${label} again` : `Restart ${label}`, data) +
      iconButton('stop', 'stop', finished ? `Close the terminal of ${label}` : `Stop ${label}`, data)
    : iconButton('play', 'run', `Run ${label}`, data)
  const pinButton = iconButton('star', 'pin', pinned ? `Unpin ${label}` : `Pin ${label}`, `${data} data-pinned="${pinned}"`, pinned ? 'is-pinned' : '')
  const forget = script.custom && !run ? iconButton('close', 'custom-remove', `Forget ${label}`, data) : ''
  const state = !run ? '' : ` is-running${outcome ? { success: ' is-done', failure: ' is-failed', stopped: ' is-stopped' }[outcome] : ''}`
  const icon = !run ? ICONS.play : outcome ? ICONS[({ success: 'check', failure: 'cross', stopped: 'stop' } as const)[outcome]] : ICONS.pause
  const shownMeta = [meta, run && finished ? endText(run) : ''].filter(Boolean).join(' · ')
  return `
    <div class="c-row${state}${pinned ? ' is-pinned' : ''}" role="button" tabindex="0" data-action="activate" ${data}
      title="${esc(tooltip(project, script))}">
      <span class="c-row_icon">${icon}</span>
      <span class="c-row_name">${esc(script.name)}</span>
      <span class="c-row_desc">${esc(describe(project, script))}</span>
      ${shownMeta ? `<span class="c-row_meta">${esc(shownMeta)}</span>` : ''}
      <span class="c-row_actions">${runControls}${forget}${pinButton}</span>
    </div>`
}

const empty = (title: string, hint: string): string =>
  `<div class="c-empty"><div class="c-empty_title">${esc(title)}</div><div class="c-empty_hint">${esc(hint)}</div></div>`

export { filterProjects }

type Marks = { runs: Map<string, RunEntry>; pins: Set<string> }

const rows = (project: ScriptProject, marks: Marks): string =>
  project.scripts
    .map((script) => {
      const key = scriptKey(project.path, script.name)
      return scriptRow({ project, script, run: marks.runs.get(key), pinned: marks.pins.has(key) })
    })
    .join('')

/** Open unless the person flipped it; `defaultOpen` false for Gradle modules and big builds. */
const isOpen = (state: PanelState, id: string, defaultOpen: boolean): boolean =>
  state.query.trim() !== '' || defaultOpen !== state.collapsed.includes(id)

const jsGroup = (state: PanelState, project: ScriptProject, marks: Marks): string => {
  const open = isOpen(state, project.path, true)
  return `
    <section class="c-group${open ? ' is-open' : ''}">
      <button class="c-group_head" data-action="toggle" data-project="${esc(project.path)}" aria-expanded="${open}" title="${esc(project.path)}">
        <span class="c-group_chev">${ICONS.chevron}</span>
        <span class="c-group_icon">${PACKAGE_MANAGER_ICONS[project.packageManager]}</span>
        <span class="c-group_name">${esc(project.name)}</span>
        <span class="c-group_desc">${esc(project.relPath === '.' ? project.packageManager : `${project.packageManager} · ${project.relPath}`)}</span>
        <span class="c-group_count">${project.scripts.length}</span>
      </button>
      <div class="c-group_body">${open ? rows(project, marks) : ''}</div>
    </section>`
}

const headButton = (icon: IconName, action: string, label: string, data: string): string =>
  `<button class="c-row_btn" data-action="${action}" ${data} title="${esc(label)}" aria-label="${esc(label)}">${ICONS[icon]}</button>`

/** The Run… box: any command line, run with the node's module prefix. */
const customBox = (state: PanelState, project: ScriptProject): string =>
  state.customFor === project.path
    ? `<div class="c-custom"><input class="c-custom_input" data-project="${esc(project.path)}" type="text" spellcheck="false" autocomplete="off"
        placeholder="${esc(project.gradle?.taskPrefix ? `Tasks for ${project.name}, e.g. clean build -x test` : 'Tasks, e.g. clean build -x test')}" aria-label="${esc(`Run a command in ${project.name}`)}" /></div>`
    : ''

const BUILD_STATUS: Record<GradleBuildInfo['tasks'], string> = {
  files: 'tasks from build files',
  loading: 'loading tasks…',
  gradle: '',
  error: 'task listing failed'
}

const buildStatus = (build: GradleBuildInfo): string => {
  if (build.tasks === 'loading') {
    return `<div class="c-build_status">Asking Gradle for every task… The tasks below come from the build files until it answers.</div>`
  }
  if (build.error) {
    return `<div class="c-build_status is-danger"><strong>Gradle could not list the tasks.</strong> ${build.listedAt ? 'Showing the last list.' : 'Showing tasks from the build files.'}<pre>${esc(build.error)}</pre></div>`
  }
  if (build.tasks === 'files') {
    return `<div class="c-build_status">Basic tasks, read from the build files. <button class="c-link_btn" data-action="gradle-refresh" data-build="${esc(build.id)}" title="Runs this build's Gradle: only do it for code you trust.">List all tasks</button></div>`
  }
  if (build.stale) return `<div class="c-build_status">The build files changed: tasks may be out of date. Click ↻ to ask Gradle again.</div>`
  return ''
}

const gradleBuild = (state: PanelState, build: GradleBuildInfo, nodes: ScriptProject[], marks: Marks, searching: boolean): string => {
  const [wide, ...modules] = nodes
  if (!wide) return ''
  const open = isOpen(state, wide.path, build.moduleCount <= OPEN_BUILD_MAX_MODULES)
  const status = [build.relPath === '.' ? '' : build.relPath, build.wrapperDir ? '' : 'no wrapper', build.stale ? 'out of date' : BUILD_STATUS[build.tasks]]
    .filter(Boolean)
    .join(' · ')
  const buildData = `data-build="${esc(build.id)}"`
  const moduleHtml = modules
    .map((module) => {
      const moduleOpen = isOpen(state, module.path, false) || state.customFor === module.path
      return `
        <section class="c-group c-module${moduleOpen ? ' is-open' : ''}">
          <div class="c-group_head" role="button" tabindex="0" data-action="toggle" data-project="${esc(module.path)}" aria-expanded="${moduleOpen}" title="${esc(module.relPath)}">
            <span class="c-group_chev">${ICONS.chevron}</span>
            <span class="c-group_name">${esc(module.name)}</span>
            <span class="c-group_desc">${esc(module.relPath)}</span>
            <span class="c-group_actions">${headButton('terminal', 'custom-open', `Run a command in ${module.name}…`, `data-project="${esc(module.path)}"`)}</span>
            <span class="c-group_count">${searching ? module.scripts.length : (module.taskCount ?? module.scripts.length)}</span>
          </div>
          <div class="c-group_body">${moduleOpen ? customBox(state, module) + rows(module, marks) : ''}</div>
        </section>`
    })
    .join('')
  const count = searching ? `${modules.length}/${build.moduleCount}` : String(build.moduleCount)
  return `
    <section class="c-group c-build${open ? ' is-open' : ''}">
      <div class="c-group_head" role="button" tabindex="0" data-action="toggle" data-project="${esc(wide.path)}" aria-expanded="${open}" title="${esc(build.id)}">
        <span class="c-group_chev">${ICONS.chevron}</span>
        <span class="c-group_icon">${PACKAGE_MANAGER_ICONS.gradle}</span>
        <span class="c-group_name">${esc(build.name)}</span>
        <span class="c-group_desc">${esc(status || 'gradle')}</span>
        <span class="c-group_actions">
          ${headButton('terminal', 'custom-open', `Run a command in ${build.name}…`, `data-project="${esc(wide.path)}"`)}
          ${build.tasks === 'loading' || build.tasks === 'files' ? '' : headButton('refresh', 'gradle-refresh', 'Ask Gradle for every task again', buildData)}
        </span>
        <span class="c-group_count" title="${esc(`${build.moduleCount} modules`)}">${count}</span>
      </div>
      <div class="c-group_body">${open ? buildStatus(build) + customBox(state, wide) + rows(wide, marks) + moduleHtml : ''}</div>
    </section>`
}

const allView = (state: PanelState, marks: Marks): string => {
  const scan = state.scan
  const searching = state.query.trim() !== ''
  // Modules carry only the tasks the worker sent (open ones, search matches, pinned and used ones).
  const projects = filterProjects(scan?.projects ?? [], state.query).filter((p) => !searching || !p.gradle?.taskPrefix || p.scripts.length > 0)
  const items: { relPath: string; html: string }[] = projects
    .filter((project) => !project.gradle)
    .map((project) => ({ relPath: project.relPath, html: jsGroup(state, project, marks) }))
  for (const build of scan?.builds ?? []) {
    const nodes = projects.filter((project) => project.gradle?.buildId === build.id)
    const wide = nodes.find((node) => node.gradle?.taskPrefix === '')
    if (searching && nodes.length === 0) continue
    // Keep the build header while searching even when only modules match.
    const all = scan?.projects.find((project) => project.gradle?.buildId === build.id && project.gradle.taskPrefix === '')
    const head = wide ?? (all ? { ...all, scripts: [] } : undefined)
    if (!head) continue
    items.push({ relPath: build.relPath, html: gradleBuild(state, build, [head, ...nodes.filter((node) => node !== wide)], marks, searching) })
  }
  if (scan?.truncated) {
    items.push({ relPath: '￿', html: `<div class="c-build_status">Too many matches: some module tasks are not shown. Refine the search or open a module.</div>` })
  }
  if (items.length === 0) {
    return state.query
      ? empty('No matching scripts', 'Try another name, command or task group.')
      : empty('No scripts found', 'No package.json with scripts and no Gradle build in this workspace.')
  }
  const rank = (relPath: string): number => (relPath === '.' ? 0 : 1)
  return items
    .sort((a, b) => rank(a.relPath) - rank(b.relPath) || a.relPath.localeCompare(b.relPath))
    .map((item) => item.html)
    .join('')
}

/** Where a script lives, for the flat Frequent and Running lists. */
const placeOf = (state: PanelState, project: ScriptProject): string => {
  if (!project.gradle) return project.name
  const build = state.scan?.builds.find((b) => b.id === project.gradle?.buildId)
  return project.gradle.taskPrefix ? `${build?.name ?? 'gradle'} ${project.name}` : project.name
}

const frequentView = (state: PanelState, runs: Map<string, RunEntry>): string => {
  const scan = state.scan
  const projects = filterProjects(scan?.projects ?? [], state.query)
  const rows = rankFrequent(projects, state.runner.usage, state.runner.pins, scan?.frequentLimit ?? 5)
  if (rows.length === 0) return empty('Nothing here yet', 'Run or pin scripts and they show up here.')
  const list = rows
    .map((row) => {
      const script = row.project.scripts.find((s) => s.name === row.script) ?? { name: row.script, command: row.command }
      const place = placeOf(state, row.project)
      return scriptRow({
        project: row.project,
        script,
        run: runs.get(row.key),
        pinned: row.pinned,
        meta: row.count > 0 ? `${place} · ×${row.count}` : place
      })
    })
    .join('')
  return `<div class="c-flat">${list}</div>
    <div class="c-footer"><button class="c-link_btn" data-action="clear-usage">Reset run counts</button></div>`
}

const runningView = (runs: readonly RunEntry[], state: PanelState): string => {
  if (runs.length === 0) return empty('No scripts running', 'Scripts you start from this panel show up here.')
  const projectOf = (run: RunEntry): ScriptProject =>
    state.scan?.projects.find((p) => p.path === run.projectPath) ?? {
      name: run.projectName, path: run.projectPath, relPath: '', packageManager: run.tool, scripts: []
    }
  const pins = new Set(state.runner.pins)
  return `<div class="c-flat">${runs
    .map((run) => {
      const project = projectOf(run)
      const script = project.scripts.find((s) => s.name === run.script) ?? { name: run.script, command: run.command }
      return scriptRow({ project, script, run, pinned: pins.has(run.key), meta: placeOf(state, project) })
    })
    .join('')}</div>`
}

export const renderTabs = (state: PanelState): string => {
  // The badge counts what still runs; finished runs stay listed until their terminal is closed.
  const count = state.runner.runs.filter((run) => run.finishedAt === undefined).length
  const tabs: [ViewTab, string, IconName][] = [['all', 'All', 'listTree'], ['frequent', 'Frequent', 'star'], ['running', 'Running', 'playCircle']]
  return tabs
    .map(([id, label, icon]) => {
      const badge = id === 'running' && count > 0 ? `<span class="c-tabs_count">${count}</span>` : ''
      return `<button class="c-tabs_btn${state.tab === id ? ' is-active' : ''}" role="tab" aria-selected="${state.tab === id}" data-action="tab" data-tab="${id}"><span class="c-tabs_icon">${ICONS[icon]}</span>${label}${badge}</button>`
    })
    .join('')
}

/** The scrolling list below the search box. */
export const renderBody = (state: PanelState): string => {
  const notice = state.error
    ? `<div class="c-notice is-danger">${esc(state.error)}</div>`
    : state.scan?.notice
      ? `<div class="c-notice">${esc(state.scan.notice)}</div>`
      : ''
  if (state.loading) return `<div class="c-empty"><div class="c-empty_hint">Scanning scripts…</div></div>`
  if (!state.scan || state.scan.notice) return notice
  const runs = new Map(state.runner.runs.map((r) => [r.key, r]))
  const pins = new Set(state.runner.pins)
  const body =
    state.tab === 'all' ? allView(state, { runs, pins }) : state.tab === 'frequent' ? frequentView(state, runs) : runningView(state.runner.runs, state)
  return notice + body
}
