import { assert, test } from 'orca/testing'
import type { RunnerState, ScanResult } from '../core/types'
import { createStore, type PanelState } from './store'

const SCAN: ScanResult = {
  workspace: { id: 'ws-1', name: 'repo', path: '/repo' },
  notice: null,
  builds: [],
  frequentLimit: 5,
  projects: [{ name: 'web', path: '/repo/web', relPath: 'web', packageManager: 'pnpm', scripts: [{ name: 'dev', command: 'vite' }] }]
}
const EMPTY: RunnerState = { runs: [], usage: [], pins: [] }
const RUNNING: RunnerState = {
  ...EMPTY,
  runs: [{ id: 'run00001', tool: 'pnpm', key: '/repo/web::dev', projectPath: '/repo/web', projectName: 'web', script: 'dev', terminalId: 't1', workspaceId: 'ws-1', command: 'x', startedAt: 1 }]
}

/** A fake worker bridge that records requests. */
const fakeBridge = (answers: Record<string, unknown>) => {
  const calls: [string, unknown][] = []
  const request = (async (name: string, input?: unknown) => {
    calls.push([name, input])
    const answer = answers[name]
    if (answer instanceof Error) throw answer
    return answer
  }) as never
  return { calls, request }
}

test('refresh loads the scan and runner state', async () => {
  const { request } = fakeBridge({ 'scripts.scan': SCAN, 'runner.state': EMPTY })
  const seen: PanelState[] = []
  const store = createStore(request, (s) => seen.push(s))
  await store.refresh()
  assert.equal(store.get().loading, false)
  assert.equal(store.get().scan?.projects.length, 1)
  assert.ok(seen.length > 0)
})

test('row click runs an idle script and focuses a running one', async () => {
  const { calls, request } = fakeBridge({ 'scripts.scan': SCAN, 'runner.state': EMPTY, 'script.run': RUNNING, 'script.focus': RUNNING })
  const store = createStore(request, () => {})
  await store.refresh()
  await store.activate('/repo/web::dev', '/repo/web', 'dev')
  assert.deepEqual(calls.at(-1), ['script.run', { workspaceId: 'ws-1', projectPath: '/repo/web', projectName: 'web', packageManager: 'pnpm', script: 'dev' }])
  await store.activate('/repo/web::dev', '/repo/web', 'dev')
  assert.deepEqual(calls.at(-1), ['script.focus', { key: '/repo/web::dev' }])
})

test('a failed request shows its message', async () => {
  const { request } = fakeBridge({ 'scripts.scan': new Error('worker down'), 'runner.state': EMPTY })
  const store = createStore(request, () => {})
  await store.refresh()
  assert.equal(store.get().error, 'worker down')
})

test('toggles collapsed projects', () => {
  const store = createStore(fakeBridge({}).request, () => {})
  store.toggleProject('/a')
  assert.deepEqual(store.get().collapsed, ['/a'])
  store.toggleProject('/a')
  assert.deepEqual(store.get().collapsed, [])
})

test('scans ask for open Gradle modules and the search; only a refresh scans again', async () => {
  const { calls, request } = fakeBridge({ 'scripts.scan': SCAN, 'runner.state': EMPTY })
  const store = createStore(request, () => {})
  await store.refresh()
  calls.length = 0
  await store.toggleProject('gradle:/b|:master')
  store.setQuery(' depl ')
  await store.refilter()
  assert.deepEqual(calls.splice(0), [
    ['scripts.scan', { open: ['gradle:/b|:master'], query: '', sameScanOf: 'ws-1' }],
    ['scripts.scan', { open: ['gradle:/b|:master'], query: 'depl', sameScanOf: 'ws-1' }]
  ])
  // Typing while a scan is on its way: the workspace may have changed, so the last scan cannot answer.
  await Promise.all([store.refresh(), store.refilter()])
  assert.deepEqual(calls.filter(([name]) => name === 'scripts.scan').map(([, input]) => input), [
    { open: ['gradle:/b|:master'], query: 'depl' },
    { open: ['gradle:/b|:master'], query: 'depl' }
  ])
})
