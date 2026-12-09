// Runs src/worker.ts's activate(orca) over a mock host.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

/** A fixture folder as a file path; drops the leading slash of '/C:/...' on Windows. */
const fixture = (name: string): string =>
  decodeURIComponent(new URL(`./fixtures/${name}`, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1')
const ROOT = fixture('monorepo')
const GRADLE_ROOT = fixture('gradle')

const workspaceHost = (hostId: string, storage = {}, path = ROOT, settings = {}) =>
  mockHost({
    storage,
    settings,
    results: {
      'workspace.readContext': { workspaceId: 'ws-1', branch: 'main', displayName: 'monorepo', terminals: [] },
      'workspace.list': { workspaces: [{ id: 'ws-1', kind: 'worktree', name: 'monorepo', path, branch: 'main', hostId }], truncated: false },
      'terminal.create': { terminalId: 'term-9' },
      'terminal.list': { terminals: [{ id: 'term-9' }], truncated: false },
      'terminal.focus': { focused: true },
      'terminal.close': { closed: true }
    }
  })

test('scans the focused local workspace', async () => {
  const worker = await mountWorker(main, { host: workspaceHost('local') })
  const result = await worker.request('scripts.scan')
  assert.equal(result.notice, null)
  assert.deepEqual(result.projects.map((p) => [p.relPath, p.packageManager]), [['.', 'pnpm'], ['api', 'bun'], ['apps/web', 'pnpm']])
  assert.deepEqual(worker.refusals, [])
})

test('refuses to scan remote workspaces', async () => {
  const worker = await mountWorker(main, { host: workspaceHost('ssh:box') })
  const result = await worker.request('scripts.scan')
  assert.match(result.notice ?? '', /not supported/)
  assert.deepEqual(result.projects, [])
})

test('runs a script in a new terminal, then focuses it instead of running twice', async () => {
  const host = workspaceHost('local')
  const worker = await mountWorker(main, { host })
  const input = { workspaceId: 'ws-1', projectPath: '/repo/web', projectName: 'web', packageManager: 'pnpm' as const, script: 'dev' }
  const state = await worker.request('script.run', input)
  assert.deepEqual(host.callsOf('terminal.create'), [{ workspaceId: 'ws-1', title: 'dev · web', command: 'cd /repo/web && pnpm run dev' }])
  assert.deepEqual(state.runs.map((r) => r.terminalId), ['term-9'])
  assert.equal(state.usage[0].count, 1)

  await worker.request('script.run', input)
  assert.equal(host.callsOf('terminal.create').length, 1)
  assert.equal(host.callsOf('terminal.focus').length, 2)
  assert.equal(worker.posts.at(-1)?.event, 'runner.changed')
})

test('stop closes the terminal and drops the run', async () => {
  const run = { key: '/repo/web::dev', projectPath: '/repo/web', projectName: 'web', script: 'dev', terminalId: 'term-9', workspaceId: 'ws-1', command: 'x', startedAt: 1 }
  const host = workspaceHost('local', { runs: [run] })
  const worker = await mountWorker(main, { host })
  const state = await worker.request('script.stop', { key: run.key })
  assert.deepEqual(host.callsOf('terminal.close'), [{ terminalId: 'term-9' }])
  assert.deepEqual(state.runs, [])
})

test('forgets runs whose terminal was closed by hand', async () => {
  const run = { key: '/repo/web::dev', projectPath: '/repo/web', projectName: 'web', script: 'dev', terminalId: 'term-old', workspaceId: 'ws-1', command: 'x', startedAt: 1 }
  const host = workspaceHost('local', { runs: [run] })
  const worker = await mountWorker(main, { host })
  assert.deepEqual((await worker.request('runner.state')).runs, [])
  assert.deepEqual(host.data().storage.runs, [])
})

test('pins and clears usage', async () => {
  const worker = await mountWorker(main, { host: workspaceHost('local') })
  assert.deepEqual((await worker.request('script.pin', { key: 'k', pinned: true })).pins, ['k'])
  assert.deepEqual((await worker.request('script.pin', { key: 'k', pinned: false })).pins, [])
  assert.deepEqual((await worker.request('usage.clear', {})).usage, [])
})

test('scans a Gradle build: root project, then modules with their plugin tasks', async () => {
  const worker = await mountWorker(main, { host: workspaceHost('local', {}, GRADLE_ROOT) })
  const { projects } = await worker.request('scripts.scan')
  assert.deepEqual(projects.map((p) => [p.name, p.relPath, p.packageManager]), [
    ['shop', '.', 'gradle'],
    [':app', 'app', 'gradle'],
    [':libs:core', 'libs/core', 'gradle']
  ])
  assert.ok(projects[1].scripts.some((s) => s.name === 'bootRun'))
  assert.ok(projects[2].scripts.some((s) => s.name === 'run'))
})

test('runs a Gradle task from the build root, in the configured shell syntax', async () => {
  const host = workspaceHost('local', {}, ROOT, { shellSyntax: 'powershell' })
  const worker = await mountWorker(main, { host })
  await worker.request('script.run', {
    workspaceId: 'ws-1', projectPath: '/repo/app/build.gradle.kts', projectName: ':app', packageManager: 'gradle', script: 'test',
    gradle: { rootPath: '/repo', taskPrefix: ':app:', wrapper: true }
  })
  assert.deepEqual(host.callsOf('terminal.create'), [
    { workspaceId: 'ws-1', title: 'test · :app', command: "Set-Location -LiteralPath '/repo'; .\\gradlew.bat :app:test" }
  ])
})
