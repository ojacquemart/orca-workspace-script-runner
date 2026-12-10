// What Orca's status bar shows: which scripts run. Otherwise only the icon that opens the Frequent tab,
// red while a failure was not looked at.
import { durationOf, isFinished, nameOf, outcomeOf } from './run-status'
import type { LastRun, RunEntry } from './types'

/** What the setting "Show in status bar" allows. */
export type ShowWhen = 'always' | 'running' | 'never'

export const isShowWhen = (value: unknown): value is ShowWhen => value === 'always' || value === 'running' || value === 'never'

export type StatusItem =
  | { visible: false }
  | { visible: true; text: string; icon: 'play' | 'refresh'; tone: 'neutral' | 'accent' | 'danger'; tooltip: string }

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** A run and where it runs, unless its Gradle path says so already. */
const fullName = (run: RunEntry): string => (run.gradle?.taskPrefix ? nameOf(run) : `${run.script} (${run.projectName})`)

const endText = (run: RunEntry): string =>
  ({ success: `finished in ${durationOf(run)}`, stopped: `was stopped after ${durationOf(run)}`, failure: `failed (exit code ${run.exitCode}) after ${durationOf(run)}` })[outcomeOf(run) ?? 'success']

/** `last` is the newest finished run, kept when its terminal is closed. */
export const statusItem = (runs: readonly RunEntry[], last: LastRun | null, when: ShowWhen): StatusItem => {
  const running = runs.filter((run) => !isFinished(run))
  if (when === 'never' || (when === 'running' && running.length === 0)) return { visible: false }
  if (running.length > 0) {
    const text = running.length === 1 ? clip(fullName(running[0]), 48) : `${running.length} running`
    return { visible: true, text, icon: 'refresh', tone: 'accent', tooltip: clip(`Running: ${running.map(fullName).join(', ')}`, 200) }
  }
  const failed = last !== null && outcomeOf(last) === 'failure' && !last.seen
  const tooltip = last ? `Frequent scripts. Last run: ${clip(fullName(last), 120)} ${endText(last)}` : 'Frequent scripts'
  return { visible: true, text: '', icon: 'play', tone: failed ? 'danger' : 'neutral', tooltip }
}
