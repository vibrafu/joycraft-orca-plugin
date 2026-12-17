# joycraft-orca-plugin

Standalone Orca desktop plugin (`joycraft-orca`) for inspecting Joycraft workspaces from Orca's sidebar.

Read [AGENTS.md](../../AGENTS.md) for standing rules. Keep Joycraft agent context under `docs/context/`.

## Vision

Inspect Joycraft workspaces without leaving Orca:
- Active features, open decisions, and spec queues
- Archived features
- `AGENTS.md` Context Map links
- Workspace health and doc cleanup
- One-click Joycraft decision and document pages

## Architecture

- **Manifest:** [orca-plugin.json](../../orca-plugin.json)
  - `manifestVersion: 2`, `execution: "trusted-worker"`
  - Minimal capabilities: `workspace:read`, `workspace:write`
  - Custom `JC` stroke icon
- **Worker & loaders:**
  - [src/worker.ts](../../src/worker.ts) — Panel RPC handlers and debounced local file watcher (wakes only when panel calls it)
  - [src/joycraft.ts](../../src/joycraft.ts) — Fast direct filesystem reads plus async Joycraft CLI enrichment
  - [src/artifact-server.ts](../../src/artifact-server.ts) — Manages `cli.mjs serve` child processes with `SIGKILL` shutdown cleanup
- **UI & verification:**
  - [src/panel.tsx](../../src/panel.tsx) — Three-tab native Orca components panel with panel-scoped `workspace.changed` subscription and transient retry
  - [src/panel.check.ts](../../src/panel.check.ts) — Five headless render check scenarios

## Run and look

```sh
orca plugin dev load . --json
```

Open the **Joycraft** (`JC`) panel in Orca's right sidebar.

## Non-goals

- Competing decision or spec storage outside `brief.md` and `.joycraft-spec-queue.json`
- Modifying `.joycraft/` runtime files
- Triggering `update-check.mjs check` snooze writes passively
