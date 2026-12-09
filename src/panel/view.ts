// Pure render functions: state in, HTML string out. Every value from package.json is escaped.
import { rankFrequent, scriptKey } from '../core/runner-state'
import type { RunEntry, ScriptInfo, ScriptProject } from '../core/types'
import { ICONS, PACKAGE_MANAGER_ICONS, type IconName } from './icons'
import type { PanelState, ViewTab } from './store'

const esc = (value: string): string =>
  value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] ?? ch)

const iconButton = (icon: IconName, action: string, label: string, data: string, extra = ''): string =>
  `<button class="c-row_btn ${extra}" data-action="${action}" ${data} title="${esc(label)}" aria-label="${esc(label)}">${ICONS[icon]}</button>`

type RowOptions = { project: ScriptProject; script: ScriptInfo; running: boolean; pinned: boolean; meta?: string }

const scriptRow = ({ project, script, running, pinned, meta }: RowOptions): string => {
  const key = scriptKey(project.path, script.name)
  const data = `data-key="${esc(key)}" data-project="${esc(project.path)}" data-script="${esc(script.name)}"`
  const label = `${script.name} (${project.name})`
  const runControls = running
    ? iconButton('terminal', 'focus', `Focus terminal: ${label}`, data) +
      iconButton('reload', 'restart', `Restart ${label}`, data) +
      iconButton('stop', 'stop', `Stop ${label}`, data)
    : iconButton('play', 'run', `Run ${label}`, data)
  const pinButton = iconButton('star', 'pin', pinned ? `Unpin ${label}` : `Pin ${label}`, `${data} data-pinned="${pinned}"`, pinned ? 'is-pinned' : '')
  return `
    <div class="c-row${running ? ' is-running' : ''}${pinned ? ' is-pinned' : ''}" role="button" tabindex="0" data-action="activate" ${data}
      title="${esc(`${script.name}\n${script.command}`)}">
      <span class="c-row_icon">${running ? ICONS.pause : ICONS.play}</span>
      <span class="c-row_name">${esc(script.name)}</span>
      <span class="c-row_desc">${esc(script.command)}</span>
      ${meta ? `<span class="c-row_meta">${esc(meta)}</span>` : ''}
      <span class="c-row_actions">${runControls}${pinButton}</span>
    </div>`
}

const empty = (title: string, hint: string): string =>
  `<div class="c-empty"><div class="c-empty_title">${esc(title)}</div><div class="c-empty_hint">${esc(hint)}</div></div>`

const matches = (needle: string, ...values: string[]): boolean => values.some((v) => v.toLowerCase().includes(needle))

/** Projects with only the scripts that match the search (name, command or project). */
export const filterProjects = (projects: readonly ScriptProject[], query: string): ScriptProject[] => {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...projects]
  return projects
    .map((project) => ({
      ...project,
      scripts: matches(needle, project.name, project.relPath)
        ? project.scripts
        : project.scripts.filter((s) => matches(needle, s.name, s.command))
    }))
    .filter((project) => project.scripts.length > 0)
}

const allView = (state: PanelState, running: Set<string>, pins: Set<string>): string => {
  const projects = filterProjects(state.scan?.projects ?? [], state.query)
  if (projects.length === 0) {
    return state.query ? empty('No matching scripts', 'Try another name or command.') : empty('No scripts found', 'No package.json with scripts in this workspace.')
  }
  const searching = state.query.trim() !== ''
  return projects
    .map((project) => {
      const open = searching || !state.collapsed.includes(project.path)
      const rows = open
        ? project.scripts
            .map((script) => {
              const key = scriptKey(project.path, script.name)
              return scriptRow({ project, script, running: running.has(key), pinned: pins.has(key) })
            })
            .join('')
        : ''
      return `
        <section class="c-group${open ? ' is-open' : ''}">
          <button class="c-group_head" data-action="toggle" data-project="${esc(project.path)}" aria-expanded="${open}" title="${esc(project.path)}">
            <span class="c-group_chev">${ICONS.chevron}</span>
            <span class="c-group_icon">${PACKAGE_MANAGER_ICONS[project.packageManager]}</span>
            <span class="c-group_name">${esc(project.name)}</span>
            <span class="c-group_desc">${esc(project.relPath === '.' ? project.packageManager : `${project.packageManager} · ${project.relPath}`)}</span>
            <span class="c-group_count">${project.scripts.length}</span>
          </button>
          <div class="c-group_body">${rows}</div>
        </section>`
    })
    .join('')
}

const frequentView = (state: PanelState, running: Set<string>): string => {
  const scan = state.scan
  const projects = filterProjects(scan?.projects ?? [], state.query)
  const rows = rankFrequent(projects, state.runner.usage, state.runner.pins, scan?.frequentLimit ?? 5)
  if (rows.length === 0) return empty('Nothing here yet', 'Run or pin scripts and they show up here.')
  const list = rows
    .map((row) =>
      scriptRow({
        project: row.project,
        script: { name: row.script, command: row.command },
        running: running.has(row.key),
        pinned: row.pinned,
        meta: row.count > 0 ? `${row.project.name} · ×${row.count}` : row.project.name
      })
    )
    .join('')
  return `<div class="c-flat">${list}</div>
    <div class="c-footer"><button class="c-link_btn" data-action="clear-usage">Reset run counts</button></div>`
}

const runningView = (runs: readonly RunEntry[], state: PanelState): string => {
  if (runs.length === 0) return empty('No scripts running', 'Scripts you start from this panel show up here.')
  const projectOf = (run: RunEntry): ScriptProject =>
    state.scan?.projects.find((p) => p.path === run.projectPath) ?? {
      name: run.projectName, path: run.projectPath, relPath: '', packageManager: 'npm', scripts: []
    }
  const pins = new Set(state.runner.pins)
  return `<div class="c-flat">${runs
    .map((run) => {
      const project = projectOf(run)
      const command = project.scripts.find((s) => s.name === run.script)?.command ?? run.command
      return scriptRow({ project, script: { name: run.script, command }, running: true, pinned: pins.has(run.key), meta: run.projectName })
    })
    .join('')}</div>`
}

export const renderTabs = (state: PanelState): string => {
  const count = state.runner.runs.length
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
  const running = new Set(state.runner.runs.map((r) => r.key))
  const pins = new Set(state.runner.pins)
  const body =
    state.tab === 'all' ? allView(state, running, pins) : state.tab === 'frequent' ? frequentView(state, running) : runningView(state.runner.runs, state)
  return notice + body
}
