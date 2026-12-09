// `orca plugin check` renders the panel once per scenario, with the real worker on a stand-in host.
import { defineCheck } from 'orca/testing'

const ROOT = new URL('./fixtures/monorepo', import.meta.url).pathname
const context = { workspaceId: 'ws-1', branch: 'main', displayName: 'monorepo', terminals: [] }
const list = (hostId: string) => ({
  workspaces: [{ id: 'ws-1', kind: 'worktree', name: 'monorepo', path: ROOT, branch: 'main', hostId }],
  truncated: false
})
const workspaceChanged = { event: 'workspace.changed', payload: { context } } as const

export default defineCheck({
  noWorkspace: { results: { 'workspace.readContext': null }, events: [{ event: 'workspace.changed', payload: { context: null } }] },
  monorepo: {
    results: { 'workspace.readContext': context, 'workspace.list': list('local'), 'terminal.list': { terminals: [], truncated: false } },
    events: [workspaceChanged]
  },
  remote: {
    results: { 'workspace.readContext': context, 'workspace.list': list('ssh:box') },
    events: [workspaceChanged]
  }
})
