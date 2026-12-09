<p align="center">
  <img src="resources/icon.png" alt="Workspace Script Runner" width="112" height="112">
</p>

<h1 align="center">Workspace Script Runner for Orca</h1>

<p align="center">
  <strong>Find and run every <code>package.json</code> script of your Orca workspace from the sidebar. 🚀</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/duknd/orca-workspace-script-runner?style=flat-square" alt="License"></a>
  <img src="https://img.shields.io/badge/Orca-%E2%89%A51.4.291-4ec9b0?style=flat-square" alt="Orca >= 1.4.291">
  <img src="https://img.shields.io/badge/package%20managers-npm%20%7C%20pnpm%20%7C%20yarn%20%7C%20bun-f9ad00?style=flat-square" alt="npm, pnpm, yarn, bun">
</p>

<p align="center">
  The <a href="https://github.com/stablyai/orca">Orca</a> port of the
  <a href="https://github.com/ducdev2k1/workspace-script-runner">Workspace Script Runner</a> VS Code extension.
</p>

---

## 📸 Screenshot

![Workspace Script Runner: All, Frequent and Running tabs](resources/screenshot.png)

## ✨ Features

- 📦 **Monorepo aware**: lists the workspace root and every sub-folder with a `package.json` (depth configurable)
- 🐘 **Gradle builds**: the root project and every module from `settings.gradle(.kts)`, with `build`, `test`, `clean`, `check` (plus `bootRun` for Spring Boot and `run` for `application`), run through the wrapper when there is one
- 🔍 **Package manager detection**: npm, pnpm, yarn, bun, from the `packageManager` field or the nearest lock file
- ⚡ **One-click run**: click a script to run it in a new Orca terminal; click it again to jump to that terminal
- 🔎 **Search**: filter by script name, command or project as you type
- 📋 **Running tab**: every script started from the panel, with focus, restart and stop
- 🕘 **Frequent tab**: your most-run scripts, with run counts you can reset
- ⭐ **Pin**: keep favourite scripts at the top of the Frequent tab
- 🎨 **Theme aware**: follows Orca's light and dark themes; icons match the VS Code extension
- 💾 **Remembers**: runs, counts and pins survive Orca restarts; the panel keeps its state while hidden

## 🚀 Install

```sh
orca plugin install duknd/orca-workspace-script-runner
```

