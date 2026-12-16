# joycraft-orca-plugin

Read [AGENTS.md](../../AGENTS.md) for standing project rules; do not implicitly edit `AGENTS.md`, and write Joycraft agent-only context under `docs/context/`.

## Vision

Standalone Orca desktop plugin (`joycraft-orca`) that lets developers inspect Joycraft workspaces (active features, open decisions, spec queue progress, archived features, `AGENTS.md` Context Map links, and workspace health) and launch Joycraft's own decision/document artifact pages from Orca's sidebar.

## How it works

- Manifest: [orca-plugin.json](../../orca-plugin.json) (`manifestVersion: 2`, `execution: "trusted-worker"`, `capabilities: ["workspace:read", "workspace:write"]`, rounded-square `JC` stroke icon).
- Worker & loaders: [src/worker.ts](../../src/worker.ts), [src/joycraft.ts](../../src/joycraft.ts) (fast direct reads + async Joycraft CLI enrichment), and [src/artifact-server.ts](../../src/artifact-server.ts) (manages `cli.mjs serve` child processes with `SIGKILL` shutdown cleanup).
- UI & checks: [src/panel.tsx](../../src/panel.tsx) (3-tab native Orca components panel) and [src/panel.check.ts](../../src/panel.check.ts) (5 check scenarios).

Run and look: `orca plugin dev load . --json` then open the **Joycraft** (`JC`) panel in Orca's right sidebar.

## Non-goals

- Competing decision or spec storage outside `brief.md` and `.joycraft-spec-queue.json`.
- Modifying `.joycraft/` runtime files or silently triggering `update-check.mjs check` snooze writes.
