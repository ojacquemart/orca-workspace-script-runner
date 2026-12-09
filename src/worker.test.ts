// Runs src/worker.ts's activate(orca) over a mock host.
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { JsonValue } from 'orca'
import * as main from './worker'

/** A fixture folder as a file path; drops the leading slash of '/C:/...' on Windows. */
const fixture = (name: string): string =>
  decodeURIComponent(new URL(`./fixtures/${name}`, import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1')
const ROOT = fixture('monorepo')
const GRADLE_ROOT = fixture('gradle')

const workspaceHost = (hostId: string, storage: Record<string, JsonValue> = {}, path = ROOT, settings = {}) =>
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
  const result = await worker.request('scripts.scan', {})
  assert.equal(result.notice, null)
  assert.deepEqual(result.projects.map((p) => [p.relPath, p.packageManager]), [['.', 'pnpm'], ['api', 'bun'], ['apps/web', 'pnpm']])
  assert.deepEqual(worker.refusals, [])
})

test('refuses to scan remote workspaces', async () => {
  const worker = await mountWorker(main, { host: workspaceHost('ssh:box') })
  const result = await worker.request('scripts.scan', {})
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

/** Saved task lists for every fixture build, so the tests never start Gradle. */
const LISTED = (tasks: JsonValue = { '': [{ name: 'build', group: 'build', description: '' }] }) =>
  Object.fromEntries(
    ['shop', 'stray', 'tools'].flatMap((name) => [
      [`gradleTasks:${GRADLE_ROOT}/${name}`, { fingerprint: 'old', listedAt: 1, error: null, chunks: 1 }],
      [`gradleTasks:${GRADLE_ROOT}/${name}#0`, JSON.stringify(tasks)]
    ])
  ) as Record<string, JsonValue>

test('scans Gradle builds: includeFlat modules, wrappers and saved task lists', async () => {
  const worker = await mountWorker(main, { host: workspaceHost('local', LISTED(), GRADLE_ROOT) })
  const { projects, builds } = await worker.request('scripts.scan', {})
  assert.deepEqual(builds.map((b) => [b.name, b.relPath, b.moduleCount, b.tasks, b.stale, b.wrapperDir !== null]), [
    ['shop', 'shop', 2, 'gradle', true, true],
    ['stray', 'stray', 0, 'gradle', true, false],
    ['tools', 'tools', 1, 'gradle', true, true]
  ])
  assert.deepEqual(projects.filter((p) => p.gradle?.buildId === `${GRADLE_ROOT}/shop`).map((p) => p.name), ['shop', ':app', ':lib'])
})

test('runs a Gradle task from the build folder with the wrapper, then remembers typed commands', async () => {
  const host = workspaceHost('local', LISTED(), GRADLE_ROOT, { shellSyntax: 'posix', gradleArgs: '--offline' })
  const worker = await mountWorker(main, { host })
  const { projects } = await worker.request('scripts.scan', {})
  const app = projects.find((p) => p.name === ':app')!
  await worker.request('script.run', {
    workspaceId: 'ws-1', projectPath: app.path, projectName: app.name, packageManager: 'gradle', script: 'clean build -x test',
    gradle: app.gradle, custom: true
  })
  assert.deepEqual((host.callsOf('terminal.create') as { command: string }[]).map((c) => c.command), [
    `cd ${GRADLE_ROOT}/shop && ./gradlew :app:clean :app:build -x test --offline`
  ])
  const rescan = await worker.request('scripts.scan', {})
  assert.ok(rescan.projects.find((p) => p.name === ':app')?.scripts.some((s) => s.custom && s.name === 'clean build -x test'))
  await worker.request('custom.remove', { projectPath: app.path, script: 'clean build -x test' })
  assert.ok(!(await worker.request('scripts.scan', {})).projects.find((p) => p.name === ':app')?.scripts.some((s) => s.custom))
})

test('uses the local installation when chosen', async () => {
  const host = workspaceHost('local', LISTED(), GRADLE_ROOT, { gradleDistribution: 'local', shellSyntax: 'powershell' })
  const worker = await mountWorker(main, { host })
  const { projects } = await worker.request('scripts.scan', {})
  const shop = projects.find((p) => p.name === 'shop')!
  assert.equal(shop.scripts[0].command, 'gradle build')
  await worker.request('script.run', { workspaceId: 'ws-1', projectPath: shop.path, projectName: 'shop', packageManager: 'gradle', script: 'build', gradle: shop.gradle })
  assert.deepEqual((host.callsOf('terminal.create') as { command: string }[]).map((c) => c.command), [`Set-Location -LiteralPath '${GRADLE_ROOT}/shop'; gradle build`])
})

test('Gradle off: no builds', async () => {
  const worker = await mountWorker(main, { host: workspaceHost('local', {}, GRADLE_ROOT, { scanGradle: false }) })
  assert.deepEqual((await worker.request('scripts.scan', {})).builds, [])
})
