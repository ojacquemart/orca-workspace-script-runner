import { assert, test } from 'orca/testing'
import type { RunnerState, ScanResult } from '../core/types'
import type { PanelState } from './store'
import { filterProjects, renderBody, renderTabs } from './view'

const SCAN: ScanResult = {
  workspace: { id: 'ws-1', name: 'repo', path: '/repo' },
  notice: null,
  frequentLimit: 5,
  projects: [
    { name: 'repo', path: '/repo', relPath: '.', packageManager: 'pnpm', scripts: [{ name: 'lint', command: 'eslint .' }] },
    { name: 'web', path: '/repo/web', relPath: 'web', packageManager: 'pnpm', scripts: [{ name: 'dev', command: 'vite' }, { name: '<b>', command: 'echo "x"' }] }
  ]
}
const runner: RunnerState = {
  runs: [{ key: '/repo/web::dev', projectPath: '/repo/web', projectName: 'web', script: 'dev', terminalId: 't1', workspaceId: 'ws-1', command: 'x', startedAt: 1 }],
  usage: [],
  pins: ['/repo::lint']
}
const state = (patch: Partial<PanelState> = {}): PanelState => ({
  scan: SCAN, runner, error: null, loading: false, query: '', tab: 'all', collapsed: [], ...patch
})

test('All tab lists every project with run or stop controls', () => {
  const html = renderBody(state())
  assert.match(html, /aria-label="Run lint \(repo\)"/)
  assert.match(html, /aria-label="Stop dev \(web\)"/)
  assert.match(html, /class="c-row is-running"/)
  assert.match(html, /aria-label="Unpin lint \(repo\)"/)
})

test('escapes script names and commands', () => {
  const html = renderBody(state())
  assert.ok(!html.includes('<b>'))
  assert.match(html, /&lt;b&gt;/)
  assert.match(html, /echo &quot;x&quot;/)
})

test('collapsed projects hide their rows unless searching', () => {
  assert.ok(!renderBody(state({ collapsed: ['/repo/web'] })).includes('data-script="dev"'))
  assert.ok(renderBody(state({ collapsed: ['/repo/web'], query: 'dev' })).includes('data-script="dev"'))
})

test('search matches script, command and project', () => {
  assert.deepEqual(filterProjects(SCAN.projects, 'vite').map((p) => p.scripts.map((s) => s.name)), [['dev']])
  assert.deepEqual(filterProjects(SCAN.projects, 'web').map((p) => p.name), ['web'])
  assert.deepEqual(filterProjects(SCAN.projects, 'nope'), [])
})

test('Frequent shows pinned scripts and Running shows runs; tabs count runs', () => {
  assert.match(renderBody(state({ tab: 'frequent' })), /data-script="lint"/)
  assert.match(renderBody(state({ tab: 'running' })), /data-script="dev"/)
  assert.match(renderTabs(state()), /c-tabs_count">1</)
})

test('shows the worker notice and errors', () => {
  assert.match(renderBody(state({ scan: { ...SCAN, notice: 'Remote (SSH) workspaces are not supported yet.' } })), /not supported/)
  assert.match(renderBody(state({ error: 'boom' })), /c-notice is-danger">boom/)
})
