// The focused workspace and its terminals.
import type { OrcaWorkerApi } from 'orca/worker'
import type { WorkspaceInfo } from '../core/types'

export type Resolved = { workspace: WorkspaceInfo | null; notice: string | null }

/** The focused workspace with its folder path; only local folders can be scanned. */
export const resolveWorkspace = async (orca: OrcaWorkerApi): Promise<Resolved> => {
  const context = await orca.host.call('workspace.readContext')
  const id = context?.workspaceId
  if (!context || !id) return { workspace: null, notice: 'Open a workspace to see its scripts.' }
  const { workspaces } = await orca.host.call('workspace.list')
  // Some ids embed the folder path after "::"; match by path when the id differs.
  const idPath = id.includes('::') ? id.slice(id.indexOf('::') + 2) : null
  const row = workspaces.find((item) => item.id === id) ?? workspaces.find((item) => item.path === idPath)
  if (!row) return { workspace: null, notice: 'Could not find the focused workspace folder.' }
  const workspace = { id, name: context.displayName || row.name, path: row.path.replace(/\\/g, '/') }
  if (row.hostId && row.hostId !== 'local') {
    return { workspace, notice: 'Remote (SSH) workspaces are not supported yet.' }
  }
  return { workspace, notice: null }
}

export const focusQuietly = async (orca: OrcaWorkerApi, terminalId: string): Promise<void> => {
  try {
    await orca.host.call('terminal.focus', { terminalId })
  } catch (error) {
    orca.log(`focus failed: ${String(error)}`)
  }
}

export const closeQuietly = async (orca: OrcaWorkerApi, terminalId: string): Promise<void> => {
  try {
    await orca.host.call('terminal.close', { terminalId })
  } catch (error) {
    // Already closed by hand: nothing left to stop.
    orca.log(`close failed: ${String(error)}`)
  }
}
