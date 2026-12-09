import { assert, test } from 'orca/testing'
import { scanProjects, type FsPort } from './scanner'

/** An in-memory file tree: path -> file text. Folders are implied by the paths. */
const memoryFs = (files: Record<string, string>): FsPort => ({
  readText: (path) => files[path] ?? null,
  listDirs: (path) => {
    const prefix = `${path}/`
    const names = Object.keys(files)
      .filter((file) => file.startsWith(prefix) && file.slice(prefix.length).includes('/'))
      .map((file) => file.slice(prefix.length).split('/')[0])
    return [...new Set(names)]
  }
})

const pkg = (scripts: Record<string, string>, extra: Record<string, unknown> = {}) => JSON.stringify({ ...extra, scripts })

test('finds root and nested projects, root first, and skips ignored folders', () => {
  const fs = memoryFs({
    '/repo/package.json': pkg({ lint: 'eslint .' }),
    '/repo/pnpm-lock.yaml': '',
    '/repo/frontend/mail/package.json': pkg({ dev: 'vite' }),
    '/repo/backend/package.json': pkg({ test: 'vitest' }),
    '/repo/node_modules/x/package.json': pkg({ nope: 'x' }),
    '/repo/.git/package.json': pkg({ nope: 'x' })
  })
  const projects = scanProjects(fs, '/repo', { depth: 2, fallback: 'npm' })
  assert.deepEqual(projects.map((p) => p.relPath), ['.', 'backend', 'frontend/mail'])
  // Nested packages inherit the root lock file.
  assert.deepEqual(projects.map((p) => p.packageManager), ['pnpm', 'pnpm', 'pnpm'])
})

test('respects the depth limit and skips packages without scripts', () => {
  const fs = memoryFs({
    '/repo/a/package.json': pkg({ x: 'x' }),
    '/repo/a/b/package.json': pkg({ y: 'y' }),
    '/repo/c/package.json': pkg({})
  })
  assert.deepEqual(scanProjects(fs, '/repo', { depth: 1, fallback: 'npm' }).map((p) => p.relPath), ['a'])
  assert.deepEqual(scanProjects(fs, '/repo', { depth: 0, fallback: 'npm' }), [])
})

test('packageManager field wins, then the nearest lock file, then the fallback', () => {
  const fs = memoryFs({
    '/repo/yarn.lock': '',
    '/repo/one/package.json': pkg({ a: 'a' }, { packageManager: 'bun@1.1.0' }),
    '/repo/two/package-lock.json': '',
    '/repo/two/package.json': pkg({ b: 'b' })
  })
  const managers = scanProjects(fs, '/repo', { depth: 1, fallback: 'pnpm' }).map((p) => p.packageManager)
  assert.deepEqual(managers, ['bun', 'npm'])
  const bare = memoryFs({ '/x/package.json': pkg({ a: 'a' }) })
  assert.equal(scanProjects(bare, '/x', { depth: 0, fallback: 'pnpm' })[0].packageManager, 'pnpm')
})

test('ignores broken package.json files', () => {
  const fs = memoryFs({ '/repo/package.json': '{ not json', '/repo/ok/package.json': pkg({ a: 'a' }) })
  assert.deepEqual(scanProjects(fs, '/repo', { depth: 1, fallback: 'npm' }).map((p) => p.name), ['ok'])
})

test('lists Gradle builds next to package.json projects and skips walking inside them', () => {
  const fs = memoryFs({
    '/repo/package.json': pkg({ lint: 'eslint .' }),
    '/repo/settings.gradle': `include 'api'`,
    '/repo/api/build.gradle': '',
    '/repo/api/frontend/package.json': pkg({ dev: 'vite' }),
    '/repo/api/nested/settings.gradle': `include 'ignored'`
  })
  const projects = scanProjects(fs, '/repo', { depth: 3, fallback: 'npm' })
  assert.deepEqual(projects.map((p) => [p.relPath, p.packageManager]), [
    ['.', 'gradle'],
    ['.', 'npm'],
    ['api', 'gradle'],
    ['api/frontend', 'npm']
  ])
  assert.deepEqual(scanProjects(fs, '/repo', { depth: 3, fallback: 'npm', gradle: false }).map((p) => p.packageManager), ['npm', 'npm'])
})
