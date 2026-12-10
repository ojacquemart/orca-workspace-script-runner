import { assert, test } from 'orca/testing'
import type { RunnerState, ScanResult, SectionRow } from '../core/types'
import type { PanelState } from './store'
import { filterProjects, renderBody, renderTabs } from './view'

const SCAN: ScanResult = {
  workspace: { id: 'ws-1', name: 'repo', path: '/repo' },
  notice: null,
  builds: [],
  projects: [
    { name: 'repo', path: '/repo', relPath: '.', packageManager: 'pnpm', scripts: [{ name: 'lint', command: 'eslint .' }] },
    { name: 'web', path: '/repo/web', relPath: 'web', packageManager: 'pnpm', scripts: [{ name: 'dev', command: 'vite' }, { name: '<b>', command: 'echo "x"' }] }
  ]
}
const row = (key: string, patch: Partial<SectionRow> = {}): SectionRow => {
  const [projectPath, script] = key.split('::')
  return { key, projectPath, script, workspaceId: 'ws-1', projectName: 'web', packageManager: 'pnpm', command: 'vite', place: 'web', count: 0, pinned: false, ...patch }
}
const runner: RunnerState = {
  runs: [{ id: 'run00001', tool: 'pnpm', key: '/repo/web::dev', projectPath: '/repo/web', projectName: 'web', script: 'dev', terminalId: 't1', workspaceId: 'ws-1', command: 'x', startedAt: 1 }],
  pins: ['/repo::lint'],
  sections: [
    { name: 'fix/login', path: '/repo', hint: 'you are here', current: true, rows: [row('/repo/web::dev', { count: 7 }), row('/repo::lint', { pinned: true, place: '', command: 'eslint .' })] },
    { name: 'master', path: '/master', hint: '', current: false, rows: [row('/master/web::dev', { workspaceId: 'ws-2', count: 7 })] }
  ]
}
const state = (patch: Partial<PanelState> = {}): PanelState => ({
  scan: SCAN, runner, error: null, loading: false, query: '', tab: 'all', collapsed: [], customFor: null, ...patch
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

test('Frequent lists scripts by worktree; its rows run by their button only, which names the worktree', () => {
  const html = renderBody(state({ tab: 'frequent' }))
  assert.match(html, /fix\/login<[\s\S]*you are here<[\s\S]*>master</)
  assert.match(html, /data-action="stop" data-key="\/repo\/web::dev" title="Stop dev in fix\/login"/)
  assert.match(html, /data-action="run-row" data-key="\/master\/web::dev" title="Run dev in master"/)
  assert.match(html, /title="Unpin lint"/)
  assert.match(html, />×7</)
  assert.ok(!/class="c-row[ "][^>]*data-action/.test(html))
})

test('Frequent: search, and what it says when empty', () => {
  const search = (query: string) => renderBody(state({ tab: 'frequent', query }))
  assert.ok(search('ESLINT').includes('lint') && !search('eslint').includes('>master<'))
  assert.ok(search('master').includes('data-key="/master/web::dev"') && !search('master').includes('/repo/web::dev'))
  assert.match(search('nope'), /No matching scripts/)
  const bare = { ...runner, runs: [], sections: [{ ...runner.sections[0], rows: [] }] }
  assert.match(renderBody(state({ tab: 'frequent', runner: bare })), /Nothing here yet/)
  const elsewhere = { ...bare, sections: [...bare.sections, runner.sections[1]] }
  assert.match(renderBody(state({ tab: 'frequent', runner: elsewhere })), /shows up here[\s\S]*>master</)
})

test('Running lists only runs, under their worktree; tabs count what runs', () => {
  const html = renderBody(state({ tab: 'running' }))
  assert.match(html, /data-since="1"/)
  assert.ok(html.includes('fix/login') && !html.includes('>master<') && !html.includes('lint'))
  assert.match(renderTabs(state()), /c-tabs_count">1</)
  assert.match(renderBody(state({ tab: 'running', runner: { ...runner, runs: [] } })), /No scripts running/)
})

test('without a workspace to scan, what runs elsewhere still shows', () => {
  const scan = { ...SCAN, workspace: null, notice: 'Open a workspace to see its scripts.' }
  assert.match(renderBody(state({ scan, tab: 'running' })), /Open a workspace[\s\S]*Stop dev/)
  assert.ok(!renderBody(state({ scan })).includes('Stop dev'))
})

test('finished runs say how they ended', () => {
  const ended = (exitCode: number, tab: PanelState['tab'] = 'running') => renderBody(state({ tab, runner: { ...runner, runs: [{ ...runner.runs[0], finishedAt: 12_001, exitCode }] } }))
  assert.match(ended(0, 'all'), /is-running is-done[\s\S]*✓ 12s/)
  assert.match(ended(0), /is-done[\s\S]*✓ 12s/)
  assert.match(ended(2), /is-failed[\s\S]*✗ exit 2 · 12s/)
  assert.match(ended(130), /is-stopped[\s\S]*stopped · 12s/)
  // Nothing left to stop: only running scripts have the button.
  for (const exitCode of [0, 2, 130]) assert.ok(!ended(exitCode).includes('data-action="stop"'))
  assert.match(renderBody(state({ tab: 'running' })), /data-action="stop"/)
})

test('shows the worker notice and errors', () => {
  assert.match(renderBody(state({ scan: { ...SCAN, notice: 'Remote (SSH) workspaces are not supported yet.' } })), /not supported/)
  assert.match(renderBody(state({ error: 'boom' })), /c-notice is-danger">boom/)
})

const GRADLE_SCAN: ScanResult = {
  ...SCAN,
  projects: [
    {
      name: 'shop', path: 'gradle:/repo/shop', relPath: 'shop', packageManager: 'gradle',
      scripts: [{ name: 'deployToTomcat', command: 'gradlew deployToTomcat', group: 'deploy', modules: 2 }],
      gradle: { buildId: '/repo/shop', taskPrefix: '' }
    },
    {
      name: ':app', path: 'gradle:/repo/shop|:app', relPath: 'app', packageManager: 'gradle',
      scripts: [{ name: 'test', command: 'gradlew :app:test', group: 'verification', description: 'Runs the tests.' }],
      gradle: { buildId: '/repo/shop', taskPrefix: ':app:' }
    }
  ],
  builds: [{ id: '/repo/shop', name: 'shop', relPath: 'shop', wrapperDir: '/repo/shop', moduleCount: 1, tasks: 'gradle', stale: false, error: null, listedAt: 1 }]
}

test('Gradle builds: build-wide tasks shown, modules collapsed until opened or searched', () => {
  const html = renderBody(state({ scan: GRADLE_SCAN, runner: { runs: [], pins: [], sections: [] } }))
  assert.match(html, /data-script="deployToTomcat"/)
  assert.match(html, /deploy · 2 modules/)
  assert.ok(!html.includes('data-script="test"'))
  const opened = renderBody(state({ scan: GRADLE_SCAN, collapsed: ['gradle:/repo/shop|:app'] }))
  assert.match(opened, /data-script="test"/)
  assert.match(opened, /Runs the tests\./)
  assert.match(renderBody(state({ scan: GRADLE_SCAN, query: 'test' })), /data-script="test"/)
})

test('Gradle builds: status, errors and the Run… box', () => {
  const failed = { ...GRADLE_SCAN, builds: [{ ...GRADLE_SCAN.builds[0], tasks: 'error' as const, error: 'Gradle failed <exit 1>' }] }
  assert.match(renderBody(state({ scan: failed })), /Gradle could not list the tasks[\s\S]*Gradle failed &lt;exit 1&gt;/)
  const fresh = { ...GRADLE_SCAN, builds: [{ ...GRADLE_SCAN.builds[0], tasks: 'files' as const, listedAt: null }] }
  assert.match(renderBody(state({ scan: fresh })), /data-action="gradle-refresh" data-build="\/repo\/shop"[^>]*>List all tasks</)
  const stale = { ...GRADLE_SCAN, builds: [{ ...GRADLE_SCAN.builds[0], stale: true }] }
  assert.match(renderBody(state({ scan: stale })), /tasks may be out of date/)
  assert.match(renderBody(state({ scan: GRADLE_SCAN, customFor: 'gradle:/repo/shop' })), /class="c-custom_input" data-project="gradle:\/repo\/shop"/)
})
