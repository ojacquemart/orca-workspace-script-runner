import { assert, test } from 'orca/testing'
import { gradleArgs, parseIncludes, parseRootName, pluginTasks, scanGradle } from './gradle'
import type { FsPort } from './scanner'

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

test('reads includes in Groovy and Kotlin forms, skipping comments and includeBuild', () => {
  assert.deepEqual(parseIncludes(`include 'a', ':b:c'\ninclude ":d"`), ['a', 'b:c', 'd'])
  assert.deepEqual(parseIncludes(`include("app")\ninclude(\n  ":libs:core",\n  ":libs:api"\n)`), ['app', 'libs:core', 'libs:api'])
  assert.deepEqual(parseIncludes(`// include("old")\n/* include("x") */\nincludeBuild("logic")`), [])
})

test('reads the root project name', () => {
  assert.equal(parseRootName(`rootProject.name = 'shop'`), 'shop')
  assert.equal(parseRootName(`rootProject.name = "shop-kt"`), 'shop-kt')
  assert.equal(parseRootName(`include 'a'`), null)
})

test('adds bootRun and run from plugins', () => {
  assert.deepEqual(pluginTasks(`plugins { id 'org.springframework.boot' version '3.4.0' }`), ['bootRun'])
  assert.deepEqual(pluginTasks(`plugins {\n  application\n}`), ['run'])
  assert.deepEqual(pluginTasks(`apply plugin: 'application'`), ['run'])
  assert.deepEqual(pluginTasks(`plugins { java }`), [])
  assert.deepEqual(pluginTasks(null), [])
})

test('prefixes every task of a row with the module path', () => {
  assert.equal(gradleArgs('', 'clean build'), 'clean build')
  assert.equal(gradleArgs(':app:', 'clean build'), ':app:clean :app:build')
})

test('lists the root project then its modules, with the wrapper when present', () => {
  const fs = memoryFs({
    '/r/settings.gradle': `rootProject.name = 'shop'\ninclude 'web', 'libs:core'`,
    '/r/gradlew': '',
    '/r/web/build.gradle': `plugins { id 'org.springframework.boot' }`
  })
  const projects = scanGradle(fs, '/r', '/r')
  assert.deepEqual(projects.map((p) => [p.name, p.relPath, p.path]), [
    ['shop', '.', '/r/settings.gradle'],
    [':libs:core', 'libs/core', '/r/libs/core/build.gradle.kts'],
    [':web', 'web', '/r/web/build.gradle']
  ])
  const web = projects[2]
  assert.deepEqual(web.scripts.map((s) => s.name), ['build', 'test', 'clean', 'check', 'bootRun'])
  assert.equal(web.scripts[1].command, 'gradlew :web:test')
  assert.deepEqual(web.gradle, { rootPath: '/r', taskPrefix: ':web:', wrapper: true })
  assert.equal(projects[0].scripts.find((s) => s.name === 'clean build')?.command, 'gradlew clean build')
})

test('finds modules from the folders when settings computes its includes', () => {
  const fs = memoryFs({
    '/r/settings.gradle.kts': `file("modules").listFiles()!!.forEach { include(it.name) }`,
    '/r/modules/a/build.gradle.kts': '',
    '/r/buildSrc/build.gradle.kts': '',
    '/r/build/tmp/build.gradle.kts': ''
  })
  assert.deepEqual(scanGradle(fs, '/r', '/r').map((p) => p.name), ['r', ':modules:a'])
})

test('a single build file is a project without modules; no file means no project', () => {
  const single = scanGradle(memoryFs({ '/s/build.gradle.kts': '' }), '/s', '/s')
  assert.deepEqual(single.map((p) => [p.name, p.gradle?.wrapper]), [['s', false]])
  assert.equal(single[0].scripts[0].command, 'gradle build')
  assert.deepEqual(scanGradle(memoryFs({ '/x/package.json': '{}' }), '/x', '/x'), [])
})
