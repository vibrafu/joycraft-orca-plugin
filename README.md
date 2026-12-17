# Joycraft for Orca

Sidebar plugin for [Orca](https://www.onorca.dev/) to inspect [Joycraft](https://github.com/maksutovic/joycraft) workspaces.

![Joycraft for Orca](assets/cover.png)

## Features

### Features tab
- Lists active features sorted by last edit, respecting custom `joycraft.yaml` paths
- Single primary status badge per feature: `Error` > `Drift` > `Blocked` > `In review` > `In progress` > `Ready to archive` > `Brief only`
- Decision status breakdown and spec queue drill-down
- One-click open for briefs and specs in Orca editor tabs
- One-click Joycraft decision page server with copyable URL fallback and Stop button
- Collapsible read-only Archive section

### Context tab
- One-click links to `AGENTS.md`, `joycraft.yaml`, and every Context Map doc
- Warning callouts for broken or missing Context Map targets

### Health tab
- Joycraft wiring check status and findings
- Read-only installed vs. cached Joycraft version display
- On-demand doc cleanup check button

### Lightweight lifecycle
- Watches local Joycraft files and workspace switches only while panel is open
- Stops file watchers and artifact servers on workspace switch or panel close
- Zero background worker wakeups when panel is closed; worker sleeps when idle

## Requirements

- **Orca:** `>=1.4.274` (desktop app)
- **Workspaces:** Local desktop projects only (remote SSH, runtime, and WSL UNC workspaces show an unsupported notice)
- **Node.js:** Used when `.joycraft/runtime/` scripts exist; direct file inspection works without it

## Install

Install from **Settings → Plugins** in Orca, or via CLI:

```sh
orca plugin install vibrafu/joycraft-orca-plugin
```

Orca displays the exact requested permissions and asks for approval before running.

## Permissions

- `workspace:read` — Read focused workspace, workspace list, and workspace-switch events
- `workspace:write` — Open Joycraft Markdown and config files in Orca editor tabs

## Development

```sh
orca plugin types . --json
orca plugin validate . --json
orca plugin check . --json
orca plugin test . --json
orca plugin dev load . --json
```

## Contributing

Issues and PRs welcome. Run `orca plugin validate`, `orca plugin check`, and `orca plugin test` before opening a PR.

## License

[MIT](LICENSE)
