---
feature: joycraft-orca
decisions: [
  {
  "id": "v1-health-and-archive",
  "status": "clarified",
  "question": "Should v1 include workspace health checks and archived features alongside active features and the Context Map?",
  "answer": "include-health-and-archive",
  "context": "The sidebar panel will show active Joycraft features, spec queues, and Context Map links. Joycraft also stores archived features and exposes workspace health scripts for wiring, updates, and doc cleanup.",
  "why": "This choice sets how many sidebar tabs and runtime checks ship in v1.",
  "details": "Research: docs/research/joycraft-orca.md (Sections 2 and 5). Wiring check runs node .joycraft/runtime/wiring.mjs (fast, read-only). Update status reads .joycraft/installation.json and .joycraft/local/update-check.json read-only without triggering update-check.mjs check's 7-day snooze side effect (.joycraft/runtime/update-check.mjs:205). Cleanup check runs node .joycraft/runtime/cleanup.mjs on demand because it invokes Git commands. Archived features live under paths.archive from joycraft.yaml (default docs/archive).",
  "options": [
    {
      "value": "include-health-and-archive",
      "label": "Include Health tab and Archive section in v1",
      "recommended": true,
      "description": "Ship three tabs: Features (active list plus collapsed Archive section), Context (AGENTS.md Context Map), and Health (wiring status, installed version, and on-demand cleanup check).",
      "example": "You can inspect active work, open archived briefs, check AGENTS.md wiring, and run cleanup findings from one sidebar.",
      "tradeoff": "Adds one extra tab and a read-only archive scanner to build and test in v1."
    },
    {
      "value": "active-and-context-only",
      "label": "Active features and Context Map only in v1",
      "description": "Ship two tabs: Features (active briefs and spec queues) and Context (AGENTS.md Context Map links). Leave Archive and Health for v2.",
      "example": "A smaller two-tab sidebar focused strictly on current feature briefs, decision counts, specs, and Context Map pages.",
      "tradeoff": "No visibility into wiring problems, cleanup findings, or archived features until a follow-up release."
    },
    {
      "value": "health-no-archive",
      "label": "Include Health tab, defer Archive to v2",
      "description": "Ship Features, Context, and Health tabs, but skip browsing paths.archive in v1.",
      "example": "You see active work, Context Map links, and wiring/cleanup health, while archived features stay in Orca's file explorer.",
      "tradeoff": "Still builds the Health tab and CLI runners, while leaving archived briefs out of the Joycraft view."
    }
  ],
  "recommendation": "Include Health and Archive in v1 because wiring.mjs and paths.archive reads are small and make the sidebar a complete Joycraft workspace overview.",
  "affected": [
    "v1-health-and-archive"
  ]
},
  {
  "id": "artifact-launch",
  "status": "clarified",
  "question": "How should Joycraft decision and document pages open from the sidebar?",
  "answer": "worker-managed-browser",
  "context": "Joycraft serves interactive decision and document pages on a local web server that blocks iframe embedding. The sidebar panel cannot render those pages inline without breaking Joycraft security rules.",
  "why": "This choice sets how you open Joycraft decision pages from Orca.",
  "details": ".joycraft/runtime/artifacts/server.mjs:31 sets Content-Security-Policy frame-ancestors 'none' and binds http://127.0.0.1:<ephemeral-port> with a random per-server token (x-artifact-token) and Origin validation. cli.mjs serve has no --port flag. Orca's shell.openExternal(url) opens http://127.0.0.1:<port> in the default browser on a user press without extra manifest capabilities, whereas terminal.create requires the terminal:send capability.",
  "options": [
    {
      "value": "worker-managed-browser",
      "label": "Start server in plugin worker and open in browser",
      "recommended": true,
      "description": "The worker spawns node .joycraft/runtime/artifacts/cli.mjs serve, tracks the process, shows a Stop button in the sidebar, and opens the local URL in your default browser.",
      "example": "Click Open decisions on a feature; the sidebar starts the local Joycraft page, opens it in your browser, and stops it when you click Stop or switch workspaces.",
      "tradeoff": "Requires clean child-process lifecycle tracking and may show Orca's external-URL confirmation for each ephemeral localhost port."
    },
    {
      "value": "orca-terminal",
      "label": "Run cli.mjs serve in an Orca terminal tab",
      "description": "Click Open decisions to open a named Orca terminal running node .joycraft/runtime/artifacts/cli.mjs serve --brief <path>.",
      "example": "A terminal tab opens printing Artifact: http://127.0.0.1:54321, where you click the link and press Ctrl-C when done.",
      "tradeoff": "Requires the broader terminal:send capability and adds terminal tabs to the workspace."
    },
    {
      "value": "markdown-only-v1",
      "label": "Open Markdown files only and copy serve command",
      "description": "Open brief.md and specs in Orca's editor tab, and offer a button that shows or copies the cli.mjs serve command instead of launching it.",
      "example": "Click a brief to edit Markdown in Orca, or copy the ready-to-run node .joycraft/runtime/artifacts/cli.mjs serve command.",
      "tradeoff": "Lowest permission footprint, but answering decisions takes an extra manual terminal step."
    }
  ],
  "recommendation": "Start the server in the worker and open it in the browser so decisions stay one click away without requesting terminal:send or cluttering terminals.",
  "affected": [
    "artifact-launch"
  ]
},
  {
  "id": "data-loading",
  "status": "clarified",
  "question": "How should the plugin load Joycraft workspace data across repositories?",
  "answer": "hybrid",
  "context": "The plugin must read Joycraft config, feature briefs, and spec queues across projects that may run different Joycraft versions. Subprocess calls match the installed runtime but add startup latency.",
  "why": "This choice balances sidebar speed against version compatibility with future Joycraft releases.",
  "details": "See docs/research/joycraft-orca.md (Sections 2 and 4). .joycraft/runtime/status.mjs returns features, drift, readyToArchive, problems, questions, and openBriefs, but does not return full per-decision status breakdowns (open, clarified, backlogged, assigned, discarded) or file mtime. config.mjs resolves custom paths.features, paths.archive, and paths.context from joycraft.yaml.",
  "options": [
    {
      "value": "hybrid",
      "label": "Hybrid: fast direct reads plus Joycraft runtime CLI",
      "recommended": true,
      "description": "Read brief.md decisions, queue progress, file timestamps, and AGENTS.md Context Map directly in the Node worker for instant paint, and enrich with config.mjs, status.mjs, wiring.mjs, and cleanup.mjs.",
      "example": "Switching workspaces renders the feature list in under 25 ms, then fills in authoritative status.mjs drift, follow-ups, and ready-to-archive badges.",
      "tradeoff": "Maintains a small parser for brief.md frontmatter and AGENTS.md Context Map alongside CLI wrappers."
    },
    {
      "value": "runtime-cli-only",
      "label": "Joycraft runtime CLI scripts only",
      "description": "Shell out to .joycraft/runtime/*.mjs for all config, status, wiring, and cleanup data, reading brief.md only where status.mjs omits fields.",
      "example": "Every refresh runs config.mjs and status.mjs via Node subprocesses before rendering the list.",
      "tradeoff": "Noticeable 300-800 ms refresh delay from multiple Node spawns and requires .joycraft/runtime/ to be present."
    },
    {
      "value": "direct-parser-only",
      "label": "Direct TypeScript parsing only (no CLI calls)",
      "description": "Parse joycraft.yaml, briefs, spec queues, and AGENTS.md completely inside the plugin worker without running .joycraft/runtime/ scripts.",
      "example": "Zero subprocesses on refresh, even in workspaces without Node on PATH.",
      "tradeoff": "Cannot reuse Joycraft's own drift, follow-up, wiring, or cleanup checks without duplicating logic that breaks on Joycraft upgrades."
    }
  ],
  "recommendation": "Use the hybrid approach so the sidebar feels instant while keeping drift, wiring, and cleanup results faithful to the repo's installed Joycraft version.",
  "affected": [
    "data-loading"
  ]
},
  {
  "id": "refresh-and-status-bar",
  "status": "clarified",
  "question": "How should the plugin stay up to date, and should it add a status bar item?",
  "answer": "panel-watch-no-statusbar",
  "context": "In Orca, an idle plugin worker stops automatically when its sidebar panel closes. Adding a status bar item keeps the Node worker running across workspaces for live counts.",
  "why": "This choice balances live status visibility against background worker resource use.",
  "details": "Per Orca references/host-api.md (statusBar.update), a plugin with main and contributes.statusBarItems keeps its worker alive for as long as the plugin is enabled. Orca emits workspace.changed and agent.status.changed events, but has no built-in filesystem watcher event; local file watching uses debounced node:fs watch inside the worker.",
  "options": [
    {
      "value": "panel-watch-no-statusbar",
      "label": "Watch while panel is open, no status bar item",
      "recommended": true,
      "description": "Refresh on panel open, workspace change, manual Refresh button, and debounced local file watch while the panel is visible. Let the worker stop when idle.",
      "example": "Edits to brief.md or .joycraft-spec-queue.json appear in the open sidebar within a second; closing the sidebar frees the worker.",
      "tradeoff": "No at-a-glance open-decision count in Orca's status bar when the sidebar is closed."
    },
    {
      "value": "status-bar-plus-watch",
      "label": "Add a status bar indicator plus live watch",
      "description": "Show a compact Joycraft status bar item (for example Joycraft: 2 open) that opens the sidebar on click, keeping the worker alive across workspaces.",
      "example": "The status bar flags open decisions or in-review specs even while the right sidebar is hidden.",
      "tradeoff": "Keeps a Node worker process running continuously across all Orca workspaces, including non-Joycraft repos."
    },
    {
      "value": "manual-and-workspace-only",
      "label": "Refresh only on panel open, workspace switch, and button click",
      "description": "No filesystem watcher and no status bar item. Reload data when you open the panel, switch workspaces, or click Refresh.",
      "example": "Zero background watches or timers; click Refresh after an agent edits a brief or spec queue.",
      "tradeoff": "Sidebar can show stale counts during an active agent run until you click Refresh."
    }
  ],
  "recommendation": "Watch local Joycraft files only while the panel is open and omit the status bar item in v1 so the worker stays lightweight and stops when unused.",
  "affected": [
    "refresh-and-status-bar"
  ]
}
]
---
# Feature intent

