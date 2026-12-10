import { assert, test } from 'orca/testing'
import { statusItem } from './status-item'
import type { RunEntry } from './types'

const run = (script: string, exitCode?: number): RunEntry => ({
  id: 'run00001', key: script, projectPath: 'p', projectName: ':master', script, tool: 'gradle',
  terminalId: 't', workspaceId: 'w', command: 'x', startedAt: 0, ...(exitCode === undefined ? {} : { finishedAt: 27_000, exitCode })
})

test('counts what runs, whatever ended before', () => {
  assert.deepEqual(statusItem([run('deploy'), run('test'), run('lint', 1)], run('lint', 1)), {
    visible: true, text: '2 running', icon: 'play', tone: 'accent', tooltip: 'Running: deploy (:master), test (:master)'
  })
})

test('then says how the last run ended', () => {
  assert.deepEqual(statusItem([], run('deploy', 0)), { visible: true, text: 'deploy', icon: 'check', tone: 'success', tooltip: 'deploy (:master) finished in 27s' })
  assert.deepEqual(statusItem([], run('deploy', 1)), { visible: true, text: 'deploy', icon: 'error', tone: 'danger', tooltip: 'deploy (:master) failed (exit code 1) after 27s' })
  assert.deepEqual(statusItem([], run('deploy', 130)), { visible: true, text: 'deploy', icon: 'stop', tone: 'neutral', tooltip: 'deploy (:master) was stopped after 27s' })
})

test('hidden before the first run; long commands are cut', () => {
  assert.deepEqual(statusItem([], null), { visible: false })
  assert.equal(statusItem([], run('clean build -x test --offline --info', 0)).text, 'clean build -x test --offline -…')
})
