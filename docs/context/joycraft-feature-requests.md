# Joycraft Upstream Feature Requests

Concrete Joycraft gaps found while building `joycraft-orca`.

- **Status:** Draft list — review before opening upstream issues on `maksutovic/joycraft`
- **Baseline:** Joycraft `1.14.3` (`.joycraft/installation.json`)

## 1. Lightweight Markdown on decision cards

- **Problem:** `.joycraft/assets/artifacts/kit.js` renders `question.context`, `question.why`, and non-Mermaid `question.details` as plain text (`textContent`), flattening newlines and showing raw Markdown.
- **Impact:** Agents cannot use bullet lists, inline code, or clickable links in decision cards.
- **Ask:** Support sanitized Markdown (paragraphs, bullets, inline code, links) while keeping Mermaid rendering intact.

## 2. Full decision counts and timestamps in `status.mjs`

- **Problem:** `status.mjs` omits per-feature decision counts (`open`, `clarified`, `backlogged`, `assigned`, `discarded`), last-modified timestamps, and brief-only entries in `features[]`.
- **Impact:** Companion tools must maintain a separate `brief.md` parser alongside `status.mjs`.
- **Ask:** Add per-feature decision counts, `lastModified` timestamps, and brief-only features to `status.mjs` JSON output.

## 3. Read-only mode for `update-check.mjs`

- **Problem:** `update-check.mjs check` writes a 7-day snooze to `.joycraft/local/preferences.json` whenever it prints a notice.
- **Impact:** Passive UI panels cannot call it without suppressing future session-start reminders.
- **Ask:** Add `update-check.mjs status --json` (or `check --read-only`) that reports versions without writing files.

## 4. Stable port, JSON output, and opt-in framing in `artifacts/cli.mjs serve`

- **Problem:**
  - Always binds an ephemeral `127.0.0.1` port (no `--port` flag)
  - Prints human text instead of JSON
  - Hardcodes `frame-ancestors 'none'` (`.joycraft/runtime/artifacts/server.mjs:31`)
- **Impact:**
  - Ephemeral ports trigger repeated external-URL prompts in desktop hosts
  - Tools must regex-parse stdout for the URL
  - Trusted IDE panels cannot embed decision pages inline
- **Ask:**
  - Add optional `--port <n>` (still `127.0.0.1` only) and `--json` startup output
  - Consider an opt-in `--allow-frame-ancestors <origin>` flag without weakening the default CSP

## 5. Allow configured `joycraft.yaml` folder paths in `entry-check.mjs`

- **Problem:** `entry-check.mjs --ci` and `cleanup.mjs` flag configured `joycraft.yaml` directories (`paths.features`, `paths.archive`, `paths.context`) as `missing-path` errors until files exist inside them.
- **Impact:** Fresh repos cannot reference their own configured directories in `AGENTS.md` without failing CI.
- **Ask:** Treat configured `joycraft.yaml` paths as valid targets even when empty.
