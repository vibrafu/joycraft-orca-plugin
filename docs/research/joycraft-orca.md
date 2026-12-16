# Research: `joycraft-orca` Orca Plugin

Repository root: [`orca-plugin.json`](../../orca-plugin.json) (standalone Orca plugin repository, per [`docs/context/project.md`](../context/project.md)).

Related feature brief: [`docs/features/joycraft-orca/brief.md`](../features/joycraft-orca/brief.md).

## 1. Orca Plugin Platform Capabilities

Verified against installed Orca `1.4.311` (`/Applications/Orca.app/Contents/Resources/bin/orca skills get orca-plugin-authoring` and references `manifest.md`, `components.md`, `host-api.md`, `events.md`, `recipes.md`, `workflow.md`).

### Manifest & Execution Profile (`orca-plugin.json`)

- **Format:** `manifestVersion: 2`, `pluginApi: 1` (Host API `1.10`). Orca refuses unknown keys at every manifest level.
- **Identity:** `id` is kebab-case and must not start with `orca-` (reserved for the official catalog) — use `"id": "joycraft-orca"`. Omit deprecated `publisher` (requires `engines.orca >=1.4.246`; Orca derives `local` for folder installs or the repository owner for Git/catalog installs).
- **Execution profile:** Reading local Joycraft files and running Joycraft CLI helpers requires `"execution": "trusted-worker"` with `"main": "src/worker.ts"` (out-of-process Node worker; Orca transpiles `.ts`/`.tsx` automatically on `engines.orca >=1.4.246`).
- **Minimum `engines.orca` floor:**
  - `>=1.4.246`: `manifestVersion: 2`, build-less `.ts`/`.tsx` entries, `"ui": "components"`, `contributes.settings`, omitting `publisher`.
  - `>=1.4.248`: `contributes.statusBarItems`, `contributes.hooks`, `commands[].replaces`, `workspace:write` (`editor.open`).
  - `>=1.4.274`: optional inline SVG path `icon` objects on panels.
- **Consent model:** Every `trusted-worker` plugin requires explicit user approval (`approval_required`, exit `3` in CLI) listing its capabilities and commands. Any added capability or changed command triggers a new approval prompt, so keep requested capabilities minimal.

### UI Surfaces: Components Panel vs. HTML Panel

| Aspect | `"ui": "components"` (Recommended for v1) | `"ui": "html"` |
|---|---|---|
| Rendering | Hidden `.tsx` module; Orca renders native controls (`Stack`, `Row`, `Tabs`, `Collapsible`, `List`/`ListItem`, `Tree`, `Table`, `Card`, `Badge`, `Button`, `IconButton`, `Link`, `Input`, `Select`, `Switch`, `Markdown`, `CodeView`, `KeyValue`, `Callout`, `Progress`, `Spinner`, `EmptyState`, `RelativeTime`) | Isolated iframe with `--orca-*` theme variables and `light`/`dark` class on `<html>` |
| State & lifecycle | Semantic atoms (`atom`, `derived`, `set`, `update`) + `setup(ctx)`; no DOM or React hooks | Standard DOM/JS; supports `whenHidden: "keep"` hint (`>=1.4.291`) |
| Native Orca parity | Matches Orca theme, typography, keyboard nav, and testing (`orca plugin check`, `orca plugin shot --act`) automatically | Custom HTML/CSS maintenance; no `--act` support in `orca plugin shot` |
| Hard limits | 5,000 nodes, depth 64, 512 KiB payload, 16 KiB per text; no external network | No external network; cannot iframe Joycraft's `frame-ancestors 'none'` pages |

### Worker Capabilities, Events, and Constraints

- **Required capabilities for v1:**
  - `workspace:read`: `workspace.readContext` (focused workspace ID, branch, displayName), `workspace.list` (maps `workspaceId` to filesystem `path`, `kind`, and `hostId`), and `workspace.changed` events.
  - `workspace:write` (since `1.4.248`): `editor.open({ workspaceId, path })` to open `brief.md`, spec `.md` files, `AGENTS.md`, and Context Map pages in Orca editor tabs (desktop app only).
