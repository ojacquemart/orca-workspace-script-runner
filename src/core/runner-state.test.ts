import { assert, test } from 'orca/testing'
import { rankFrequent, recordUsage, scriptKey, togglePin } from './runner-state'
import type { ScriptProject } from './types'

const project: ScriptProject = {
  name: 'web',
  path: '/repo/web',
  relPath: 'web',
  packageManager: 'pnpm',
  scripts: ['dev', 'build', 'test', 'lint'].map((name) => ({ name, command: name }))
}
const ref = (script: string) => ({ key: scriptKey(project.path, script), projectPath: project.path, projectName: 'web', script })

test('counts runs per script', () => {
  let usage = recordUsage([], ref('dev'), 1)
  usage = recordUsage(usage, ref('dev'), 2)
  usage = recordUsage(usage, ref('build'), 3)
  assert.deepEqual(usage.map((u) => [u.script, u.count, u.lastRunAt]), [['dev', 2, 2], ['build', 1, 3]])
})

test('ranks pinned first, then by count, and limits the rest', () => {
  let usage = recordUsage([], ref('dev'), 1)
  usage = recordUsage(usage, ref('dev'), 2)
  usage = recordUsage(usage, ref('build'), 3)
  usage = recordUsage(usage, ref('test'), 4)
  usage = recordUsage(usage, { ...ref('gone'), key: '/elsewhere::gone' }, 5)
  const pins = togglePin([], ref('lint').key, true)
  const rows = rankFrequent([project], usage, pins, 2)
  assert.deepEqual(rows.map((r) => [r.script, r.pinned]), [['lint', true], ['dev', false], ['test', false]])
  assert.deepEqual(togglePin(pins, ref('lint').key, false), [])
})
