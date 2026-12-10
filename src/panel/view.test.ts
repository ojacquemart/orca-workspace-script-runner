import { assert, test } from 'orca/testing'
import type { RunnerState, ScanResult } from '../core/types'
import type { PanelState } from './store'
import { filterProjects, renderBody, renderTabs } from './view'

const SCAN: ScanResult = {
  workspace: { id: 'ws-1', name: 'repo', path: '/repo' },
  notice: null,
  builds: [],
  frequentLimit: 5,
  projects: [
    { name: 'repo', path: '/repo', relPath: '.', packageManager: 'pnpm', scripts: [{ name: 'lint', command: 'eslint .' }] },
    { name: 'web', path: '/repo/web', relPath: 'web', packageManager: 'pnpm', scripts: [{ name: 'dev', command: 'vite' }, { name: '<b>', command: 'echo "x"' }] }
  ]
}
const runner: RunnerState = {
  runs: [{ id: 'run00001', tool: 'pnpm', key: '/repo/web::dev', projectPath: '/repo/web', projectName: 'web', script: 'dev', terminalId: 't1', workspaceId: 'ws-1', command: 'x', startedAt: 1 }],
  usage: [],
  pins: ['/repo::lint']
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

test('Frequent shows pinned scripts and Running shows runs; tabs count runs', () => {
  assert.match(renderBody(state({ tab: 'frequent' })), /data-script="lint"/)
  assert.match(renderBody(state({ tab: 'running' })), /data-script="dev"/)
  assert.match(renderTabs(state()), /c-tabs_count">1</)
})

test('finished runs say how they ended', () => {
  const ended = (exitCode: number) => renderBody(state({ tab: 'running', runner: { ...runner, runs: [{ ...runner.runs[0], finishedAt: 12_001, exitCode }] } }))
  assert.match(ended(0), /is-running is-done[\s\S]*✓ 12s/)
  assert.match(ended(2), /is-running is-failed[\s\S]*✗ exit 2 · 12s/)
  assert.match(ended(130), /is-running is-stopped[\s\S]*stopped · 12s/)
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
  const html = renderBody(state({ scan: GRADLE_SCAN, runner: { runs: [], usage: [], pins: [] } }))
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