> we will be creating two plugins to start: openspec-orca, and joycraft-orca.
> /orchestration spawn subagents to research both of these and create a joycraft feature for each.

Build the `joycraft-orca` Orca desktop plugin in this standalone repository ([`orca-plugin.json`](../../../orca-plugin.json)) so a developer working in Orca can inspect Joycraft feature briefs, open decisions, spec queue progress, and `AGENTS.md` Context Map pages, open Markdown files in one click, and launch Joycraft's own artifact pages without leaving their workflow.

## Context and authorization

- Research report: [`docs/research/joycraft-orca.md`](../../research/joycraft-orca.md) (primary-source audit of Orca `1.4.311` plugin authoring APIs and Joycraft `1.14.3` runtime scripts and contracts).
- Repository layout: standalone Orca plugin repository with `orca-plugin.json` at root (per [`docs/context/project.md`](../../context/project.md)).
- Authoritative Joycraft contracts and rules preserved by this plugin:
  - [`joycraft.yaml`](../../../joycraft.yaml) (`paths.features`, `paths.archive`, `paths.context`)
  - [`.joycraft/contracts/types.d.ts`](../../../.joycraft/contracts/types.d.ts) (`DecisionStatus`, `SpecStatus`, `SpecQueue`, `QueueSpec`)
  - [`.joycraft/references/workflow.md`](../../../.joycraft/references/workflow.md) (`brief.md` frontmatter `decisions:` is the sole decision-state authority; `.joycraft-spec-queue.json` is the sole spec-status authority)
  - [`.joycraft/references/artifacts.md`](../../../.joycraft/references/artifacts.md) (all decision and rendered document pages come from `.joycraft/runtime/artifacts/cli.mjs`)
