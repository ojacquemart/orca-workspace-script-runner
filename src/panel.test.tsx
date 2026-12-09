// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test } from 'orca/testing'
import type { RunnerState, ScanResult } from './core/types'
import * as panel from './panel'

const SCAN: ScanResult = {
  workspace: { id: 'ws-1', name: 'repo', path: '/repo' },
  notice: null,
  frequentLimit: 5,
  projects: [
    { name: 'repo', path: '/repo', relPath: '.', packageManager: 'pnpm', scripts: [{ name: 'lint', command: 'eslint .' }] },
    { name: 'web', path: '/repo/web', relPath: 'web', packageManager: 'pnpm', scripts: [{ name: 'dev', command: 'vite' }, { name: 'build', command: 'vite build' }] }
  ]
}
const EMPTY: RunnerState = { runs: [], usage: [], pins: [] }

const panelHost = (state: RunnerState = EMPTY) => {
  const runs: unknown[] = []
  const host = mockHost({
    requests: {
      'scripts.scan': SCAN,
      'runner.state': state,
      'script.run': (input) => {
        runs.push(input)
        return {
          ...EMPTY,
          runs: [{ key: `${input.projectPath}::${input.script}`, projectPath: input.projectPath, projectName: input.projectName, script: input.script, terminalId: 't1', workspaceId: input.workspaceId, command: 'x', startedAt: 1 }]
        }
      }
    }
  })
  return { host, runs }
}

test('lists scripts per project and filters with search', async () => {
  const view = await mount(panel, { host: panelHost().host })
  await view.press({ label: 'Refresh scripts' })
  assert.ok(view.find({ text: 'dev' }))
  assert.ok(view.find({ text: 'lint' }))
  await view.type({ label: 'Search scripts' }, 'build')
  assert.equal(view.find({ text: 'dev' }), null)
  assert.ok(view.find({ text: 'build' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('run sends the project and script to the worker and shows stop controls', async () => {
  const { host, runs } = panelHost()
  const view = await mount(panel, { host })
  await view.press({ label: 'Refresh scripts' })
  await view.press({ label: 'Run dev (web)' })
  assert.deepEqual(runs, [{ workspaceId: 'ws-1', projectPath: '/repo/web', projectName: 'web', packageManager: 'pnpm', script: 'dev' }])
  assert.ok(view.find({ label: 'Stop dev (web)' }))
  await view.unmount()
})
