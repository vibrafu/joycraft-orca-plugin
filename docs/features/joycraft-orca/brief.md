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

Build the standalone `joycraft-orca` Orca desktop plugin ([`orca-plugin.json`](../../../orca-plugin.json)):
- Inspect active Joycraft features, open decisions, spec queues, archives, Context Map links, and workspace health
- Open briefs, specs, and context docs in Orca editor tabs with one click
- Launch Joycraft's own decision and document pages without leaving Orca

## Context and authorization

- **Research:** [`docs/research/joycraft-orca.md`](../../research/joycraft-orca.md)
- **Project overview:** [`docs/context/project.md`](../../context/project.md)
- **Joycraft contracts preserved:**
  - [`joycraft.yaml`](../../../joycraft.yaml) — `paths.features`, `paths.archive`, `paths.context`
  - [`.joycraft/contracts/types.d.ts`](../../../.joycraft/contracts/types.d.ts) — `DecisionStatus`, `SpecStatus`, `SpecQueue`, `QueueSpec`
  - [`.joycraft/references/workflow.md`](../../../.joycraft/references/workflow.md) — `brief.md` owns decisions; `.joycraft-spec-queue.json` owns spec statuses
  - [`.joycraft/references/artifacts.md`](../../../.joycraft/references/artifacts.md) — All decision and rendered doc pages come from `.joycraft/runtime/artifacts/cli.mjs`
- **Authorization:** All four brief decisions are clarified and implementation is complete.

## Goals

### Workspace and feature status precedence

- **Done when** workspace status uses strict precedence:
  - `Not a Joycraft project` (no `.joycraft/` folder)
  - `Remote workspace not supported` (`ssh:*`, `runtime:*`, or WSL UNC path)
  - `Config error` (invalid `joycraft.yaml`)
  - `Active Joycraft workspace` (active feature count across `paths.features`)
- **Done when** each feature row shows one primary status in strict precedence:
  - `Error` (malformed brief frontmatter or invalid spec queue)
  - `Drift` (queue status disagrees with spec frontmatter)
  - `Blocked` (open decisions blocking work)
  - `In review` (specs in `in-review`)
  - `In progress` (specs done vs. remaining `todo`)
  - `Ready to archive` (all specs done, zero open decisions)
  - `Brief only` (valid `brief.md`, no spec queue yet)
- **Done when** supporting counts and timestamps never contradict the primary badge.

### Feature list, spec drill-down, and file opening

- **Done when** active features under `paths.features` show slug, primary status, decision counts, spec progress, and last-edited time.
- **Done when** clicking `brief.md` or any spec `.md` opens it in an Orca editor tab.
- **Done when** missing optional inputs (no `joycraft.yaml`, empty `paths.features`, `decisions: []`, or missing queue) render cleanly without errors.

### Context Map navigation

- **Done when** the Context tab lists `AGENTS.md`, `joycraft.yaml`, and every parsed `## Context Map` row.
- **Done when** existing files open in Orca and broken targets show a clear warning.

### Artifacts, data loading, health, and verification

- **Done when** decision and doc pages launch via Joycraft's `cli.mjs serve` with no custom HTML form or competing answer store.
- **Done when** passive refreshes never mutate project files or trigger `update-check.mjs check` snooze writes.
- **Done when** `orca plugin validate`, `orca plugin check`, and `orca plugin test` all pass.

## Settled decisions

### v1-health-and-archive

**Decision:** `include-health-and-archive`
- **Features tab:** Active features plus collapsible read-only Archive section
- **Context tab:** `AGENTS.md`, `joycraft.yaml`, and Context Map links
- **Health tab:** `wiring.mjs` status, read-only version/update cache, on-demand `cleanup.mjs` check

### artifact-launch

**Decision:** `worker-managed-browser`
- Worker spawns `node .joycraft/runtime/artifacts/cli.mjs serve` (`--brief` or `--doc`) and tracks the child PID
- Panel opens the `127.0.0.1` URL via `shell.openExternal` with a copyable URL fallback and Stop button
- Stops servers on Stop click, workspace switch, or worker `deactivate()`
- Does not request `terminal:send`

### data-loading

**Decision:** `hybrid`
- Fast direct reads in the worker for `joycraft.yaml`, `brief.md`, queues, file `mtime`, and `AGENTS.md`
- Async CLI enrichment via `config.mjs`, `status.mjs` (handling exit `0` and `2`), `wiring.mjs`, and on-demand `cleanup.mjs`
- Never mutates files or invokes `update-check.mjs check` passively

### refresh-and-status-bar

**Decision:** `panel-watch-no-statusbar`
- Refreshes on panel open, workspace switch, manual Refresh, and debounced `fs.watch` while the panel is open
- Omits status bar items so Orca stops the worker when idle

## Scope and limits

- **No competing stores:** Only Joycraft writes decision answers and spec statuses
- **No `.joycraft/` edits:** Consumes Joycraft's installed files and CLI scripts as-is
- **Local desktop only:** Remote SSH, runtime, and WSL UNC workspaces show an explicit unsupported notice
- **Read-only by default:** Never runs `status.mjs --fix`, archives files, or writes update snoozes passively