- Current authorization: all four open decisions were clarified by Dave on the Joycraft decision page, and implementation + local Orca loading are authorized.

## Goals

### Main workspace and feature status display

- **Done when** the sidebar shows one unambiguous main status for the workspace and one unambiguous main status for each feature row when inputs disagree, using strict precedence with exact counts covered and no gaps:
  - Workspace level: `Not a Joycraft workspace` (no `.joycraft/` folder) > `Remote workspace not supported` (`hostId` is `ssh:...` or `runtime:...`) > `Config error` (invalid `joycraft.yaml`) > `Active Joycraft workspace` (naming total active features across `paths.features`).
  - Per-feature row level: `Error` (unreadable `brief.md` decisions frontmatter or invalid `.joycraft-spec-queue.json`) > `Drift` (queue status disagrees with spec frontmatter on N specs) > `Blocked` (N open decisions blocking work) > `In review` (N specs in `in-review`) > `In progress` (M of N specs done, remaining `todo`) > `Ready to archive` (all N specs done, 0 open decisions) > `Brief only` (valid `brief.md`, no spec queue file yet).
  - Every other detail on a feature row (decision counts for `open`/`clarified`/`backlogged`/`assigned`, spec counts for `done`/`in-review`/`todo`, and relative last-edited timestamp) supports that single primary status without contradicting it.

### Feature list, spec drill-down, and one-click file opening

- **Done when** active features under configured `paths.features` (respecting custom paths in `joycraft.yaml`) list their slug, primary status, decision counts (`open`, `clarified`, `backlogged`, `assigned`), spec queue progress (`done`, `in-review`, `todo`), and last-edited timestamp (`RelativeTime`).
- **Done when** clicking `brief.md` or any spec `.md` file inside an expanded feature opens that file in an Orca editor tab via `editor.open({ workspaceId, path })`.
- **Done when** missing or absent optional inputs (no `joycraft.yaml`, empty `paths.features`, a brief with `decisions: []`, or a feature folder without `specs/.joycraft-spec-queue.json`) render clear states without throwing or crashing the panel.

