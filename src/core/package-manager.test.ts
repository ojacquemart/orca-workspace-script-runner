import { assert, test } from 'orca/testing'
import { buildTerminalCommand, getRunCommand, parsePackageManagerField, shellQuote } from './package-manager'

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