- **Optional capabilities (depend on brief decisions):**
  - `settings:own`: user-configurable plugin settings in Orca Settings (e.g., show archived features, auto-watch toggle).
  - `storage:own`: persisted per-plugin state shared between panel and worker.
  - `terminal:send`: required only if launching `cli.mjs serve` or `cleanup.mjs` inside an Orca terminal (`terminal.create`).
  - `agent:read`: optional subscription to `agent.status.changed` to trigger a refresh when an agent finishes work.
- **Panel ↔ worker bridge:** Typed via `declare module 'orca'` (`PluginRequests` and `PluginPanelEvents`). Worker registers `orca.panels.handle(name, fn)` and pushes updates with `orca.panels.post(event, payload)`; panel calls `plugin.request(name, input)` (1 MiB response limit, 30s default / 120s max timeout).
- **Opening Markdown vs. external URLs:**
  - `editor.open({ workspaceId, path })` (worker-only, `workspace:write`) opens any workspace Markdown file in an Orca editor tab.
  - `Markdown` component renders inline Markdown snippets directly in a components panel.
  - `shell.openExternal(url)` (panel-only, no capability) opens an `http:`, `https:`, or `mailto:` URL in the default browser, **only** on a direct user press/gesture in the desktop app, and prompts for user confirmation on unapproved `http(s)` hosts.
- **Desktop locality constraint:** The Node worker always runs on the desktop machine. `workspace.list` exposes `hostId` (`local`, `null`, `ssh:...`, `runtime:...`). Direct `node:fs` reads and local Joycraft CLI calls apply only when `hostId === 'local' || hostId === null` (and not a Windows WSL UNC path). Remote SSH/runtime workspaces must show a clear unsupported-host notice rather than erroring or reading wrong paths.
- **Worker lifecycle & status bar interaction:** Without `contributes.statusBarItems`, an idle worker stops automatically and restarts on the next command, event, or `plugin.request`. Adding a status bar item (`contributes.statusBarItems` + `statusBar.update`) keeps the worker running continuously while the plugin is enabled.
- **No built-in file-watcher host event:** Orca emits `workspace.created`, `workspace.removed`, `workspace.changed`, `agent.status.changed`, and `editor.typography.changed`. Watching Joycraft files on local workspaces requires Node `fs.watch` (debounced) inside the worker while the panel is open, or explicit manual/event-driven refreshes.

---

## 2. Joycraft Workspace Data Model & Runtime CLI Surface

Verified against installed Joycraft `1.14.3` ([`.joycraft/installation.json`](../../.joycraft/installation.json)) and its local contracts, references, templates, and runtime scripts.

Public web search on `maksutovic/joycraft` confirms Joycraft is primarily a CLI and coding-agent harness (Claude Code, Codex, Antigravity) with no existing IDE sidebar companion convention; its only built-in human UI is the local HTML artifact engine (`.joycraft/runtime/artifacts/`).

### On-Disk Files & Schemas

| Artifact / File | Location | Authority / Schema Source | Key Fields |
|---|---|---|---|
| Installation manifest | [`.joycraft/installation.json`](../../.joycraft/installation.json) | Joycraft installer | `schemaVersion: 1`, `joycraft` (semver), `hosts[]`, `files[]` |
| Project config | [`joycraft.yaml`](../../joycraft.yaml) | [`.joycraft/runtime/config.mjs`](../../.joycraft/runtime/config.mjs) | `paths.{features, archive, context}` (defaults: `docs/features`, `docs/archive`, `docs/context`), `cleanup.{impact, entryWords}`, `checks[]`, `tests`, `review` |
| Shared preferences | [`.joycraft/preferences.json`](../../.joycraft/preferences.json) | [`.joycraft/runtime/artifacts/preferences.mjs`](../../.joycraft/runtime/artifacts/preferences.mjs) | `questions.{pacing, surface}`, `artifacts.{theme, pages, colors}`, `cleanup.gateRule` |
| Local state (gitignored) | `.joycraft/local/` | [`.joycraft/runtime/update-check.mjs`](../../.joycraft/runtime/update-check.mjs) | `update-check.json` (cached npm release metadata), `preferences.json` (`update.{policy, pin, snoozed}`), `artifacts/`, `looks/` |
| Feature brief | `<paths.features>/<slug>/brief.md` (or `YYYY-MM-DD-<slug>`) | [`.joycraft/templates/brief.md`](../../.joycraft/templates/brief.md), [`.joycraft/runtime/artifacts/decisions.mjs`](../../.joycraft/runtime/artifacts/decisions.mjs) | YAML frontmatter `feature`, optional `question-style`, and `decisions: [...]` JSON flow array (`DecisionStatus`: `open \| clarified \| backlogged \| discarded \| assigned`) |
| Spec queue | `<paths.features>/<slug>/specs/.joycraft-spec-queue.json` | [`.joycraft/contracts/types.d.ts`](../../.joycraft/contracts/types.d.ts), [`.joycraft/templates/queue.json`](../../.joycraft/templates/queue.json) | `SpecQueue` (`schemaVersion: 1`, `feature`, `specs: QueueSpec[]` with `id`, `file`, `depends_on`, `status: todo \| in-review \| done`, `mode`, `execution`, `verification`, `submitted`, `acceptedReport`, `ownerAcceptance`, `waiver`) |
| Spec document | `<paths.features>/<slug>/specs/<file>` | [`.joycraft/templates/spec.md`](../../.joycraft/templates/spec.md) | YAML frontmatter `id`, `status` (mirror of queue status) |
| Archived features | `<paths.archive>/<slug>` (or `YYYY-MM-DD-<slug>`) | [`.joycraft/runtime/archive.mjs`](../../.joycraft/runtime/archive.mjs) | Archived feature folders (plus `<paths.archive>/working/` for aged-out docs) |
| Context Map | [`AGENTS.md`](../../AGENTS.md) + `<paths.context>/*.md` | [`.joycraft/runtime/wiring.mjs`](../../.joycraft/runtime/wiring.mjs) | `<!-- joycraft:managed -->` block + `## Context Map` Markdown table (`Read when` → project-relative document path) |

