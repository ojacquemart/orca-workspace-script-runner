import { assert, test } from 'orca/testing'
import { formatSpent, startOfWeek, sumBuildTimes, type BuildTimesInput } from './build-times'
import type { Build } from './build-log'
import type { Worktree } from './worktrees'

const MIN = 60_000
const tree = (path: string, project = 'prime'): Worktree => ({ id: path, name: path.slice(path.lastIndexOf('/') + 1), path, project, projectName: project })
const [master, fix, other] = [tree('C:/ws/Prime/master'), tree('C:/ws/Prime/fix'), tree('C:/ws/tools', 'tools')]

/** Thursday 10 December 2026, 15:00, here. */
const NOW = new Date(2026, 11, 10, 15).getTime()
const day = (date: number, hour: number, minute = 0) => new Date(2026, 11, date, hour, minute).getTime()
const build = (dir: string, from: number, minutes: number, claude = false): Build => ({ dir, from, to: from + minutes * MIN, claude })

const times = (builds: Build[], patch: Partial<BuildTimesInput> = {}) => {
  const { today, week, worktrees } = sumBuildTimes({ builds, worktrees: [master, fix, other], current: fix, buildPaths: ['PrimeBuild', 'package'], now: NOW, isGone: () => false, ignoreCase: true, ...patch })
  const inMinutes = ({ you, claude }: { you: number; claude: number }) => [you / MIN, claude / MIN]
  return { today: inMinutes(today), week: inMinutes(week), rows: worktrees.map((row) => [row.name, ...inMinutes(row), ...(row.gone ? ['gone'] : [])]) }
}

test('today and the last 7 days, by worktree of the project, Claude apart', () => {
  const found = times([
    build('C:/ws/Prime/fix/PrimeBuild', day(10, 9), 5),
    build('C:/ws/Prime/fix/PrimeBuild', day(10, 10), 7, true),
    build('C:/ws/Prime/master/PrimeBuild/docker', day(4, 0), 30),
    build('C:/ws/Prime/master/PrimeBuild', day(3, 12), 60),
    build('C:/ws/tools', day(10, 9), 60),
    build('C:/ws/elsewhere', day(10, 9), 60)
  ])
  assert.deepEqual(found, { today: [5, 7], week: [35, 7], rows: [['master', 30, 0], ['fix', 5, 7]] })
})

test('builds side by side count once in the totals, in full for each worktree', () => {
  const found = times([
    build('C:/ws/Prime/fix/PrimeBuild', day(10, 9, 0), 10),
    build('C:/ws/Prime/master/PrimeBuild', day(10, 9, 5), 10),
    // Within the first one, and by Claude: that is no time of the person.
    build('C:/ws/Prime/fix/PrimeBuild', day(10, 9, 2), 3),
    build('C:/ws/Prime/fix/PrimeBuild', day(10, 9, 0), 20, true)
  ])
  assert.deepEqual(found, { today: [15, 20], week: [15, 20], rows: [['fix', 10, 20], ['master', 10, 0]] })
})

test('a build over midnight counts for its part of the day', () => {
  assert.deepEqual(times([build('C:/ws/Prime/fix', day(9, 23, 50), 30)]).today, [20, 0])
})

test('a deleted worktree is known by the place of its build', () => {
  const builds = [build('C:/ws/Prime/CRED-1/PrimeBuild', day(9, 9), 4), build('C:/ws/Prime/CRED-1/package', day(9, 10), 1), build('C:/ws/Prime/CRED-1/PrimeBuild/docker', day(9, 11), 60)]
  assert.deepEqual(times(builds, { isGone: (dir) => dir === 'C:/ws/Prime/CRED-1' }).rows, [['CRED-1', 5, 0, 'gone']])
  assert.deepEqual(times(builds).rows, [], 'a folder that is there, but that Orca does not list, may be of any project')
})

test('folders are the same whatever their case, on Windows only', () => {
  const builds = [build('c:/WS/prime/FIX/PrimeBuild', day(10, 9), 5)]
  assert.deepEqual(times(builds).rows, [['fix', 5, 0]])
  assert.deepEqual(times(builds, { ignoreCase: false }).rows, [])
})

test('a week starts at midnight, six days before', () => {
  assert.equal(startOfWeek(NOW), day(4, 0))
})

test('writes a time in minutes', () => {
  assert.deepEqual([0, 20_000, 18 * MIN, 60 * MIN, 78.4 * MIN].map(formatSpent), ['0m', '<1m', '18m', '1h 0m', '1h 18m'])
})
