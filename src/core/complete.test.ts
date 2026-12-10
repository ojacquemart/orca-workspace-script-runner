import { assert, test } from 'orca/testing'
import { complete, completeLine, indexTasks, insertTask, MAX_SUGGESTIONS, notesOn } from './complete'

const task = (name: string, group = '') => ({ name, group, description: '' })
const DEPLOY = task('deployApplicationToTomcat', 'nexus-gradle-build')
const index = indexTasks({
  '': [task('wrapper')],
  master: [task('build'), task('initDB'), task('initDBs'), DEPLOY],
  master_tenant: [task('build'), task('initDB'), DEPLOY],
  'apps:web': [task('build'), task('test')]
})

/** Suggestions with the cursor at the "|". */
const at = (text: string, module: string | null = null, used: string[] = []) => complete(index, text.replace('|', ''), text.indexOf('|'), module, used)
const paths = (text: string, module: string | null = null) => at(text, module).items.map((item) => item.path)

test('part of a name is enough, with or without the module', () => {
  assert.deepEqual(paths('mas init|').slice(0, 2), [':master:initDB', ':master:initDBs'])
  assert.deepEqual(paths(':master:ini|').slice(0, 2), [':master:initDB', ':master:initDBs'])
  assert.deepEqual(paths('tenant depl|'), [':master_tenant:deployApplicationToTomcat'])
  assert.deepEqual(paths('TOMCAT|'), [':master:deployApplicationToTomcat', ':master_tenant:deployApplicationToTomcat'])
  assert.deepEqual(paths('web t|')[0], ':apps:web:test')
  assert.deepEqual(paths(':apps:web:|'), [':apps:web:test', ':apps:web:build'].sort((a, b) => a.length - b.length))
  assert.deepEqual(paths('nothing|'), [])
})

test('the tasks of the module the editor was opened from come first', () => {
  assert.equal(paths('initDB|')[0], ':master:initDB')
  assert.equal(paths('initDB|', 'master_tenant')[0], ':master_tenant:initDB')
})

test('each step is completed on its own, and options are left alone', () => {
  assert.equal(paths(':master:initDB && :master:depl|')[0], ':master:deployApplicationToTomcat')
  assert.equal(paths(':master:initDB &&depl|')[0], ':master:deployApplicationToTomcat')
  assert.deepEqual(paths(':master:build --offl|'), [])
  assert.deepEqual(paths(':master:build --tests ini|'), [])
  assert.equal(paths(':master:build -x :apps:web:te|')[0], ':apps:web:test', 'a task to leave out is one too')
})

test('a suggestion replaces what was typed for it, and only that', () => {
  const pick = (text: string) => {
    const line = text.replace('|', '')
    const found = at(text)
    const next = insertTask(line, found, found.items[0].path)
    return `${next.line.slice(0, next.cursor)}|${next.line.slice(next.cursor)}`
  }
  assert.equal(pick('mas init|'), ':master:initDB |')
  assert.equal(pick(':master:initDB && mas depl|'), ':master:initDB && :master:deployApplicationToTomcat |')
  assert.equal(pick('mas init| && :master:build'), ':master:initDB |&& :master:build')
  assert.equal(pick(':master:build tenant depl|'), ':master:build :master_tenant:deployApplicationToTomcat |', 'the task before it stays')
})

test('a whole task leaves nothing to pick unasked; before typing, the tasks run most', () => {
  assert.equal(at(':master:initDB|').done, true)
  assert.equal(at(':master:init|').done, false)
  const empty = at(':master:initDB && |', null, [':master:deployApplicationToTomcat', ':gone:task'])
  assert.deepEqual([empty.items.map((item) => item.path), empty.done], [[':master:deployApplicationToTomcat'], true])
})

test('only the best matches are sent, with how many more there are', () => {
  const many = indexTasks(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`m${i}`, [task('build')]])))
  const found = complete(many, 'build', 5, null)
  assert.deepEqual([found.items.length, found.more], [MAX_SUGGESTIONS, 30 - MAX_SUGGESTIONS])
})

test('a line is saved with full paths, as Gradle writes them', () => {
  assert.equal(completeLine(index, './gradlew initdb && master_tenant:build -x test', 'master'), ':master:initDB && :master_tenant:build -x test')
  assert.equal(completeLine(index, 'build', null), 'build')
  assert.equal(completeLine(index, ':new:task --tests "a b"', null), ':new:task --tests "a b"')
})

test('notes: several tasks in one step have no certain order', () => {
  const unordered = ['Tasks without && between them may run at the same time, in any order.']
  assert.deepEqual(notesOn(index, ':master:initDB :master:deployApplicationToTomcat', null, true), unordered)
  assert.deepEqual(notesOn(index, ':master:build && :master:initDB -x test :master:deployApplicationToTomcat', null, true), unordered)
  assert.deepEqual(notesOn(index, ':master:initDB && :master:deployApplicationToTomcat -x test', null, true), [])
  assert.deepEqual(notesOn(index, ':master:clean :master:build', null, false), [], 'Gradle cleans first')
  const line = ':master:initDB mas depl'
  assert.deepEqual(notesOn(index, line, null, true, complete(index, line, line.length, null)), [], 'the second one is still being typed')
})

test('notes: tasks Gradle did not list, and names that run in several modules', () => {
  assert.deepEqual(notesOn(index, ':master:initDb && :master:deploi', null, true), ['Gradle did not list :master:deploi.'])
  assert.deepEqual(notesOn(index, 'build', null, true), ['build runs in all 3 modules that have it.'])
  assert.deepEqual(notesOn(index, 'build', 'master', true), [])
  assert.deepEqual(notesOn(index, ':master:deploi', null, false), [], 'without the full list, nobody knows')
  const typing = (text: string) => notesOn(index, text.replace('|', ''), null, true, at(text))
  assert.deepEqual(typing(':master:deploi|'), [], 'still being typed')
  assert.deepEqual(typing(':master:deploi && mas init|'), ['Gradle did not list :master:deploi.'], 'both words are the search')
})
