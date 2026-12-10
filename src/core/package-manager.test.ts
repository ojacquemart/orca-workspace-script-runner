import { assert, test } from 'orca/testing'
import { buildGradleCommand, buildTerminalCommand, getRunCommand, gradleProgram, gradleTasksCommand, parsePackageManagerField, powershellQuote, shellQuote } from './package-manager'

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
  assert.equal(buildTerminalCommand('C:/a b', 'npm', 'dev', 'powershell'), "Set-Location -LiteralPath 'C:/a b' -ErrorAction Stop; npm run dev")
})

test('Gradle commands: the wrapper by default, from the build folder', () => {
  const own = gradleProgram('C:/repo/PrimeBuild', 'wrapper', '', false)
  assert.equal(buildGradleCommand('C:/repo/PrimeBuild', own, ':app:clean :app:build'), 'cd C:/repo/PrimeBuild && ./gradlew :app:clean :app:build')
  assert.equal(buildGradleCommand('C:/repo/PrimeBuild', own, ':app:test', 'powershell'), "Set-Location -LiteralPath 'C:/repo/PrimeBuild' -ErrorAction Stop; .\\gradlew.bat :app:test")
  const parent = gradleProgram('C:/repo', 'wrapper', '', false)
  assert.equal(buildGradleCommand('C:/repo/sub', parent, 'build', 'posix', '--offline'), 'cd C:/repo/sub && C:/repo/gradlew build --offline')
  assert.equal(buildGradleCommand('C:/repo/sub', parent, 'build', 'powershell'), "Set-Location -LiteralPath 'C:/repo/sub' -ErrorAction Stop; & 'C:/repo/gradlew.bat' build")
})

test('Gradle commands: the local installation when chosen or when there is no wrapper', () => {
  assert.deepEqual(gradleProgram(null, 'wrapper', '', false), { kind: 'local', path: '', home: false })
  const home = gradleProgram('C:/repo', 'local', 'C:\\tools\\gradle-8.14\\', true)
  assert.equal(buildGradleCommand('C:/repo', home, 'build'), 'cd C:/repo && C:/tools/gradle-8.14/bin/gradle build')
  assert.equal(buildGradleCommand('C:/repo', home, 'build', 'powershell'), "Set-Location -LiteralPath 'C:/repo' -ErrorAction Stop; & 'C:/tools/gradle-8.14/bin/gradle.bat' build")
  assert.equal(buildGradleCommand('/r', gradleProgram(null, 'local', '', false), 'test'), 'cd /r && gradle test')
})

test('lists tasks with the same program and extra arguments', () => {
  const own = gradleProgram('C:/repo/PrimeBuild', 'wrapper', '', false)
  assert.equal(gradleTasksCommand(own, true, '--offline'), '"C:\\repo\\PrimeBuild\\gradlew.bat" tasks --all --console=plain -q --offline')
  assert.equal(gradleTasksCommand(own, false), 'C:/repo/PrimeBuild/gradlew tasks --all --console=plain -q')
  assert.equal(gradleTasksCommand(gradleProgram(null, 'local', '', false), true), 'gradle tasks --all --console=plain -q')
})

test('a script name cannot add commands to the line, in either shell', () => {
  const name = "x'; calc; '"
  assert.equal(getRunCommand('npm', name), String.raw`npm run 'x'\''; calc; '\'''`)
  assert.equal(getRunCommand('npm', name, 'powershell'), "npm run 'x''; calc; '''")
  assert.equal(getRunCommand('yarn', 'test:unit', 'powershell'), 'yarn test:unit')
})