The plugin runs code (a small Node worker), so Orca asks for approval first: the command exits with
`approval_required` and prints the access it asks for (see [Permissions](#-permissions)) plus a
fingerprint. Re-run it with that fingerprint to approve:

```sh
orca plugin install duknd/orca-workspace-script-runner --approve <fingerprint>
```

> Plugins must be turned on in **Settings → Plugins**.

<details>
<summary>Install from a local clone (development)</summary>

```sh
git clone https://github.com/duknd/orca-workspace-script-runner.git
orca plugin dev load ./orca-workspace-script-runner                         # prints the fingerprint
orca plugin dev load ./orca-workspace-script-runner --approve <fingerprint>
```

Orca reloads the plugin on every save; code edits do not need a new approval.
</details>

## 🧭 Usage

1. Open a workspace (a Git worktree or folder) that contains a `package.json`.
2. Click the **Workspace Scripts** icon in Orca's right sidebar.
3. Projects appear as collapsible groups with their package manager and path.
4. Click a script (or press <kbd>Enter</kbd> on it) to run it. Hover a row for its actions:

| Icon | Action |
| --- | --- |
| ▶ | Run the script in a new terminal named `<script> · <project>` |
| `>_` | Focus the terminal of a running script |
| ⟳ | Restart: close the terminal and run the script again |
| ■ | Stop: close the terminal |
| ☆ / ★ | Pin to / unpin from the Frequent tab |

<kbd>Esc</kbd> clears the search box. The panel refreshes when you switch workspace or open and close terminals.

## ⚙️ Settings

**Settings → Plugins → Workspace Script Runner**

| Setting | Description | Default |
| --- | --- | --- |
| Default package manager | Used when neither a `packageManager` field nor a lock file is found (`auto` = npm) | `auto` |
| Folder scan depth | Folder levels below the workspace root searched for `package.json` (0 = root only, max 4) | `2` |
| Gradle builds | List Gradle builds and their modules with common tasks | on |
| Terminal shell syntax | `POSIX` (bash, zsh, Git Bash) or `PowerShell`, for the command typed into the terminal | `POSIX` |
| Frequently run count | Scripts in the Frequent tab, pinned ones excluded (max 20) | `5` |

Folders `node_modules`, `dist`, `build`, `out`, `coverage`, `vendor`, `tmp`, `target` and hidden folders are never scanned.

### How the package manager is picked

1. The project's own `packageManager` field, e.g. `"pnpm@9.1.0"`.
2. The nearest lock file, walking up from the project folder to the workspace root:
   `pnpm-lock.yaml` → pnpm, `yarn.lock` → yarn, `bun.lock` / `bun.lockb` → bun, `package-lock.json` → npm.
   A package inside a pnpm monorepo therefore runs with pnpm even without its own lock file.
3. The **Default package manager** setting.

Scripts run as `cd <project> && <pm> run <script>` (`yarn <script>` for yarn).

### Gradle

A folder with `settings.gradle(.kts)` or `build.gradle(.kts)` is a Gradle build. Its modules come from the
`include` statements of the settings file; when the settings compute their includes, sub-folders (two levels)
with a build file are listed instead. The task list is static, read from the build files without running
Gradle. Tasks run from the build root as `cd <root> && ./gradlew :module:task` (`gradle` when there is no
wrapper; `Set-Location -LiteralPath '<root>'; .\gradlew.bat :module:task` with PowerShell syntax).

## 🔐 Permissions

| Capability | Why the plugin needs it |
| --- | --- |
| `workspace:read` | Find the focused workspace and its folder; list terminals to know which runs are still alive |
| `workspace:write` | Focus a script's terminal |
| `terminal:send` | Open a terminal that runs the script, and close it on stop or restart |
| `storage:own` | Keep runs, run counts and pins |
| `settings:own` | Read the settings above |

The worker reads `package.json` files with Node on your machine; it never sends anything over the network.

## 🆚 Compared with the VS Code extension

| VS Code extension | This plugin |
| --- | --- |
| All Scripts / Frequently Run / Running Scripts views | All / Frequent / Running tabs |
| Root + 1 folder level | Root + up to 4 levels (`Folder scan depth`) |
| Lock file in the project folder | `packageManager` field, then lock files up to the workspace root |
| Run, stop, restart, focus terminal, pin, reset counts | ✅ Same |
| Debug Script | ❌ Orca has no debugger API |
| Copy Command | ❌ Not yet (the command is shown in the row and its tooltip) |
| Per-project package manager override | ❌ Not yet (use the `packageManager` field) |
| Multi-root workspaces | One Orca workspace at a time (the focused one) |

## 🗺️ Limitations

- **Remote (SSH) workspaces** are not supported yet: the worker can only read files on the machine running Orca.
- Only scripts started from the panel appear in the Running tab.

## 🛠️ Development

No build step: Orca loads the TypeScript files as they are.

```sh
npx tsc -p .                 # type-check (typings come from `orca plugin types .`)
orca plugin test . --json    # unit tests: core logic, worker, panel store and view
orca plugin validate . --json
orca plugin dev watch . --check --shot .orca/shots   # load into Orca, stream logs, screenshot on save
```

```text
orca-plugin.json          manifest: panel, settings, capabilities
src/
  worker.ts               Node worker: scan, terminals, storage of runs / counts / pins
  protocol.ts             typed requests and events between panel and worker
  core/                   pure logic shared by worker and panel
    scanner.ts            finds package.json projects
    package-manager.ts    detection and run command
    runner-state.ts       run counts, pins, Frequent ranking
    types.ts
  panel/
    index.html, panel.css markup and styles (Orca theme variables)
    view.ts               state → HTML (pure, escaped)
    store.ts              panel state and actions (no DOM)
    main.ts               wires the store, DOM events and Orca events
    icons.ts              SVG icons shared with the VS Code extension
  fixtures/monorepo/      sample workspace used by the worker tests
```

## 📄 License

[MIT](LICENSE) © [**duknd**](https://github.com/duknd)