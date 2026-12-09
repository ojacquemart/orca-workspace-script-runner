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
- 🐘 **Gradle builds**: every build of the workspace (`settings.gradle(.kts)`, or a lone `build.gradle`), its modules from `include` and `includeFlat`, and **all** their tasks from `gradlew tasks --all`, as a build → module → task tree; run through the wrapper (`gradlew`) or a local Gradle
- 🔍 **Package manager detection**: npm, pnpm, yarn, bun, from the `packageManager` field or the nearest lock file
- ⚡ **One-click run**: click a script to run it in a new Orca terminal; click it again to jump to that terminal
- 🔎 **Search**: filter by script name, command or project as you type
- 📋 **Running tab**: every script started from the panel, with focus, restart and stop; finished runs show ✓ or ✗ with their exit code and duration
- 🔔 **Notifications**: a desktop notification when a script or Gradle task ends (always, only failures, or never)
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
| JS: Default package manager | Runs `package.json` scripts when neither a `packageManager` field nor a lock file is found (`auto` = npm) | `auto` |
| Gradle: List builds | List Gradle builds, their modules and tasks | on |
| Gradle: Distribution | `Wrapper (gradlew)` or `Local installation` | `Wrapper` |
| Gradle: Local installation | Gradle home folder or `gradle` executable; empty = `gradle` from the PATH | empty |
| Gradle: Extra arguments | Added to every Gradle run and task listing, e.g. `--offline` | empty |
| Terminal: Shell syntax | `POSIX` (bash, zsh, Git Bash) or `PowerShell`, for the command typed into the terminal | `POSIX` |
| General: Notify when a script finishes | `Always`, `Only failures` or `Never` | `Always` |
| General: Folder scan depth | Folder levels below the workspace root searched for `package.json` and Gradle builds (0 = root only, max 4) | `2` |
| General: Frequently run count | Scripts in the Frequent tab, pinned ones excluded (max 20) | `5` |

Folders `node_modules`, `dist`, `build`, `out`, `coverage`, `vendor`, `tmp`, `target` and hidden folders are never scanned.

### How the package manager is picked

1. The project's own `packageManager` field, e.g. `"pnpm@9.1.0"`.
2. The nearest lock file, walking up from the project folder to the workspace root:
   `pnpm-lock.yaml` → pnpm, `yarn.lock` → yarn, `bun.lock` / `bun.lockb` → bun, `package-lock.json` → npm.
   A package inside a pnpm monorepo therefore runs with pnpm even without its own lock file.
3. The **Default package manager** setting.

Scripts run as `cd <project> && <pm> run <script>` (`yarn <script>` for yarn).

### Gradle

**Finding builds.** A folder with `settings.gradle(.kts)` is a build. Its modules come from `include`
(folders below it: `a:b` is `a/b`) and `includeFlat` (folders next to it), and those folders are never
listed again as builds of their own. When the settings compute their includes in code, sub-folders (two
levels) with a build file are listed instead. A lone `build.gradle(.kts)` that no build includes is a
build without modules. Builds are searched as deep as **Folder scan depth**.

**Finding tasks.** The first time a build shows up, the plugin runs `gradlew tasks --all --console=plain -q`
in the background (in the build folder, stopped after 5 minutes) and keeps the result. Until Gradle answers,
tasks come from the build files: `assemble`, `build`, `check`, `clean`, `test`, `bootRun` / `run` when the
Spring Boot / `application` plugin is applied, and tasks declared with `tasks.register(...)` / `task x` in the
build file, `gradle/*.gradle` and `buildSrc`. When the build files change, the build says the tasks may be out
of date; click ↻ on the build to ask Gradle again. If Gradle fails, its error shows on the build.

**The tree.** Each build lists first every task name of the build, with its group and how many modules have
it: these run without a module prefix (`gradlew deployApplicationToTomcat`), so Gradle runs them in every
module that has the task. Modules follow, collapsed; their tasks run as `gradlew :module:task`. Searching
opens everything that matches. Builds with more than 10 modules start collapsed.

**Run….** The `>_` button on a build or module asks for any command line, e.g. `clean build -x test`, run
with that module's prefix (`:app:clean :app:build -x test`) and remembered in that module's list (✕ forgets it).

**Which Gradle.** By default the build's wrapper: the `gradlew` next to the settings file, else the nearest
one in a parent folder up to the workspace root. Commands run from the build folder:
`cd <build> && ./gradlew :module:task` (PowerShell: `Set-Location -LiteralPath '<build>'; .\gradlew.bat :module:task`).
With **Gradle: Distribution** set to *Local installation*, or for a build without a wrapper, the plugin uses
**Gradle: Local installation** (a Gradle home or executable) or `gradle` from the PATH.
**Gradle: Extra arguments** are added to every run and to the task listing.

### Knowing when a run ends

Orca does not tell plugins when a terminal's command ends, so every command ends with a marker:
`…; echo "[script-runner] exit $?"` (PowerShell: `…; Write-Host "[script-runner] exit $([int]$LASTEXITCODE)"`).
While runs started from the panel are going, the worker reads their terminal's last lines every 2.5 seconds;
when the marker shows up, the run turns ✓ or ✗ (exit code, duration) and a notification follows. A finished
run stays listed until you close its terminal (■); clicking it runs it again.

## 🔐 Permissions

| Capability | Why the plugin needs it |
| --- | --- |
| `workspace:read` | Find the focused workspace and its folder; list terminals to know which runs are still alive |
| `workspace:write` | Focus a script's terminal |
| `terminal:send` | Open a terminal that runs the script, and close it on stop or restart |
| `terminal:read` | Read the last lines of a script's terminal to see when it finished, and how |
| `notifications:show` | Tell you when a script finished |
| `storage:own` | Keep runs, run counts, pins, typed Gradle commands and Gradle task lists |
| `settings:own` | Read the settings above |

The worker reads `package.json` and Gradle build files with Node on your machine, and runs
`gradlew tasks --all` itself to list Gradle tasks. The plugin sends nothing over the network; Gradle may
download what your build needs, as it does on the command line.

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