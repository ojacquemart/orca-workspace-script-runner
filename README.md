# Workspace Script Runner (Orca plugin)

Orca port of the VS Code extension `workspace-script-runner`: a right-sidebar panel that finds the
`package.json` scripts of the focused workspace and runs them in Orca terminals.

## Features

- **All**: every project with scripts (workspace root + sub-folders up to `scanDepth`), with search
  over script name, command and project.
- **Frequent**: pinned scripts first, then the most-run ones (`frequentlyRunCount`); reset counts.
- **Running**: scripts started from the panel; focus, restart or stop their terminal.
- Package manager detection: `packageManager` field → nearest lock file walking up to the workspace
  root (pnpm, yarn, bun, npm) → `defaultPackageManager` setting.
- Running a script that already runs focuses its terminal instead of starting it twice.

Not supported yet: SSH/remote workspaces (the worker reads files on this machine), debugging
(Orca has no debugger API), copying the command to the clipboard.

## Layout

| File | Role |
| --- | --- |
| `src/worker.ts` | Worker: scan, terminals, storage of runs / usage / pins |
| `src/panel.tsx` | Panel UI only |
| `src/panel-state.ts` | Panel atoms and actions |
| `src/protocol.ts` | Panel ↔ worker requests and posts |
| `src/core/*` | Pure logic: scanner, package manager, ranking, types |

## Develop

```sh
npx tsc -p .                 # type-check
orca plugin test . --json    # unit tests (core, worker, panel)
orca plugin check . --json   # renders src/panel.check.ts scenarios with the real worker
orca plugin dev watch . --check --shot .orca/shots   # load into Orca (asks for approval once)
```
