# Joycraft Upstream Feature Requests (Tracking)

Tracks concrete Joycraft gaps and friction discovered while building `joycraft-orca`.

**Status:** Draft tracking list — do **not** open upstream issues on `maksutovic/joycraft` until the final set is reviewed and agreed.

**Baseline version observed:** Joycraft `1.14.3` (`.joycraft/installation.json`).

---

## 1. Support lightweight Markdown on decision cards (`kit.js`)

- **Observed behavior:** `.joycraft/assets/artifacts/kit.js` renders `question.context`, `question.why`, and non-mermaid `question.details` as plain-text `<p>` nodes (`textContent`), collapsing newlines to spaces and showing Markdown syntax raw.
- **Impact:** Agents must constrain prose to single paragraphs and avoid formatted bullet lists, inline code spans, or clickable file links in card context/details.
- **Requested change:** Render safe, sanitized lightweight Markdown (paragraphs, bullet lists, inline code, links) in `question.context`, `question.why`, and `question.details` while preserving existing Mermaid block rendering.

## 2. Expose full per-decision counts and timestamps in `status.mjs`

- **Observed behavior:** `node .joycraft/runtime/status.mjs` lists `features`, `drift`, `readyToArchive`, `problems`, `questions`, and `openBriefs`, but omits per-feature decision status counts (`open`, `clarified`, `backlogged`, `assigned`, `discarded`), last-modified timestamps, and brief-only features (which appear only in `openBriefs`, not `features[]`).
- **Impact:** IDE plugins (`joycraft-orca`) must maintain a separate `brief.md` YAML/JSON frontmatter parser alongside `status.mjs` just to show accurate decision counts, brief-only feature metadata, and recency.
- **Requested change:** Include per-feature decision counts by status, `lastModified` (or `briefMtimeMs` / `latestMtimeMs`), and brief-only feature entries directly in `status.mjs` JSON output (default or via `--full`).

## 3. Add a read-only check mode to `update-check.mjs`

- **Observed behavior:** `node .joycraft/runtime/update-check.mjs check` writes a 7-day snooze entry to `.joycraft/local/preferences.json` whenever it outputs a notice line (`.joycraft/runtime/update-check.mjs:205`).
- **Impact:** Passive UI surfaces (like an Orca sidebar Health tab) cannot call `update-check.mjs check` without silently suppressing future session-start update reminders for the user.
- **Requested change:** Provide a read-only command or flag (for example `node .joycraft/runtime/update-check.mjs status --json` or `check --read-only`) that reports installed version, latest cached version, and update availability without mutating `.joycraft/local/preferences.json`.

## 4. Support stable port and optional trusted-host framing in `artifacts/cli.mjs serve`

- **Observed behavior:** `node .joycraft/runtime/artifacts/cli.mjs serve` always binds an ephemeral `127.0.0.1` port (no `--port` flag), prints human-readable startup text (`Artifact: http://127.0.0.1:<port>`) with no `--json` mode, and hardcodes `Content-Security-Policy: ... frame-ancestors 'none';` (`.joycraft/runtime/artifacts/server.mjs:31`).
- **Impact:**
  - Ephemeral ports can trigger repeated external-URL host confirmation prompts in desktop hosts such as Orca.
  - Companion tools must regex-parse human stdout instead of reading a stable JSON startup line.
  - Hardcoded `frame-ancestors 'none'` prevents trusted desktop IDE panels from embedding Joycraft decision or `--doc` pages inline, forcing an external browser round-trip.
- **Requested change:**
  - Add an optional `--port <n>` flag (still bound strictly to `127.0.0.1`, keeping `x-artifact-token` and `Origin` checks) and a `--json` startup output flag (`{ url, port, brief, pid }`).
  - Consider an explicit opt-in flag (for example `--allow-frame-ancestors <origin>`) or documented host-integration mode so desktop IDE plugins can display decision pages safely without weakening the default `frame-ancestors 'none'` posture.

## 5. Treat configured `joycraft.yaml` folder paths as valid in `entry-check.mjs`

- **Observed behavior:** `node .joycraft/runtime/entry-check.mjs --ci` and `cleanup.mjs` flag backticked references to configured `joycraft.yaml` directories (such as "docs/features/" or "docs/archive/") in `AGENTS.md` or context docs as `missing-path` errors until a file exists inside them.
- **Impact:** Newly initialized repositories cannot mention their own configured feature/archive directories in `AGENTS.md` without failing `entry-check.mjs --ci`.
- **Requested change:** Recognize paths declared under `paths.features`, `paths.archive`, and `paths.context` in `joycraft.yaml` as valid targets in `entry-check.mjs` even before the first feature is created or archived.

---

## Candidate additions (to append during implementation)

- Any additional runtime, schema, or artifact friction observed while developing `joycraft-orca-plugin` will be appended here before opening an upstream request.
