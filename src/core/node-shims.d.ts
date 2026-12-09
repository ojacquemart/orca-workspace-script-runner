// Minimal typings for the Node built-ins the worker uses (the plugin ships without @types/node).
declare module 'node:fs' {
  export type Dirent = { name: string; isDirectory(): boolean }
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[]
}
