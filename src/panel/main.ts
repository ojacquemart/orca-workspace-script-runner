// Wires the store to the page: paints on change, routes clicks by data-action, follows Orca events.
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

const paint = (state: PanelState): void => {
  wsLabel.textContent = state.scan?.workspace?.name ?? ''
  tabs.innerHTML = renderTabs(state)
  searchBox.hidden = state.tab === 'running' || !state.scan || state.scan.notice !== null
  list.innerHTML = renderBody(state)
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
  run: (el) => store.run(el.dataset.project ?? '', el.dataset.script ?? ''),
  stop: (el) => store.stop(el.dataset.key ?? ''),
  restart: (el) => store.restart(el.dataset.key ?? ''),
  focus: (el) => store.focus(el.dataset.key ?? ''),
  pin: (el) => store.pin(el.dataset.key ?? '', el.dataset.pinned !== 'true'),
  'clear-usage': () => store.clearUsage()
}

const dispatch = (target: EventTarget | null): void => {
  const el = target instanceof Element ? target.closest<HTMLElement>('[data-action]') : null
  const action = el?.dataset.action
  if (el && action && actions[action]) void actions[action](el)
}

document.addEventListener('click', (event) => dispatch(event.target))
document.addEventListener('keydown', (event) => {
  const el = event.target as HTMLElement
  if (event.key === 'Enter' && el.classList?.contains('c-row')) dispatch(el)
})
search.addEventListener('input', () => store.setQuery(search.value))
search.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    search.value = ''
    store.setQuery('')
  }
})

// Terminal open/close fires workspace.changed in bursts: rescan once things settle.
let timer: ReturnType<typeof setTimeout> | undefined
const refreshSoon = (): void => {
  clearTimeout(timer)
  timer = setTimeout(() => void store.refresh(), 150)
}

orca.plugin.on('runner.changed', (runner) => store.setRunner(runner))
// Fires once on subscribe with the current context, then on each focus or terminal change.
orca.on('workspace.changed', refreshSoon)
orca.settings.onDidChange(refreshSoon)
