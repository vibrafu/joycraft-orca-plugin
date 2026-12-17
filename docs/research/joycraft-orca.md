# Research: `joycraft-orca` Orca Plugin

- **Plugin root:** [`orca-plugin.json`](../../orca-plugin.json) (see [`docs/context/project.md`](../context/project.md))
- **Feature brief:** [`docs/features/joycraft-orca/brief.md`](../features/joycraft-orca/brief.md)

## 1. Orca Plugin Platform

Verified against Orca `1.4.311` (`orca skills get orca-plugin-authoring` and manifest/host/events references).

### Manifest & execution profile

- **Format:** `manifestVersion: 2`, `pluginApi: 1` (Host API `1.10`); unknown keys fail validation
- **Identity:** Kebab-case `id` (`joycraft-orca`), no `orca-` prefix, omit deprecated `publisher`
- **Execution:** `trusted-worker` with `main: "src/worker.ts"` (Orca transpiles `.ts`/`.tsx` automatically)
- **Orca version floors:**
  - `>=1.4.246` — Manifest v2, build-less `.ts`/`.tsx`, `"ui": "components"`, omitting `publisher`
  - `>=1.4.248` — `workspace:write` (`editor.open`), status bar items, hooks
  - `>=1.4.274` — Inline SVG path `icon` objects on panels
- **Consent:** Every `trusted-worker` plugin requires explicit user approval; keep capabilities minimal

### UI surface: Components vs. HTML

| Aspect | `"ui": "components"` (chosen) | `"ui": "html"` |
|---|---|---|
| Rendering | Native Orca controls via `.tsx` module | Isolated iframe with `--orca-*` CSS vars |
| State | Atoms (`atom`, `set`, `update`) + `setup(ctx)` | Standard DOM/JS |
| Parity & tests | Native theme, keyboard nav, `orca plugin check` + `--act` | Custom CSS, no `--act` support |
| Limits | 5,000 nodes, 512 KiB payload, no network | No network, cannot iframe `frame-ancestors 'none'` pages |

### Worker capabilities & constraints

- **Required capabilities:**
  - `workspace:read` — Focused workspace context, workspace list, `workspace.changed` events
  - `workspace:write` — Open Markdown and config files in Orca editor tabs (`editor.open`)
- **Omitted capabilities:**
  - `terminal:send` — Not needed; worker manages `cli.mjs serve` directly
  - `statusBarItems` — Omitted so Orca stops the worker when idle
- **Local-only constraint:** Worker runs on desktop host; check `hostId` and reject `ssh:*`, `runtime:*`, and WSL UNC paths clearly
- **File watching:** Orca has no filesystem-change event; worker uses debounced Node `fs.watch` only while the panel is open

## 2. Joycraft Data Model & CLI Surface

Verified against Joycraft `1.14.3` ([`.joycraft/installation.json`](../../.joycraft/installation.json)).

### On-disk files

| File | Location | Key fields |
|---|---|---|
| Installation | [`.joycraft/installation.json`](../../.joycraft/installation.json) | `joycraft` semver, `hosts[]` |
| Config | [`joycraft.yaml`](../../joycraft.yaml) | `paths.{features, archive, context}`, `cleanup`, `checks`, `tests`, `review` |
| Local cache | `.joycraft/local/` | `update-check.json`, `preferences.json` (gitignored) |
| Feature brief | `<paths.features>/<slug>/brief.md` | YAML frontmatter `feature`, `decisions[]` (`open`, `clarified`, `backlogged`, `discarded`, `assigned`) |
| Spec queue | `<paths.features>/<slug>/specs/.joycraft-spec-queue.json` | `specs[]` (`id`, `file`, `depends_on`, `status: todo \| in-review \| done`) |
| Spec doc | `<paths.features>/<slug>/specs/<file>` | YAML frontmatter `id`, `status` (mirror of queue) |
| Archive | `<paths.archive>/<slug>` | Archived feature folders |
| Context Map | [`AGENTS.md`](../../AGENTS.md) | `## Context Map` Markdown table (`Read when` → doc path) |

### Runtime CLI helpers (Node ESM, JSON stdout)

- **`config.mjs`** — Resolves validated `paths` and settings (exit `0` ok, `1` error)
- **`status.mjs`** — Returns features, drift, ready-to-archive, problems, questions, worktrees
  - Parse JSON stdout on **both** exit `0` (clean) and exit `2` (drift/problems present)
  - Does not include full per-decision counts or file `mtime`, so direct `brief.md` reads remain necessary
- **`wiring.mjs`** — Returns `{ wired, findings, advice }` (exit `0` wired, `2` unwired)
- **`cleanup.mjs`** — Doc-rot checks (`broken-link`, `missing-path`, `status-drift`, `orphan`); invokes Git so run on demand
- **`update-check.mjs check`** — **Side-effect trap:** writes a 7-day snooze to `.joycraft/local/preferences.json`; never call passively
- **`artifacts/cli.mjs serve`** — Serves decision and `--doc` pages on `http://127.0.0.1:<ephemeral-port>` with `frame-ancestors 'none'` CSP

## 3. Joycraft Invariants

- **Single decision authority:** Only `brief.md` frontmatter `decisions:` owns decision state
- **Single spec authority:** Only `.joycraft-spec-queue.json` owns spec status; frontmatter mismatches surface as drift
- **Artifact engine ownership:** All decision and rendered doc pages come from `.joycraft/runtime/artifacts/cli.mjs`
- **Custom paths:** Always resolve `paths.*` from `joycraft.yaml` before falling back to defaults
- **Read-only scanning:** Never mutate project files or snooze update checks passively
- **Honest status precedence:** Surface errors, drift, and blockers ahead of progress counts

## 4. Design Choices

### Data loading: Hybrid (chosen)

- **Fast path:** Direct worker reads of `joycraft.yaml`, `brief.md`, spec queues, file `mtime`, and `AGENTS.md` Context Map
- **Async enrichment:** Enrich with `config.mjs`, `status.mjs`, `wiring.mjs`, and on-demand `cleanup.mjs`
- **Why:** Instant sidebar paint plus accurate drift and health diagnostics across Joycraft versions

### Artifact pages: Worker-managed server + browser (chosen)

- Worker spawns `cli.mjs serve`, parses the `127.0.0.1` URL, and tracks the child PID
- Panel opens the URL via `shell.openExternal` with a copyable URL fallback and Stop button
- Stops servers automatically on workspace switch, Stop click, or worker `deactivate()`
- Avoids `terminal:send` and respects Joycraft's `frame-ancestors 'none'` CSP

## 5. Shipped v1 Feature Set

- **Workspace header:** Handles active, non-Joycraft, remote-unsupported, and config-error states cleanly
- **Features tab:** Active features sorted by recency, single primary status badge, decision and spec drill-down, artifact launcher, collapsible Archive
- **Context tab:** `AGENTS.md`, `joycraft.yaml`, and parsed Context Map links with missing-target warnings
- **Health tab:** `wiring.mjs` status, read-only version/update cache, and on-demand `cleanup.mjs` check