### Context Map navigation

- **Done when** the Context tab parses `AGENTS.md`'s `## Context Map` table rows (`Read when` + target path), lists `AGENTS.md`, `joycraft.yaml`, and every mapped project document, opens existing documents via `editor.open`, and flags missing link targets instead of silently failing.

### Artifact page launch, data loading, health/archive, and refresh behavior

- **Done when** artifact page launching preserves Joycraft's artifact engine (`cli.mjs serve`) and never creates a competing answer store or custom HTML decision page, matching the settled `artifact-launch` decision.
- **Done when** data loading follows the settled `data-loading` decision, never mutates project files on passive refresh, and never silently snoozes `update-check.mjs` notices.
- **Done when** Health/Archive scope and refresh/status-bar behavior match the settled `v1-health-and-archive` and `refresh-and-status-bar` decisions.
- **Done when** `orca plugin validate`, `orca plugin check` (with panel scenarios for empty, active, disagreement/drift, remote-host, and error states), and `orca plugin test` all pass in `packages/joycraft-orca-plugin/`.

## Agent work and pending choices

- **Completed:** Primary-source research of Orca plugin authoring APIs (`1.4.311`, Host API `1.10`) and Joycraft's local runtime and contracts (`1.14.3`), captured in [`docs/research/joycraft-orca.md`](../../research/joycraft-orca.md), plus all four brief decisions clarified.
- **Authorized now:** Decompose into Joycraft specs, implement `packages/joycraft-orca-plugin/` (`orca-plugin.json`, `src/protocol.ts`, `src/worker.ts`, `src/panel.tsx`, `src/panel.check.ts`, tests), verify with `orca plugin validate`, `orca plugin check`, `orca plugin test`, and `orca plugin shot`, and load locally into Orca (`orca plugin dev load`).
- **Pending choices:** None.

## v1-health-and-archive

Clarified (`include-health-and-archive`): Ship three tabs in v1 — `Features` (active features under `paths.features` plus a collapsible `Archive` section under `paths.archive`), `Context` (`AGENTS.md` Context Map rows + `AGENTS.md` + `joycraft.yaml`), and `Health` (`wiring.mjs` status, read-only `.joycraft/installation.json` + `.joycraft/local/update-check.json` version/update status, and an on-demand `cleanup.mjs` doc-cleanup check button).

## artifact-launch

Clarified (`worker-managed-browser`): The plugin worker spawns `node .joycraft/runtime/artifacts/cli.mjs serve --brief <path>` (or `--doc <path>`), parses `Artifact: http://127.0.0.1:<port>` from stdout, tracks the child PID (one active server per brief, stopped on panel Stop click, workspace switch, or worker `deactivate()`), and returns the URL so the panel opens it via `shell.openExternal(url)` on user press with a copyable URL fallback. Do not request `terminal:send`.

## data-loading

Clarified (`hybrid`): Read `joycraft.yaml` paths, `brief.md` frontmatter `decisions:` counts, `.joycraft-spec-queue.json` statuses, file `mtime`, and `AGENTS.md` Context Map directly in the Node worker for instant initial render, and enrich asynchronously with `config.mjs`, `status.mjs` (parsing stdout on both exit `0` and exit `2`), `wiring.mjs`, and on-demand `cleanup.mjs`. Never mutate project files or invoke `update-check.mjs check` passively.

## refresh-and-status-bar

Clarified (`panel-watch-no-statusbar`): Refresh on panel open, `workspace.changed`, manual Refresh button, and debounced local `fs.watch` while the panel is visible. Omit `contributes.statusBarItems` in v1 so the worker stops automatically when idle.

## Scope and limits

- **No competing decision or spec store:** The plugin reads `brief.md` and `.joycraft-spec-queue.json`; only Joycraft's own artifact engine writes decision answers, and only Joycraft's runtime/workflow mutates spec statuses.
- **No modifications to `.joycraft/`:** The plugin consumes Joycraft's existing files and CLI helpers as installed in any target repository.
- **Desktop local workspaces first:** Direct filesystem reads and local Joycraft CLI execution apply to local workspaces (`hostId === 'local' || hostId === null`). Remote SSH and runtime workspaces display an explicit unsupported-host message rather than failing unpredictably.
- **Read-only by default:** Passive panel loading and refreshing never run `status.mjs --fix`, never move/archive files, and never invoke `update-check.mjs check` (which writes a 7-day snooze to `.joycraft/local/preferences.json`).
- **Package isolation:** All plugin code, dependencies, and tests live strictly inside `packages/joycraft-orca-plugin/` with no root workspace coupling.
