// The real file system behind FsPort, for the worker (Node). Kept apart so the scanner stays testable.
import { readdirSync, readFileSync } from 'node:fs'
import type { FsPort } from './scanner'

const list = (path: string, dirs: boolean): string[] => {
  try {
    return readdirSync(path, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() === dirs)
      .map((entry) => entry.name)
  } catch {
    return []
  }
}

export const nodeFs: FsPort = {
  readText: (path) => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  },
  listDirs: (path) => list(path, true),
  listFiles: (path) => list(path, false)
}
