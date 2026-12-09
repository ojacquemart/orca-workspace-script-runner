// Knowing when a run ends. Orca has no "command finished" event for plugins, so the command typed into
// the terminal ends with a marker line carrying the exit code, and the worker looks for it in the
// terminal's last lines.
import type { RunEntry, ShellSyntax } from './types'

export const MARKER = '[script-runner] exit'

/** What the setting "Notify when a script finishes" allows. */
export type NotifyWhen = 'always' | 'failures' | 'never'

export const isNotifyWhen = (value: unknown): value is NotifyWhen => value === 'always' || value === 'failures' || value === 'never'

/**
 * The command followed by the marker. POSIX: `$?` is the status of the whole `cd … && …` chain.
 * PowerShell: `$LASTEXITCODE` is the status of the last program (null, so 0, when none ran).
 * The marker as typed shows `$?` / `$(...)`, never digits, so the echoed command line never matches.
 */
export const withExitMarker = (command: string, shell: ShellSyntax): string =>
  shell === 'powershell'
    ? `${command}; Write-Host "${MARKER} $([int]$LASTEXITCODE)"`
    : `${command}; echo "${MARKER} $?"`

const MARKER_LINE = /\[script-runner\] exit (\d+)\s*$/

/** The exit code in the terminal's last lines, or null while the command still runs. */
export const findExitCode = (lines: readonly string[]): number | null => {
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = MARKER_LINE.exec(lines[i])
    if (match) return Number(match[1])
  }
  return null
}

export const isFinished = (run: RunEntry): boolean => run.finishedAt !== undefined

/** 850 ms -> "1s", 133000 -> "2m 13s", 3720000 -> "1h 2m". */
export const formatDuration = (ms: number): string => {
  const seconds = Math.max(1, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** The desktop notification for a finished run, or null when the setting says not to notify. */
export const finishNotice = (run: RunEntry, when: NotifyWhen): { title: string; body: string } | null => {
  if (!isFinished(run) || when === 'never') return null
  const ok = run.exitCode === 0
  if (when === 'failures' && ok) return null
  const took = formatDuration((run.finishedAt ?? run.startedAt) - run.startedAt)
  return ok
    ? { title: `✅ ${run.script} finished`, body: `${run.projectName} · ${took}` }
    : { title: `❌ ${run.script} failed`, body: `${run.projectName} · exit code ${run.exitCode} · ${took}` }
}
