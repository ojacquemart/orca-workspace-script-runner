// What Orca's status bar shows: how many scripts run, else how the last one ended.
import { durationOf, isFinished, outcomeOf } from './run-status'
import type { RunEntry } from './types'

export type StatusItem = {
  visible: boolean
  text?: string
  icon?: 'play' | 'check' | 'error' | 'stop'
  tone?: 'neutral' | 'accent' | 'success' | 'danger'
  tooltip?: string
}

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
const nameOf = (run: RunEntry): string => `${run.script} (${run.projectName})`

/** `last` is the newest finished run, kept until the next one starts even when its terminal is closed. */
export const statusItem = (runs: readonly RunEntry[], last: RunEntry | null): StatusItem => {
  const running = runs.filter((run) => !isFinished(run))
  if (running.length > 0) {
    return { visible: true, text: `${running.length} running`, icon: 'play', tone: 'accent', tooltip: clip(`Running: ${running.map(nameOf).join(', ')}`, 200) }
  }
  const outcome = last && outcomeOf(last)
  if (!last || !outcome) return { visible: false }
  const text = clip(last.script, 32)
  const name = clip(nameOf(last), 120)
  if (outcome === 'success') return { visible: true, text, icon: 'check', tone: 'success', tooltip: `${name} finished in ${durationOf(last)}` }
  if (outcome === 'stopped') return { visible: true, text, icon: 'stop', tone: 'neutral', tooltip: `${name} was stopped after ${durationOf(last)}` }
  return { visible: true, text, icon: 'error', tone: 'danger', tooltip: `${name} failed (exit code ${last.exitCode}) after ${durationOf(last)}` }
}
