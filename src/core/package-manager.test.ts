import { assert, test } from 'orca/testing'
import { buildGradleCommand, buildTerminalCommand, getRunCommand, parsePackageManagerField, powershellQuote, shellQuote } from './package-manager'

test('builds the run command per package manager', () => {
  assert.equal(getRunCommand('npm', 'dev'), 'npm run dev')
  assert.equal(getRunCommand('pnpm', 'build:prod'), 'pnpm run build:prod')
  assert.equal(getRunCommand('bun', 'test'), 'bun run test')
  assert.equal(getRunCommand('yarn', 'dev'), 'yarn dev')
})

test('quotes paths and names that need it', () => {
  assert.equal(shellQuote('/home/me/app'), '/home/me/app')
  assert.equal(shellQuote('/home/me/my app'), "'/home/me/my app'")
  assert.equal(shellQuote("it's"), "'it'\\''s'")
  assert.equal(buildTerminalCommand('/a b', 'pnpm', 'dev'), "cd '/a b' && pnpm run dev")
})

test('reads the packageManager field', () => {
  assert.equal(parsePackageManagerField('pnpm@9.1.0'), 'pnpm')
  assert.equal(parsePackageManagerField('deno@2'), null)
  assert.equal(parsePackageManagerField(undefined), null)
})

test('builds PowerShell commands', () => {
  assert.equal(powershellQuote("C:/it's"), "'C:/it''s'")
  assert.equal(buildTerminalCommand('C:/a b', 'npm', 'dev', 'powershell'), "Set-Location -LiteralPath 'C:/a b'; npm run dev")
})

test('builds Gradle commands from the build root', () => {
  const app = { rootPath: 'C:/repo', taskPrefix: ':app:', wrapper: true }
  assert.equal(buildGradleCommand(app, 'clean build'), 'cd C:/repo && ./gradlew :app:clean :app:build')
  assert.equal(buildGradleCommand(app, 'test', 'powershell'), "Set-Location -LiteralPath 'C:/repo'; .\\gradlew.bat :app:test")
  assert.equal(buildGradleCommand({ ...app, taskPrefix: '', wrapper: false }, 'build'), 'cd C:/repo && gradle build')
})