### Runtime CLI Helpers (Pure Node ESM, JSON stdout)

1. **`node .joycraft/runtime/config.mjs [--root <dir>]`** ([`config.mjs`](../../.joycraft/runtime/config.mjs))
   - Prints validated `{ source, paths, hooks, cleanup, checks, tests, review }`. Exit `0` on success, `1` on invalid `joycraft.yaml`.
2. **`node .joycraft/runtime/status.mjs [--root <dir>] [--queue <path>] [--fix]`** ([`status.mjs`](../../.joycraft/runtime/status.mjs))
   - Prints `{ features, drift, fixed, readyToArchive, worktrees, problems, questions, unreadReports, legacyDecisions, openBriefs }`.
   - Exit `0` when clean; exit `2` when `drift`, `problems`, or `legacyDecisions` is non-empty (stdout is still valid JSON — the plugin must parse stdout on both exit `0` and exit `2`); exit `1` on fatal error.
   - **Important gap:** `status.mjs` does **not** return per-feature decision counts (`open` / `clarified` / `backlogged` / `assigned` / `discarded`) or file modification times; it only lists `openBriefs` (briefs with no queue yet) and `openDecisions` for `readyToArchive` features. The plugin therefore still reads `brief.md` frontmatter (and file `mtime`) directly or via `decisions.mjs`.
3. **`node .joycraft/runtime/wiring.mjs [--root <dir>]`** ([`wiring.mjs`](../../.joycraft/runtime/wiring.mjs))
   - Prints `{ wired, findings, advice }` (exit `0` wired, exit `2` unwired). Checks `AGENTS.md`, managed block, Context Map rows, `CLAUDE.md` `@AGENTS.md` import, unmapped areas, tidy advice, and Git repository state.
4. **`node .joycraft/runtime/cleanup.mjs [--root <dir>]`** ([`cleanup.mjs`](../../.joycraft/runtime/cleanup.mjs))
   - Prints `{ config, paths, counts, findings, skipped }` (exit `0` clean, exit `2` findings). Runs deterministic doc-rot checks (`unarchived`, `status-drift`, `broken-link`, `missing-path`, `entry-size`, `temporal`, `orphan`, `impact-drift`, `unknown-worktree`, etc.). Invokes Git commands, so it is heavier than `status.mjs` and suited for on-demand runs.
5. **`node .joycraft/runtime/update-check.mjs check`** ([`update-check.mjs`](../../.joycraft/runtime/update-check.mjs))
   - **Side-effect trap:** Running `update-check.mjs check` from a plugin **mutates** `.joycraft/local/preferences.json` by writing a 7-day snooze whenever it prints a notice line (`update-check.mjs:205`). A passive UI check should instead read `.joycraft/installation.json` and `.joycraft/local/update-check.json` read-only, and invoke `update-check.mjs check` only if the user explicitly clicks "Check for updates".
