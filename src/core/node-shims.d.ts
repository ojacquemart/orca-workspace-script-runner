// Minimal typings for the Node built-ins the worker uses (the plugin ships without @types/node).
declare module 'node:fs' {
  export type Dirent = { name: string; isDirectory(): boolean }
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[]
  export function statSync(path: string): { mtimeMs: number; isDirectory(): boolean }
}

declare module 'node:child_process' {
  type Stream = { on(event: 'data', listener: (chunk: unknown) => void): void }
  export type ChildProcess = {
    pid?: number
    stdout: Stream | null
    stderr: Stream | null
    kill(signal?: string): boolean
    on(event: 'error', listener: (error: Error) => void): void
    on(event: 'close', listener: (code: number | null) => void): void
  }
  export function spawn(
    command: string,
    options: { cwd?: string; shell?: boolean; windowsHide?: boolean; env?: Record<string, string | undefined> }
  ): ChildProcess
  export function spawn(command: string, args: string[], options?: { windowsHide?: boolean }): ChildProcess
}

declare const process: { platform: string; env: Record<string, string | undefined> }
