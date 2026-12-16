# Joycraft for Orca (`joycraft-orca`)

An [Orca](https://www.onorca.dev/) desktop sidebar plugin (`trusted-worker` + `"ui": "components"`) for inspecting [Joycraft](https://github.com/maksutovic/joycraft) workspaces directly inside Orca.

## Features

- **Features tab:** Active features under `paths.features` (respecting `joycraft.yaml`) sorted by most recent edit (`RelativeTime`), strict single primary status precedence (`Error` > `Drift` > `Blocked` > `In review` > `In progress` > `Ready to archive` > `Brief only`), decision breakdowns, spec queue drill-down with one-click `editor.open`, worker-managed Joycraft artifact page launching (`cli.mjs serve` + `shell.openExternal` + copyable URL fallback + Stop button), and a collapsible read-only **Archive** section (`paths.archive`).
- **Context tab:** One-click links to `AGENTS.md`, `joycraft.yaml`, and every parsed `## Context Map` row with warning callouts for missing targets.
- **Health tab:** `wiring.mjs` status and findings, read-only Joycraft installed/cached update version (`.joycraft/installation.json` + `.joycraft/local/update-check.json`, never triggering `update-check.mjs check` snooze side effects), and an on-demand **Run doc cleanup check** button (`cleanup.mjs`).
- **Lightweight lifecycle:** Watches local Joycraft files via debounced `fs.watch` while the panel is open and omits status bar items so the worker stops when idle.

## Permissions

- `workspace:read`: Read focused workspace context, workspace list, and `workspace.changed` events.
- `workspace:write`: Open briefs, specs, `AGENTS.md`, `joycraft.yaml`, and Context Map files in Orca editor tabs (`editor.open`).

## Local Development & Verification

```sh
orca plugin types . --json
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
orca plugin inspect . --json
orca plugin dev load . --json
```

## Contributing

Bug reports, feature ideas, and pull requests are welcome via GitHub Issues and Pull Requests. Please run `orca plugin validate . --json`, `orca plugin check . --json`, and `orca plugin test . --json` before opening a PR.

## License

[MIT](LICENSE)