6. **`node .joycraft/runtime/artifacts/cli.mjs`** ([`cli.mjs`](../../.joycraft/runtime/artifacts/cli.mjs), [`server.mjs`](../../.joycraft/runtime/artifacts/server.mjs), [`model.mjs`](../../.joycraft/runtime/artifacts/model.mjs))
   - Subcommands: `serve [--brief <path> [--view <path>]] [--doc <file.md>]... [--theme light|dark]`, `build`, `import`, `questions`, `theme`, `pages`, `colors`.
   - `serve` binds `http://127.0.0.1:<ephemeral-port>` (no `--port` flag in CLI), prints `Artifact: http://127.0.0.1:<port>`, validates SHA-256 `revision` + `viewRevision` + `x-artifact-token` + `Origin`, uses a cooperative `.joycraft-answer-lock` atomic rename in `model.mjs:155-176`, and sends `Content-Security-Policy: ... frame-ancestors 'none';` (`server.mjs:31`).

---

## 3. Key Joycraft Invariants to Preserve

1. **Single decision-state authority ([`workflow.md:6-9`](../../.joycraft/references/workflow.md#L6-L9)):** `brief.md` frontmatter `decisions:` is the sole source of truth for decision status and answers. Never introduce a separate answer store, draft cache, or custom HTML decision form that writes outside Joycraft's revision-checked save flow.
2. **Single spec-status authority ([`workflow.md:86-90`](../../.joycraft/references/workflow.md#L86-L90), [`status.mjs:13-15`](../../.joycraft/runtime/status.mjs#L13-L15)):** `specs/.joycraft-spec-queue.json` owns spec statuses (`todo`, `in-review`, `done`), dependencies, and completion receipts (`acceptedReport`, `ownerAcceptance`, `waiver`). Spec frontmatter is a mirror; surface any disagreement as drift rather than hiding it.
3. **Artifact engine ownership ([`artifacts.md:3-10`](../../.joycraft/references/artifacts.md#L3-L10)):** Every decision or rendered document page shown to a person comes from `.joycraft/runtime/artifacts/cli.mjs`. Never write custom HTML decision pages or bypass `frame-ancestors 'none'`.
4. **Custom paths from `joycraft.yaml` ([`workflow.md:81-84`](../../.joycraft/references/workflow.md#L81-L84)):** Always resolve `paths.features`, `paths.archive`, and `paths.context` from `joycraft.yaml` (falling back to defaults only when absent). Never hardcode `docs/features`.
5. **Read-only scanning, zero silent side effects:** Opening or refreshing the panel must never run `status.mjs --fix`, edit briefs/queues, or trigger `update-check.mjs check`'s 7-day snooze write.
6. **Honest single status when inputs disagree:** When a brief has malformed `decisions:` JSON, a queue file is invalid or missing, open decisions block specs, or queue/frontmatter statuses drift, show the blocking/error state as the feature's primary status rather than a misleading progress fraction.

---

## 4. Data-Access & Artifact Integration Options

### Data-Loading Strategy

| Strategy | How It Works | Pros | Trade-offs |
|---|---|---|---|
| **Hybrid (Recommended)** | Fast direct worker reads (`node:fs/promises`) for `joycraft.yaml` / `brief.md` `decisions:` / queue JSON / `mtime` / `AGENTS.md` Context Map, paired with cached `config.mjs`, async `status.mjs` enrichment (drift, follow-ups, `readyToArchive`, `next`), and on-demand `wiring.mjs` / `cleanup.mjs`. | Instant (<25 ms) sidebar paint; full per-decision status counts (`open`/`clarified`/`backlogged`/`assigned`/`discarded`) and `mtime`; authoritative drift and health diagnostics across Joycraft versions without reimplementing runtime validators. | Maintains a small, strict reader for `brief.md` frontmatter and `AGENTS.md` Context Map alongside CLI wrappers. |
| **Runtime CLI only** | Spawn `node .joycraft/runtime/{config,status,wiring,cleanup}.mjs` on every refresh. | Maximum parity with installed Joycraft runtime; minimal parsing code in plugin. | 2–4 Node subprocess spawns per refresh (~300–800 ms latency); `status.mjs` still omits full decision breakdown and file `mtime`, so `brief.md` reads are needed anyway; breaks on repos with docs but no `.joycraft/runtime/`. |
| **Direct TypeScript parsing only** | Reimplement `joycraft.yaml`, `brief.md`, queue validation, wiring, and cleanup in plugin TypeScript with zero subprocesses. | Fastest possible reads; no Node subprocess dependency. | High maintenance cost (~1,500+ lines of Joycraft logic); silently drifts when Joycraft upgrades add fields, checks, or receipt rules. |

*Note on Node execution from Orca's worker:* The plugin worker runs inside Node, while `joycraft` scripts use standard Node ESM (`node:fs`, `node:crypto`, `node:http`). Calling `node` (resolved via PATH or configurable setting, avoiding Electron binary flags unless needed) isolates Joycraft runtime execution and honors whichever Joycraft version sits in `.joycraft/runtime/`.

### Artifact Launch Integration (`cli.mjs serve`)

Because `server.mjs:31` sends `frame-ancestors 'none'` and binds `127.0.0.1:<ephemeral-port>` with a random nonce token, the panel **cannot** embed Joycraft decision pages in an iframe. Three practical launch options exist:

1. **Worker-managed server + external browser (Recommended):** Worker spawns `node .joycraft/runtime/artifacts/cli.mjs serve --brief <path>` (or `--doc <path>`), parses `Artifact: http://127.0.0.1:<port>` from stdout, tracks the child PID (one active server per brief, stopped via panel Stop button, workspace switch, or worker `deactivate()`), and hands the URL to the panel to open via `shell.openExternal(url)` (with a copyable URL fallback in case Orca's external-host confirmation is cancelled or gesture timing expires). Needs no `terminal:send` capability.
2. **Orca terminal launch (`terminal.create`):** Worker opens an Orca terminal tab running `node .joycraft/runtime/artifacts/cli.mjs serve ...`. Simple lifecycle (user sees output, clicks URL, stops with Ctrl-C), but requires the broader `terminal:send` capability and clutters workspace terminals.
3. **Markdown-only in v1:** Open `brief.md` and specs in Orca's editor (`editor.open`) and provide a "Copy serve command" button instead of spawning `cli.mjs serve`. Lowest privilege, but loses one-click interactive decision answering.

---

## 5. Recommended v1 Feature Set

Built as a `"ui": "components"` sidebar panel (`src/panel.tsx`) backed by a `trusted-worker` (`src/worker.ts`) in [`orca-plugin.json`](../../orca-plugin.json) with minimal capabilities (`workspace:read`, `workspace:write`, optional `settings:own`):

1. **Workspace header & status guard:**
   - Resolves active workspace via `workspace.readContext` + `workspace.list`.
   - Clearly handles non-Joycraft workspaces (empty state), remote SSH/runtime workspaces (local-only notice), and invalid `joycraft.yaml` (error callout with file open button).
   - Manual Refresh icon button + lightweight debounced `fs.watch` while the panel is visible.
2. **Features tab (default view):**
   - Lists active features under `paths.features` sorted by most recent edit (`RelativeTime` from latest `brief.md` / queue / spec `mtime`).
   - Each feature row displays one unambiguous primary status badge (ordered by severity when inputs disagree: `Error` > `Drift` > `Blocked (N open)` > `In review (N)` > `In progress (M/N)` > `Ready to archive` > `Brief only`), decision breakdown (`open` / `clarified` / `backlogged` / `assigned`), and spec queue progress (`done` / `in-review` / `todo`).
   - Expanding a feature reveals one-click `editor.open` actions for `brief.md` and each spec `.md` file (with status badge and dependency hint), plus an **Open decision page** action invoking `.joycraft/runtime/artifacts/cli.mjs serve` (subject to decision `artifact-launch`).
3. **Context tab:**
   - Parses `AGENTS.md` `## Context Map` table rows (`Read when` + target path) and renders one-click `editor.open` items for `AGENTS.md`, `joycraft.yaml`, and every mapped context page (highlighting broken links).
4. **Optional v1 additions (pending owner decision `v1-health-and-archive`):**
   - **Archived features collapsible section** under `paths.archive` (read-only list with `editor.open` on archived briefs/specs).
   - **Health tab** running `wiring.mjs` and read-only version/update cache inspection on load, plus an on-demand **Run doc cleanup check** button (`cleanup.mjs`) with clickable file links for findings.
