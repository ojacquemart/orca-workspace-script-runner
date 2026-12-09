import { assert, test } from 'orca/testing'
import { findExitCode, finishNotice, formatDuration, withExitMarker } from './run-status'
import type { RunEntry } from './types'

test('adds the end marker in the shell syntax', () => {
  assert.equal(withExitMarker('cd /r && ./gradlew build', 'posix'), 'cd /r && ./gradlew build; echo "[script-runner] exit $?"')
  assert.equal(
    withExitMarker("Set-Location -LiteralPath '/r'; .\gradlew.bat build", 'powershell'),
    `Set-Location -LiteralPath '/r'; .\gradlew.bat build; Write-Host "[script-runner] exit $([int]$LASTEXITCODE)"`
  )
})

test('finds the exit code, never in the echoed command line', () => {
  const typed = '$ cd /r && ./gradlew build; echo "[script-runner] exit $?"'
  assert.equal(findExitCode([typed, '> Task :compileJava', 'BUILD SUCCESSFUL in 12s']), null)
  assert.equal(findExitCode([typed, 'BUILD SUCCESSFUL in 12s', '[script-runner] exit 0', '$ ']), 0)
  assert.equal(findExitCode([typed, 'BUILD FAILED in 3s', '[script-runner] exit 1  ', 'PS C:\r> ']), 1)
  assert.equal(findExitCode([]), null)
})

test('formats durations', () => {
  assert.equal(formatDuration(850), '1s')
  assert.equal(formatDuration(133_000), '2m 13s')
  assert.equal(formatDuration(3_720_000), '1h 2m')
})

const run = (exitCode: number): RunEntry => ({
  key: 'k', projectPath: 'p', projectName: ':master', script: 'deployApplicationToTomcat',
  terminalId: 't', workspaceId: 'w', command: 'x', startedAt: 0, finishedAt: 133_000, exitCode
})

test('notifies per setting', () => {
  assert.deepEqual(finishNotice(run(0), 'always'), { title: '✅ deployApplicationToTomcat finished', body: ':master · 2m 13s' })
  assert.deepEqual(finishNotice(run(1), 'failures'), { title: '❌ deployApplicationToTomcat failed', body: ':master · exit code 1 · 2m 13s' })
  assert.equal(finishNotice(run(0), 'failures'), null)
  assert.equal(finishNotice(run(1), 'never'), null)
  assert.equal(finishNotice({ ...run(0), finishedAt: undefined }, 'always'), null)
})
