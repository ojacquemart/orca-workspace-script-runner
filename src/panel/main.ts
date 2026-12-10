// Wires the store to the page: paints on change, routes clicks by data-action, follows Orca events.
import { formatDuration } from '../core/run-status'
import { ICONS } from './icons'
import { createStore, type PanelState, type ViewTab } from './store'
import { renderBody, renderTabs } from './view'

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

const wsLabel = byId<HTMLSpanElement>('ws')
const tabs = byId<HTMLElement>('tabs')
const search = byId<HTMLInputElement>('search')
const searchBox = byId<HTMLLabelElement>('search-box')
const list = byId<HTMLElement>('list')

byId('refresh').innerHTML = ICONS.refresh
byId('search-icon').innerHTML = ICONS.search

const customInput = (): HTMLInputElement | null => list.querySelector<HTMLInputElement>('.c-custom_input')

const paint = (state: PanelState): void => {
  wsLabel.textContent = state.scan?.workspace?.name ?? ''
  tabs.innerHTML = renderTabs(state)
  searchBox.hidden = state.tab === 'running' || !state.scan || state.scan.notice !== null
  // A repaint (a run starting elsewhere, Gradle answering) must not lose what is typed in Run….
  const typing = customInput()
  const typed = typing && typing.dataset.project === state.customFor ? typing.value : ''
  const hadFocus = typing !== null && document.activeElement === typing
  list.innerHTML = renderBody(state)
  const box = customInput()
  if (box) {
    box.value = typed
    if (hadFocus || !typing) box.focus()
  }
  keepTime()
}

/** Counts the seconds of what runs, in place; stops by itself once nothing on screen does. */
let clock: ReturnType<typeof setInterval> | undefined
const keepTime = (): void => {
  const running = list.querySelectorAll<HTMLElement>('[data-since]')
  running.forEach((el) => (el.textContent = formatDuration(Date.now() - Number(el.dataset.since))))
  if (running.length > 0) clock ??= setInterval(keepTime, 1000)
  else {
    clearInterval(clock)
    clock = undefined
  }
}

const store = createStore(orca.plugin.request.bind(orca.plugin), paint)
// First paint shows the tabs and "Scanning scripts…" before the worker answers.
paint(store.get())

/** One handler per action name; each gets the element that carries the data-* attributes. */
const actions: Record<string, (el: HTMLElement) => unknown> = {
  refresh: () => store.refresh(),
  tab: (el) => store.setTab(el.dataset.tab as ViewTab),
  toggle: (el) => store.toggleProject(el.dataset.project ?? ''),
  activate: (el) => store.activate(el.dataset.key ?? '', el.dataset.project ?? '', el.dataset.script ?? ''),
  'run-row': (el) => store.runRow(el.dataset.key ?? ''),
  run: (el) => store.run(el.dataset.project ?? '', el.dataset.script ?? ''),
  stop: (el) => store.stop(el.dataset.key ?? ''),
  restart: (el) => store.restart(el.dataset.key ?? ''),
  focus: (el) => store.focus(el.dataset.key ?? ''),
  pin: (el) => store.pin(el.dataset.key ?? '', el.dataset.pinned !== 'true'),
  'clear-usage': () => store.clearUsage(),
  'custom-open': (el) => store.openCustom(el.dataset.project ?? null),
  'custom-remove': (el) => store.removeCustom(el.dataset.project ?? '', el.dataset.script ?? ''),
  'gradle-refresh': (el) => store.refreshGradle(el.dataset.build ?? '')
}

const dispatch = (target: EventTarget | null): void => {
  const el = target instanceof Element ? target.closest<HTMLElement>('[data-action]') : null
  const action = el?.dataset.action
  if (el && action && actions[action]) void actions[action](el)
}

document.addEventListener('click', (event) => dispatch(event.target))
document.addEventListener('keydown', (event) => {
  const el = event.target as HTMLElement
  if (el instanceof HTMLInputElement && el.classList.contains('c-custom_input')) {
    if (event.key === 'Enter') void store.runCustom(el.dataset.project ?? '', el.value)
    if (event.key === 'Escape') store.openCustom(null)
    return
  }
  if ((event.key === 'Enter' || event.key === ' ') && (el.classList?.contains('c-row') || el.classList?.contains('c-group_head'))) {
    if (event.key === ' ') event.preventDefault()
    dispatch(el)
  }
})
// The worker searches Gradle module tasks (the panel does not hold them all).
let typing: ReturnType<typeof setTimeout> | undefined
const refilterSoon = (delay: number): void => {
  clearTimeout(typing)
  typing = setTimeout(() => void store.refilter(), delay)
}
search.addEventListener('input', () => {
  store.setQuery(search.value)
  refilterSoon(120)
})
search.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    search.value = ''
    store.setQuery('')
    refilterSoon(0)
  }
})

// Terminal open/close fires workspace.changed in bursts: rescan once things settle.
let timer: ReturnType<typeof setTimeout> | undefined
const refreshSoon = (delay = 150): void => {
  clearTimeout(timer)
  timer = setTimeout(() => void store.refresh(), delay)
}

orca.plugin.on('runner.changed', (runner) => store.setRunner(runner))
// A click on the status bar item: it reaches a loaded panel as an event, and one it opens through its question.
const show = (tab: ViewTab): void => {
  search.value = ''
  store.show(tab)
}
orca.plugin.on('panel.show', ({ tab }) => show(tab))
void orca.plugin.request('panel.tab').then(
  ({ tab }) => tab && show(tab),
  () => undefined
)
// Gradle finished (or failed) listing a build's tasks: show them.
orca.plugin.on('gradle.changed', () => refreshSoon())
// Fires once on subscribe with the current context, then on each focus or terminal change. Agents rename
// their terminals all the time: a new title alone is no reason to scan the disk.
let context: string | undefined
orca.on('workspace.changed', (event) => {
  const { workspaceId, branch, displayName, terminals = [] } = event.context ?? {}
  const next = JSON.stringify([workspaceId, branch, displayName, terminals.map((terminal) => terminal.id).sort()])
  if (next === context) return
  context = next
  refreshSoon()
})
orca.settings.onDidChange(() => refreshSoon())
